// The wall, in place of the map: a tile for each agent with the end of its
// screen as text. Text, since a second live terminal would resize the agent's own.

import { div } from "gpui-kit";
import { ScrollHandle, h_flex, v_flex } from "gpui-base";
import { checking, nextCommand, setShared, settings, shared, theme, window as win } from "herdr";
import { runAwayFromMap } from "./commands.js";
import { demoScreen } from "./demoscreens.js";
import { isDemo } from "./demoswitch.js";
import { elapsed } from "./fleet.js";
import { hidden } from "./layouttree.js";
import { HEADER_PX, MONO, STATUS_LABEL, checkbox, emptyNote, notice, programIcon, stateMark } from "./kit.js";
import { shownView } from "./stage.js";
import { currentFleet, openBody, openReply } from "./state.js";
import { arrange, cleanScreen, counts, grid, inView, isFinished } from "./wallmodel.js";
import { Screens } from "./wallread.js";

const HIDE = "command-chair.wall-hide-finished";
const TICK_MS = 1000;
const CLOCK_MS = 30000;
const TILE_HEADER_PX = 24;
const TEXT_PX = 10.5;
const LINE_PX = 14;
const CHAR_PX = 6.3; // Of a terminal font at TEXT_PX.
const PAD_PX = 8;

const AROUND = ["deck", "center", "strip", "stage"]; // The wall goes with any of these.
/** Whether the wall is really on screen. */
const seen = () => shownView() === "wall" && !AROUND.some(hidden) && win()?.visible !== false;
const wanted = () => seen() && !isDemo() && win()?.active !== false;

export class WallRole {
  init(cx) {
    this.size = null;
    this.error = null;
    this.memory = new Map(); // Where each tile was, so they stay put.
    this.screens = new Screens();
    this.scroll = ScrollHandle.new();
    if (checking()) return;
    cx.spawn(async (cx) => {
      for (;;) {
        runAwayFromMap(await nextCommand(), "wall");
        cx.notify();
      }
    });
    cx.timer.every(TICK_MS, (cx) => this.tick(cx));
    cx.timer.every(CLOCK_MS, (cx) => {
      if (seen()) cx.notify();
    });
  }

  tick(cx) {
    if (!wanted() || !this.size) return;
    cx.spawn((cx) => this.screens.read(this.onScreen(), Date.now, wanted, () => {
      if (seen()) cx.notify();
    }));
  }

  /** The bodies that have a tile, in order. */
  tiles(fleet = currentFleet()) {
    const { bodies, memory } = arrange(fleet, this.memory);
    this.memory = memory;
    return shared(HIDE) ? bodies.filter((b) => !isFinished(b)) : bodies;
  }

  /** Those whose tile is in view: no other screen is read. */
  onScreen() {
    const tiles = this.tiles();
    const g = grid(tiles.length, this.size.w, this.size.h);
    const [from, to] = inView(g, tiles.length, this.scroll.offset().y, this.scroll.viewport_size().height || this.size.h);
    return tiles.slice(from, to);
  }

  open(body, cx) {
    // The simulation has no terminals to go to.
    this.error = isDemo() ? "The simulation doesn't open terminals." : null;
    if (body.status === "blocked") openReply(body);
    else openBody(body);
    cx.notify();
  }

  render() {
    const t = theme();
    const fleet = currentFleet();
    this.screens.keep(fleet);
    const tiles = this.tiles(fleet);
    return v_flex().id("command-chair-wall").size_full().overflow_hidden()
      .child(this.header(t, fleet))
      .children(this.error ? [notice(t, this.error)] : [])
      .child(div().id("command-chair-wall-area").flex_1().min_h(0).mx(PAD_PX).mb(PAD_PX)
        .on_size_change((size, cx) => {
          const zoom = Number(settings()?.zoom) || 1;
          this.size = { w: size.width / zoom, h: size.height / zoom };
          cx.notify();
        })
        .children(this.size ? [this.body(t, fleet, tiles)] : []));
  }

