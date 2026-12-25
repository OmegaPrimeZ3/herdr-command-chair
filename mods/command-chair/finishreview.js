// The last look before a review is sent: every comment, a summary and the
// verdict. Nothing is sent from anywhere else.

import { div } from "gpui-kit";
import { Textarea, TextareaState, h_flex, v_flex } from "gpui-base";
import { setShared, shared } from "herdr";
import { MONO, choiceRow, field, textButton } from "./kit.js";
import { VERDICTS, finishProblem, forgeKey, reviewOf } from "./prreviewmodel.js";
import { keepSending, phaseOf, sendingFor } from "./prsending.js";

const SUMMARIES = "command-chair.prsummaries"; // By pull request, so closing the dialog loses nothing.
const MAX_SUMMARIES = 20;

export class FinishReview {
  /** `dialog` is the PrDiffRole it's drawn in. */
  constructor(dialog) {
    this.dialog = dialog;
    Object.assign(this, { verdict: null, sent: false, said: null, following: null, looking: false, lookProblem: null, seen: null });
    this.summary = TextareaState.new({ placeholder: "Summary", rows: 5 });
    this.summary.set_value(shared(SUMMARIES)?.[this.key()] ?? "");
    this.summary.on("change", (_e, cx) => cx.notify());
  }

  key() {
    const { repo, what } = this.dialog.asked;
    return JSON.stringify([forgeKey(repo), what.pr.number]);
  }

  /** Not on each key press: it redraws every pane. */
  keep(text = this.summary.value()) {
    const others = Object.entries(shared(SUMMARIES) ?? {}).filter(([key]) => key !== this.key());
    if (!text && others.length === Object.keys(shared(SUMMARIES) ?? {}).length) return;
    setShared(SUMMARIES, Object.fromEntries([...others, ...(text ? [[this.key(), text]] : [])].slice(-MAX_SUMMARIES)));
  }

  phase() {
    return phaseOf(sendingFor(this.key()));
  }

  /** Whether one is on its way, or may be: nothing else is sent meanwhile. */
  get busy() {
    return ["sending", "lost"].includes(this.phase());
  }

