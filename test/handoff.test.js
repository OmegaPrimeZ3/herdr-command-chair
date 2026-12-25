import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { conflictTask } from "../mods/mothership/handofftext.js";
import { parsePaths, withSetup } from "../mods/mothership/setupscript.js";

const start = (command, input = "") => {
  const [program, ...args] = withSetup(command, ["printf", "agent:%s|", "a b"]);
  return spawnSync(program, [...args, "the task; $(x)"], { encoding: "utf8", input });
};

test("setup runs first, then the agent with its task untouched", () => {
  const { stdout, status } = start("echo 'ready now' && true");
  assert.equal(status, 0);
  assert.match(stdout, /ready now[\s\S]*agent:a b\|agent:the task; \$\(x\)\|$/);
  assert.doesNotMatch(stdout, /state=blocked/);
});

test("a failed setup asks before the agent starts", () => {
  const refused = start("exit 3");
  assert.match(refused.stdout, /state=blocked[\s\S]*Setup failed/);
  assert.doesNotMatch(refused.stdout, /agent:/);
  assert.match(start("exit 3", "\n").stdout, /Setup failed[\s\S]*agent:a b/);
});

test("paths to copy stay inside the repository", () => {
  assert.deepEqual(parsePaths(" .env, config/local.json,, node_modules/ "), [".env", "config/local.json", "node_modules"]);
  for (const bad of ["/etc/passwd", "~/.ssh", "../x", "a/../../x", ".git/config"]) assert.throws(() => parsePaths(bad), /isn't a file/, bad);
});

test("an agent given conflicts is told not to finish the merge", () => {
  assert.match(conflictTask("Merge x into main", ["a.js", "b c.js"]), /"Merge x into main"[\s\S]*a\.js, b c\.js\.[\s\S]*Don't commit or abort/);
});
