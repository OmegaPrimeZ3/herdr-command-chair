// The message box: text for one or more agents, and who got it.

import { div } from "gpui-kit";
import { Textarea, TextareaState, h_flex, v_flex } from "gpui-base";
import { closeOverlay, props, setShared, shared, theme } from "herdr";
import { send } from "./handoff.js";
import { MONO, STATUS_LABEL, checkbox, dot, emptyNote, field, iconButton, statusColor, textButton } from "./kit.js";
import { deliver, listed, missed, summary, whyNot } from "./messaging.js";
import { currentFleet } from "./state.js";

const DRAFT = "command-chair.draft";

export class MessageRole {
  init() {
    const { terminal } = props();
    const opened = currentFleet().find((b) => b.id === terminal);
    this.ticked = new Set(opened && !whyNot(opened) ? [terminal] : []);
    this.results = [];
    this.sendingTo = null; // The ids being sent to.
    this.text = TextareaState.new({ placeholder: "Message", value: shared(DRAFT) ?? "", rows: 4 });
    this.text.on("change", () => setShared(DRAFT, this.text.value()));
    this.text.focus();
  }

  toggle(id, cx) {
    if (!this.ticked.delete(id)) this.ticked.add(id);
    cx.notify();
  }

  send(to, cx) {
    const text = this.text.value();
    this.sendingTo = new Set(to.map((b) => b.id));
    this.results = [];
    cx.notify();
    cx.spawn(async (cx) => {
      this.results = await deliver(to, (id) => send(id, text));
      this.sendingTo = null;
      for (const { body, error } of this.results) if (error === null) this.ticked.delete(body.id);
      // Anything typed since hasn't been sent to anyone.
      if (!missed(this.results).length && this.text.value() === text) {
        setShared(DRAFT, null);
        closeOverlay(props().overlay);
      }
      cx.notify();
    });
  }

  render() {
    const t = theme();
    const fleet = currentFleet();
    const { terminal, overlay } = props();
    const to = fleet.filter((b) => this.ticked.has(b.id));
    const rows = listed(fleet, terminal, this.results);
    const said = this.sendingTo ? "Sending. An agent's unfinished draft can hold this for a minute." : this.results.length ? summary(this.results) : "";
    return v_flex().size_full().bg(t.popover)
      .child(
        h_flex().flex_none().h(40).pl(14).pr(8).gap(8).items_center().border_b(1).border_color(t.border)
          .child(div().flex_1().text_size(13).font_semibold().text_color(t.foreground).child("Message agents"))
          .child(iconButton("message-close", "mods/workspace-chrome/x.svg", "Close", false, () => closeOverlay(overlay))),
      )
      .child(h_flex().flex_none().p(12).child(field(t, "message-text", Textarea.new(this.text), 96)))
      .child(v_flex().id("message-agents").flex_1().min_h(0).overflow_y_scrollbar().px(8)
        .children(rows.length ? rows.map((b) => this.row(t, b, fleet.includes(b))) : [emptyNote("No agents are running.")]))
      .child(
        h_flex().flex_none().p(12).gap(8).items_center().border_t(1).border_color(t.border)
          .child(div().flex_1().min_w(0).text_size(11).text_color(t.muted).child(said))
          .child(textButton(t, "message-send", to.length > 1 ? `Send to ${to.length}` : "Send", (_e, cx) => this.send(to, cx),
            { primary: true, disabled: Boolean(this.sendingTo) || !to.length || !this.text.value().trim() })),
      );
  }

  row(t, b, here) {
    const on = this.ticked.has(b.id);
    const { text, color } = this.note(t, b);
    const label = v_flex().flex_1().min_w(0)
      .child(h_flex().gap(7).items_center()
        .child(dot(statusColor(t, b.status)))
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
    if (result) return result.error === null ? { text: "Got it", color: t.done } : { text: `Didn't get it: ${result.error}`, color: t.blocked };
    const refused = whyNot(b);
    return refused ? { text: refused, color: t.dim } : { text: STATUS_LABEL[b.status], color: statusColor(t, b.status) };
  }
}
