import test from "node:test";
import assert from "node:assert/strict";
import { buildFleet, byUrgency, collide, collisionLabel, countByStatus, diffFleet, elapsed, tripFor, waiting, waitingAfter } from "../mods/command-chair/fleet.js";

const agent = (address, extra = {}) => ({ address, title: address, status: "working", space: "s1", since: 0, ...extra });
const term = (address, extra = {}) => ({ address, parent: null, state: "live", status: "working", ...extra });
const kinds = (events) => events.map((e) => `${e.kind}:${e.body.id}`);

test("helpers are adopted under their lead at any depth, in any order", () => {
  const fleet = buildFleet([agent("t1")], [term("t3", { parent: "t2" }), term("t2", { parent: "t1" }), term("t1")]);
  assert.deepEqual(fleet.map((b) => [b.id, b.root, b.depth, b.space]), [
    ["t1", "t1", 0, "s1"],
    ["t2", "t1", 1, "s1"],
    ["t3", "t1", 2, "s1"],
  ]);
});

test("plain terminals and finished helpers are left out", () => {
  const fleet = buildFleet([agent("t1")], [term("t1"), term("t9"), term("t2", { parent: "t1", state: "finished" })]);
  assert.deepEqual(fleet.map((b) => b.id), ["t1"]);
});

test("an agent launched from a plain shell is a lead", () => {
  const [body] = buildFleet([agent("t2")], [term("t1", { status: null }), term("t2", { parent: "t1" })]);
  assert.equal(body.parent, null);
  assert.equal(body.depth, 0);
});

test("activity comes from the agent's report", () => {
  const [body] = buildFleet([agent("t1")], [term("t1", { report: { msg: "Running tests" } })]);
  assert.equal(body.activity, "Running tests");
});

test("an unfamiliar status is unknown", () => {
  const fleet = buildFleet([agent("t1")], [term("t1"), term("t2", { parent: "t1", status: null })]);
  assert.equal(countByStatus(fleet).unknown, 1);
});

test("an error is seen on agents, helpers and sub-agents", () => {
  // Herdr's agents() says "blocked" for an error; terminals() keeps the word.
  const fleet = buildFleet([agent("t1", { status: "blocked" }), agent("t3", { status: "blocked" })], [
    term("t1", { status: "error", records: { x: { state: "error" } } }),
    term("t2", { parent: "t1", status: "error" }),
    term("t3", { status: "blocked" }),
  ]);
  assert.deepEqual(fleet.map((b) => [b.id, b.status]), [["t1", "error"], ["t2", "error"], ["t1#x", "error"], ["t3", "blocked"]]);
  assert.deepEqual(waiting(fleet).map((b) => b.id), ["t3"], "an error isn't a question");
});

test("an error sorts after who needs an answer, and is counted by itself", () => {
  const fleet = ["unknown", "idle", "working", "done", "error", "blocked"].map((status) => ({ id: status, root: status, depth: 0, space: "s", status }));
  const [{ crew }] = byUrgency([{ id: "s" }], fleet);
  assert.deepEqual(crew.map((b) => b.id), ["blocked", "error", "done", "working", "idle", "unknown"]);
  assert.deepEqual(countByStatus(fleet), { working: 1, blocked: 1, error: 1, done: 1, idle: 1, unknown: 1 });
});

test("hitting an error is an event of its own, once", () => {
  const to = (was, now) => kinds(diffFleet([{ id: "a", status: was }], [{ id: "a", status: now }]));
  for (const was of ["working", "blocked", "idle", "unknown"]) assert.deepEqual(to(was, "error"), ["error:a"], was);
  assert.deepEqual(to("error", "error"), []);
  assert.deepEqual(to("error", "idle"), []);
  assert.deepEqual(to("error", "working"), ["start:a"]);
});

test("diff reports launches, finishes, blocks, starts and departures", () => {
  const before = [
    { id: "a", status: "working" },
    { id: "b", status: "working" },
    { id: "c", status: "idle" },
    { id: "d", status: "idle" },
  ];
  const after = [
    { id: "a", status: "done" },
    { id: "b", status: "blocked" },
    { id: "c", status: "working" },
    { id: "e", status: "working" },
  ];
  assert.deepEqual(kinds(diffFleet(before, after)), ["finish:a", "blocked:b", "start:c", "launch:e", "leave:d"]);
});

