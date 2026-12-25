// The roster: every agent under its space, helpers under their lead, whoever
// needs the person first.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { setAgentOrder, theme } from "herdr";
import { checkMark } from "./checkview.js";
import { isDemo } from "./demoswitch.js";
import { byUrgency, elapsed } from "./fleet.js";
import { agentRun } from "./pipelineview.js";
import { MONO, STATUS_LABEL, art, emptyNote, iconButton, panel, stateMark } from "./kit.js";
import { CLEAR } from "./looks.js";
import { currentFleet, currentSpaces, focusedId, motionOn, openBody, openMessage, openSpace } from "./state.js";
import { EVERY_MS, refreshUsage, usageOf } from "./usage.js";
import { usageMark } from "./usageview.js";

const CLOCK_MS = 30000;

export class RosterRole {
  init(cx) {
    cx.timer.every(CLOCK_MS, (cx) => cx.notify());
    cx.timer.every(EVERY_MS, (cx) => refreshUsage(cx, currentFleet()));
    refreshUsage(cx, currentFleet());
  }

  render() {
    const t = theme();
    const fleet = currentFleet();
    const here = focusedId(fleet);
    const groups = byUrgency(currentSpaces(), fleet);
    // Next and previous agent follow the order shown here.
    if (!isDemo()) setAgentOrder(groups.flatMap((g) => g.crew).filter((b) => b.hasPane).map((b) => b.id));
    return panel("Agents", String(fleet.length),
      v_flex().id("command-chair-roster").flex_1().min_h(0).overflow_y_scrollbar().py(6)
        .children(groups.flatMap(({ space, crew }) => [
          this.heading(t, space),
          ...crew.map((b) => this.row(t, b, b.id === here)),
          ...(crew.length ? [] : [emptyNote("No agents. Press Start an agent above.")]),
        ])));
  }

  heading(t, space) {
    return div()
      .id(`command-chair-space-${space.id}`)
      .flex_none()
      .px(12)
      .pt(8)
      .pb(4)
      .truncate()
      .cursor_pointer()
      .text_size(12)
      .font_semibold()
      .text_color(space.active ? t.accent : t.muted)
      .hover((s) => s.text_color(t.foreground))
      .on_click(() => openSpace(space))
      .child(space.name);
  }

  row(t, b, isHere) {
    return h_flex()
      .id(`command-chair-row-${b.id}`)
      .flex_none()
      .pl(12 + Math.min(b.depth, 3) * 14)
      .pr(6)
      .py(5)
      .gap(9)
      .items_center()
      .cursor_pointer()
      .bg(isHere ? t.selected : CLEAR)
      .hover((s) => s.bg(t.hover))
      .on_click(() => openBody(b))
      .child(stateMark(t, b.status, { size: 8 }))
      .child(
        v_flex().flex_1().min_w(0)
          .child(div().truncate().text_size(13).text_color(t.foreground).child(b.name))
          .child(div().truncate().text_size(11).text_color(["blocked", "error"].includes(b.status) ? t.blocked : t.dim)
            .child(b.activity || STATUS_LABEL[b.status]))
          .children(agentRun(t, b)),
      )
      .children(usageMark(t, b.id, usageOf(b.id)))
      .children(checkMark(t, b, motionOn()))
      .child(div().flex_none().text_size(11).font_family(MONO).text_color(t.dim).child(elapsed(b.since, Date.now())))
      .children(b.inside ? [] : [iconButton(`command-chair-message-${b.id}`, art("message"), "Message this agent", false, (_e, cx) => {
        cx.stop_propagation();
        openMessage(b.id);
      }, 13)]);
  }
}
