import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LOG_FORMAT, avatarOf, parseLog, parseRemote, parseStatus, pickTrunk, prMessage } from "../mods/command-chair/gitmodel.js";
import { failingChecks, isPast, prState, reviewedSince } from "../mods/command-chair/prmodel.js";

test("status and log read what real git prints", () => {
  const dir = mkdtempSync(join(tmpdir(), "command-chair-"));
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8" });
  const status = () => parseStatus(git("status", "--porcelain=v2", "--branch", "-z", "--no-renames", "--untracked-files=all"));
  try {
    git("init", "-q", "-b", "trunk");
    writeFileSync(join(dir, "a file.txt"), "one\n");
    assert.deepEqual(status(), {
      branch: "trunk", head: null, hasHead: false, upstream: null, ahead: 0, behind: 0,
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
    assert.equal(both.head, git("rev-parse", "HEAD").trim());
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

test("parseRemote finds the host and path", () => {
  for (const url of ["https://github.com/o/r.git", "git@github.com:o/r.git\n", "ssh://git@github.com:22/o/r", "https://token@GitHub.com/o/r/"]) {
    assert.deepEqual(parseRemote(url), { host: "github.com", path: "o/r" }, url);
  }
  assert.deepEqual(parseRemote("git@gitlab.example.com:group/sub/r.js.git"), { host: "gitlab.example.com", path: "group/sub/r.js" });
  assert.equal(parseRemote("https://github.com.evil.example/o/r").host, "github.com.evil.example");
  for (const url of ["/tmp/github.com/o/r", "../r", ""]) assert.equal(parseRemote(url), null, url);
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
  assert.equal(pr({ mergeable: "CONFLICTING" }), "Conflicts");
});

test("the trunk is what the remote says, else main or master", () => {
  assert.deepEqual(pickTrunk("refs/remotes/origin/HEAD\trefs/remotes/origin/develop\nrefs/remotes/origin/main\t\n"), { ref: "refs/remotes/origin/develop", name: "develop" });
  assert.deepEqual(pickTrunk("refs/heads/main\t\nrefs/remotes/origin/master\t\n"), { ref: "refs/remotes/origin/master", name: "master" });
  assert.deepEqual(pickTrunk("refs/heads/main\t\n"), { ref: "refs/heads/main", name: "main" });
  assert.equal(pickTrunk(""), null);
});

test("a pull request's message comes from its commits, branch and issue", () => {
  const one = [{ subject: "Fix the login" }];
  assert.deepEqual(prMessage("issue/12/login", one, "Closes #12"), { title: "Fix the login", body: "- Fix the login\n\nCloses #12" });
  assert.deepEqual(prMessage("issue/12/fix-the-login", [...one, { subject: "Test it" }], ""), { title: "Fix the login", body: "- Fix the login\n- Test it" });
});

test("failing checks are named, and only new reviews count", () => {
  const pr = {
    statusCheckRollup: [{ name: "build", conclusion: "FAILURE" }, { context: "ci/lint", state: "ERROR" }, { name: "ok", conclusion: "SUCCESS" }, { name: "slow", status: "IN_PROGRESS", conclusion: "" }],
    reviews: [{ state: "COMMENTED", submittedAt: "2026-01-02T00:00:00Z" }, { state: "APPROVED", submittedAt: "2026-01-09T00:00:00Z" }],
  };
  assert.deepEqual(failingChecks(pr), ["build", "ci/lint"]);
  assert.equal(reviewedSince(pr, Date.parse("2026-01-01T00:00:00Z")), true);
  assert.equal(reviewedSince(pr, Date.parse("2026-01-03T00:00:00Z")), false);
});

test("a branch committed to after its pull request merged can have a new one", () => {
  const merged = { state: "MERGED", closedAt: "2026-01-02T00:00:00Z" };
  assert.equal(isPast(merged, Date.parse("2026-01-03T00:00:00Z")), true);
  assert.equal(isPast(merged, Date.parse("2026-01-01T00:00:00Z")), false);
  assert.equal(isPast({ state: "OPEN", closedAt: null }, Date.now()), false);
});

test("avatars only ever come from GitHub's own server", () => {
  const commit = (avatar_url) => ({ commit: { author: { email: "A@x.io" } }, author: { avatar_url } });
  assert.deepEqual(avatarOf(commit("https://avatars.githubusercontent.com/u/12?v=4")), { email: "a@x.io", file: "u-12.png", url: "https://avatars.githubusercontent.com/u/12?s=48" });
  assert.equal(avatarOf(commit("https://evil.example/u/12")), null);
  assert.equal(avatarOf({ commit: { author: { email: "a" } }, author: null }), null);
});
