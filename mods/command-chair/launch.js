// Pick an agent and a checkout, keeping the task until it starts.

import { InstructionPicker } from "./instructionpicker.js";
import { div } from "gpui-kit";
import { Input, InputState, Textarea, TextareaState, h_flex, v_flex } from "gpui-base";
import { closeOverlay, props, setShared, shared, theme } from "herdr";
import { isDemo } from "./demoswitch.js";
import { checkbox, field, iconButton, textButton } from "./kit.js";
import { enqueue, menu, pendingLaunch } from "./launcher.js";
import { plan } from "./launchplan.js";

export class LaunchRole {
  init(cx) {
    const { overlay, space, where } = props();
    this.overlay = overlay;
    this.space = space;
    this.key = isDemo() ? "command-chair.launch.demo" : "command-chair.launch";
    this.saved = shared(this.key) ?? {};
    this.id = this.saved.id;
    this.tree = this.saved.tree ?? false;
    this.search = InputState.new({ placeholder: "Find an agent or template" });
    this.text = TextareaState.new({ placeholder: "What should it do?", value: this.saved.task ?? "", rows: 6 });
    this.picker = new InstructionPicker(this.text, () => this.menu?.repo);
    for (const input of [this.search, this.text]) input.on("change", (_e, cx) => {
      this.error = null;
      cx.notify();
    });
    const job = pendingLaunch();
    if (job?.key === this.key) this.follow(job, cx);
    else this.text.focus();
    cx.timer.every(1000, () => this.save());
    cx.spawn(async (cx) => {
      try {
        this.menu = await menu(where);
        this.id ??= this.menu.list[0]?.id;
      } catch (e) {
        this.loadError = e.message;
      }
      cx.notify();
    });
  }

  save() {
    if (this.job) return;
    const task = this.text.value();
    if (this.saved.task === task && this.saved.id === this.id && this.saved.tree === this.tree) return;
    this.saved = { task, id: this.id, tree: this.tree };
    setShared(this.key, this.saved);
  }

  close() {
    this.closed = true;
    if (this.job) this.job.closed = true;
    else this.save();
  }

  start(args, cx) {
    if (this.job || pendingLaunch()) return;
    this.save();
    this.follow(enqueue(args, this.key), cx);
    cx.notify();
  }

  follow(job, cx) {
    this.job = job;
    job.closed = false;
    this.error = null;
    this.text.blur();
    cx.spawn(async (cx) => {
      const error = await job.done;
      if (this.closed) return;
      if (!error) {
        this.text.set_value("");
        this.saved = shared(this.key);
        closeOverlay(this.overlay);
        return;
      }
      this.job = null;
      this.error = error;
      this.text.focus();
      cx.notify();
    });
  }

  render() {
    const t = theme();
    const { list = [], repo, branch, warnings = [] } = this.menu ?? {};
    const query = this.search.value().trim().toLowerCase();
    const shown = list.filter(c => [c.name, c.description].join(" ").toLowerCase().includes(query));
    const choice = shown.find(c => c.id === this.id);
    const task = this.text.value();
    const { reason, summary, next } = plan({ ...this.menu, choice, task, tree: this.tree, demo: this.menu?.demo || isDemo() });
    const heading = text => div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child(text);
    const note = text => div().text_size(11).text_color(t.muted).child(text);
    const pick = change => (_e, cx) => {
      Object.assign(this, change, { error: null });
      cx.notify();
    };
    const option = (id, label, detail, on, change) => {
      const body = v_flex().flex_1().min_w(0).child(div().truncate().child(label));
      if (detail) body.child(note(detail).whitespace_normal().max_h(32).overflow_hidden().tooltip(detail));
      return checkbox(t, "launch-" + id, body, on, pick(change), { disabled: Boolean(this.job) }).py(5);
    };
    const rows = v_flex().id("launch-list").flex_1().min_h(0).overflow_y_scrollbar();
    for (const template of [false, true]) {
      const group = shown.filter(c => Boolean(c.template) === template);
      if (group.length) rows.child(heading(template ? "Templates" : "Agents").py(6));
      for (const c of group) rows.child(option(c.id, c.name, c.description, c === choice, { id: c.id }));
    }
    if (!shown.length && this.menu) rows.child(note(query ? "No matches." : "No agents or templates found."));
    for (const warning of warnings) rows.child(note(warning));
    const blocked = this.job ? "Starting…" : !this.menu ? this.loadError || "Loading…" : reason;
    return v_flex().size_full().bg(t.popover)
      .child(h_flex().flex_none().h(40).px(12).items_center().border_b(1).border_color(t.border)
        .child(heading("Start an agent").flex_1())
        .child(iconButton("launch-close", "mods/workspace-chrome/x.svg", "Close", false, () => closeOverlay(this.overlay))))
      .child(h_flex().flex_1().min_h(0)
        .child(v_flex().w(242).h_full().flex_none().p(12).gap(8).border_r(1).border_color(t.border)
          .child(h_flex().flex_none().child(field(t, "launch-search", Input.new(this.search))))
          .child(rows))
        .child(v_flex().flex_1().min_w(0).h_full().p(14).gap(10)
          .child(h_flex().items_center().flex_none().child(heading(this.picker.editing ? "Edit" : "What should it do?").flex_1())
            .children(this.job || (!this.menu && !this.loadError) ? [] : [this.picker.controls(t)]))
          .child(this.job
            ? note(this.job.args.task).h(144).overflow_hidden()
            : h_flex().flex_none().child(field(t, "launch-task", Textarea.new(this.text), 144)))
          .children(this.picker.open ? [this.picker.render(t)] : [
            heading("Where?"),
            option("here", "This checkout", repo && `${repo.name} · ${branch}`, !this.tree, { tree: false }),
            option("tree", "A new worktree", next ?? "Named from the task", this.tree, { tree: true }),
            note(summary)])))
      .child(h_flex().flex_none().p(12).gap(10).items_center().border_t(1).border_color(t.border)
        .child(note(this.error || blocked || "").flex_1().min_w(0).max_h(48).overflow_hidden())
        .child(textButton(t, "launch-start", "Start", (_e, cx) =>
          this.start({ repo, branch, task, choice, next: this.tree ? next : null, space: this.space }, cx), { primary: true, disabled: this.picker.open || Boolean(blocked) })));
  }
}
