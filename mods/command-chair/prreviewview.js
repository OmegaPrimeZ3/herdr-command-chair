// An agent's review inside a pull request's dialog: choosing who reads it, then
// what they found. A finding becomes a comment only when ticked and added.

import { div } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { run } from "herdr";
import { MONO, checkbox, choiceRow, emptyNote, field, notice, textButton } from "./kit.js";
import { menu } from "./launcher.js";
import { startPrReview } from "./prreview.js";
import { findingNote } from "./prreviewmodel.js";
import { reviewFor, tabOf } from "./review.js";
import { suggest } from "./reviewmodel.js";
import { reviewerAt } from "./reviewers.js";
import { goToSpace } from "./state.js";

const DETAIL = 1500;
const cut = (text, at) => (text.length > at ? `${text.slice(0, at)}…` : text);
const message = (e) => String(e?.message ?? e).slice(0, 600);

export class AgentReview {
  /** `dialog` is the PrDiffRole it's drawn in. */
  constructor(dialog) {
    this.dialog = dialog;
    this.lookFor = InputState.new({ placeholder: "What should it look for? (optional)" });
    Object.assign(this, { menu: null, id: null, error: null, starting: false, fresh: false, ticks: new Set(), ticked: null, seen: null });
  }

  get repo() {
    return this.dialog.asked.repo;
  }

  get pr() {
    return this.dialog.asked.what.pr;
  }

  review() {
    return reviewFor(this.repo, this.pr.number);
  }

  open(cx) {
    this.error = null;
    if (!this.review()) this.load(cx);
  }

  load(cx) {
    cx.spawn(async (cx) => {
      try {
        this.menu ??= await menu({ tries: [this.repo.root], on: this.repo.on });
      } catch (e) {
        this.error = message(e);
      }
      cx.notify();
    });
  }

  /** Call every second or so while shown: redraws once the review moves on. */
  watch(cx) {
    const review = this.review();
    const seen = `${review?.id} ${review?.state} ${Boolean(review?.quiet)}`;
    if (seen !== this.seen) cx.notify();
    this.seen = seen;
  }

