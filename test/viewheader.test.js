import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

const at = (file) => new URL(file, import.meta.url).href;
const stubs = JSON.stringify({ herdr: at("./app-stub.js"), "gpui-kit": at("./gpui-stub.js"), "gpui-base": at("./gpui-stub.js") });
register(`data:text/javascript,const stubs = ${encodeURIComponent(stubs)}; export const resolve = (name, at, next) => stubs[name] ? { url: stubs[name], shortCircuit: true } : next(name, at);`);
const { app, setShared } = await import("./app-stub.js");
const { byId, textOf } = await import("./gpui-stub.js");
const { viewHeader } = await import("../mods/command-chair/viewheader.js");
const { fitHeight } = await import("../mods/command-chair/chart.js");
const { HEADER_PX } = await import("../mods/command-chair/kit.js");
const { MapRole } = await import("../mods/command-chair/map.js");
const { BoardRole } = await import("../mods/command-chair/board.js");
const { TimelineRole } = await import("../mods/command-chair/timeline.js");

const cx = { notify() {}, stop_propagation() {} };
const shown = (view, mainHidden = false) => ({ id: "root", children: [{ id: "stage", active: view }, { id: "main", hidden: mainHidden }] });

function open(t, view, mainHidden) {
  const opened = [];
  Object.assign(app, { layout: shown(view, mainHidden), started: [], launch: { openOverlay: (spec) => opened.push(spec) } });
  t.after(() => Object.assign(app, { layout: {}, launch: undefined }));
  return opened;
}
const header = (view, width) => viewHeader({}, { view, width, tools: [] });
const labels = (el) => ["map", "board", "timeline", "wall"].map((view) => textOf(byId(el, `command-chair-view-${view}`)));

test("a wide header labels all views, a narrower one the shown view", (t) => {
  open(t, "board");
  assert.deepEqual(labels(header("board", 900)), ["Map", "Board", "Timeline", "Wall"]);
  assert.deepEqual(labels(header("board", 700)), ["", "Board", "", ""]);
  assert.equal(byId(header("board", 700), "command-chair-view-wall").hint, "Wall: every agent's screen");
  byId(header("board", 700), "command-chair-view-wall").press(cx);
  assert.deepEqual(app.started, [["layout.select", { stack: "stage", child: "wall" }]]);
});

test("the narrowest has one button that opens a menu of the views", (t) => {
  const opened = open(t, "board");
  const el = header("board", 400);
  assert.equal(byId(el, "command-chair-view-map"), undefined);
  assert.equal(byId(el, "command-chair-view-menu").hint, "Board. Press to show another view");
  byId(el, "command-chair-view-menu").press(cx);
  assert.deepEqual([opened[0].kind, opened[0].width, opened[0].props], ["popup", 180, { role: "menu", kind: "views" }]);
});

test("expanded, the last button names the way back", (t) => {
  open(t, "map");
  assert.equal(byId(header("map", 900), "command-chair-expand").hint, "Fill the window with this view");
  assert.equal(textOf(byId(header("map", 900), "command-chair-expand")), "");
  app.layout = shown("map", true);
  assert.equal(textOf(byId(header("map", 900), "command-chair-expand")), "Show terminals");
  assert.equal(textOf(byId(header("map", 400), "command-chair-expand")), "");
  byId(header("map", 900), "command-chair-expand").press(cx);
  assert.equal(app.started[0][0], "layout.show");
});

test("the header says when it's the simulation", (t) => {
  open(t, "map");
  assert.doesNotMatch(textOf(header("map", 900)), /Simulation/);
  setShared("command-chair.demo", 0);
  t.after(() => setShared("command-chair.demo", null));
  assert.match(textOf(header("map", 900)), /Simulation/);
  assert.match(textOf(header("map", 300)), /\bSim\b/);
});

test("a narrow timeline has one button for its ranges", (t) => {
  const opened = open(t, "timeline");
  const role = new TimelineRole();
  app.checking = true;
  t.after(() => { app.checking = false; });
  role.init(cx);
  assert.ok(byId(role.render(), "timeline-range-24h"));
  role.width = 320;
  assert.equal(byId(role.render(), "timeline-range-24h"), undefined);
  assert.ok(byId(role.render(), "timeline-summary"));
  const range = byId(role.render(), "command-chair-timeline-range");
  assert.match(textOf(range), /1 h/);
  range.press(cx);
  assert.deepEqual([opened[0].width, opened[0].props], [180, { role: "menu", kind: "ranges" }]);
});

test("a narrow board puts its filters under the header, what needs you first", (t) => {
  open(t, "board");
  app.checking = true;
  t.after(() => { app.checking = false; });
  const board = new BoardRole();
  board.init(cx);
  board.repo = { name: "a" };
  board.finder.repo = board.repo;
  for (const width of [320, 700]) {
    board.width = width;
    const el = board.header({}, { active: false, hidden: 2 });
    const head = byId(el, "command-chair-view-header");
    assert.equal(Boolean(byId(head, "board-find")), width === 700);
    assert.ok(byId(el, "board-find") && byId(el, "board-active"));
    assert.match(textOf(byId(el, "board-show-needs")), /2 (more )?need you/);
    const order = [];
    const walk = (node) => [node].flat().forEach((n) => { if (n?.name) order.push(n.name); if (n?.kids) walk(n.kids); });
    walk(el);
    assert.ok(order.indexOf("board-show-needs") < order.indexOf("board-find"));
  }
});

test("the map has the header above it, and the board has it with no repository", (t) => {
  open(t, "map");
  const map = new MapRole();
  Object.assign(map, { size: null });
  assert.ok(byId(map.render(), "command-chair-view-map"));
  app.checking = true;
  t.after(() => { app.checking = false; });
  const board = new BoardRole();
  board.init(cx);
  assert.ok(byId(board.render(), "command-chair-view-map"), "looking");
  board.repo = null;
  assert.ok(byId(board.render(), "command-chair-view-map"), "none");
});

test("fitting the map leaves room for its header", (t) => {
  open(t, "map");
  const map = new MapRole();
  map.size = { w: 1000, h: 400 };
  map.command("fit");
  assert.deepEqual(app.started.at(-1), ["layout.resize", { id: "strip", px: fitHeight([], [], 1000) + HEADER_PX }]);
});

test("the map is never less than it was, header included", () => {
  const find = (node) => (node.id === "strip" ? node : (node.children ?? []).map(find).find(Boolean));
  assert.equal(find(JSON.parse(readFileSync(new URL("../layouts/command-chair.json", import.meta.url)))).min, 140 + HEADER_PX);
});
