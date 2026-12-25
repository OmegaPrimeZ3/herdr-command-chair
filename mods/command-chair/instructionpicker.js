// Saved occupies the space below the draft until a choice is made.

import { div } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { checking } from "herdr";
import { isDemo } from "./demoswitch.js";
import { field, textButton } from "./kit.js";
import { changeInstruction, loadInstructions } from "./instructions.js";
import { appendInstruction, matches } from "./instructionsmodel.js";

export class InstructionPicker {
  constructor(text, repository) {
    this.text = text;
    this.repository = repository;
    this.demo = isDemo() || checking();
    this.search = InputState.new({ placeholder: "Find an instruction" });
    this.search.on("change", (_e, cx) => cx.notify());
    this.name = InputState.new({ placeholder: "Instruction name" });
  }

  run(cx, work) {
    this.busy = true;
    this.error = null;
    cx.spawn(async cx => {
      try {
        await work();
      } catch (e) {
        this.error = e.message;
      }
      this.busy = false;
      cx.notify();
    });
  }

  show(cx) {
    this.open = true;
    this.managing = false; // Whether each one shows what can be done with it.
    this.search.set_value("");
    this.run(cx, async () => {
      if (this.demo && this.items) {
        this.search.focus();
        return;
      }
      this.items = [];
      let repo;
      try {
        if (!this.demo) repo = await this.repository();
      } catch {
        this.error = "Couldn't find the repository.";
      }
      if (this.demo !== (isDemo() || checking())) throw new Error("Reopen the dialog.");
      this.items = await loadInstructions(repo, warning => { this.error = warning; });
      this.search.focus();
    });
  }

  close(saved = this.editing?.body) {
    if (this.editing && this.text.value() === saved) this.text.set_value("");
    this.open = false;
    this.naming = this.deleting = this.editing = this.error = null;
    this.text.focus();
  }

  change(cx, old, name, body) {
    this.run(cx, async () => {
      this.items = await changeInstruction(this.items, old, name, body, this.demo);
      this.close(body);
    });
  }

  button(t, id, label, action, options) {
    return textButton(t, "instructions-" + id, label, (_e, cx) => {
      this.error = null;
      action(cx);
      cx.notify();
    }, { ...options, disabled: this.busy });
  }

  controls(t) {
    if (this.editing) return h_flex().flex_none().gap(4)
      .child(this.button(t, "update", "Save changes", cx => this.change(cx, this.editing, this.editing.name, this.text.value())))
      .child(this.button(t, "cancel", "Cancel", () => this.close()));
    return this.button(t, "open", this.open ? "Close" : "Saved", cx => this.open ? this.close() : this.show(cx));
  }

  ask(item) {
    this.naming = item ?? true;
    this.name.set_value(item?.name ?? "");
    this.name.focus();
  }

  render(t) {
    const panel = v_flex().flex_1().min_h(0).gap(4);
    const note = text => div().text_size(12).text_color(t.muted).child(text);
    if (this.error) panel.child(note(this.error).text_color(t.blocked));
    if (this.editing) return panel.child(note("Editing " + this.editing.name).truncate());
    if (this.naming) {
      const old = this.naming === true ? null : this.naming;
      return panel.child(h_flex().gap(6)
        .child(field(t, "instructions-name", Input.new(this.name)))
        .child(this.button(t, "save", "Save", cx => this.change(cx, old, this.name.value().trim(), old?.body ?? this.text.value()))));
    }
    if (this.deleting) return panel.child(h_flex().gap(6).items_center()
      .child(note("Delete " + this.deleting.name + "?").flex_1().truncate())
      .child(this.button(t, "confirm", "Delete", cx => this.change(cx, this.deleting, null))));
    panel.child(h_flex().flex_none().child(field(t, "instructions-search", Input.new(this.search))));
    if (this.busy) return panel.child(note("Loading…"));
    const rows = v_flex().id("instructions-list").flex_1().min_h(0).overflow_y_scrollbar();
    const shown = matches(this.items, this.search.value());
    if (!shown.length) rows.child(note("No matches."));
    shown.forEach((item, i) => {
      const row = h_flex().flex_none().items_center();
      const action = (id, label, fn) => this.button(t, id + "-" + i, label, fn, { quiet: true }).h(26).px(6);
      row.child(action("insert", item.name, () => {
        this.text.set_value(appendInstruction(this.text.value(), item.body));
        this.close();
      }).flex_1().min_w(0).text_color(t.foreground).tooltip(item.name + "\n" + item.body));
      if (item.repo) row.child(note(item.repo).text_size(11).text_color(t.dim).flex_none().max_w(90).truncate().tooltip("From this repository").px(6));
      else if (this.managing) row.child(action("rename", "Rename", () => this.ask(item)))
        .child(action("edit", "Edit", () => {
          if (this.text.value()) this.error = "Clear the text box before editing.";
          else {
            this.editing = item;
            this.text.set_value(item.body);
            this.text.focus();
          }
        }))
        .child(action("delete", "Delete", () => { this.deleting = item; }));
      rows.child(row);
    });
    return panel.child(rows).child(h_flex().flex_none().justify_between()
      .child(this.button(t, "new", "Save what's typed…", () => this.ask(), { quiet: true }))
      .child(this.button(t, "manage", this.managing ? "Done" : "Manage", () => { this.managing = !this.managing; }, { quiet: true })));
  }
}
