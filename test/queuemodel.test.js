// Queue order, eligibility and accounting.
import test from "node:test";
import assert from "node:assert/strict";
import { append, move, ordinal, occupancy, skipReason } from "../mods/command-chair/queuemodel.js";

test("queue keeps tick order, rejects duplicates and refuses overflow without losing entries", () => {
  const items = Array.from({ length: 51 }, (_, id) => ({ id, key: "#" + id }));
  const first = append([], items.slice(0, 2));
  assert.deepEqual(append(first, items.slice(1, 50)), items.slice(0, 50));
  assert.throws(() => append(first, items), /50/);
  assert.deepEqual(move(first, "#1", -1), [...first].reverse());
  assert.deepEqual(move(first, "#0", 1), [...first].reverse());
  assert.deepEqual(move(first, "#0", -1), first);
  assert.deepEqual(move(first, "#0", 0), [items[1]]);
  assert.deepEqual(move(first, "#99", 0), first);
  assert.deepEqual([1, 2, 3, 11, 12, 13, 21, 32, 43, 50].map(ordinal), ["1st", "2nd", "3rd", "11th", "12th", "13th", "21st", "32nd", "43rd", "50th"]);
});

test("a going run counts once, even during checks or just after its agent starts", () => {
  const agents = [{ key: "#1", status: "working" }, { key: "#2", status: "idle" }];
  const runs = [1, 2, 3, 4].map(n => ({ issue: "#" + n, state: n === 4 ? "ready" : "going" }));
  const { running, taken } = occupancy(agents, new Set(["#1", "#5"]), runs);
  assert.equal(running, 4);
  assert.deepEqual(taken, new Set(["#1", "#2", "#3", "#5"]));
  assert.match(skipReason({ open: false }, taken, false), /closed/);
  assert.match(skipReason({ open: true, key: "#1" }, taken, true), /agent/);
  assert.match(skipReason({ open: true, key: "#4" }, taken, true), /branch/);
  assert.equal(skipReason({ open: true, key: "#4" }, taken, false), null);
});
