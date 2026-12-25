import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

const at = (file) => new URL(file, import.meta.url).href;
const stubs = JSON.stringify({ herdr: at("./welcome-stub.js"), "gpui-kit": at("./gpui-stub.js"), "gpui-base": at("./gpui-stub.js") });
// state.js, with the launcher only noted. Written here: a file in test/ would be run as a test.
const state = JSON.stringify(`data:text/javascript,${encodeURIComponent(`export * from "${at("../mods/command-chair/state.js")}"; export const launched = []; export const openLaunch = () => { launched.push("launch"); };`)}`);
register(`data:text/javascript,const stubs = ${encodeURIComponent(stubs)}; export const resolve = (name, at, next) => stubs[name] ? { url: stubs[name], shortCircuit: true } : name === "./state.js" ? { url: ${encodeURIComponent(state)}, shortCircuit: true } : next(name, at);`);
const { launched } = await import(JSON.parse(state));
const { app, known, setShared } = await import("./welcome-stub.js");
const { byId, textOf } = await import("./gpui-stub.js");
const { Welcome } = await import("../mods/command-chair/welcome.js");
const { KeysRole } = await import("../mods/command-chair/keyslist.js");

const agent = [{ id: "t1" }];
const context = () => {
  const tasks = [];
  const cx = {
    notify() {},
    spawn(work) { tasks.push(work(cx)); },
    write_to_clipboard(text) { cx.copied = text; },
    async settle() { while (tasks.length) await Promise.all(tasks.splice(0)); },
  };
  return cx;
};
const start = () => {
  setShared("command-chair.welcomed", null);
  setShared("command-chair.demo", null);
  Object.assign(app, { ran: [], active: true, spaces: [] });
  Object.assign(known, { agents: [{ installed: true, run: ["claude"] }], ran: [], asked: [], keys: [] });
  launched.length = 0;
  return new Welcome(() => {});
};

test("it shows only until the first agent, and stays away after it", () => {
  const welcome = start();
  assert.ok(welcome.shows([]));
  assert.ok(!welcome.shows(agent));
  welcome.watch(context(), agent);
  assert.ok(!welcome.shows([]));
});

test("the simulation shows none of it, looks nothing up, and doesn't count as an agent", async () => {
  const welcome = start();
  setShared("command-chair.demo", 0);
  const cx = context();
  welcome.watch(cx, agent);
  welcome.watch(cx, []);
  await cx.settle();
  assert.ok(!welcome.shows([]));
  assert.deepEqual(app.ran, []);
  setShared("command-chair.demo", null);
  assert.ok(welcome.shows([]));
});

test("tools are looked for once, and again when the window comes back", async () => {
  const welcome = start();
  const cx = context();
  const logins = () => app.ran.filter((line) => line === "gh --version").length;
  welcome.watch(cx, []);
  welcome.watch(cx, []);
  await cx.settle();
  welcome.watch(cx, []);
  assert.equal(logins(), 1);
  app.active = false;
  welcome.watch(cx, []);
  app.active = true;
  welcome.watch(cx, []);
  await cx.settle();
  assert.equal(logins(), 2);
});

test("a missing tool is named with a command to copy", async () => {
  const welcome = start(); // The stub's gh always fails.
  known.agents = [{ installed: false, run: ["claude"] }];
  const cx = context();
  welcome.watch(cx, []);
  await cx.settle();
  const drawn = welcome.render({}, 400);
  assert.match(textOf(drawn), /gh need|need gh/);
  assert.match(textOf(drawn), /No coding agent/);
  byId(drawn, "welcome-copy-gh").press(cx);
  assert.equal(cx.copied, "brew install gh");
  assert.ok(!("press" in byId(drawn, "welcome-start")));
});

test("Start an agent opens the launcher and starts nothing itself", async () => {
  const welcome = start();
  const cx = context();
  byId(welcome.render({}, 400), "welcome-start").press(cx);
  await cx.settle();
  assert.deepEqual(launched, ["launch"]);
  assert.deepEqual(known.ran, []);
});

const on = (machine) => [{ id: "s", active: true, machine }];

test("tools are looked for on the active space's machine, again when that changes", async () => {
  const welcome = start();
  const cx = context();
  app.spaces = on("box");
  welcome.watch(cx, []);
  await cx.settle();
  assert.deepEqual([...new Set(known.asked)], ["box"]);
  assert.doesNotMatch(textOf(welcome.render({}, 400)), /brew/); // Not known to be a Mac.
  known.asked = [];
  app.spaces = on(null);
  welcome.watch(cx, []);
  // What was found on the other machine isn't shown for this one.
  assert.doesNotMatch(textOf(welcome.render({}, 400)), /need gh/);
  await cx.settle();
  assert.deepEqual([...new Set(known.asked)], [null]);
});

test("an answer about a machine that's no longer shown is dropped", async () => {
  const welcome = start();
  const cx = context();
  app.spaces = on("box");
  welcome.watch(cx, []);
  app.spaces = on("unreachable");
  welcome.watch(cx, []);
  await cx.settle();
  assert.doesNotMatch(textOf(welcome.render({}, 400)), /need gh/);
});

test("a machine that can't be reached isn't said to lack anything", async () => {
  const welcome = start();
  const cx = context();
  app.spaces = on("unreachable");
  welcome.watch(cx, []);
  await cx.settle();
  assert.doesNotMatch(textOf(welcome.render({}, 400)), /installed|need gh/);
});

test("the list of commands draws, and copies a line without writing anything", () => {
  start();
  const role = new KeysRole();
  const cx = context();
  role.init({ ...cx, timer: { every() {} } });
  app.saved = [];
  byId(role.render(), "keys-copy-command-chair.git").press(cx);
  assert.match(cx.copied, /"cmd-shift-g": "command-chair\.git"/);
  assert.deepEqual(app.saved, []);
});

test("with no key left to suggest, the list says how to bind one by hand", () => {
  start();
  const taken = [..."abcdefghijklmnopqrstuvwxyz"].flatMap((l) => [`ctrl-cmd-${l}`, `cmd-shift-${l}`]);
  known.keys = taken.map((keys) => ({ section: "global", keys, action: "tab.new" }));
  const role = new KeysRole();
  role.init({ ...context(), timer: { every() {} } });
  const drawn = role.render();
  assert.equal(byId(drawn, "keys-copy-command-chair.git"), undefined);
  assert.match(textOf(drawn), /"command-chair\.git"/);
});
