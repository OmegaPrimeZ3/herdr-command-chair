// The log: launches, finishes and calls for help. One row per agent, the latest
// first, that opens to what it did before.

import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme } from "herdr";
import { AwayCard } from "./awaycard.js";
import { isFolded, toggleFold } from "./folding.js";
import { MONO, emptyNote, panel, stateMark } from "./kit.js";
import { byAgent, clock } from "./logbook.js";
import { currentFleet, logEntries, openBody } from "./state.js";

const KINDS = {
  checkpoint: { color: "blocked", mark: "error", text: (e) => e.message },
  launch: { color: "accent", mark: "working", text: (e) => (e.parent ? `launched by ${e.parent}` : "came online") },
  start: { color: "working", mark: "working", text: () => "started working" },
  blocked: { color: "blocked", mark: "blocked", text: () => "needs you" },
  error: { color: "blocked", mark: "error", text: () => "hit an error" },
  finish: { color: "done", mark: "done", text: (e) => (e.parent ? `finished for ${e.parent}` : "finished") },
  leave: { color: "dim", mark: "idle", text: () => "exited" },
  ready: { color: "done", mark: "done", text: (e) => e.note },
  waiting: { color: "blocked", mark: "blocked", text: (e) => e.note },
  stopped: { color: "blocked", mark: "error", text: (e) => e.note },
};

export class LogRole {
  init(cx) {
    this.opened = new Set();
    this.away = new AwayCard();
    this.away.init(cx);
  }

  render() {
    const t = theme();
    const groups = byAgent(logEntries());
    const bodies = currentFleet();
    const fleet = new Map(bodies.map((b) => [b.id, b]));
    const lines = this.away.lines(bodies);
    const folded = isFolded("log");
    const rows = groups.length
      ? v_flex().id("command-chair-log").flex_1().min_h(0).overflow_y_scrollbar().py(6)
        .children(groups.flatMap((g) => [this.agent(t, g, fleet.get(g.latest.id)), ...(this.opened.has(g.latest.id) ? g.earlier.map((e) => this.earlier(t, e)) : [])]))
      : emptyNote("Launches, finishes and calls for help show up here.");
    return panel("Log", folded ? this.away.badge(t, lines) : "", v_flex().flex_1().min_h(0).children(this.away.card(t, lines, bodies)).child(rows),
      { folded, toggle: () => toggleFold("log") });
  }

  agent(t, { latest: e, earlier }, body) {
    const kind = KINDS[e.kind];
    const row = h_flex().id(`command-chair-log-${e.id}`).flex_none().pl(12).pr(6).py(4).gap(9).items_center()
      .child(this.time(t, e))
      .child(stateMark(t, kind.mark, { color: t[kind.color] }))
      .child(
        v_flex().flex_1().min_w(0)
          .child(div().truncate().text_size(12).text_color(t.foreground).child(e.name))
          .child(div().truncate().text_size(11).text_color(t.muted).child(kind.text(e))),
      )
      .children(earlier.length ? [this.more(t, e.id, earlier.length)] : []);
    return body ? row.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(() => openBody(body)) : row;
  }

  more(t, id, count) {
    const open = this.opened.has(id);
    return h_flex().id(`command-chair-log-more-${id}`).flex_none().h(24).px(5).gap(3).items_center().rounded(5).cursor_pointer()
      .hover((s) => s.bg(t.hover)).tooltip(open ? "Hide what it did before" : "Show what it did before")
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (!this.opened.delete(id)) this.opened.add(id);
        cx.notify();
      })
      .child(div().text_size(11).font_family(MONO).text_color(t.dim).child(String(count)))
      .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).text_color(t.dim));
  }

  earlier(t, e) {
    const kind = KINDS[e.kind];
    return h_flex().flex_none().pl(12).pr(12).py(2).gap(9).items_center()
      .child(this.time(t, e))
      .child(stateMark(t, kind.mark, { color: t[kind.color], size: 5 }))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(kind.text(e)));
  }

  time(t, e) {
    return div().flex_none().text_size(11).font_family(MONO).text_color(t.dim).child(clock(e.at));
  }
}
