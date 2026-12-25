import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hadCommits, inOrder } from "../mods/command-chair/worktreemodel.js";

const stub = new URL("./herdr-stub.js", import.meta.url).href;
register(`data:text/javascript,export const resolve = (name, at, next) => name === "herdr" ? { url: "${stub}", shortCircuit: true } : next(name, at);`);
const { listWorktrees } = await import("../mods/command-chair/worktrees.js");
const { forgeFor } = await import("../mods/command-chair/forges/index.js");
const { eachOf, readWorktrees, wentIn } = await import("../mods/command-chair/worktreestate.js");

/** A repository on `main`, in a folder with a space in its name. `tree` adds a worktree on a new branch. */
function setup(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "command chair-")));
  t.after(() => rmSync(dir, { recursive: true }));
  const root = join(dir, "my repo");
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
  const save = (cwd, file) => {
    writeFileSync(join(cwd, file), file);
    git(cwd, "add", ".");
    git(cwd, "commit", "-qm", `Add ${file}`);
  };
  const tree = (name, ...how) => {
    const path = join(dir, name);
    git(root, "worktree", "add", "-q", ...(how.length ? how : ["-b", name.replaceAll(" ", "-")]), path);
    return path;
  };
  git(dir, "init", "-q", "-b", "main", root);
  for (const [key, value] of [["user.name", "me"], ["user.email", "me@example.com"], ["commit.gpgsign", "false"]]) git(root, "config", key, value);
  save(root, "first");
  const addRemote = () => {
    git(dir, "init", "-q", "--bare", "-b", "main", "origin.git");
    git(root, "remote", "add", "origin", join(dir, "origin.git"));
    git(root, "push", "-qu", "origin", "main");
  };
  const repo = { root, main: root, on: null };
  const readAll = async () => new Map((await readWorktrees(repo, await listWorktrees(repo))).map((w) => [w.path.slice(dir.length + 1), w]));
  return { dir, root, git: (...args) => git(root, ...args), gitIn: git, save, tree, addRemote, readAll };
}

test("each worktree says what is uncommitted, what is on no remote, and whether it is merged", async (t) => {
  const { root, git, save, tree, addRemote, readAll } = setup(t);
  addRemote();
  save(tree("joined"), "joined.txt");
  git("merge", "-q", "--no-ff", "-m", "Merge joined", "joined");
  save(tree("forwarded"), "forwarded.txt");
  git("merge", "-q", "--ff-only", "forwarded");
  git("push", "-q");
  tree("just started");
  const squashed = tree("squashed");
  save(squashed, "squashed.txt");
  git("merge", "-q", "--squash", "squashed");
  git("commit", "-qm", "Squashed");
  git("push", "-q");
  const open = tree("half done");
  save(open, "one.txt");
  save(open, "two.txt");
  writeFileSync(join(open, "one.txt"), "edit");
  writeFileSync(join(open, "new file.txt"), "new");
  tree("loose", "--detach");
  save(root, "local.txt");

  const found = await readAll();
  const seen = [...found].map(([name, w]) => [name, w.branch, w.progress, w.changed, w.unpushed]);
  assert.deepEqual(seen.sort(([a], [b]) => (a < b ? -1 : 1)), [
    ["forwarded", "forwarded", "merged", 0, 0],
    ["half done", "half-done", "open", 2, 2],
    ["joined", "joined", "merged", 0, 0],
    ["just started", "just-started", "new", 0, 0],
    ["loose", null, null, 0, 0],
    ["my repo", "main", null, 0, 1],
    ["squashed", "squashed", "open", 0, 1],
  ]);
  for (const [name, w] of found) assert.ok(Math.abs(Date.now() - w.at) < 60000, name);
});

test("a deleted folder is left out, unless its worktree is locked", async (t) => {
  const { git, tree, readAll } = setup(t);
  rmSync(tree("gone"), { recursive: true });
  const away = tree("on a drive");
  git("worktree", "lock", "--reason", "Not plugged in", away);
  rmSync(away, { recursive: true });
  git("worktree", "lock", tree("kept"));
  const found = await readAll();
  assert.deepEqual([...found].map(([name, w]) => [name, w.main, w.locked, w.changed, w.unpushed]).sort(([a], [b]) => (a < b ? -1 : 1)), [
    ["kept", false, true, 0, null],
    ["my repo", true, false, 0, null],
    ["on a drive", false, true, null, null],
  ]);
});

