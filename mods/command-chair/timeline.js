// The timeline, in place of the map: a row for each agent with what it was doing
// over the last while, helpers under who launched them.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, nextCommand, theme } from "herdr";
import { runAwayFromMap } from "./commands.js";
import { isDemo } from "./demoswitch.js";
import { HEADER_PX, MONO, STATUS_LABEL, emptyNote, notice, programIcon, statusColor, textButton } from "./kit.js";
import { clock } from "./logbook.js";
import { shownView } from "./stage.js";
import { currentFleet, openBody } from "./state.js";
import { openSummary } from "./summary.js";
import { timelineLog } from "./timelinelog.js";
import { duration, rows, sentence, summary, ticks } from "./timelinemodel.js";

const REDRAW_MS = 5000;
const ROW_PX = 26;
const NAME_PX = 150;
const MARK_PX = 40;
// What the person has to see is at full strength.
const CALM_OPACITY = 0.55;
const GAP_OPACITY = 0.25; // Nothing was watching: faint, so it can't pass for work.
const RANGES = [
  { id: "15m", label: "15 min", ms: 15 * 60000 },
  { id: "1h", label: "1 h", ms: 3600000 },
  { id: "4h", label: "4 h", ms: 4 * 3600000 },
  { id: "24h", label: "24 h", ms: 24 * 3600000 },
];

export class TimelineRole {
  init(cx) {
    this.range = RANGES[1];
    this.view = null;
    this.error = null;
    if (checking()) return;
    cx.spawn(async (cx) => {
      for (;;) {
        runAwayFromMap(await nextCommand(), "timeline");
        cx.notify();
      }
    });
    cx.timer.every(REDRAW_MS, (cx) => {
      if (shownView() !== "timeline") return;
      this.view = null;
      cx.notify();
    });
  }

  /** Worked out again only once it's old, so other panes' redraws cost next to nothing. */
  read(now) {
    const demo = isDemo();
    if (!this.view || this.view.demo !== demo || now - this.view.to >= REDRAW_MS) {
      const from = now - this.range.ms;
      const list = rows(timelineLog.history(now), from, now);
      this.view = { demo, from, to: now, rows: list, sentence: sentence(summary(list)) };
    }
    return this.view;
  }

  pick(range, cx) {
    this.range = range;
    this.view = null;
    cx.notify();
  }

  /** The simulation has no terminals to go to. */
  reach(body, cx) {
    this.error = isDemo() ? "The simulation doesn't open terminals." : null;
    openBody(body);
    cx.notify();
  }

  render() {
    const t = theme();
    const view = this.read(Date.now());
    const fleet = new Map(currentFleet().map((b) => [b.id, b]));
    const root = v_flex().id("command-chair-timeline").size_full().overflow_hidden()
      .child(this.header(t))
      .child(div().flex_none().px(12).pb(6).truncate().text_size(12).text_color(t.foreground).child(view.sentence))
      .children(this.error ? [notice(t, this.error)] : []);
    if (!view.rows.length) return root.child(emptyNote(`No agent ran in the last ${this.range.label}. Start one with the + above, or pick a longer time.`));
    const marks = ticks(view.from, view.to).map((at) => ({ at, left: this.percent(view, at) }));
    return root
      .child(this.axis(t, view, marks))
      .child(v_flex().id("command-chair-timeline-rows").flex_1().min_h(0).overflow_y_scrollbar().pb(8)
        .children(view.rows.map((row) => this.row(t, view, row, fleet.get(row.id)))));
  }

  header(t) {
    return h_flex().flex_none().h(HEADER_PX).px(12).gap(4).items_center()
      .child(div().flex_1().min_w(0).truncate().text_size(12).font_semibold().text_color(t.muted).child("Timeline"))
      .children(isDemo() ? [div().flex_none().mr(8).px(8).py(3).rounded(5).bg(t.solid ?? t.accent).text_size(11).font_family(MONO)
        .text_color(t.solid_foreground ?? t.background).child("Simulation")] : [])
      .child(textButton(t, "timeline-summary", "Summary", openSummary))
      .children(RANGES.map((range) => textButton(t, `timeline-range-${range.id}`, range.label,
        (_e, cx) => this.pick(range, cx), { quiet: true, active: range === this.range })));
  }

  percent({ from, to }, at) {
    return ((at - from) / (to - from)) * 100;
  }

  axis(t, view, marks) {
    return h_flex().flex_none().h(18).pr(12)
      .child(div().flex_none().w(NAME_PX))
      .child(div().relative().flex_1().min_w(0).h_full()
        // One at either end would be cut off.
        .children(marks.filter((m) => m.left > 3 && m.left < 90).map((m) =>
          div().absolute().left(`${m.left.toFixed(2)}%`).top(0).ml(-MARK_PX / 2).w(MARK_PX).text_center()
            .text_size(10).font_family(MONO).text_color(t.dim).child(clock(m.at))))
        .child(div().absolute().right(0).top(0).text_size(10).font_family(MONO).text_color(t.accent).child("now")));
  }

  row(t, view, row, body) {
    const name = h_flex().id(`command-chair-timeline-name-${row.id}`).flex_none().w(NAME_PX).h_full()
      .pl(12 + Math.min(row.depth, 3) * 14).pr(8).gap(6).items_center()
      .child(programIcon(row.program, 13, t.dim))
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(body ? t.foreground : t.muted).child(row.name));
    return h_flex().flex_none().h(ROW_PX).pr(12).items_center()
      .child(body
        ? name.cursor_pointer().hover((s) => s.bg(t.hover)).tooltip("Go to this agent").on_click((_e, cx) => this.reach(body, cx))
        : name.tooltip(`${row.name} has exited`))
      .child(div().relative().flex_1().min_w(0).h_full()
        .child(div().absolute().left(0).right(0).top(7).h(12).rounded(3).bg(t.surface))
        .children(row.stretches.map((s, i) => this.stretch(t, view, row, s, i)))
        .child(div().absolute().right(0).top(0).w(1).h_full().bg(t.accent)));
  }

  stretch(t, view, row, s, i) {
    const left = this.percent(view, s.from);
    const gap = s.status === "away";
    const box = div().id(`command-chair-stretch-${row.id}-${i}`).absolute()
      .left(`${left.toFixed(3)}%`).w(`${(this.percent(view, s.to) - left).toFixed(3)}%`).min_w(2).top(7).h(12)
      .bg(statusColor(t, s.status))
      .tooltip(`${STATUS_LABEL[s.status] ?? "Not recorded"}, ${duration(s.length)}, from ${clock(s.start)}`);
    if (gap) return box.opacity(GAP_OPACITY);
    return ["blocked", "error"].includes(s.status) ? box : box.opacity(CALM_OPACITY).hover((el) => el.opacity(1));
  }
}
