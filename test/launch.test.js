// Choosing an agent and preparing its first message.
import test from "node:test";
import assert from "node:assert/strict";
import { choices, plan, taskBranch, templateTask } from "../mods/command-chair/launchplan.js";

test("installed agents and searchable templates keep distinct identities and quoted arguments", () => {
  const list = choices([{ key: "a", name: "A", installed: true, run: ["a"] }, { installed: false }],
    [{ name: "a", description: "Read code", command: 'a --model "two words" --flag=ok' }]);
  assert.deepEqual(list.map(c => c.id), ["agent-a", "template-a"]);
  assert.deepEqual(list[1].argv, ["a", "--model", "two words", "--flag=ok"]);
  assert.ok(choices([], [{ name: "bad", command: "a '" }])[0].error);
});

test("instructions are mandatory and the task stays separate", () => {
  const header = "---\nname: a\n---\n";
  for (const file of [null, header, "---\nname: a"]) assert.throws(() => templateTask(file, "go"));
  assert.equal(templateTask(header + "Read only.\n", "go"), "Read only.\n\n## Your task\n\ngo");
});

test("task branches avoid existing names and nested refs", () => {
  assert.equal(taskBranch("Fix café!", ["task/fix-cafe", "task/fix-cafe-2/sub"]), "task/fix-cafe-3");
  assert.equal(taskBranch("修复", []), "task/work");
  assert.equal(taskBranch("Fix the login page so it remembers people", []), "task/fix-the-login-page-so-it-remembers");
  assert.equal(taskBranch("x".repeat(60), []), "task/" + "x".repeat(40));
  const args = { choice: { name: "A" }, repo: { name: "project" }, branch: "main", task: "go" };
  assert.match(plan(args).summary, /new tab/);
  for (const change of [{ demo: true }, { task: " " }, { choice: null }, { repo: null }])
    assert.ok(plan({ ...args, ...change }).reason);
});

test("an unavailable agent blocks a template that runs it", () => {
  const [template] = choices([{ installed: false, run: ["missing"] }], [{ name: "review", command: "missing -r" }]);
  assert.match(template.error, /missing.*installed/);
});
