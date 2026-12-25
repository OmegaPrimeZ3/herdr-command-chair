// The comments on the diff in one dialog: writing one, the list of them at the
// bottom, and sending them.

import { div } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { setShared, shared } from "herdr";
import { post } from "./outbox.js";
import { parseDiff } from "./difftext.js";
import { diffKey, keepNote, readRows, refusal, spotOf, twins } from "./diffnotes.js";
import { isDemoRoot } from "./demorepo.js";
import { isDemo } from "./demoswitch.js";
import { agentOn, agentsOn } from "./handoff.js";
import { MONO, field, textButton } from "./kit.js";
import { sendNotes } from "./notesend.js";
import { checkoutKey, readDiff, readStatus } from "./repo.js";
import { linesOf } from "./stagehunk.js";

const KEPT = "command-chair.diffnotes";
const TYPING = "command-chair.diffnotes.typing"; // What was in the box when a dialog closed, one per diff.
const MAX_TYPING = 20;
const WHOLE = 1000000; // Lines of context: every line of each file.
const HEIGHT = 150;

export class NotesBar {
  /** `run(cx, action)` does the action and reads the diff again; `jump(row)` scrolls to one. */
  constructor(repo, what, { run, jump }) {
    Object.assign(this, { repo, what, run, jump });
    this.demo = isDemo() || isDemoRoot(repo.main);
    this.draft = null; // The note in the box.
    this.shown = []; // [{ note, at, line }] for this diff. `at` and `line` are null if the line changed.
    this.marks = new Set(); // Rows of the diff with a comment.
    this.said = null;
    this.sending = false;
    this.input = InputState.new({ placeholder: "Comment on this line" });
    this.input.on("submit", (_e, cx) => this.keep(cx));
    this.dirty = false;
    this.input.on("change", (_e, cx) => {
      if (this.isDirty() === this.dirty) return;
      this.dirty = !this.dirty;
      cx.notify(); // Only Send depends on it.
    });
  }

  /** Call with each new read of the diff, as parseDiff()'s files. */
  async read(files) {
    const first = this.rows === undefined;
    const { branch } = await readStatus(this.repo);
    // The diff shown leaves out most of each file, where a line's twin may be.
    const whole = readRows(parseDiff(linesOf(await readDiff(this.repo, this.what, WHOLE))));
    // All at once: notes of one branch beside the name of another would be sent to its agent.
    Object.assign(this, { branch, twins: twins(whole), rows: readRows(files) });
    this.key = { checkout: checkoutKey(this.repo), what: diffKey(this.what, this.branch) };
    this.refresh();
    const typing = first && typed().find((e) => sameDiff(e.key, this.key));
    if (typing) {
      this.open(typing.note);
      this.input.set_value(typing.text);
      this.dirty = this.isDirty();
    }
  }

  /** Finds where the kept notes are in what's on screen. */
  refresh() {
    if (!this.rows) return;
    const mine = (shared(KEPT) ?? []).filter((n) => sameDiff(n, this.key));
    this.shown = mine.map((note) => {
      const at = this.rows.find(note);
      return { note, at, line: at === null ? null : this.rows.at.get(at).line };
    });
    const writing = this.draft ? this.rows.find(this.draft) : null;
    this.marks = new Set([...this.shown.map((s) => s.at), writing].filter((at) => at !== null));
  }

  canNote(at) {
    return Boolean(this.rows?.at.has(at));
  }

  /** A click on row `at` of the diff: its comment, or a new one. */
  pick(at, cx) {
    if (!this.canNote(at)) return;
    const there = this.shown.find((s) => s.at === at);
    this.open({ ...(there?.note ?? { comment: "" }), ...this.here(at) });
    cx.notify();
  }

  edit({ note, at }, cx) {
    this.open({ ...note, ...(at === null ? {} : this.here(at)) });
    cx.notify();
  }

  /** What a note written on row `at` is anchored to. */
  here(at) {
    const place = this.rows.at.get(at);
    return { ...place, twin: this.twins.has(spotOf(place)) };
  }

  isDirty() {
    return this.draft !== null && this.input.value().trim() !== this.draft.comment;
  }

  open(note) {
    // Whatever was typed for another line stays until it's kept or dropped.
    if (this.isDirty()) {
      this.said = "Press Enter to keep this comment, or Escape to drop it, first.";
      return;
    }
    this.said = null;
    this.draft = { ...note, key: this.key };
    this.input.set_value(note.comment);
    this.input.focus();
  }

  keep(cx) {
    const { key, ...note } = this.draft ?? {};
    const comment = this.input.value().trim();
    let elsewhere = null;
    if (key && comment) {
      const id = note.id ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
      const all = shared(KEPT) ?? [];
      const kept = { ...note, ...key, id, comment };
      this.said = refusal(all, kept);
      if (this.said) return cx.notify(); // It stays in the box.
      setShared(KEPT, keepNote(all, kept));
      // Another branch was checked out while it was typed: it isn't in this list.
      if (!sameDiff(key, this.key)) elsewhere = `Kept with ${JSON.parse(key.what).at(-1)}, where you wrote it.`;
    }
    this.cancel(cx);
    this.said = elsewhere;
  }

