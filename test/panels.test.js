import test from "node:test";
import assert from "node:assert/strict";
import { chart, fitHeight } from "../mods/command-chair/chart.js";
import { byUrgency } from "../mods/command-chair/fleet.js";
import { matchingIssues } from "../mods/command-chair/issuesearch.js";
import { addEntries, byAgent } from "../mods/command-chair/logbook.js";

const body = (id, space, status, lead) => ({ id, space, status, root: lead ?? id, depth: lead ? 1 : 0 });

test("the map is a strip for a few agents and grows with helpers and numbers", () => {
  const spaces = [{ id: "s" }, { id: "t" }];
  const lone = [body("a", "s"), body("b", "t")];
  assert.equal(fitHeight([], [], 1000), 160);
  assert.equal(fitHeight(spaces, lone, 1000), 160);
  assert.equal(fitHeight(spaces, [...lone, body("c", "s", "", "a")], 1000), 240);
  const many = Array.from({ length: 24 }, (_, i) => body(`m${i}`, "s"));
  assert.ok(fitHeight(spaces, many, 1000) > 240);
  // At the height it picks, the three lines under an agent stay on the map.
  for (const fleet of [lone, [...lone, body("c", "s", "", "a")]]) {
    const h = fitHeight(spaces, fleet, 1000);
    const { places } = chart(spaces, fleet, 1000, h);
    for (const b of fleet) if (!b.depth) assert.ok(places.get(b.id).y + places.get(b.id).r * 1.5 + 48 <= h, `${b.id} at ${h}`);
  }
});

test("whoever needs the person comes first, with their helpers", () => {
  const fleet = [body("idle", "s", "idle"), body("lead", "s", "working"), body("stuck", "s", "blocked", "lead"), body("done", "t", "done"), body("busy", "u", "working")];
  const groups = byUrgency([{ id: "u" }, { id: "none" }, { id: "t" }, { id: "s" }], fleet);
  assert.deepEqual(groups.map((g) => [g.space.id, g.crew.map((b) => b.id)]), [["s", ["lead", "stuck", "idle"]], ["t", ["done"]], ["u", ["busy"]], ["none", []]]);
});

test("the log has one group per agent, and a busy one doesn't push others out", () => {
  let log = [{ id: "quiet", at: 0 }];
  for (let at = 1; at <= 60; at += 1) log = addEntries(log, [{ id: "busy", at }]);
  const [busy, quiet] = byAgent(log);
  assert.deepEqual([busy.latest.at, busy.earlier.length], [60, 19]);
  assert.deepEqual(quiet, { latest: { id: "quiet", at: 0 }, earlier: [] });
});

test("typing narrows issues by every word, in any field", () => {
  const issues = [{ key: "#12", title: "Fix the Login", labels: ["bug"], people: ["ann"] }, { key: "#120", title: "Dark mode", labels: [], people: [] }];
  const keys = (typed) => matchingIssues(issues, typed).map((i) => i.key);
  assert.deepEqual(keys("login BUG"), ["#12"]);
  assert.deepEqual(keys("#12"), ["#12", "#120"]);
  assert.deepEqual(keys("login dark"), []);
  assert.deepEqual(keys(" "), ["#12", "#120"]);
});
