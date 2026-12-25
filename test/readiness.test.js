import test from "node:test";
import assert from "node:assert/strict";
import { missing } from "../mods/command-chair/readinessmodel.js";

const ids = (found) => missing(found).map((m) => m.id);

test("nothing is said when all is there, or not yet known", () => {
  assert.deepEqual(missing({ git: true, gh: true, login: true, agent: true }), []);
  assert.deepEqual(missing({}), []);
});

test("each missing tool comes with how to get it", () => {
  const all = missing({ git: false, gh: false, login: false, agent: false });
  assert.deepEqual(all.map((m) => m.id), ["git", "gh", "agent"]);
  assert.ok(all.every((m) => m.text && m.command));
});

test("the login is asked for only once gh is there", () => {
  assert.deepEqual(ids({ git: true, gh: true, login: false, agent: true }), ["login"]);
  assert.equal(missing({ gh: true, login: false })[0].command, "gh auth login");
});
