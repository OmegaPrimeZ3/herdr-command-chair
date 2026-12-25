import test from "node:test";
import assert from "node:assert/strict";
import { buildFleet, countByStatus, diffFleet, elapsed, tripFor } from "../mods/mothership/fleet.js";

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
  assert.deepEqual(trip("leave", "unknown"), { from: "h", to: "lead" });
  assert.equal(trip("leave", "done"), null, "its finish already made the trip");
  assert.equal(trip("start", "working"), null);
  assert.equal(trip("launch", "working", null), null);
});
