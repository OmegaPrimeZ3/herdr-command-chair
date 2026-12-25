// Checkpoints in disposable repositories, including the way back after a restore.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const stub = new URL("./herdr-stub.js", import.meta.url).href;
register(`data:text/javascript,export const resolve = (name, at, next) => name === "herdr" ? { url: "${stub}", shortCircuit: true } : next(name, at);`);
const { expired, starts, refusal } = await import("../mods/command-chair/checkpointmodel.js");
const { checkpoint, inspect, restore } = await import("../mods/command-chair/checkpoint.js");
const { readDiff } = await import("../mods/command-chair/repo.js");

test("starts include helpers, and only the latest twenty within a week per checkout", () => {
  const body = { status: "working", hasPane: true };
  assert.ok(starts({ kind: "launch", body }));
  assert.ok(starts({ kind: "start", body }));
  assert.ok(starts({ kind: "launch", body: { ...body, hasPane: false } }));
  assert.ok(!starts({ kind: "launch", body: { ...body, status: "idle" } }));
  const now = Date.now();
  const rows = Array.from({ length: 21 }, (_, i) => ({ id: "main", at: now - i }));
  const old = { id: "other", at: now - 604800001 };
  const gone = { id: "gone", at: now, gone: true };
  assert.deepEqual(expired([...rows, old, gone, { id: "other", at: now }], now), [rows[20], old, gone]);
  for (const status of ["working", "blocked"]) assert.ok(refusal("a", "a", [{ status }]));
  assert.equal(refusal("a", "a", [{ status: "idle" }]), "");
});

function setup(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "chair-")));
  t.after(() => rmSync(root, { recursive: true }));
  const repo = { root, main: root, on: null };
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe" }).trimEnd();
  git("init", "-qb", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  git("config", "commit.gpgsign", "false");
  const path = (file) => join(root, file);
  const put = (file, text) => writeFileSync(path(file), text);
  return { repo, git, path, put };
}
const idle = () => [];
test("unborn, partial staging, unusual names, modes and file replacing a folder round trip", async (t) => {
  const { repo, git, path, put } = setup(t);
  put("a", "staged");
  git("add", "a");
  put("a", "work");
  put(".gitignore", "ignored\n");
  put("ignored", "private");
  mkdirSync(path("dir"));
  put("dir/child", "child");
  put("-a\n:*?", "odd");
  chmodSync(path("-a\n:*?"), 0o755);
  symlinkSync("a", path("link"));
  const state = () => [git("status", "--porcelain", "-zuall"), git("show", ":a"), readFileSync(path("a"), "utf8")];
  const first = state();
  const index = readFileSync(path(".git/index"));
  await checkpoint(repo, "Test");
  assert.deepEqual(readFileSync(path(".git/index")), index);
  await checkpoint(repo, "Again");
  assert.equal((await inspect(repo)).rows.length, 1);
  rmSync(path("dir"), { recursive: true });
  put("dir", "replacement");
  renameSync(path("-a\n:*?"), path("new"));
  rmSync(path("link"));
  put("a", "later");
  git("add", "a");
  put("a", "latest");
  put("ignored", "still private");
  const second = state();
  const preview = await inspect(repo);
  const [row] = preview.rows;
  assert.ok(row.count >= 4);
  assert.match(await readDiff(repo, { checkpoint: row.hash, now: preview.tree }), /latest/);
  await restore(repo, preview, row, idle);
  assert.deepEqual(state(), first);
  assert.equal(readlinkSync(path("link")), "a");
  assert.equal(readFileSync(path("dir/child"), "utf8"), "child");
  assert.equal(readFileSync(path("ignored"), "utf8"), "still private");
  const back = await inspect(repo);
  assert.equal(back.tree, row.tree);
  await restore(repo, back, back.rows[0], idle);
  assert.deepEqual(state(), second);
  assert.equal((await inspect(repo)).tree, preview.tree);
});

