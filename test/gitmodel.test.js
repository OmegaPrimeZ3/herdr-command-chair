import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LOG_FORMAT, githubSlug, issueTask, parseLog, parseStatus, prState } from "../mods/mothership/gitmodel.js";

test("status and log read what real git prints", () => {
  const dir = mkdtempSync(join(tmpdir(), "mothership-"));
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8" });
  const status = () => parseStatus(git("status", "--porcelain=v2", "--branch", "-z", "--no-renames", "--untracked-files=all"));
  try {
    git("init", "-q", "-b", "trunk");
    writeFileSync(join(dir, "a file.txt"), "one\n");
    assert.deepEqual(status(), {
      branch: "trunk", hasHead: false, upstream: null, ahead: 0, behind: 0,
      staged: [], unstaged: [{ path: "a file.txt", mark: "A", fresh: true }],
    });
    git("add", ".");
    assert.deepEqual(status().staged, [{ path: "a file.txt", mark: "A" }]);
    git("reset", "-q", "--", "."); // Unstaging works before the first commit too.
    assert.deepEqual(status().staged, []);
    git("add", ".");
    git("commit", "-qm", "First: one");
    writeFileSync(join(dir, "a file.txt"), "two\n");
    git("add", ".");
    writeFileSync(join(dir, "a file.txt"), "three\n");
    const both = status();
    assert.equal(both.hasHead, true);
    assert.deepEqual(both.staged, [{ path: "a file.txt", mark: "M" }]);
    assert.deepEqual(both.unstaged, [{ path: "a file.txt", mark: "M" }]);
    const [entry] = parseLog(git("log", `--format=${LOG_FORMAT}`));
    assert.equal(entry.subject, "First: one");
    assert.ok(Math.abs(Date.now() - entry.at) < 60000);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("status reads upstream, conflicts and a detached head", () => {
  const s = parseStatus("# branch.oid abc\0# branch.head (detached)\0# branch.upstream origin/x\0# branch.ab +2 -3\0u UU N... 1 2 3 4 a b c my file\0");
  assert.equal(s.branch, null);
  assert.deepEqual([s.upstream, s.ahead, s.behind], ["origin/x", 2, 3]);
  assert.deepEqual(s.unstaged, [{ path: "my file", mark: "U" }]);
});

test("githubSlug takes GitHub remotes only", () => {
  for (const url of ["https://github.com/o/r.git", "git@github.com:o/r.git\n", "ssh://git@github.com/o/r", "https://token@github.com/o/r/"]) {
    assert.equal(githubSlug(url), "o/r", url);
  }
  assert.equal(githubSlug("git@github.com:o/r.js.git"), "o/r.js");
  for (const url of ["git@gitlab.com:o/r.git", "https://github.com.evil.example/o/r", "/tmp/github.com/o/r"]) assert.equal(githubSlug(url), null, url);
});

test("prState names what blocks the merge", () => {
  const pr = (more) => prState({ state: "OPEN", statusCheckRollup: [], ...more }).text;
  assert.equal(pr({}), "Open");
  assert.equal(pr({ state: "MERGED" }), "Merged");
  assert.equal(pr({ isDraft: true }), "Draft");
  assert.equal(pr({ statusCheckRollup: [{ conclusion: "FAILURE" }, { conclusion: "" }] }), "1 failing");
  assert.equal(pr({ statusCheckRollup: [{ status: "IN_PROGRESS", conclusion: "" }, { state: "SUCCESS" }] }), "1 running");
  assert.equal(pr({ statusCheckRollup: [{ state: "SUCCESS" }, { conclusion: "SKIPPED" }] }), "Checks passed");
  assert.equal(pr({ reviewDecision: "CHANGES_REQUESTED" }), "Changes requested");
});

test("an agent is pointed at the issue, not handed its text", () => {
  assert.equal(issueTask("o/r", 7), "Work on GitHub issue #7 in o/r. Read it first with: gh issue view 7 --repo o/r --comments");
});