  start(choice, cx) {
    if (this.starting) return;
    Object.assign(this, { starting: true, error: null });
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const job = await startPrReview({ repo: this.repo, pr: this.pr, choice, look: this.lookFor.value(), space: this.dialog.asked.space });
        this.fresh = false;
        cx.notify();
        const error = job && await job.done;
        if (error) Object.assign(this, { fresh: true, error });
      } catch (e) {
        this.error = message(e);
      }
      this.starting = false;
      cx.notify();
    });
  }

  /** Puts the ticked findings among the dialog's comments. */
  add(findings, cx) {
    const { notes } = this.dialog;
    for (const i of [...this.ticks].sort((a, b) => a - b)) {
      this.error = notes.add(findingNote(findings[i], notes.rows));
      if (this.error) return cx.notify();
      this.ticks.delete(i);
    }
    this.dialog.show_("diff", cx);
  }

  openTerminal(review) {
    const tab = tabOf(review);
    if (!tab) return;
    this.dialog.dismiss();
    goToSpace(tab.space);
    const { agent } = reviewerAt(review.tab);
    if (agent) run("agent.focus", { terminal: agent.address });
    else run("tab.select", { id: tab.id });
  }

  /** The elements under the dialog's header. */
  render(t) {
    const review = this.review();
    const [body, said, ...buttons] = this.fresh || !review ? this.form(t, review) : this.result(t, review);
    const back = textButton(t, "pr-back", "Back to the diff", (_e, cx) => this.dialog.show_("diff", cx), { quiet: true });
    return [body, h_flex().flex_none().p(12).gap(8).items_center().border_t(1).border_color(t.border)
      .child(back)
      .child(div().flex_1().min_w(0).max_h(48).overflow_hidden().text_size(11).text_color(this.error ? t.blocked : t.muted).child(this.error ?? said))
      .children(buttons)];
  }

  form(t, review) {
    const list = suggest(this.menu?.list ?? [], null).list;
    const choice = list.find((c) => c.id === this.id) ?? list.find((c) => !c.error);
    const body = v_flex().id("pr-agent-form").flex_1().min_h(0).overflow_y_scrollbar().p(12).gap(6)
      .child(div().text_size(13).font_semibold().text_color(t.foreground).child("Who reads it first?"))
      .child(div().flex_none().text_size(11).text_color(t.muted).whitespace_normal()
        .child("It reads the commits in your checkout without checking them out, and posts nothing."))
      .children(list.map((c) => choiceRow(t, `pr-who-${c.id}`, c.name, c.error ?? c.description, c === choice, (_e, cx) => {
        this.id = c.id;
        cx.notify();
      }, { disabled: Boolean(c.error) || this.starting })))
      .children((this.menu?.warnings ?? []).map((w) => div().flex_none().text_size(11).text_color(t.muted).child(w)))
      .child(h_flex().flex_none().child(field(t, "pr-look", Input.new(this.lookFor))));
    const said = this.starting ? "Starting…" : !this.menu ? "Loading…" : this.menu.demo ? "A sample review: nothing is started." : "It starts in a new tab here.";
    return [body, said,
      ...(review ? [textButton(t, "pr-result", "Back to its findings", (_e, cx) => {
        this.fresh = false;
        cx.notify();
      }, { quiet: true })] : []),
      textButton(t, "pr-start", "Start", (_e, cx) => this.start(choice, cx), { primary: true, disabled: this.starting || !choice })];
  }

  result(t, review) {
    if (this.ticked !== review.id) Object.assign(this, { ticked: review.id, ticks: new Set() });
    const findings = review.state === "done" ? review.findings : [];
    // An older commit's line numbers would put comments on the wrong lines.
    const old = review.state === "done" && review.tip !== this.pr.head;
    const rows = old ? null : this.dialog.notes.rows;
    const line = (text, color = t.muted) => div().flex_none().px(14).py(2).text_size(12).whitespace_normal().text_color(color).child(text);
    const open = review.quiet
      ? `${review.name} has stopped without writing findings. Open its terminal to see why.`
      : `Being read by ${review.name}. This fills in when it's done.`;
    const body = v_flex().id("pr-findings").flex_1().min_h(0).overflow_y_scrollbar().py(8).gap(2)
      .children(old ? [line("Old: it has new commits since this review. Review again to add comments.", t.blocked)] : [])
      .children(review.state === "open" ? [emptyNote(open)] : [])
      .children(review.state === "failed" ? [notice(t, review.problem, "blocked")] : [])
      .children(review.summary ? [line(cut(review.summary, 1000), t.foreground)] : [])
      .children(review.state === "done" && !findings.length ? [emptyNote("Nothing found.")] : [])
      .children(findings.map((f, i) => this.finding(t, f, i, rows && findingNote(f, rows), old)));
    const again = textButton(t, "pr-again", "Review again", (_e, cx) => {
      Object.assign(this, { fresh: true, error: null });
      this.load(cx);
    }, { quiet: true });
    const count = this.ticks.size;
    return [body, findings.length ? "Tick those to add as comments. Nothing is sent by it." : "", again,
      ...(tabOf(review) ? [textButton(t, "pr-terminal", "Open its terminal", () => this.openTerminal(review))] : []),
      ...(findings.length ? [textButton(t, "pr-add", `Add ${count} as comment${count === 1 ? "" : "s"}`,
        (_e, cx) => this.add(findings, cx), { primary: true, disabled: !count })] : [])];
  }

  /** `note` is null when its line isn't in the diff, so no comment can go there. */
  finding(t, f, i, note, old) {
    const color = { blocker: t.blocked, "should-fix": t.working, nit: t.dim }[f.severity];
    return h_flex().flex_none().px(10).py(5).gap(6).items_start()
      .child(checkbox(t, `pr-tick-${i}`, "", this.ticks.has(i), (_e, cx) => {
        if (!this.ticks.delete(i)) this.ticks.add(i);
        cx.notify();
      }, { disabled: !note }))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(h_flex().gap(8).items_center()
          .child(div().flex_none().text_size(11).font_semibold().text_color(color).child(f.severity))
          .child(div().min_w(0).whitespace_normal().text_size(11).font_family(MONO).text_color(t.dim).child(`${cut(f.path, 200)}${f.line ? `:${f.line}` : ""}`))
          .children(note || old ? [] : [div().flex_none().text_size(11).text_color(t.dim).child("Not a line of the diff")]))
        .child(div().text_size(12).whitespace_normal().text_color(t.foreground).child(cut(f.title, 200)))
        .children(f.detail ? [div().text_size(12).whitespace_normal().text_color(t.muted).child(cut(f.detail, DETAIL))] : []));
  }
}