test("linked worktrees, ordinary pushes, stale views, operations and ignored collisions", async (t) => {
  const { repo, git, put, path } = setup(t);
  put("a", "base");
  git("add", ".");
  git("commit", "-qm", "base");
  git("init", "--bare", ".git/remote");
  git("remote", "add", "origin", path(".git/remote"));
  put("b", "new");
  await checkpoint(repo, "Test");
  git("push", "-u", "origin", "main");
  for (const options of [[], ["--all"], ["--tags"]]) git("push", ...options);
  assert.doesNotMatch(git("ls-remote", "origin"), /command-chair/);
  git("worktree", "add", "-qb", "other", ".git/linked");
  const other = { ...repo, root: path(".git/linked") };
  await checkpoint(other, "Other");
  put(".git/linked/a", "other");
  const linked = await inspect(other);
  assert.equal(linked.rows.length, 1);
  await restore(other, linked, linked.rows[0], idle);
  assert.equal(readFileSync(path(".git/linked/a"), "utf8"), "base");
  git("worktree", "remove", other.root);
  const view = await inspect(repo);
  assert.equal(git("for-each-ref", "--format=%(refname)", "refs/command-chair/checkpoints").split("\n").length, 1);
  const [row] = view.rows;
  put("a", "edit");
  await assert.rejects(restore(repo, view, row, idle), /changed/);
  const fresh = await inspect(repo);
  await assert.rejects(restore(repo, fresh, row, () => [{ status: "blocked" }]), /agent/i);
  put(".git/MERGE_HEAD", git("rev-parse", "HEAD"));
  await assert.rejects(restore(repo, fresh, row, idle), /operation/);
  rmSync(path(".git/MERGE_HEAD"));
  put(".gitignore", "b\n");
  put("b", "private");
  await assert.rejects(inspect(repo), /ignore/i);
  assert.equal(readFileSync(path("b"), "utf8"), "private");
  rmSync(path(".gitignore"));
  git("commit", "-qam", "next");
  await assert.rejects(restore(repo, await inspect(repo), row, idle), /commit/);
});

test("large new files are named and excluded, clean filters apply, hooks stay off", async (t) => {
  const { repo, git, put, path } = setup(t);
  put("big", "");
  truncateSync(path("big"), 21000000);
  put(".gitattributes", "small filter=upper\n");
  git("config", "filter.upper.clean", "tr a-z A-Z");
  put("small", "hello");
  put(".git/hooks/reference-transaction", "#!/bin/sh\nexit 1\n");
  chmodSync(path(".git/hooks/reference-transaction"), 0o755);
  const saved = await checkpoint(repo, "Test");
  assert.deepEqual(saved.skipped, ["big"]);
  const [row] = (await inspect(repo)).rows;
  assert.equal(git("show", row.hash + ":small"), "HELLO");
  assert.doesNotMatch(git("ls-tree", row.hash), /big/);
  assert.equal(git("show", "-s", "--format=%an", row.hash), "Command Chair");
});

test("an ignored child blocks replacing its folder and stale previews never become backups", async (t) => {
  const { repo, git, path, put } = setup(t);
  put("dir", "original");
  put(".gitignore", "secret\n");
  await checkpoint(repo, "First");
  rmSync(path("dir"));
  mkdirSync(path("dir"));
  put("dir/secret", "private");
  put("dir/other", "now");
  const view = await inspect(repo);
  await assert.rejects(restore(repo, view, view.rows[0], idle));
  assert.equal(readFileSync(path("dir/secret"), "utf8"), "private");
  const fresh = await inspect(repo);
  put("dir/other", "later");
  git("add", "dir/other");
  await assert.rejects(restore(repo, fresh, view.rows[0], idle), /changed/);
  assert.equal((await inspect(repo)).rows.length, fresh.rows.length);
});

test("submodules record a commit only and cannot be switched by restore", async (t) => {
  const { repo, git, path, put } = setup(t);
  const nested = setup(t);
  nested.put("a", "one");
  nested.git("add", ".");
  nested.git("commit", "-qm", "first");
  const first = nested.git("rev-parse", "HEAD");
  nested.put("a", "two");
  nested.git("commit", "-qam", "second");
  git("-c", "protocol.file.allow=always", "submodule", "add", nested.repo.root, "module");
  git("commit", "-qm", "module");
  await checkpoint(repo, "First");
  git("-C", "module", "checkout", "-q", first);
  put("module/a", "private");
  const view = await inspect(repo);
  assert.match(git("ls-tree", view.tree), new RegExp("160000 commit " + first));
  await assert.rejects(restore(repo, view, view.rows[0], idle), /submodule/);
  assert.equal(readFileSync(path("module/a"), "utf8"), "private");
});

