import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

const at = (file) => new URL(file, import.meta.url).href;
const stubs = JSON.stringify({ herdr: at("./app-stub.js"), "gpui-kit": at("./gpui-stub.js"), "gpui-base": at("./gpui-stub.js") });
register(`data:text/javascript,const stubs = ${encodeURIComponent(stubs)}; export const resolve = (name, at, next) => stubs[name] ? { url: stubs[name], shortCircuit: true } : next(name, at);`);
const { app } = await import("./app-stub.js");
const { byId, textOf } = await import("./gpui-stub.js");
const { BarRole } = await import("../mods/command-chair/bar.js");

const cx = { notify() {}, stop_propagation() {} };
const agent = (address, status, since = 1) => ({ address, status, since, space: "s1", pane_name: `name ${address}` });

/** A bar drawn over these, `width` wide once measured. */
function bar(t, { statuses = [], tabs = 0, active = 0, width, room, names = [] } = {}) {
  const opened = [];
  Object.assign(app, {
    agents: statuses.map((status, i) => agent(`t${i}`, status, 100 - i)),
    terminals: statuses.map((status, i) => ({ address: `t${i}`, status })),
    spaces: [{ id: "s1", active: true, tabs: Array.from({ length: tabs }, (_, i) => ({ id: `tab${i}`, name: names[i] ?? `Tab ${i}`, active: i === active })) }],
    started: [], launch: { openOverlay: (spec) => opened.push(spec) },
  });
  t.after(() => Object.assign(app, { agents: [], terminals: [], spaces: [], launch: undefined }));
  const role = new BarRole();
  const root = () => role.render();
  if (width) root().resize({ width, height: 44 }, cx);
  if (room) byId(root(), "command-chair-tabs-room").resize({ width: room, height: 28 }, cx);
  return { draw: root, opened };
}

test("the window's buttons are drawn where the system draws none", (t) => {
  t.after(() => { app.window = {}; });
  app.window = { platform: "macos", buttons: false };
  assert.equal(byId(new BarRole().render(), "command-chair-window-close"), undefined);
  app.window = { platform: "windows", buttons: true, maximized: false };
  app.started = [];
  for (const id of ["minimize", "maximize", "close"]) byId(new BarRole().render(), `command-chair-window-${id}`).press({ stop_propagation() {} });
  assert.deepEqual(app.started.map(([command]) => command), ["window.minimize", "window.maximize", "window.close"]);
});

test("the views, expand, settings and help are no longer in the bar", (t) => {
  const { draw } = bar(t);
  for (const id of ["view-map", "view-board", "expand", "settings", "help"]) assert.equal(byId(draw(), `command-chair-${id}`), undefined, id);
  for (const id of ["new", "find", "launch", "git", "issues", "more"]) assert.ok(byId(draw(), `command-chair-${id}`), id);
});

test("only counts above zero show, errors first and apart from done", (t) => {
  const counts = byId(bar(t, { statuses: ["working", "error", "done", "blocked"] }).draw(), "command-chair-counts");
  assert.equal(textOf(counts), "1 error 1 working 1 done");
  assert.equal(byId(bar(t).draw(), "command-chair-counts"), undefined);
});

test("under 1500 the count words go to the hint, and under 900 the counts go", (t) => {
  const statuses = ["working", "error", "done", "done"];
  const counts = byId(bar(t, { statuses, width: 1400 }).draw(), "command-chair-counts");
  assert.equal(textOf(counts), "1 1 2");
  assert.equal(counts.hint, "1 error, 1 working, 2 done");
  assert.equal(byId(bar(t, { statuses, width: 800 }).draw(), "command-chair-counts"), undefined);
});

test("labels and the long alert go when narrow, the alert's hint never", (t) => {
  const wide = bar(t, { statuses: ["blocked", "blocked"] }).draw();
  assert.match(textOf(wide), /Command Chair/);
  assert.match(textOf(byId(wide, "command-chair-alert")), /2 agents need you/);
  assert.equal(byId(wide, "command-chair-alert").hint, "Answer name t1, waiting longest");
  assert.equal(textOf(byId(wide, "command-chair-launch")), "Start an agent");
  assert.equal(byId(wide, "command-chair-launch").hint, "Start an agent on a task");
  assert.equal(textOf(byId(wide, "command-chair-git")), "Git");

  const narrow = bar(t, { statuses: ["blocked"], width: 1100 }).draw();
  assert.doesNotMatch(textOf(narrow), /Command Chair/);
  assert.match(textOf(byId(narrow, "command-chair-alert")), /1 needs you/);
  assert.equal(byId(narrow, "command-chair-alert").hint, "Answer name t0");
  assert.equal(textOf(byId(narrow, "command-chair-launch")), "");
  assert.equal(byId(narrow, "command-chair-launch").hint, "Start an agent");
  assert.equal(textOf(byId(narrow, "command-chair-issues")), "");
});

test("tabs that don't fit go behind more, which lists them", (t) => {
  const { draw, opened } = bar(t, { tabs: 8, active: 6, room: 108 + 3 * 80 });
  const shown = () => [...Array(8).keys()].filter((i) => byId(draw(), `command-chair-tab-tab${i}`));
  assert.deepEqual(shown(), [0, 1, 6]);
  const more = byId(draw(), "command-chair-more-tabs");
  assert.match(textOf(more), /5 more/);
  assert.equal(more.hint, "Show the other tabs");
  more.press(cx);
  assert.equal(opened[0].kind, "popup");
  assert.equal(opened[0].width, 240);
  assert.deepEqual(opened[0].props, { role: "menu", kind: "tabs", ids: ["tab2", "tab3", "tab4", "tab5", "tab7"] });
});

test("every tab shows before the row is measured", (t) => {
  const { draw } = bar(t, { tabs: 30 });
  assert.ok(byId(draw(), "command-chair-tab-tab29"));
  assert.equal(byId(draw(), "command-chair-more-tabs"), undefined);
});

test("more opens a menu with where the person is, for Settings", (t) => {
  const { draw, opened } = bar(t);
  byId(draw(), "command-chair-more").press(cx);
  assert.deepEqual([opened[0].width, opened[0].props.role, opened[0].props.kind], [220, "menu", "app"]);
  assert.ok("where" in opened[0].props);
});

test("New tab and more are never in the part that's clipped", (t) => {
  const { draw } = bar(t, { tabs: 8, room: 90 });
  const row = byId(draw(), "command-chair-tabs");
  const room = byId(draw(), "command-chair-tabs-room");
  for (const id of ["command-chair-new", "command-chair-more-tabs"]) {
    assert.equal(byId(row, id), undefined, id);
    assert.ok(byId(room, id), id);
  }
});

test("the measured bar has a name of its own", (t) => {
  assert.equal(bar(t).draw().name, "command-chair-bar");
});

test("a short name keeps its room up to 76px, a long one at least 76px", (t) => {
  const { draw } = bar(t, { tabs: 3, names: ["api", "tests", "refunds"] });
  const tab = (i) => byId(draw(), `command-chair-tab-tab${i}`);
  assert.deepEqual([0, 1].map((i) => [tab(i).fixed, tab(i).minWidth, tab(i).maxWidth]), [[true, 44, 76], [true, 44, 76]]);
  assert.deepEqual([tab(2).fixed, tab(2).minWidth], [undefined, 76]);
});
