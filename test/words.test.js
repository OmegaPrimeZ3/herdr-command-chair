import assert from "node:assert/strict";
import { test } from "node:test";
import { plural } from "../mods/command-chair/words.js";

test("a number goes with its word, plural unless it is one", () => {
  assert.equal(plural(1, "file"), "1 file");
  assert.equal(plural(0, "file"), "0 files");
  assert.equal(plural(12, "round"), "12 rounds");
});