test("restore refuses files Git has been told to treat as unchanged", async (t) => {
  const { repo, git, put, path } = setup(t);
  put("a", "base");
  git("add", ".");
  git("commit", "-qm", "base");
  put("a", "saved");
  await checkpoint(repo, "First");
  git("restore", "a");
  git("update-index", "--assume-unchanged", "a");
  put("a", "hidden work");
  await assert.rejects(async () => {
    const view = await inspect(repo);
    await restore(repo, view, view.rows[0], idle);
  }, /unchanged/);
  assert.equal(readFileSync(path("a"), "utf8"), "hidden work");
});

function committed(t) {
  const files = setup(t);
  files.put("a", "base");
  files.git("add", ".");
  files.git("commit", "-qm", "base");
  return files;
}

async function go(repo) {
  const view = await inspect(repo);
  return restore(repo, view, view.rows[0], idle);
}

for (const file of [".gitignore", "sub/.gitignore", ".git/info/exclude", ".git/global"]) {
  test(`changing ${file} cannot expose previously ignored files`, async (t) => {
    const { repo, git, put, path } = committed(t);
    mkdirSync(path("sub"));
    if (file === ".git/global") git("config", "core.excludesFile", path(file));
    put(file, "private\n");
    put("sub/private", "never store this");
    const blob = git("hash-object", "sub/private");
    await checkpoint(repo, "First");
    put(file, "");
    await assert.rejects(go(repo), /ignore/i);
    assert.throws(() => git("cat-file", "-e", blob));
    assert.equal(readFileSync(path("sub/private"), "utf8"), "never store this");
  });
}

for (const side of ["then", "now"]) {
  for (const attr of ["filter=upper", "text eol=lf"]) {
    test(`lossy ${attr} ${side} prevents restore before writing`, async (t) => {
      const { repo, git, put, path } = committed(t);
      git("config", "filter.upper.clean", "tr a-z A-Z");
      put(".gitattributes", "a " + attr + "\n");
      const bad = "mixed\r\n";
      put("a", side === "then" ? bad : "OK\n");
      await checkpoint(repo, "First");
      const latest = side === "now" ? bad : "LATER\n";
      put("a", latest);
      await assert.rejects(go(repo), /bytes|filter|conversion/i);
      assert.equal(readFileSync(path("a"), "utf8"), latest);
      assert.equal((await inspect(repo)).rows.length, 1);
    });
  }

  test(`a large file omitted ${side} blocks replacing or deleting it`, async (t) => {
    const { repo, put, path } = committed(t);
    put("big", "small");
    if (side === "then") truncateSync(path("big"), 21000000);
    await checkpoint(repo, "First");
    if (side === "then") put("big", "smaller");
    else truncateSync(path("big"), 21000000);
    await assert.rejects(go(repo), /20 MB/);
    assert.equal((await inspect(repo)).rows.length, 1);
  });
}

for (const target of [["-qc", "elsewhere"], ["-q", "--detach"]]) {
  test(`switching ${target[1]} at the same commit invalidates confirmation`, async (t) => {
    const { repo, git, put, path } = committed(t);
    await checkpoint(repo, "First");
    put("a", "later");
    const view = await inspect(repo);
    git("switch", ...target);
    await assert.rejects(restore(repo, view, view.rows[0], idle), /changed/);
    assert.equal(readFileSync(path("a"), "utf8"), "later");
  });
}

test("recreating a worktree at its old path starts a new history", async (t) => {
  const { repo, git, path } = committed(t);
  const other = { ...repo, root: path(".git/other") };
  git("worktree", "add", "-qb", "other", other.root);
  await checkpoint(other, "First");
  git("worktree", "remove", other.root);
  git("worktree", "add", "-q", other.root, "other");
  assert.deepEqual((await inspect(other)).rows, []);
});

