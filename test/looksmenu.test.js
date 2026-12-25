import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFileSync } from "node:fs";

const at = (file) => new URL(file, import.meta.url).href;
const stubs = JSON.stringify({ herdr: at("./app-stub.js"), "gpui-kit": at("./gpui-stub.js"), "gpui-base": at("./gpui-stub.js") });
register(`data:text/javascript,const stubs = ${encodeURIComponent(stubs)}; export const resolve = (name, at, next) => stubs[name] ? { url: stubs[name], shortCircuit: true } : next(name, at);`);
const { app } = await import("./app-stub.js");
const { byId, textOf } = await import("./gpui-stub.js");
const { LooksRole, restoreLook } = await import("../mods/command-chair/looksmenu.js");
const { LOOKS, restyled } = await import("../mods/command-chair/looks.js");

const layout = JSON.parse(readFileSync(new URL("../layouts/command-chair.json", import.meta.url), "utf8"));
const cx = { notify() {} };
const open = (tree) => {
  Object.assign(app, { layout: tree, started: [], notices: [], props: { overlay: "o1" } });
  const role = new LooksRole();
  role.init(cx);
  return role;
};

test("all four looks are offered, and the shown one says so", () => {
  const drawn = open(layout).render(cx);
  for (const look of LOOKS) assert.ok(byId(drawn, `look-${look.id}`), look.id);
  assert.match(textOf(byId(drawn, "look-deep")), /Shown now/);
  assert.doesNotMatch(textOf(byId(drawn, "look-ember")), /Shown now/);
});

test("choosing one puts it on this layout at once, and on nothing else", () => {
  byId(open(layout).render(cx), "look-contrast").press(cx);
  assert.deepEqual(app.started, [["layout.set", { layout: restyled(layout, LOOKS[3]) }]]);
});

test("another layout is never restyled, even one with a row named like the map's", () => {
  const others = [
    { id: "root", type: "row", children: [] },
    { id: "root", type: "column", children: [{ id: "strip", type: "row", children: [] }] },
    { id: "root", type: "row", children: [{ id: "a", type: "block", content: { mod: "command-chair", props: { role: "log" } } }] },
    { id: "root", type: "row", children: [{ id: "a", type: "block", content: { mod: "elsewhere", props: { role: "map" } } }] },
  ];
  for (const tree of others) {
    byId(open(tree).render(cx), "look-ember").press(cx);
    assert.deepEqual(app.started, []);
    assert.equal(app.notices.length, 1);
  }
});

test("the chosen look is put back once an update brought the first one", () => {
  byId(open(layout).render(cx), "look-ember").press(cx);
  open(layout);
  restoreLook();
  assert.deepEqual(app.started, [["layout.set", { layout: restyled(layout, LOOKS[1]) }]]);
  open(restyled(layout, LOOKS[1]));
  restoreLook();
  assert.deepEqual(app.started, [], "and left alone while it's there");
  open({ id: "root", type: "row", children: [] });
  restoreLook();
  assert.deepEqual(app.started, []);
});
