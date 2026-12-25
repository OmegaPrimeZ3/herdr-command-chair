// The last look before a review is sent: every comment, a summary and the
// verdict. Nothing is sent from anywhere else.

import { div } from "gpui-kit";
import { Textarea, TextareaState, h_flex, v_flex } from "gpui-base";
import { setShared, shared } from "herdr";
import { isDemo } from "./demoswitch.js";
import { MONO, choiceRow, field, textButton } from "./kit.js";
import { VERDICTS, finishProblem, forgeKey, reviewOf, webUrl } from "./prreviewmodel.js";
import { keepSending, phaseOf, sendingFor } from "./prsending.js";
import { plural } from "./words.js";

const SUMMARIES = "command-chair.prsummaries"; // By pull request, so closing the dialog loses nothing.
const MAX_SUMMARIES = 20;
const ELSEWHERE = "A review was sent from another window. Close this and open it again.";

export class FinishReview {
  /** `dialog` is the PrDiffRole it's drawn in. */
  constructor(dialog) {
    this.dialog = dialog;
    this.demo = isDemo(); // Which it was opened in: the pull request is of that one.
    Object.assign(this, { verdict: null, sent: false, said: null, following: null, seen: null });
    this.summary = TextareaState.new({ placeholder: "Summary", rows: 5 });
    this.loaded = shared(SUMMARIES)?.[this.key()] ?? ""; // What was in the box when last read or saved.
    this.summary.set_value(this.loaded);
    this.wrote = false; // Whether this dialog has saved words of its own.
    this.mine = new Set(); // The sends it started.
    this.sentBefore = sendingFor(this.key())?.lastSent;
    // The last one sent that this dialog has taken into account.
    this.applied = phaseOf(sendingFor(this.key())) === "sent" ? sendingFor(this.key()).id : null;
    this.summary.on("change", (_e, cx) => cx.notify());
  }

  key() {
    const { repo, what } = this.dialog.asked;
    return JSON.stringify([forgeKey(repo), what.pr.number]);
  }

  /** Not on each key press: it redraws every pane. */
  keep() {
    this.takeSent(); // Or what has been sent would be saved again.
    const text = this.summary.value();
    // One left as it was mustn't overwrite what another dialog has saved since.
    if (text === this.loaded) return;
    this.loaded = text;
    this.wrote = true;
    this.write(text);
  }

  write(text) {
    const others = Object.entries(shared(SUMMARIES) ?? {}).filter(([key]) => key !== this.key());
    if (!text && others.length === Object.keys(shared(SUMMARIES) ?? {}).length) return;
    setShared(SUMMARIES, Object.fromEntries([...others, ...(text ? [[this.key(), text]] : [])].slice(-MAX_SUMMARIES)));
  }

  phase() {
    return phaseOf(sendingFor(this.key()));
  }

  /** Whether one is on its way, or may have arrived: nothing else is sent meanwhile. */
  get busy() {
    return ["sending", "unknown"].includes(this.phase());
  }

  /** Whether another window has sent this review, or is, since this one opened. */
  elsewhere() {
    const entry = sendingFor(this.key());
    if (!entry) return false;
    const under = this.busy && !this.mine.has(entry.id);
    return under || (entry.lastSent !== this.sentBefore && !this.mine.has(entry.lastSent));
  }

