// The card above the log's rows that says what happened while the person was
// away. It also watches for them leaving and coming back.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { setShared, shared, window as win } from "herdr";
import { HERE, canOpen, cut, isOver, linesFor, look } from "./away.js";
import { isDemo } from "./demoswitch.js";
import { countByStatus } from "./fleet.js";
import { MONO, counted, stateMark, textButton } from "./kit.js";
import { currentFleet, logEntries, openBody, openReply } from "./state.js";

const WATCH_MS = 1000;
const AWAY = "command-chair.away"; // Kept, so an app restart in between doesn't lose it.
const TITLE = "While you were away";
const MARK = { blocked: "blocked", error: "error", finish: "done", leave: "idle" };
const COLOR = { blocked: "blocked", error: "blocked", finish: "done", leave: "dim" };

const away = () => shared(AWAY) ?? HERE;
const close = () => setShared(AWAY, { ...away(), open: null });

function openLine({ kind, body }) {
  close();
  if (kind === "blocked") openReply(body);
  else openBody(body);
}

export class AwayCard {
  init(cx) {
    this.couldOpen = false;
    cx.timer.every(WATCH_MS, () => this.watch());
  }

  watch() {
    const w = win();
    if (!w || isDemo()) return;
    const before = away();
    const after = look(before, w.active, Date.now());
    if (after !== before) setShared(AWAY, after);
    const fleet = currentFleet();
    const lines = this.lines(fleet);
    if (after.open && isOver(lines, fleet, this.couldOpen)) close();
    this.couldOpen = Boolean(away().open) && (this.couldOpen || canOpen(lines));
  }

  /** What there is to tell. The simulation's own events aren't the person's. */
  lines(fleet) {
    const { open } = away();
    return open && !isDemo() ? linesFor(logEntries(), open, fleet) : [];
  }

  /** Beside the log's title while the log is folded. */
  badge(t, lines) {
    return lines.length ? counted(t, TITLE, lines.length) : "";
  }

  card(t, lines, fleet) {
    if (!lines.length) return [];
    const { shown, rest } = cut(lines, countByStatus(fleet).working);
    return [v_flex().id("command-chair-away").flex_none().pb(6).bg(t.raised).border_b(1).border_color(t.border)
      .child(h_flex().flex_none().pl(12).pr(4).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(12).font_semibold().text_color(t.foreground).child(TITLE))
        .child(textButton(t, "command-chair-away-dismiss", "Dismiss", close, { quiet: true })))
      .children(shown.map((line) => this.line(t, line)))
      .children(rest ? [div().flex_none().pl(28).pr(12).pt(2).truncate().text_size(11).text_color(t.muted).child(rest)] : [])];
  }

  line(t, line) {
    const row = h_flex().id(`command-chair-away-${line.id}`).flex_none().tooltip(`${line.name}: ${line.text}`).h(22).pl(12).pr(12).gap(9).items_center().text_size(12)
      .child(stateMark(t, MARK[line.kind], { color: t[COLOR[line.kind]] }))
      .children(line.issue ? [div().flex_none().text_size(11).font_family(MONO).text_color(t.accent).child(line.issue)] : [])
      .child(div().flex_1().min_w(0).truncate().text_color(line.body ? t.foreground : t.muted).child(line.name))
      .child(div().flex_none().text_size(11).text_color(["blocked", "error"].includes(line.kind) ? t.blocked : t.muted).child(line.text));
    return line.body ? row.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(() => openLine(line)) : row;
  }
}