  cancel(cx) {
    this.forget(this.draft?.key);
    this.draft = null;
    this.dirty = false;
    this.said = null;
    this.input.set_value("");
    this.input.blur(); // Or Escape no longer closes the dialog.
    this.refresh();
    cx.notify();
  }

  remove(id, cx) {
    setShared(KEPT, (shared(KEPT) ?? []).filter((n) => n.id !== id));
    if (this.draft?.id === id) return this.cancel(cx);
    this.refresh();
    cx.notify();
  }

  send(cx) {
    if (this.sending) return;
    const { repo, what, branch, shown: items } = this;
    this.sending = true;
    this.said = null;
    const to = agentsOn(repo, branch).map(a => a.address);
    const done = post({
      owner: this, demo: this.demo, to, key: JSON.stringify(this.key),
      work: () => sendNotes(repo, what, branch, items, to),
      onDone(error) {
        if (error) return;
        // One changed while this was sending hasn't been sent.
        const sent = new Map(items.map((s) => [s.note.id, s.note.comment]));
        setShared(KEPT, (shared(KEPT) ?? []).filter((n) => sent.get(n.id) !== n.comment));
      },
    });
    this.run(cx, async () => {
      const error = await done;
      this.sending = false;
      if (error) throw new Error(error);
      this.said = "Sent.";
    });
    cx.notify();
  }

  /** Drops what was typed and left in the diff `key` is for. */
  forget(key) {
    if (key && typed().some((e) => sameDiff(e.key, key))) setShared(TYPING, typed().filter((e) => !sameDiff(e.key, key)));
  }

  close() {
    this.closed = true;
    if (!this.draft) return;
    const { key, ...note } = this.draft;
    if (!this.isDirty()) return this.forget(key);
    const others = typed().filter((e) => !sameDiff(e.key, key));
    setShared(TYPING, [...others, { key, note, text: this.input.value() }].slice(-MAX_TYPING));
  }

  /** `busy` is the dialog doing something else. Returns the elements to draw, if any. */
  render(t, busy) {
    if (!this.draft && !this.shown.length && !this.said) return [];
    const said = this.said ? [div().flex_none().px(12).py(4).text_size(11).text_color(t.muted).child(this.said)] : [];
    if (!this.draft && !this.shown.length) return [v_flex().flex_none().border_t(1).border_color(t.border).children(said)];
    return [v_flex().flex_none().h(HEIGHT + (this.draft ? 40 : 0) + (this.said ? 24 : 0)).border_t(1).border_color(t.border)
      .child(v_flex().id("diffnotes-list").flex_1().min_h(0).overflow_y_scrollbar().py(4).children(this.shown.map((s) => this.row(t, s))))
      .children(this.draft ? [this.box(t)] : [])
      .children(said)
      .children(this.shown.length ? [this.sendRow(t, busy)] : [])];
  }

  row(t, shownNote) {
    const { note, at, line } = shownNote;
    const button = (name, label, go) => textButton(t, `diffnote-${name}-${note.id}`, label, go, { quiet: true }).h(22).px(6).text_size(11);
    const name = note.path.slice(note.path.lastIndexOf("/") + 1);
    return h_flex().flex_none().pl(12).pr(8).gap(8).items_center()
      .child(div().flex_none().max_w(220).truncate().text_size(11).font_family(MONO).text_color(at === null ? t.dim : t.accent).child(`${name}:${line ?? note.line}`))
      .children(at === null ? [div().flex_none().text_size(11).text_color(t.blocked).child("This line has changed")] : [])
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.foreground).child(note.comment.replaceAll("\n", " ")))
      .children(at === null ? [] : [button("jump", "Jump", () => this.jump(at))])
      .child(button("edit", "Edit", (_e, cx) => this.edit(shownNote, cx)))
      .child(button("remove", "Remove", (_e, cx) => this.remove(note.id, cx)));
  }

  box(t) {
    return h_flex().flex_none().px(12).py(6).gap(8).items_center()
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        cx.stop_propagation(); // Or it closes the dialog.
        this.cancel(cx);
      })
      .child(field(t, "diffnote-text", Input.new(this.input)))
      .child(textButton(t, "diffnote-keep", this.draft.id ? "Save" : "Add", (_e, cx) => this.keep(cx)))
      .child(textButton(t, "diffnote-cancel", "Cancel", (_e, cx) => this.cancel(cx), { quiet: true }));
  }

  sendRow(t, busy) {
    const count = this.shown.length;
    const whom = agentOn(this.repo, this.branch) ? "its agent" : "a new agent";
    const label = this.sending ? "Sending…" : `Send ${count} comment${count === 1 ? "" : "s"} to ${whom}`;
    return h_flex().flex_none().px(8).py(6).justify_end()
      .child(textButton(t, "diffnotes-send", label, (_e, cx) => this.send(cx), { primary: true, disabled: busy || this.isDirty() }));
  }
}

const typed = () => shared(TYPING) ?? [];
const sameDiff = (a, b) => a.checkout === b.checkout && a.what === b.what;
