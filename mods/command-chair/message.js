// The message box: text for one or more agents, and who got it.

import { InstructionPicker } from "./instructionpicker.js";
import { div } from "gpui-kit";
import { Textarea, TextareaState, h_flex, v_flex } from "gpui-base";
import { closeOverlay, notify, props, setShared, shared, theme } from "herdr";
import { post } from "./outbox.js";
import { isDemo } from "./demoswitch.js";
import { findRepo } from "./repo.js";
import { send } from "./handoff.js";
import { appendInstruction } from "./instructionsmodel.js";
import { MONO, STATUS_LABEL, checkbox, emptyNote, field, iconButton, stateMark, statusColor, textButton } from "./kit.js";
import { deliver, listed, missed, summary, whyNot } from "./messaging.js";
import { currentFleet } from "./state.js";

const pending = new Set(); // The messages on their way, each { text, to }.
/** The one with this text that `id` is getting. */
const underWay = (text, id) => [...pending].find((batch) => batch.text === text && batch.to.some((b) => b.id === id));
let draftOwner; // Only the latest send can clear the shared draft.
const DRAFT = "command-chair.draft";
const SAVE_MS = 1000; // Saving redraws every pane, so not on each key.

function sendNow(id, text) {
  const body = currentFleet().find(b => b.id === id);
  if (!body) throw new Error("This agent is no longer running.");
  const reason = whyNot(body);
  if (reason) throw new Error(reason);
  return send(id, text);
}

export class MessageRole {
  init(cx) {
    const { terminal, overlay, where, add } = props();
    this.terminal = terminal;
    this.overlay = overlay;
    const opened = currentFleet().find((b) => b.id === terminal);
    this.ticked = new Set(opened && !whyNot(opened) ? [terminal] : []);
    this.results = [];
    this.sendingTo = null; // The ids being sent to.
    this.saved = isDemo() ? "" : shared(DRAFT) ?? "";
    const text = add ? appendInstruction(this.saved, add) : this.saved;
    this.text = TextareaState.new({ placeholder: "Message", value: text, rows: 4 });
    this.picker = new InstructionPicker(this.text, () => where && findRepo(where));
    this.empty = !text.trim();
    this.text.on("change", (_e, cx) => {
      const empty = !this.text.value().trim();
      if (empty === this.empty) return;
      this.empty = empty; // Only the Send button depends on it.
      cx.notify();
    });
    const batch = !this.picker.demo && underWay(text, terminal);
    if (batch) this.follow(batch, cx, true);
    else this.text.focus();
    cx.timer.every(SAVE_MS, () => this.save());
  }

  save() {
    const text = this.text.value();
    if (this.locked || this.picker.demo || isDemo() || text === this.saved) return;
    this.saved = text;
    setShared(DRAFT, text);
  }

  /** Keeps the last characters typed. */
  close() {
    this.closed = true;
    if (this.batch) this.batch.closed = true;
    this.save();
  }

  toggle(id, cx) {
    if (!this.ticked.delete(id)) this.ticked.add(id);
    cx.notify();
  }

  send(chosen, cx) {
    if (this.sendingTo) return;
    this.save();
    const text = this.text.value();
    const demo = this.picker.demo || isDemo();
    // Nobody gets it twice: those it's on its way to are left out.
    const to = demo ? chosen : chosen.filter((b) => !underWay(text, b.id));
    if (!to.length) {
      this.follow(underWay(text, chosen[0].id), cx, true);
      return cx.notify();
    }
    const batch = { text, to };
    if (!demo) {
      pending.add(batch);
      draftOwner = batch;
      if (shared(DRAFT) == null) setShared(DRAFT, text);
    }
    batch.done = deliver(to, id => sendNow(id, text), job => post({
      ...job, demo, key: JSON.stringify([job.to, text]),
    }), results => {
      if (demo) return;
      pending.delete(batch);
      const failed = missed(results);
      // Someone who closed the box can't see who didn't get it. The outbox tells of what isn't known.
      const known = failed.filter((r) => !r.unknown);
      if (batch.closed && known.length) {
        notify({ title: `Couldn't send to ${known.map((r) => r.body.name).join(", ")}`, body: known[0].error, level: "error" });
      }
      if (failed.length) for (const other of pending) if (other.text === text) other.keepDraft = true;
      if (draftOwner !== batch) return;
      // The draft stays while it's still on its way to someone else.
      draftOwner = [...pending].find((other) => other.text === text) ?? null;
      if (draftOwner) return;
      if (!failed.length && !batch.keepDraft && shared(DRAFT) === text) setShared(DRAFT, null);
    });
    this.follow(batch, cx, false);
    cx.notify();
  }

