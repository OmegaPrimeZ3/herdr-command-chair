import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

const at = (file) => new URL(file, import.meta.url).href;
const stubs = JSON.stringify({ herdr: at("./app-stub.js"), "gpui-kit": at("./gpui-stub.js"), "gpui-base": at("./gpui-stub.js") });
register(`data:text/javascript,const stubs = ${encodeURIComponent(stubs)}; export const resolve = (name, at, next) => stubs[name] ? { url: stubs[name], shortCircuit: true } : next(name, at);`);
const { app, setShared, shared } = await import("./app-stub.js");
const { byId, textOf } = await import("./gpui-stub.js");
const { MenuRole } = await import("../mods/command-chair/barmenu.js");
const { RANGE_KEY } = await import("../mods/command-chair/timelinemodel.js");

const cx = { notify() {}, focus_handle: () => ({ focus() {} }) };
const press = (menu, key) => menu.render().pressKey(key, cx);

function open(t, props, state = {}) {
  const opened = [];
  Object.assign(app, { props: { overlay: "o1", ...props }, started: [], closed: [], launch: { openOverlay: (spec) => opened.push(spec) }, ...state });
  t.after(() => Object.assign(app, { props: {}, spaces: [], layout: {}, launch: undefined }));
  const menu = new MenuRole();
  menu.init(cx);
  return { menu, opened };
}

test("Settings and keys: up and down move, Enter closes the menu and opens it", (t) => {
  const where = { tries: ["/x"], on: null };
  const { menu, opened } = open(t, { kind: "app", where });
  assert.match(textOf(menu.render()), /Settings.*Commands and keys/);
  press(menu, "enter");
  assert.deepEqual(app.closed, ["o1"]);
  assert.deepEqual([opened[0].props.role, opened[0].props.where], ["settings", where]);
  press(menu, "down");
  press(menu, "enter");
  assert.equal(opened[1].props.role, "keys");
});

test("Escape closes and does nothing else", (t) => {
  const { menu, opened } = open(t, { kind: "app" });
  press(menu, "escape");
  assert.deepEqual([app.closed, opened, app.started], [["o1"], [], []]);
});

test("the views, the shown one marked", (t) => {
  const { menu } = open(t, { kind: "views" }, { layout: { id: "stage", active: "board" } });
  assert.equal(textOf(byId(menu.render(), "command-chair-menu-board")), "Board Shown");
  byId(menu.render(), "command-chair-menu-wall").press(cx);
  assert.deepEqual(app.started, [["layout.select", { stack: "stage", child: "wall" }]]);
});

test("the other tabs, and one that has gone does nothing", (t) => {
  const tabs = [{ id: "a", name: "logs", status: "error" }, { id: "b", name: "docs" }];
  const { menu } = open(t, { kind: "tabs", ids: ["a", "b"] }, { spaces: [{ id: "s", tabs }] });
  assert.match(textOf(menu.render()), /logs.*docs/);
  const row = byId(menu.render(), "command-chair-menu-b");
  app.spaces = [{ id: "s", tabs: [tabs[0]] }];
  row.press(cx);
  assert.deepEqual(app.started, []);
  byId(menu.render(), "command-chair-menu-a").press(cx);
  assert.deepEqual(app.started, [["tab.select", { id: "a" }]]);
});

test("a press from another pane still acts on what the menu was opened with", (t) => {
  const where = { tries: ["/x"], on: null };
  const { menu, opened } = open(t, { kind: "app", where });
  const settings = byId(menu.render(), "command-chair-menu-settings");
  app.props = { role: "bar" }; // What props() says while another pane presses.
  settings.press(cx);
  assert.deepEqual(app.closed, ["o1"]);
  assert.deepEqual([opened[0].props.role, opened[0].props.where], ["settings", where]);
});

test("the highlight stays on its row, and Enter does nothing once that has gone", (t) => {
  const tabs = ["a", "b", "c"].map((id) => ({ id, name: id }));
  const { menu } = open(t, { kind: "tabs", ids: ["a", "b", "c"] }, { spaces: [{ id: "s", tabs }] });
  press(menu, "down");
  app.spaces = [{ id: "s", tabs: [tabs[0], tabs[2]] }];
  press(menu, "enter");
  assert.deepEqual([app.started, app.closed], [[], []]);
  press(menu, "down");
  press(menu, "enter");
  assert.deepEqual(app.started, [["tab.select", { id: "a" }]]);
});

test("the timeline's ranges, the shown one marked", (t) => {
  t.after(() => setShared(RANGE_KEY, null));
  const { menu } = open(t, { kind: "ranges" });
  assert.equal(textOf(byId(menu.render(), "command-chair-menu-1h")), "1 h Shown");
  byId(menu.render(), "command-chair-menu-24h").press(cx);
  assert.equal(shared(RANGE_KEY), "24h");
});