  send(cx) {
    if (this.busy) return;
    const { asked, forge, notes } = this.dialog;
    const body = this.summary.value();
    const { number, head, base, baseRef } = asked.what.pr;
    const entry = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, at: Date.now(), status: "sending",
      pr: { number, head, base, baseRef }, review: reviewOf(this.verdict, body, notes.shown), body,
      items: notes.shown.map(({ note: { id, comment } }) => ({ note: { id, comment } })),
    };
    const key = this.key();
    Object.assign(this, { said: null, lookProblem: null, following: entry.id });
    this.keep();
    this.summary.blur(); // It isn't drawn while this is under way.
    keepSending(key, entry);
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await forge.sendReview(asked.repo, entry.pr, entry.review);
        this.arrived(key, entry);
      } catch (e) {
        const said = String(e?.message ?? e).slice(0, 600);
        keepSending(key, { ...entry, status: e?.lost ? "lost" : "refused", said });
      }
      this.watch(cx);
      cx.notify();
    });
  }

  /** Drops what was sent. Something typed or saved since stays. */
  arrived(key, entry) {
    this.dialog.notes.drop(entry.items);
    if (shared(SUMMARIES)?.[key] === entry.body) this.keep("");
    keepSending(key, { ...entry, status: "sent" });
  }

  /** Asks the forge whether one with no answer is there, before anything can be sent again. */
  look(cx) {
    const key = this.key();
    const entry = sendingFor(key);
    if (this.looking || phaseOf(entry) !== "lost") return;
    Object.assign(this, { looking: true, lookProblem: null, following: entry.id });
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const there = await this.dialog.forge.findReview(this.dialog.asked.repo, entry.pr, entry.review);
        if (sendingFor(key)?.id === entry.id) {
          if (there) this.arrived(key, entry);
          else keepSending(key, { ...entry, status: "refused", said: "It isn't on the pull request, so it wasn't sent. You can send it again." });
        }
      } catch (e) {
        this.lookProblem = `Couldn't look for it on the pull request. ${String(e?.message ?? e).slice(0, 300)}`;
      }
      this.looking = false;
      this.watch(cx);
      cx.notify();
    });
  }

  /** Call every second or so: takes up what another dialog, or time, has changed. */
  watch(cx) {
    const entry = sendingFor(this.key());
    const phase = phaseOf(entry);
    if (entry && phase !== "sent" && phase !== "refused") this.following = entry.id;
    else if (entry && entry.id === this.following) {
      this.following = null;
      this.sent = phase === "sent";
      this.said = entry.said ?? null;
      if (this.sent && this.summary.value() === entry.body) this.summary.set_value("");
    }
    if (phase === "lost" && !this.lookProblem) this.look(cx);
    if (`${entry?.id} ${phase}` !== this.seen) cx.notify();
    this.seen = `${entry?.id} ${phase}`;
  }

  /** What's said of one on its way, or of how it ended, or null. */
  status() {
    const phase = this.phase();
    if (phase !== "sending" && phase !== "lost") return this.sent ? "Your review was sent." : this.said;
    if (phase === "sending") return "Your review is being sent…";
    return this.lookProblem ?? "The answer was lost. Looking for your review on the pull request…";
  }

  /** The elements under the dialog's header. */
  render(t) {
    const { notes, forge, truncated } = this.dialog;
    const text = (words, color = t.muted) => div().flex_none().text_size(12).whitespace_normal().text_color(color).child(words);
    const footer = (said, color, ...buttons) => h_flex().flex_none().p(12).gap(8).items_center().border_t(1).border_color(t.border)
      .children(this.sent ? [] : [textButton(t, "pr-back", "Back to the diff", (_e, cx) => {
        this.keep();
        this.dialog.show_("diff", cx);
      }, { quiet: true, disabled: this.phase() === "sending" })])
      .child(div().flex_1().min_w(0).max_h(48).overflow_hidden().text_size(11).text_color(color).child(said))
      .children(buttons);
    if (this.sent) {
      return [div().flex_1().p(12).child(text("Sent. Your review is on its page.", t.foreground)),
        footer("", t.muted, textButton(t, "pr-done", "Close", () => this.dialog.dismiss(), { primary: true }))];
    }
    const { busy } = this;
    const stale = notes.shown.filter((s) => s.at === null).length;
    const problem = finishProblem({ verdict: this.verdict, body: this.summary.value(), stale, writing: notes.isDirty() });
    const count = notes.shown.length;
    const body = v_flex().id("pr-finish-form").flex_1().min_h(0).overflow_y_scrollbar().p(12).gap(8)
      .child(text(`This will be public on ${forge.name}, under your name.`, t.foreground))
      .children(truncated ? [text("The diff was too long to show in full. Read the rest on its page.", t.blocked)] : [])
      .child(text(count ? `${count} comment${count === 1 ? "" : "s"} on lines` : "No comments on lines."))
      .children(notes.shown.map((s) => this.comment(t, s)))
      // Locked while it's sent: what's typed then wouldn't be in it.
      .child(busy ? text(this.summary.value(), t.dim) : field(t, "pr-summary", Textarea.new(this.summary), 110))
      .children(VERDICTS.map((v) => choiceRow(t, `pr-verdict-${v.id}`, v.label, v.about, this.verdict === v.id, (_e, cx) => {
        this.verdict = v.id;
        this.said = null;
        cx.notify();
      }, { disabled: busy })));
    const status = this.status();
    const again = this.phase() === "lost" && this.lookProblem
      ? [textButton(t, "pr-look-again", "Look again", (_e, cx) => this.look(cx), { disabled: this.looking })] : [];
    return [body, footer(status ?? this.said ?? problem ?? "", this.lookProblem || this.said ? t.blocked : t.muted, ...again,
      textButton(t, "pr-send", this.phase() === "sending" ? "Sending…" : "Send", (_e, cx) => this.send(cx), { primary: true, disabled: busy || Boolean(problem) }))];
  }

  comment(t, { note, at, line }) {
    const where = `${note.path}:${line ?? note.line}${note.side === "old" ? " (removed line)" : ""}`;
    return v_flex().flex_none().gap(2).pl(8).border_l(2).border_color(at === null ? t.blocked : t.border)
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(11).font_family(MONO).text_color(t.accent).child(where))
        .children(at === null ? [div().flex_none().text_size(11).text_color(t.blocked).child("This line has changed")] : []))
      .child(div().truncate().text_size(11).font_family(MONO).text_color(t.dim).child(note.text.slice(0, 200)))
      .child(div().text_size(12).whitespace_normal().text_color(t.foreground).child(note.comment));
  }
}