test("looking at a finished agent is not an event", () => {
  assert.deepEqual(diffFleet([{ id: "a", status: "done" }], [{ id: "a", status: "idle" }]), []);
});

test("elapsed picks one unit", () => {
  const m = 60000;
  assert.deepEqual([null, 0, 5 * m, 150 * m, 3000 * m].map((ms) => elapsed(ms === null ? null : 0, ms ?? 0)), ["", "now", "5m", "2h", "2d"]);
});

test("light travels out on a launch and back on a finish or an exit", () => {
  const trip = (kind, status, parent = "lead") => tripFor({ kind, body: { id: "h", parent, status } });
  assert.deepEqual(trip("launch", "working"), { from: "lead", to: "h" });
  assert.deepEqual(trip("finish", "done"), { from: "h", to: "lead" });
  assert.deepEqual(trip("error", "error"), { from: "h", to: "lead" });
  assert.equal(trip("leave", "error"), null, "its error already made the trip");
  assert.deepEqual(trip("leave", "unknown"), { from: "h", to: "lead" });
  assert.equal(trip("leave", "done"), null, "its finish already made the trip");
  assert.equal(trip("start", "working"), null);
  assert.equal(trip("launch", "working", null), null);
});

test("agents collide over the same files, or by working in one checkout", () => {
  const at = (id, root, files, more) => ({ id, project: "p", root, files, live: true, ...more });
  const all = [at("a", "/r", ["x.js", "lib/y.js"]), at("b", "/w1", ["lib/y.js"]), at("c", "/w1", ["lib/y.js"]), at("d", "/w2", ["z.js"]), at("e", "/r", ["x.js"], { project: "q" })];
  assert.deepEqual(collide(all), [{ a: "a", b: "b", files: ["lib/y.js"] }, { a: "a", b: "c", files: ["lib/y.js"] }, { a: "b", b: "c", files: null }]);
  assert.deepEqual(collide([at("b", "/w1", []), at("c", "/w1", [], { live: false })]), [], "an idle agent is in nobody's way");
  assert.deepEqual([null, ["lib/y.js"], ["a", "b"]].map((files) => collisionLabel({ files })), ["Same folder", "y.js", "2 files"]);
});

test("sub-agents an agent runs inside itself orbit it, and lead to its terminal", () => {
  const records = { x1: { app: "claude-code", state: "working", title: "Review the diff" }, x2: { state: "blocked", msg: "Asking" } };
  const fleet = buildFleet([agent("t1")], [term("t1", { records }), term("t2", { parent: "t1", records: { y: { state: "odd" } } })]);
  assert.deepEqual(fleet.map((b) => [b.id, b.name, b.status, b.terminal, b.root, b.depth]), [
    ["t1", "t1", "working", "t1", "t1", 0],
    ["t2", "t2", "working", "t2", "t1", 1],
    ["t2#y", "y", "unknown", "t2", "t1", 2],
    ["t1#x1", "Review the diff", "working", "t1", "t1", 1],
    ["t1#x2", "x2", "blocked", "t1", "t1", 1],
  ]);
  const gone = diffFleet(fleet, buildFleet([agent("t1")], [term("t1")]));
  assert.deepEqual(kinds(gone), ["leave:t2", "leave:t2#y", "leave:t1#x1", "leave:t1#x2"]);
  assert.deepEqual(tripFor(gone[2]), { from: "t1#x1", to: "t1" });
});

test("the ones waiting after the shown one come in order of waiting, going round", () => {
  const fleet = [["c", 3], ["a", 1], ["b", 2]].map(([id, since]) => ({ id, since, status: "blocked" }));
  const after = (id) => waitingAfter(fleet, id).map((b) => b.id);
  assert.deepEqual(after("a"), ["b", "c"]);
  assert.deepEqual(after("b"), ["c", "a"]);
  assert.deepEqual(after("c"), ["a", "b"]);
  assert.deepEqual(after("answered"), ["a", "b", "c"], "one that no longer waits: the longest wait first");
});
