// The log: launches, finishes and calls for help, newest first.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme } from "herdr";
import { MONO, dot, emptyNote, panel } from "./kit.js";
import { currentFleet, logEntries, openBody } from "./state.js";

const KINDS = {
  launch: { color: "accent", text: (e) => (e.parent ? `launched by ${e.parent}` : "came online") },
  start: { color: "working", text: () => "started working" },
  blocked: { color: "blocked", text: () => "needs you" },
  finish: { color: "done", text: (e) => (e.parent ? `finished for ${e.parent}` : "finished") },
  leave: { color: "dim", text: () => "exited" },
};

function clock(at) {
  const d = new Date(at);
  return [d.getHours(), d.getMinutes()].map((n) => String(n).padStart(2, "0")).join(":");
}

export class LogRole {
  render() {
    const t = theme();
    const entries = logEntries();
    const fleet = new Map(currentFleet().map((b) => [b.id, b]));
    return panel("Log", "", entries.length
      ? v_flex().id("mothership-log").flex_1().min_h(0).overflow_y_scrollbar().py(6)
        .children(entries.map((e, i) => this.entry(t, e, i, fleet.get(e.id))))
      : emptyNote("Launches, finishes and calls for help show up here."));
  }

  entry(t, e, index, body) {
    const kind = KINDS[e.kind];
    const row = h_flex()
      .id(`mothership-log-${index}`)
      .flex_none()
      .px(12)
      .py(4)
      .gap(9)
      .items_center()
      .child(div().flex_none().text_size(11).font_family(MONO).text_color(t.dim).child(clock(e.at)))
      .child(dot(t[kind.color]))
      .child(
        v_flex().flex_1().min_w(0)
          .child(div().truncate().text_size(12).text_color(t.foreground).child(e.name))
          .child(div().truncate().text_size(11).text_color(t.muted).child(kind.text(e))),
      );
    return body ? row.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(() => openBody(body)) : row;
  }
}
