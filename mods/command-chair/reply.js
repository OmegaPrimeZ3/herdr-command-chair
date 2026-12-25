// The bar over a waiting agent's live terminal: who is asking, and who is next.
// The terminal under it is the real one, so the answer goes straight to the agent.
// It closes once the agent has its answer.

import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { closeOverlay, props, theme } from "herdr";
import { waiting } from "./fleet.js";
import { MONO, STATUS_LABEL, dot, iconButton, statusColor, textButton } from "./kit.js";
import { currentFleet, openBody, openReply } from "./state.js";

const WATCH_MS = 100;
// Long enough for an agent with several questions to ask the next one.
const SETTLE_MS = 500;

export class ReplyRole {
  init(cx) {
    this.answeredAt = null;
    cx.timer.every(WATCH_MS, () => this.watch());
  }

  watch() {
    const { terminal, overlay } = props();
    if (currentFleet().find((b) => b.id === terminal)?.status === "blocked") this.answeredAt = null;
    else if (!this.answeredAt) this.answeredAt = Date.now();
    else if (Date.now() - this.answeredAt >= SETTLE_MS) closeOverlay(overlay);
  }

  render() {
    const t = theme();
    const { terminal, overlay } = props();
    const fleet = currentFleet();
    const b = fleet.find((x) => x.id === terminal);
    const others = waiting(fleet).filter((x) => x.id !== terminal);
    const leaveFor = (go) => () => {
      closeOverlay(overlay);
      go();
    };
    return h_flex().size_full().pl(14).pr(8).gap(8).items_center().bg(t.surface).border_b(1).border_color(t.border)
      .children(b ? [
        dot(statusColor(t, b.status)),
        ...(b.issue ? [div().flex_none().text_size(12).font_family(MONO).text_color(t.accent).child(b.issue)] : []),
        div().min_w(0).truncate().text_size(13).font_semibold().text_color(t.foreground).child(b.name),
        div().flex_none().text_size(12).text_color(statusColor(t, b.status)).child(STATUS_LABEL[b.status]),
      ] : [])
      .child(div().flex_1())
      .children(others.length ? [textButton(t, "reply-next", `Next (${others.length} waiting)`, leaveFor(() => openReply(others[0])))] : [])
      .children(b ? [textButton(t, "reply-go", "Go to terminal", leaveFor(() => openBody(b)))] : [])
      .child(iconButton("reply-close", "mods/workspace-chrome/x.svg", "Close", false, () => closeOverlay(overlay)));
  }
}
