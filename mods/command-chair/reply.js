// The bar over a waiting agent's live terminal: who is asking, and who is next.
// The terminal under it is the real one, so the answer goes straight to the agent.
// It closes once the agent has its answer. If others wait, it first offers the next
// for a few seconds, holding the keyboard so that typing then reaches no agent.

import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { closeOverlay, props, theme } from "herdr";
import { waitingAfter } from "./fleet.js";
import { MONO, STATUS_LABEL, iconButton, stateMark, statusColor, textButton } from "./kit.js";
import { currentFleet, openBody, openReply } from "./state.js";

const WATCH_MS = 100;
// Long enough for an agent with several questions to ask the next one.
const SETTLE_MS = 500;
const OFFER_MS = 4000;

export class ReplyRole {
  init(cx) {
    this.answeredAt = null;
    this.offeredAt = null; // When "Answered" was first shown.
    this.holding = false; // Whether the bar has the keyboard, taken from the terminal.
    this.keys = cx.focus_handle();
    cx.timer.every(WATCH_MS, (cx) => this.watch(cx));
  }

  watch(cx) {
    const { body, overlay } = props();
    const fleet = currentFleet();
    if (this.holding && !this.keys.is_focused()) {
      this.holding = false;
      cx.notify();
    }
    if (fleet.find((b) => b.id === body)?.status === "blocked") {
      if (this.offeredAt) cx.notify();
      this.answeredAt = this.offeredAt = null;
      return;
    }
    this.answeredAt ??= Date.now();
    if (Date.now() - this.answeredAt < SETTLE_MS) return;
    const offerOver = this.offeredAt && Date.now() - this.offeredAt >= OFFER_MS;
    if (offerOver || !waitingAfter(fleet, body).length) return closeOverlay(overlay);
    if (this.offeredAt) return;
    this.offeredAt = Date.now();
    this.holding = true;
    this.keys.focus();
    cx.notify();
  }

  render() {
    const t = theme();
    const { body, overlay } = props();
    const fleet = currentFleet();
    const b = fleet.find((x) => x.id === body);
    const others = waitingAfter(fleet, body);
    const leaveFor = (go) => () => {
      closeOverlay(overlay);
      go();
    };
    const count = `${others.length} more waiting`;
    const words = (color, text) => div().flex_none().text_size(12).text_color(color).child(text);
    const bar = h_flex().size_full().pl(14).pr(8).gap(8).items_center().bg(t.surface).border_b(1).border_color(t.border)
      .children(b ? [
        stateMark(t, b.status),
        ...(b.issue ? [div().flex_none().text_size(12).font_family(MONO).text_color(t.accent).child(b.issue)] : []),
        div().min_w(0).truncate().text_size(13).font_semibold().text_color(t.foreground).child(b.name),
        ...(this.offeredAt ? [] : [words(statusColor(t, b.status), STATUS_LABEL[b.status])]),
      ] : [])
      // The keyboard stays here after a new question, until the terminal is clicked.
      .children(this.holding && b?.status === "blocked" ? [words(t.foreground, "Click the terminal to answer.")] : [])
      .child(div().flex_1())
      .children(others.length ? [
        words(this.offeredAt ? t.foreground : t.muted, this.offeredAt ? `Answered. ${count}.` : count),
        textButton(t, "reply-next", "Next", leaveFor(() => openReply(others[0]))),
      ] : [])
      .children(b ? [textButton(t, "reply-go", "Go to terminal", leaveFor(() => openBody(b)))] : [])
      .child(iconButton("reply-close", "mods/workspace-chrome/x.svg", "Close", false, () => closeOverlay(overlay)));
    // Only once it is to hold the keyboard: a bar that tracks it would take it on a click.
    return this.holding ? bar.track_focus(this.keys) : bar;
  }
}
