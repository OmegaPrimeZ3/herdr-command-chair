import test from "node:test";
import assert from "node:assert/strict";
import { pairs, pairKey, warning, parseMerge } from "../mods/command-chair/forecastmodel.js";

test("trunk comes first, then only current branches with common paths", () => {
  const trunk = { name: "main", head: "t" };
  const trees = Array.from({ length: 20 }, (_, i) => ({ branch: "issue/" + i + "/work", head: String(i), progress: "open", current: i < 3 }));
  const files = tree => new Map([[tree.head === "1" ? "else" : "same", "M"]]);
  const plan = pairs(trunk, [...trees, { progress: "new" }, { ...trees[0], progress: "merged" }], files);
  assert.equal(plan.length, 21);
  assert.deepEqual(plan[20], [trees[0], trees[2]]);
  assert.equal(pairKey(...plan[20]), pairKey(...plan[20].slice().reverse()));
  assert.notEqual(pairKey(...plan[20]), pairKey(...plan[0]));
  assert.equal(pairs(trunk, trees.map(t => ({ ...t, current: true })), files).length, 60);
  assert.deepEqual(warning(trees[2], [..."abcdefgh"]), { text: "Conflicts with #2", tip: "Conflicts with #2 as committed\na\nb\nc\nd\ne\nand 3 more" });
});

test("unsupported flags, errors and incomplete output give no prediction", () => {
  for (const code of [129, 128, 1]) assert.equal(parseMerge({ code, stdout: "bad" }), null);
});

test("a file on one side can be a folder on the other", () => {
  const trees = ["src/a", "src/a/b"].map(branch => ({ branch, head: branch, current: true, progress: "open" }));
  assert.equal(pairs({ name: "main", head: "t" }, trees, t => new Map([[t.branch, "A"]])).length, 3);
});
