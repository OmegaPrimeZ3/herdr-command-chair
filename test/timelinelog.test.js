import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const at = (file) => new URL(file, import.meta.url).href;
const stubs = JSON.stringify({ herdr: at("./app-stub.js") });
register(`data:text/javascript,const stubs = ${encodeURIComponent(stubs)}; export const resolve = (name, at, next) => stubs[name] ? { url: stubs[name], shortCircuit: true } : next(name, at);`);
const { setShared } = await import("./app-stub.js");
const mod = "../mods/command-chair/";
const { TimelineLog } = await import(`${mod}timelinelog.js`);
const { demoFleet } = await import(`${mod}demo.js`);
const { demoHistory } = await import(`${mod}demotimeline.js`);
const { observe, rows, sentence, summary, unpack } = await import(`${mod}timelinemodel.js`);

const body = (id, status) => ({ id, name: id, parent: null, program: null, status });

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "command-chair-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  process.env.HERDR_APP_HOME = dir;
  setShared("command-chair.demo", null);
  const file = join(dir, "data/command-chair/timeline.json");
  const tasks = [];
  const cx = { spawn: (work) => tasks.push(work()) };
  const look = async (log, fleet, now) => {
    log.watch(cx, fleet, now);
    while (tasks.length) await Promise.all(tasks.splice(0));
  };
  return { file, look, kept: () => unpack(readFileSync(file, "utf8")) };
}

test("changes are written together, and a look without one only once a minute", async (t) => {
  const { file, look, kept } = setup(t);
  const log = new TimelineLog();
  await look(log, [], 100000); // Reads the file first.
  await look(log, [body("a", "working")], 100300);
  assert.equal(kept().spans.length, 1);
  await look(log, [body("a", "blocked")], 102000);
  assert.equal(kept().spans.length, 1, "too soon to write again");
  await look(log, [body("a", "blocked")], 105300);
  assert.equal(kept().spans.length, 2);
  const stamp = statSync(file).mtimeMs;
  await look(log, [body("a", "blocked")], 150000);
  assert.equal(kept().seen, 105300);
  assert.equal(statSync(file).mtimeMs, stamp);
  await look(log, [body("a", "blocked")], 165300);
  assert.equal(kept().seen, 165300);
});

test("after a restart, the time between is a gap", async (t) => {
  const { look } = setup(t);
  const before = new TimelineLog();
  await look(before, [], 100000);
  await look(before, [body("a", "working")], 100300);
  const after = new TimelineLog();
  await look(after, [], 500000);
  await look(after, [body("a", "working")], 500300);
  assert.deepEqual(after.history(500300).map((s) => [s.status, s.from, s.to]),
    [["working", 100300, 100300], ["away", 100300, 500300], ["working", 500300, null]]);
});

test("sleeping is a gap too", async (t) => {
  const { look } = setup(t);
  const log = new TimelineLog();
  await look(log, [], 100000);
  await look(log, [body("a", "working")], 100300);
  await look(log, [body("a", "working")], 900000);
  assert.deepEqual(log.history(900000).map((s) => s.status), ["working", "away", "working"]);
});

test("a file another window wrote is read again before it's written over", async (t) => {
  const { file, look, kept } = setup(t);
  const log = new TimelineLog();
  await look(log, [], 100000);
  await look(log, [body("a", "working")], 100300);
  writeFileSync(file, "other");
  await look(log, [body("a", "done")], 106000);
  await look(log, [body("a", "done")], 112000);
  assert.equal(kept().spans.length, 2);
});

test("the simulation has its own past, and writes nothing", async (t) => {
  const { file, look } = setup(t);
  setShared("command-chair.demo", 0);
  const log = new TimelineLog();
  const now = 10000000;
  await look(log, demoFleet(0, now), now);
  assert.equal(log.spans, null);
  assert.throws(() => statSync(file));
  assert.ok(log.history(now).length > 20);
});

test("the made-up hour ends as the script begins, and has a wait to point out", () => {
  const now = 10000000;
  const past = demoHistory(now);
  assert.equal(observe(past, demoFleet(0, now), now), past, "frame 0 changes nothing");
  const list = rows(past, now - 3600000, now);
  assert.equal(list.length, 10);
  assert.equal(sentence(summary(list)), "Waited for you 14 min in all. Longest: Refund webhooks, 6 min.");
});

const brief = (spans) => spans.map((s) => [s.id, s.status, s.from, s.to]);

test("a second copy's history is kept, not written over", async (t) => {
  const { look, kept } = setup(t);
  const older = new TimelineLog();
  await look(older, [], 100000);
  await look(older, [body("a", "working")], 100300);
  const newer = new TimelineLog(); // As after a reload.
  await look(newer, [], 101000);
  // The older one goes on to see a wait and an agent the newer one never does.
  await look(older, [body("a", "blocked"), body("b", "working")], 106000);
  await look(older, [body("a", "working")], 112000);
  await look(newer, [body("a", "working")], 120000); // Finds the file changed.
  await look(newer, [body("a", "working")], 126000);
  assert.deepEqual(brief(kept().spans), [
    ["a", "working", 100300, 106000],
    ["a", "blocked", 106000, 112000],
    ["b", "working", 106000, 112000],
    ["a", "away", 112000, 120000],
    ["a", "working", 120000, null],
  ]);
});

test("time in the simulation is a gap, however short", async (t) => {
  const { look } = setup(t);
  const log = new TimelineLog();
  await look(log, [], 100000);
  await look(log, [body("a", "working")], 100300);
  setShared("command-chair.demo", 0);
  await look(log, demoFleet(0, 100600), 100600);
  setShared("command-chair.demo", null);
  await look(log, [body("a", "working")], 101000);
  assert.deepEqual(brief(log.history(101000)), [
    ["a", "working", 100300, 100300],
    ["a", "away", 100300, 101000],
    ["a", "working", 101000, null],
  ]);
});