test("a colleague's merged branch counts, and so does one whose reflog has expired", async (t) => {
  const { dir, git, gitIn, save, tree, addRemote, readAll } = setup(t);
  addRemote();
  const theirs = join(dir, "their clone");
  gitIn(dir, "clone", "-q", "origin.git", theirs);
  for (const [key, value] of [["user.name", "mate"], ["user.email", "mate@example.com"], ["commit.gpgsign", "false"]]) gitIn(theirs, "config", key, value);
  gitIn(theirs, "switch", "-qc", "feat/theirs");
  save(theirs, "theirs.txt");
  gitIn(theirs, "push", "-qu", "origin", "feat/theirs");
  git("fetch", "-q");
  git("worktree", "add", "-q", join(dir, "review"), "feat/theirs");
  save(tree("old"), "old.txt");
  tree("new");
  git("merge", "-q", "--no-ff", "-m", "Merge both", "feat/theirs");
  git("merge", "-q", "--no-ff", "-m", "Merge old", "old");
  git("push", "-q");
  for (const branch of ["old", "new"]) git("reflog", "expire", "--expire=all", `refs/heads/${branch}`);
  const found = await readAll();
  assert.deepEqual(["review", "old", "new"].map((name) => found.get(name).progress), ["merged", "merged", "new"]);
});

test("a repository without commits still lists its checkout", async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "command-chair-")));
  t.after(() => rmSync(dir, { recursive: true }));
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
  const repo = { root: dir, main: dir, on: null };
  const [only] = await readWorktrees(repo, await listWorktrees(repo));
  assert.deepEqual([only.branch, only.head, only.at, only.changed, only.progress], ["main", null, null, 0, null]);
});

test("a branch had commits if one was made on it, or it came with the remote's", () => {
  assert.equal(hadCommits(["merge origin/main: Fast-forward", "commit: Add x", "branch: Created from main"], "x"), true);
  assert.equal(hadCommits(["branch: Created from refs/remotes/origin/feat/x"], "feat/x"), true);
  assert.equal(hadCommits(["pull: Fast-forward", "branch: Created from origin/main"], "feat/x"), false);
});

test("a squash merge counts only if the pull request had every commit here", async (t) => {
  const { dir, git, gitIn, save, tree } = setup(t);
  const path = process.env.PATH;
  t.after(() => { process.env.PATH = path; });
  writeFileSync(join(dir, "gh"), `#!/bin/sh\ncase "$*" in "pr list"*) cat "${dir}/list.json";; "pr view"*) cat "${dir}/pr.json";; *) exit 1;; esac\n`);
  chmodSync(join(dir, "gh"), 0o755);
  process.env.PATH = `${dir}:${path}`;
  const at = tree("squashed");
  save(at, "one.txt");
  const early = gitIn(at, "rev-parse", "HEAD");
  save(at, "two.txt");
  const last = gitIn(at, "rev-parse", "HEAD");
  git("merge", "-q", "--squash", "squashed");
  git("commit", "-qm", "Squashed");
  const repo = { root: join(dir, "my repo"), main: join(dir, "my repo"), on: null, remote: { host: "github.com", path: "o/r" } };
  const merged = (head, pr) => {
    writeFileSync(join(dir, "pr.json"), JSON.stringify({ state: "MERGED", headRefOid: last, closedAt: "2100-01-01T00:00:00Z", ...pr }));
    writeFileSync(join(dir, "list.json"), JSON.stringify(pr ? [{ number: 1, isCrossRepository: false }] : []));
    return forgeFor(repo).branchPr(repo, "squashed").then((found) => wentIn(repo, found, head));
  };
  assert.equal(await merged(last, {}), true, "the same commit");
  assert.equal(await merged(early, {}), true, "behind it");
  assert.equal(await merged(last, { headRefOid: "1".repeat(40) }), false, "a commit not known here");
  assert.equal(await merged(last, { headRefOid: undefined }), false);
  assert.equal(await merged(last, { state: "CLOSED" }), false);
  assert.equal(await merged(last, null), false, "no pull request");
  save(at, "late.txt");
  assert.equal(await merged(gitIn(at, "rev-parse", "HEAD"), {}), false, "a commit on top, made before the merge");
});

test("the main checkout comes first, then merged ones, then the latest", () => {
  const trees = [{ path: "old", at: 1 }, { path: "unborn", at: null }, { path: "late", at: 9 }, { path: "merged", at: 2, merged: true }, { path: "main", at: 0, main: true }];
  assert.deepEqual(inOrder(trees).map((w) => w.path), ["main", "merged", "late", "old", "unborn"]);
});

test("worktrees are read a few at a time, and stay in order", async () => {
  let now = 0;
  let most = 0;
  const doubled = await eachOf([1, 2, 3, 4, 5, 6, 7, 8, 9], async (n) => {
    most = Math.max(most, ++now);
    await new Promise((done) => setTimeout(done, 10 - n));
    now -= 1;
    return n * 2;
  });
  assert.deepEqual(doubled, [2, 4, 6, 8, 10, 12, 14, 16, 18]);
  assert.equal(most, 4);
});