test("a same-second same-size edit survives undo with its staged version", async (t) => {
  const { repo, git, path, put } = committed(t);
  await checkpoint(repo, "First");
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  await wait(1020 - Date.now() % 1000);
  put("a", "0.08");
  git("add", "a");
  put("a", "0.09");
  await wait(1500);
  const view = await inspect(repo);
  assert.equal(git("show", view.tree + ":a"), "0.09");
  await restore(repo, view, view.rows[0], idle);
  await go(repo);
  assert.equal(readFileSync(path("a"), "utf8"), "0.09");
  assert.equal(git("show", ":a"), "0.08");
});

test("intent to add is preserved by refusing", async (t) => {
  const { repo, git, put } = committed(t);
  await checkpoint(repo, "First");
  put("b", "new");
  git("add", "-N", "b");
  await assert.rejects(go(repo), /intent|add -N/i);
  assert.match(git("status", "--porcelain"), / A b/);
});

test("a leftover REBASE_HEAD alone does not prevent restore", async (t) => {
  const { repo, git, put } = committed(t);
  await checkpoint(repo, "First");
  put(".git/REBASE_HEAD", git("rev-parse", "HEAD"));
  assert.ok(!(await inspect(repo)).operation);
});

test("restore refreshes the index stat cache", async (t) => {
  const { repo, git, put } = committed(t);
  await checkpoint(repo, "First");
  put("a", "later");
  await go(repo);
  assert.doesNotMatch(git("ls-files", "--debug"), /mtime: 0:0/);
});

test("a busy expired ref cannot prevent a new checkpoint", async (t) => {
  const { repo, git, put } = committed(t);
  await checkpoint(repo, "First");
  const ref = (await inspect(repo)).rows[0].ref;
  const old = ref.replace(/\d+$/, "1000000000000");
  git("update-ref", old, git("rev-parse", ref));
  put(".git/" + old + ".lock", "");
  put("a", "changed");
  await checkpoint(repo, "Second");
  assert.equal((await inspect(repo)).rows[0].agent, "Second");
});

test("a conflicted merge gives instructions without Git object names", async (t) => {
  const { repo, git, put } = committed(t);
  git("switch", "-qc", "other");
  put("a", "other");
  git("commit", "-qam", "other");
  git("switch", "-q", "main");
  put("a", "mine");
  git("commit", "-qam", "mine");
  assert.throws(() => git("merge", "other"));
  await assert.rejects(inspect(repo), { message: "Finish the Git operation first." });
});

test("Git still uses an ignored .gitignore, and its old exclusions stay private", async (t) => {
  const { repo, put, git } = committed(t);
  put(".git/info/exclude", ".gitignore\n");
  put(".gitignore", "private\n");
  put("private", "stay out");
  const hash = git("hash-object", "private");
  await checkpoint(repo, "First");
  put(".gitignore", "");
  await assert.rejects(go(repo), /ignore/i);
  assert.throws(() => git("cat-file", "-e", hash));
});

test("a filter change affecting only the target refuses before creating a backup", async (t) => {
  const { repo, put, git } = committed(t);
  put(".gitattributes", "new filter=copy\n");
  git("config", "filter.copy.smudge", "cat");
  put("new", "mixed");
  await checkpoint(repo, "First");
  rmSync(join(repo.root, "new"));
  git("config", "filter.copy.smudge", "tr a-z A-Z");
  await assert.rejects(go(repo), /filter/i);
  assert.equal((await inspect(repo)).rows.length, 1);
});

test("intent to add survives even if its file has since been deleted", async (t) => {
  const { repo, git, put, path } = committed(t);
  await checkpoint(repo, "First");
  put("b", "new");
  git("add", "-N", "b");
  rmSync(path("b"));
  const index = readFileSync(path(".git/index"));
  await assert.rejects(go(repo), /intent|add -N/i);
  assert.deepEqual(readFileSync(path(".git/index")), index);
});

test("a new clean filter cannot silently reuse a cached index entry", async (t) => {
  const { repo, put, git, path } = committed(t);
  put(".gitattributes", "a filter=case\n");
  git("config", "filter.case.clean", "cat");
  put("a", "old");
  await checkpoint(repo, "First");
  put("a", "Mixed");
  git("add", "a");
  const later = new Date(Date.now() + 5000);
  utimesSync(path(".git/index"), later, later);
  git("config", "filter.case.clean", "tr a-z A-Z");
  await assert.rejects(go(repo), /filter/i);
  assert.equal(readFileSync(path("a"), "utf8"), "Mixed");
});
