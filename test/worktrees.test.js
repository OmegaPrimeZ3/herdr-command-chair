import test from "node:test";
import assert from "node:assert/strict";
import { buildFleet, waiting } from "../mods/command-chair/fleet.js";
import { parseWorktrees } from "../mods/command-chair/gitmodel.js";
import { taskFor } from "../mods/command-chair/handofftext.js";
import { branchFor, issueKeyOf } from "../mods/command-chair/issuebranch.js";

test("a branch gives back the key of the issue it was made for", () => {
  assert.equal(branchFor({ key: "#12", title: "Fix: the Café login (again)!" }), "issue/12/fix-the-cafe-login-again");
  for (const key of ["#12", "PROJ-7", "sc-99"]) {
    for (const title of ["Fix login", "修复", "../../x", "-", "a".repeat(200)]) {
      assert.equal(issueKeyOf(branchFor({ key, title })), key, `${key} ${title}`);
    }
  }
  for (const branch of [null, undefined, "main", "issue/12", "feat/issue/12/x"]) assert.equal(issueKeyOf(branch), null);
});

test("worktrees: skips deleted folders and a bare repository, keeps detached ones", () => {
  const text = "worktree /r\nHEAD a\nbranch refs/heads/main\n\nworktree /w/a b\nHEAD a\nbranch refs/heads/issue/12/x\n\nworktree /d\nHEAD 000\ndetached\nlocked on a drive\n\nworktree /gone\nHEAD a\nbranch refs/heads/y\nprunable gitdir file points to non-existent location\n\n";
  assert.deepEqual(parseWorktrees(text), [
    { path: "/r", branch: "main", head: "a", main: true, locked: false },
    { path: "/w/a b", branch: "issue/12/x", head: "a", main: false, locked: false },
    { path: "/d", branch: null, head: null, main: false, locked: true },
  ]);
  assert.deepEqual(parseWorktrees("worktree /b\nbare\n\nworktree /w\nHEAD a\nbranch refs/heads/main\n").map((w) => [w.path, w.main]), [["/w", false]]);
});

test("an agent's branch says which issue it is on", () => {
  const agents = [{ address: "t1", status: "working" }, { address: "t2", status: "working" }];
  const fleet = buildFleet(agents, [], [{ terminal: "t1", branch: "issue/12/x" }, { terminal: "t2", branch: "main" }]);
  assert.deepEqual(fleet.map((b) => b.issue), ["#12", null]);
});

test("the longest wait is answered first", () => {
  const fleet = [{ id: "a", status: "blocked", since: 9 }, { id: "b", status: "working", since: 1 }, { id: "c", status: "blocked", since: 3 }];
  assert.deepEqual(waiting(fleet).map((b) => b.id), ["c", "a"]);
});

test("a started agent is told its branch", () => {
  assert.equal(
    taskFor("GitHub", { key: "#7" }, { command: "gh issue view 7", branch: "issue/7/x" }),
    "Work on GitHub issue #7. You are in a worktree made for it, on its branch issue/7/x: commit there. Read it first with: gh issue view 7",
  );
});