  /** Reopening the same draft follows its delivery instead of offering to send it again. */
  follow(batch, cx, locked) {
    const { text, to } = batch;
    this.batch = batch;
    batch.closed = false;
    this.locked = locked;
    this.sendingTo = new Set(to.map(b => b.id));
    this.ticked = new Set(this.sendingTo);
    this.results = [];
    cx.spawn(async (cx) => {
      const results = await batch.done;
      if (this.closed) return;
      this.batch = null;
      this.locked = false;
      this.results = results;
      this.sendingTo = null;
      for (const { body, error } of this.results) if (error === null) this.ticked.delete(body.id);
      // Anything typed since hasn't been sent to anyone.
      if (!missed(this.results).length && this.text.value() === text) {
        this.saved = "";
        this.text.set_value("");
        closeOverlay(this.overlay);
      }
      cx.notify();
    });
  }

  render() {
    this.empty = !this.text.value().trim();
    const t = theme();
    const fleet = currentFleet();
    const { terminal, overlay } = this;
    const to = fleet.filter((b) => this.ticked.has(b.id));
    const rows = listed(fleet, terminal, this.results);
    const said = this.sendingTo ? "Sending. An agent's unfinished draft can hold this for a minute." : this.results.length ? summary(this.results) : "";
    return v_flex().size_full().bg(t.popover)
      .child(
        h_flex().flex_none().h(40).pl(14).pr(8).gap(8).items_center().border_b(1).border_color(t.border)
          .child(div().flex_1().text_size(13).font_semibold().text_color(t.foreground).child("Message agents"))
          .children(this.locked ? [] : [this.picker.controls(t)])
          .child(iconButton("message-close", "mods/workspace-chrome/x.svg", "Close", false, () => closeOverlay(overlay))),
      )
      .child(h_flex().flex_none().p(12).child(this.locked
        ? div().flex_1().min_w(0).truncate().text_color(t.muted).child(this.batch.text)
        : field(t, "message-text", Textarea.new(this.text), 96)))
      .child(this.picker.open ? this.picker.render(t).px(12) : v_flex().id("message-agents").flex_1().min_h(0).overflow_y_scrollbar().px(8)
        .children(rows.length ? rows.map((b) => this.row(t, b, fleet.includes(b))) : [emptyNote("No agents are running.")]))
      .child(
        h_flex().flex_none().p(12).gap(8).items_center().border_t(1).border_color(t.border)
          .child(div().flex_1().min_w(0).text_size(11).text_color(t.muted).child(said))
          .child(textButton(t, "message-send", to.length > 1 ? `Send to ${to.length}` : "Send", (_e, cx) => this.send(to, cx),
            { primary: true, disabled: this.picker.open || Boolean(this.sendingTo) || !to.length || this.empty })),
      );
  }

  row(t, b, here) {
    const on = this.ticked.has(b.id);
    const { text, color } = this.note(t, b);
    const label = v_flex().flex_1().min_w(0)
      .child(h_flex().gap(7).items_center()
        .child(stateMark(t, b.status))
        .children(b.issue ? [div().flex_none().text_size(12).font_family(MONO).text_color(t.accent).child(b.issue)] : [])
        .child(div().min_w(0).truncate().text_color(t.foreground).child(b.name)))
      .child(div().text_size(11).text_color(color).child(text));
    // One that started asking after it was ticked can still be unticked.
    const disabled = Boolean(this.sendingTo) || !here || (!on && whyNot(b) !== null);
    return checkbox(t, `message-to-${b.id}`, label, on, (_e, cx) => this.toggle(b.id, cx), { disabled }).py(4);
  }

  /** The line under an agent's name: what came of sending to it, else how it is. */
  note(t, b) {
    if (this.sendingTo?.has(b.id)) return { text: "Sending…", color: t.muted };
    const result = this.results.find((r) => r.body.id === b.id);
    if (result?.unknown) return { text: "Delivery unknown", color: t.blocked };
    if (result) return result.error === null ? { text: "Got it", color: t.done } : { text: `Didn't get it: ${result.error}`, color: t.blocked };
    const refused = whyNot(b);
    return refused ? { text: refused, color: t.dim } : { text: STATUS_LABEL[b.status], color: statusColor(t, b.status) };
  }
}