  header(t, fleet) {
    const hide = Boolean(shared(HIDE));
    return h_flex().flex_none().h(HEADER_PX).px(12).gap(12).items_center()
      .child(div().flex_none().text_size(12).font_semibold().text_color(t.muted).child("Wall"))
      .child(h_flex().flex_1().min_w(0).overflow_hidden().gap(12).items_center()
        .children(counts(fleet).map(({ status, label }) =>
          h_flex().flex_none().gap(6).items_center().text_size(12).text_color(t.muted).child(stateMark(t, status)).child(label))))
      .children(isDemo() ? [div().flex_none().px(8).py(3).rounded(5).bg(t.solid ?? t.accent).text_size(11).font_family(MONO)
        .text_color(t.solid_foreground ?? t.background).child("Simulation")] : [])
      .child(checkbox(t, "wall-hide-finished", "Hide finished", hide, () => setShared(HIDE, !hide)));
  }

  body(t, fleet, tiles) {
    if (!fleet.length) return emptyNote("No agent is running. Start one with the + above.");
    if (!tiles.length) return emptyNote("Every agent has finished or is idle. Untick Hide finished to see them.");
    const g = grid(tiles.length, this.size.w, this.size.h);
    const names = new Map(fleet.map((b) => [b.id, b.name]));
    const now = Date.now();
    const rows = Array.from({ length: g.rows }, (_, row) => tiles.slice(row * g.columns, (row + 1) * g.columns));
    return v_flex().id("command-chair-wall-tiles").size_full().gap(g.gap).overflow_y_scrollbar().track_scroll(this.scroll)
      .children(rows.map((row) => h_flex().flex_none().gap(g.gap).children(row.map((b) => this.tile(t, b, g, names, now)))));
  }

  tile(t, b, g, names, now) {
    const asking = b.status === "blocked";
    return v_flex().id(`wall-tile-${b.id}`).flex_none().w(g.width).h(g.height).overflow_hidden().rounded(8)
      .border(1).border_color(asking ? t.blocked : t.border).bg(t.background).cursor_pointer()
      .hover((s) => s.border_color(asking ? t.blocked : t.accent))
      .on_click((_e, cx) => this.open(b, cx))
      .child(h_flex().flex_none().h(TILE_HEADER_PX).px(PAD_PX).gap(6).items_center().bg(t.surface)
        .child(programIcon(b.program, 12, t.dim))
        .child(div().max_w(g.width * 0.45).truncate().text_size(12).font_semibold().text_color(t.foreground).child(b.name))
        .child(stateMark(t, b.status))
        .child(div().flex_none().text_size(10).font_family(MONO).text_color(t.dim).child(elapsed(b.since, now)))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child(b.activity || STATUS_LABEL[b.status] || "")))
      .child(this.screen(t, b, g, names));
  }

  /** The end of its screen, bottom up as a terminal has it. Plain text only. */
  screen(t, b, g, names) {
    const size = {
      lines: Math.floor((g.height - TILE_HEADER_PX - PAD_PX - 2) / LINE_PX),
      columns: Math.floor((g.width - PAD_PX * 2 - 2) / CHAR_PX),
    };
    const lines = cleanScreen(this.textOf(b, names), size);
    return v_flex().flex_1().min_h(0).overflow_hidden().justify_end().px(PAD_PX).pb(4)
      .font_family(settings()?.font_family ?? MONO).text_size(TEXT_PX).text_color(b.status === "blocked" ? t.foreground : t.dim)
      .children(lines.map((line) => div().flex_none().h(LINE_PX).whitespace_nowrap().overflow_hidden().child(line)));
  }

  textOf(b, names) {
    if (isDemo()) return demoScreen(b.id, b.status);
    if (b.inside) return [`Runs inside ${names.get(b.parent) ?? "another agent"}.`, b.activity].join("\n");
    const read = this.screens.of(b.terminal);
    if (!read) return "Reading its screen…";
    if (read.failed) return "Its screen couldn't be read. Click to open it.";
    return read.text.trim() ? read.text : "Nothing on its screen.";
  }
}