  send(cx) {
    // Looked at on the press, with nothing awaited before it's claimed: what's drawn can be old.
    if (this.elsewhere()) {
      this.said = ELSEWHERE;
      return cx.notify();
    }
    if (isDemo() !== this.demo) {
      this.said = isDemo() ? "The simulation is on, so nothing real is sent. End it first." : "The simulation is over. Close this.";
      return cx.notify();
    }
    if (this.busy) return;
    const { asked, forge, notes } = this.dialog;
    const body = this.summary.value();
    const review = reviewOf(this.verdict, body, notes.shown);
    const entry = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, at: Date.now(), status: "sending", body,
      items: notes.shown.map(({ note: { id, comment } }) => ({ note: { id, comment } })),
    };
    const key = this.key();
    Object.assign(this, { said: null, following: entry.id });
    this.mine.add(entry.id);
    // Words another window has saved since stay. These are in `entry` and in the box.
    if ((shared(SUMMARIES)?.[key] ?? "") === this.loaded) this.keep();
    this.summary.blur(); // It isn't drawn while this is under way.
    keepSending(key, entry);
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await forge.sendReview(asked.repo, asked.what.pr, review);
        this.settle(key, entry, "sent");
      } catch (e) {
        this.settle(key, entry, e?.refused ? "refused" : "unknown", String(e?.message ?? e).slice(0, 600));
      }
      this.watch(cx);
      cx.notify();
    });
  }

  /**
   * Keeps how a send ended. An answer can come late: a newer send is left as it is,
   * and only an arrival changes what has been settled since.
   */
  settle(key, entry, status, said) {
    if (status === "sent") this.drop(key, entry);
    const now = sendingFor(key);
    // Late, after a newer try: that one stays, and this one is remembered as arrived.
    if (now?.id !== entry.id) {
      if (status === "sent") keepSending(key, { ...now, lastSent: entry.id });
      return;
    }
    if (status === "sent" || now.status === "sending" || now.status === "unknown") keepSending(key, { ...entry, status, said });
  }

  /** Drops what was sent. Something typed or saved since stays. */
  drop(key, entry) {
    this.dialog.notes.drop(entry.items);
    if (shared(SUMMARIES)?.[key] === entry.body) this.write("");
  }

  /** The person has looked at the pull request and says what they found. */
  answer(cx, arrived) {
    const key = this.key();
    const entry = sendingFor(key);
    if (phaseOf(entry) !== "unknown") return;
    this.following = entry.id;
    this.settle(key, entry, arrived ? "sent" : "refused", arrived ? undefined : "Check it over, then press Send.");
    this.watch(cx);
    cx.notify();
  }

  /** Empties the box of a review that has been sent, from whichever dialog. */
  takeSent() {
    const entry = sendingFor(this.key());
    if (entry?.status !== "sent" || entry.id === this.applied) return;
    this.applied = entry.id;
    const saved = shared(SUMMARIES)?.[this.key()] ?? "";
    const value = this.summary.value();
    // A box nobody wrote in here follows what's saved. Words of its own stay, and are saved at the next keep().
    if (value === entry.body || (!this.wrote && value === this.loaded)) {
      this.summary.set_value(saved);
      this.wrote = false;
    }
    this.loaded = saved;
    Object.assign(this, { verdict: null, said: "Your review was sent.", sent: !this.summary.value() || this.following === entry.id });
  }

  /** Call every second or so: takes up what another dialog, or time, has changed. */
  watch(cx) {
    const entry = sendingFor(this.key());
    const phase = phaseOf(entry);
    if (this.busy) this.following = entry.id;
    else if (phase === "refused" && entry.id === this.following) {
      Object.assign(this, { following: null, said: entry.said ?? null });
    }
    this.takeSent();
    if (`${entry?.id} ${phase}` !== this.seen) cx.notify();
    this.seen = `${entry?.id} ${phase}`;
  }

  /** What's said of one on its way, or of how it ended, or null. */
  status() {
    const phase = this.phase();
    if (phase === "sending") return "Your review is being sent…";
    if (phase === "unknown") return "It isn't known if this review was sent. Look at the pull request first.";
    return this.said;
  }

  /** The message and the ways out of not knowing. */
  unknown(t) {
    const url = webUrl(this.dialog.asked.what.pr.url);
    const button = (id, label, go) => textButton(t, id, label, go);
    return v_flex().flex_none().gap(8).p(8).rounded(6).bg(t.raised)
      .child(div().text_size(12).whitespace_normal().text_color(t.blocked).child(this.status()))
      .child(h_flex().flex_wrap().gap(8)
        .children(url ? [button("pr-unknown-page", "Open its page", (_e, cx) => cx.open_url(url))] : [])
        .child(button("pr-was-sent", "It was sent", (_e, cx) => this.answer(cx, true)))
        .child(button("pr-was-not", "It wasn't, send again", (_e, cx) => this.answer(cx, false))));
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
      .children(this.phase() === "unknown" ? [this.unknown(t)] : [])
      .child(text(`This will be public on ${forge.name}, under your name.`, t.foreground))
      .children(truncated ? [text("The diff was too long to show in full. Read the rest on its page.", t.blocked)] : [])
      .child(text(count ? `${plural(count, "comment")} on lines` : "No comments on lines."))
      .children(notes.shown.map((s) => this.comment(t, s)))
      // Locked while it's sent: what's typed then wouldn't be in it.
      .child(busy ? text(this.summary.value(), t.dim) : field(t, "pr-summary", Textarea.new(this.summary), 110))
      .children(VERDICTS.map((v) => choiceRow(t, `pr-verdict-${v.id}`, v.label, v.about, this.verdict === v.id, (_e, cx) => {
        this.verdict = v.id;
        this.said = null;
        cx.notify();
      }, { disabled: busy })));
    const sending = this.phase() === "sending";
    // When it isn't known, that's said at the top, with its buttons.
    const said = this.said === ELSEWHERE ? this.said : busy ? (sending ? this.status() : "") : this.said ?? problem ?? "";
    return [body, footer(said, this.said && !busy ? t.blocked : t.muted,
      textButton(t, "pr-send", sending ? "Sending…" : "Send", (_e, cx) => this.send(cx), { primary: true, disabled: busy || Boolean(problem) }))];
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
