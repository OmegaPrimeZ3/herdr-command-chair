// Checkpoints in disposable repositories, including the way back after a restore.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const stub = new URL("./herdr-stub.js", import.meta.url).href;
register(`data:text/javascript,export const resolve = (name, at, next) => name === "herdr" ? { url: "${stub}", shortCircuit: true } : next(name, at);`);
const { expired, starts, refusal, uncovering } = await import("../mods/command-chair/checkpointmodel.js");
const { checkpoint, inspect, restore } = await import("../mods/command-chair/checkpoint.js");
const { asked: commands } = await import("herdr");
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
  const at = { head: "a", branch: "b" };
  for (const status of ["working", "blocked"]) assert.ok(refusal(at, at, [{ status }]));
  assert.equal(refusal(at, at, [{ status: "idle" }]), "");
  assert.ok(refusal(at, { ...at, branch: "c" }, []));
});

test("the question names a few files and counts the rest", () => {
  assert.match(uncovering([".env"]), /^Git ignores \.env now /);
  assert.match(uncovering(["a", "b", "c", "d", "e", "f", "g"]), /a, b, c, d, e and 2 more now/);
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
  await go(repo, ["b"]);
  assert.equal(readFileSync(path("b"), "utf8"), "private");
  rmSync(path(".gitignore"), { force: true });
  put("a", "next");
  git("commit", "-qam", "next");
  await assert.rejects(restore(repo, await inspect(repo), row, idle), /commit/);
});

test("large new files are named and excluded, no filter or hook runs", async (t) => {
  const { repo, git, put, path } = setup(t);
  put("big", "");
  truncateSync(path("big"), 21000000);
  put(".gitattributes", "small filter=upper\n");
  git("config", "filter.upper.clean", "touch ran; tr a-z A-Z");
  put("small", "hello");
  put(".git/hooks/reference-transaction", "#!/bin/sh\nexit 1\n");
  chmodSync(path(".git/hooks/reference-transaction"), 0o755);
  const saved = await checkpoint(repo, "Test");
  assert.deepEqual(saved.skipped, ["big"]);
  const [row] = (await inspect(repo)).rows;
  assert.equal(git("show", row.tree + ":small"), "hello");
  assert.throws(() => statSync(path("ran")));
  assert.doesNotMatch(git("ls-tree", row.tree), /big/);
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
  assert.match(git("ls-tree", view.rows[0].tree), /160000 commit /);
  await assert.rejects(restore(repo, view, view.rows[0], idle), /submodule/);
  assert.equal(readFileSync(path("module/a"), "utf8"), "private");
});

function committed(t) {
  const files = setup(t);
  files.put("a", "base");
  files.git("add", ".");
  files.git("commit", "-qm", "base");
  return files;
}

/** Goes back to the newest checkpoint, agreeing to uncover exactly these names. */
async function go(repo, uncovers = []) {
  const view = await inspect(repo);
  const asked = await restore(repo, view, view.rows[0], idle);
  assert.deepEqual(asked?.names ?? [], uncovers);
  if (asked) assert.equal(await restore(repo, view, view.rows[0], idle, asked.token), undefined);
}

/** Puts a `git` before the real one that runs `script` when its arguments match. */
function intercept(t, pattern, script) {
  const bin = mkdtempSync(join(tmpdir(), "chair-bin-"));
  const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  writeFileSync(join(bin, "git"), `#!/bin/sh\nreal='${real}'\ncase "$*" in ${pattern}) ${script};; esac\nexec "$real" "$@"\n`, { mode: 0o755 });
  const before = process.env.PATH;
  process.env.PATH = bin + ":" + before;
  t.after(() => { process.env.PATH = before; rmSync(bin, { recursive: true }); });
}

for (const file of [".gitignore", "sub/.gitignore", ".git/info/exclude", ".git/global"]) {
  test(`changing ${file} never deletes or changes what was ignored`, async (t) => {
    const { repo, git, put, path } = committed(t);
    mkdirSync(path("sub"));
    if (file === ".git/global") git("config", "core.excludesFile", path(file));
    put(file, "private\n");
    put("sub/private", "leave me");
    const blob = git("hash-object", "sub/private");
    await checkpoint(repo, "First");
    assert.throws(() => git("cat-file", "-e", blob));
    put(file, "");
    put("a", "later");
    await go(repo);
    assert.equal(readFileSync(path("sub/private"), "utf8"), "leave me");
    assert.equal(readFileSync(path("a"), "utf8"), "base");
    await go(repo);
    assert.equal(readFileSync(path("a"), "utf8"), "later");
    assert.equal(readFileSync(path("sub/private"), "utf8"), "leave me");
  });
}

const bytes = (path) => readFileSync(path, "latin1");
const SETTINGS = [
  ["a filter attribute", (put) => put(".gitattributes", "* filter=upper\n")],
  ["text eol=lf", (put) => put(".gitattributes", "* text eol=lf\n")],
  ["text=auto with CRLF checkout", (put) => put(".gitattributes", "* text=auto eol=crlf\n")],
  ["autocrlf=input", (put, git) => git("config", "core.autocrlf", "input")],
  ["autocrlf=true", (put, git) => git("config", "core.autocrlf", "true")],
  ["ident and an encoding", (put) => put(".gitattributes", "w.bat ident working-tree-encoding=UTF-16\n")],
];
for (const [name, set] of SETTINGS) {
  test(`${name}: bytes come back both ways and no program runs`, async (t) => {
    const { repo, git, put, path } = committed(t);
    put("w.bat", "one\r\n$Id$\r\n");
    git("add", ".");
    git("commit", "-qm", "crlf");
    set(put, git);
    git("config", "filter.upper.clean", "touch .git/ran; tr a-z A-Z");
    git("config", "filter.upper.smudge", "touch .git/ran; tr a-z A-Z");
    put("new", "Mixed\r\nlf\n");
    const first = [bytes(path("w.bat")), bytes(path("new"))];
    await checkpoint(repo, "First");
    put("w.bat", "two\n$Id$\n");
    rmSync(path("new"));
    await go(repo);
    assert.deepEqual([bytes(path("w.bat")), bytes(path("new"))], first);
    await go(repo);
    assert.equal(bytes(path("w.bat")), "two\n$Id$\n");
    assert.throws(() => statSync(path("new")));
    rmSync(path("w.bat"));
    await go(repo);
    assert.equal(bytes(path("w.bat")), first[0]);
    assert.throws(() => statSync(path(".git/ran")));
  });
}

for (const side of ["then", "now"]) {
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

test("an unchanged large file blocks nothing, tracked or not", async (t) => {
  const { repo, git, put, path } = committed(t);
  put("tracked", "");
  truncateSync(path("tracked"), 21000000);
  git("add", ".");
  git("commit", "-qm", "large");
  put("loose", "");
  truncateSync(path("loose"), 22000000);
  await checkpoint(repo, "First");
  put("a", "later");
  await go(repo);
  assert.equal(readFileSync(path("a"), "utf8"), "base");
  assert.equal(statSync(path("loose")).size, 22000000);
  put("tracked", "cut");
  await go(repo);
  assert.equal(statSync(path("tracked")).size, 21000000);
});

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
  await restore(repo, view, view.rows[0], idle);
  assert.equal(git("show", (await inspect(repo)).rows[0].tree + ":a"), "0.09");
  await go(repo);
  assert.equal(readFileSync(path("a"), "utf8"), "0.09");
  assert.equal(git("show", ":a"), "0.08");
});

for (const still of [true, false]) {
  test(`intent to add comes back, its file ${still ? "there" : "deleted"}`, async (t) => {
    const { repo, git, put, path } = committed(t);
    put("b", "new");
    git("add", "-N", "b");
    if (!still) rmSync(path("b"));
    const state = git("status", "--porcelain");
    await checkpoint(repo, "First");
    git("add", "-A");
    put("a", "later");
    await go(repo);
    assert.equal(git("status", "--porcelain"), state);
  });
}

test("an edit Git was told to overlook is saved and comes back", async (t) => {
  const { repo, git, put, path } = committed(t);
  git("update-index", "--assume-unchanged", "a");
  put("a", "hidden work");
  await checkpoint(repo, "First");
  put("a", "other");
  await go(repo);
  assert.equal(readFileSync(path("a"), "utf8"), "hidden work");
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
  const view = await checkpoint(repo, "First");
  assert.equal(view.operation, "Finish the Git operation first.");
  rmSync(join(repo.root, ".git/MERGE_HEAD"));
  git("reset", "-q", "--hard");
  await assert.rejects(go(repo), /during a Git operation/);
});

test("an ignored .gitignore changes nothing about what is left alone", async (t) => {
  const { repo, put, path } = committed(t);
  put(".git/info/exclude", ".gitignore\n");
  put(".gitignore", "private\n");
  put("private", "stay");
  await checkpoint(repo, "First");
  put(".gitignore", "");
  await go(repo);
  assert.equal(readFileSync(path("private"), "utf8"), "stay");
});

for (const action of ["force-add", "reset"]) {
  test(`an ignored file survives ${action} untouched`, async (t) => {
    const { repo, git, put, path } = committed(t);
    put(".gitignore", ".env\n");
    put(".env", "public");
    if (action === "reset") {
      git("add", "-f", ".gitignore", ".env");
      git("commit", "-qm", "tracked");
      git("rm", "-q", "--cached", ".env");
    }
    const state = git("status", "--porcelain");
    const blob = git("hash-object", ".env");
    await checkpoint(repo, "First");
    if (action === "reset") git("reset", "-q", "--", ".env");
    else git("add", "-f", ".env");
    put(".env", "local only");
    assert.notEqual(git("hash-object", ".env"), blob);
    await go(repo);
    assert.equal(readFileSync(path(".env"), "utf8"), "local only");
    assert.equal(git("status", "--porcelain"), state);
    await go(repo);
    assert.equal(readFileSync(path(".env"), "utf8"), "local only");
  });
}

test("a harmless ignore edit keeps saving, listing, diff and restore available", async (t) => {
  const { repo, put, git, path } = committed(t);
  await checkpoint(repo, "First");
  put(".gitignore", "dist/\n");
  await checkpoint(repo, "Second");
  const view = await inspect(repo);
  assert.equal(view.rows.length, 2);
  assert.match(await readDiff(repo, { checkpoint: view.rows[1].hash, now: view.tree }), /dist/);
  await restore(repo, view, view.rows[1], idle);
  assert.throws(() => readFileSync(path(".gitignore")));
  put(".gitignore", "dist/\n");
  git("add", ".");
  git("commit", "-qm", "rules");
  await checkpoint(repo, "Third");
  assert.equal((await inspect(repo)).rows[0].agent, "Third");
});

for (const rules of [".gitignore", "sub/.gitignore"]) {
  test(`undo works after an agent adds ${rules} and makes the ignored files`, async (t) => {
    const { repo, put, path, git } = committed(t);
    mkdirSync(path("sub/node_modules"), { recursive: true });
    await checkpoint(repo, "First");
    put(rules, ".env\nnode_modules/\n");
    put("sub/.env", "made later");
    put("sub/node_modules/x", "made later");
    put("a", "agent");
    await go(repo, ["sub/.env", "sub/node_modules/"]);
    assert.equal(readFileSync(path("a"), "utf8"), "base");
    await go(repo);
    assert.equal(readFileSync(path("a"), "utf8"), "agent");
    assert.equal(readFileSync(path(rules), "utf8"), ".env\nnode_modules/\n");
    assert.equal(readFileSync(path("sub/.env"), "utf8"), "made later");
    assert.equal(readFileSync(path("sub/node_modules/x"), "utf8"), "made later");
    await checkpoint(repo, "Again");
    assert.doesNotMatch(git("status", "--porcelain"), /env/);
  });
}

test("a file ignored now is left as it is, unread", async (t) => {
  const { repo, put, path } = committed(t);
  put("b", "saved");
  await checkpoint(repo, "First");
  put(".gitignore", "b\n");
  put("b", "private");
  chmodSync(path("b"), 0o000);
  await go(repo, ["b"]);
  chmodSync(path("b"), 0o600);
  assert.equal(readFileSync(path("b"), "utf8"), "private");
});

test("a folder swapped for a symlink comes back, and undoes", async (t) => {
  const { repo, git, put, path } = committed(t);
  mkdirSync(path("dir"));
  put("dir/child", "one");
  git("add", ".");
  git("commit", "-qm", "dir");
  await checkpoint(repo, "First");
  renameSync(path("dir"), path("moved"));
  symlinkSync("moved", path("dir"));
  await go(repo);
  assert.equal(readFileSync(path("dir/child"), "utf8"), "one");
  assert.throws(() => statSync(path("moved")));
  await go(repo);
  assert.equal(readlinkSync(path("dir")), "moved");
  assert.equal(readFileSync(path("moved/child"), "utf8"), "one");
});

test("a rename of case only comes back both ways", async (t) => {
  const { repo, git, path } = committed(t);
  await checkpoint(repo, "First");
  git("mv", "-f", "a", "A");
  await go(repo);
  assert.deepEqual(readdirSync(repo.root).sort(), [".git", "a"]);
  await go(repo);
  assert.deepEqual(readdirSync(repo.root).sort(), [".git", "A"]);
  assert.equal(readFileSync(path("A"), "utf8"), "base");
});

test("a repository made inside is left alone, and blocks only what would change it", async (t) => {
  const { repo, git, put, path } = committed(t);
  mkdirSync(path("u"));
  put("u/f", "one");
  await checkpoint(repo, "First");
  git("init", "-q", "u");
  put("u/f", "two");
  await assert.rejects(go(repo), /another repository/);
  assert.equal(readFileSync(path("u/f"), "utf8"), "two");
  put("u/f", "one");
  mkdirSync(path("clone"));
  git("init", "-q", "clone");
  put("clone/x", "theirs");
  rmSync(path("u/.git"), { recursive: true });
  put("a", "later");
  await go(repo);
  assert.equal(readFileSync(path("clone/x"), "utf8"), "theirs");
});

test("lists longer than one argument can be are saved and restored", async (t) => {
  const { repo, put, path } = committed(t);
  put(".gitignore", "*.pyc\n");
  const long = "x".repeat(200);
  for (let i = 0; i < 6000; i++) put(long + i + ".pyc", "");
  await checkpoint(repo, "First");
  put("a", "later");
  await go(repo);
  assert.equal(readFileSync(path("a"), "utf8"), "base");
});

test("text=auto never converts a symlink", async (t) => {
  const { repo, path, put, git } = committed(t);
  put(".gitattributes", "* text=auto\n");
  symlinkSync("a", path("link"));
  git("add", ".");
  git("commit", "-qm", "link");
  await checkpoint(repo, "First");
  put("a", "changed");
  await go(repo);
  assert.equal(readlinkSync(path("link")), "a");
});

test("permissions of tracked files come back exactly", async (t) => {
  const { repo, put, path, git } = committed(t);
  put("private", "mine");
  git("add", "private");
  chmodSync(path("private"), 0o600);
  chmodSync(path("a"), 0o640);
  await checkpoint(repo, "First");
  rmSync(path("private"));
  chmodSync(path("a"), 0o755);
  await go(repo);
  assert.equal(statSync(path("private")).mode & 0o777, 0o600);
  assert.equal(statSync(path("a")).mode & 0o777, 0o640);
});

for (const kind of ["auto", "input", "ignored"]) {
  test(`a checkpoint batches Git work for ${kind}`, async (t) => {
    const { repo, put, path, git } = committed(t);
    if (kind === "auto") put(".gitattributes", "* text=auto\n");
    if (kind === "input") git("config", "core.autocrlf", "input");
    put(".gitignore", "node_modules/\n");
    mkdirSync(path("node_modules"));
    for (let i = 0; i < 16; i++) {
      put("f" + i, "first\n");
      if (kind === "ignored") {
        mkdirSync(path("node_modules/p" + i));
        put("node_modules/p" + i + "/.gitignore", "*.log");
      }
    }
    git("add", ".");
    git("commit", "-qm", "many");
    for (let i = 0; i < 16; i++) put("f" + i, "second\n");
    const trace = path(".git/trace");
    process.env.GIT_TRACE = trace;
    try { await checkpoint(repo, "First"); } finally { delete process.env.GIT_TRACE; }
    const calls = readFileSync(trace, "utf8").split("\n").filter((l) => l.includes("built-in: git "));
    assert.ok(!calls.some((l) => l.includes("node_modules/p")), "walked ignored packages");
    assert.ok(calls.filter((l) => /cat-file|hash-object|checkout-index/.test(l)).length < 16, "per-file Git processes");
  });
}


test("names Git or a shell could misread come back both ways", async (t) => {
  const { repo, put, path, git } = committed(t);
  const names = [":x", ":(top)", "\"q\"", "back\\slash\\n", "cr\r", "new\nline", " space ", "*", "-", "--"];
  mkdirSync(path(":d"));
  names.push(":d/:y");
  for (const name of names) put(name, "one " + name);
  await checkpoint(repo, "First");
  for (const name of names) rmSync(path(name));
  put(":z", "later");
  await go(repo);
  for (const name of names) assert.equal(readFileSync(path(name), "utf8"), "one " + name);
  assert.throws(() => statSync(path(":z")));
  await go(repo);
  assert.equal(readFileSync(path(":z"), "utf8"), "later");
  for (const name of names) assert.throws(() => statSync(path(name)));
});

for (const [kind, args, after] of [["split index", [], ["update-index", "--split-index"]], ["SHA-256", ["--object-format=sha256"], null]]) {
  test(`${kind}: a checkpoint comes back`, async (t) => {
    const { repo, git, put, path } = setup(t);
    if (args.length) {
      rmSync(path(".git"), { recursive: true });
      git("init", "-qb", "main", ...args);
      git("config", "user.name", "Test");
      git("config", "user.email", "test@example.com");
    }
    put("a", "base");
    git("add", ".");
    git("-c", "commit.gpgsign=false", "commit", "-qm", "base");
    if (after) git(...after);
    put("b", "staged");
    git("add", "b");
    const state = git("status", "--porcelain");
    await checkpoint(repo, "First");
    put("a", "later");
    git("add", "a");
    for (const file of readdirSync(path(".git"))) if (file.startsWith("sharedindex.")) rmSync(join(path(".git"), file));
    if (after) git("read-tree", "HEAD");
    await go(repo);
    assert.equal(git("status", "--porcelain"), state);
    assert.equal(readFileSync(path("a"), "utf8"), "base");
  });
}

test("staged content outlives a clean-up of Git's objects", async (t) => {
  const { repo, git, put } = committed(t);
  put("a", "only staged");
  git("add", "a");
  put("a", "on disk");
  put("b", "new");
  git("add", "-N", "b");
  await checkpoint(repo, "First");
  git("reset", "-q", "--hard");
  git("gc", "-q", "--prune=now");
  await go(repo);
  assert.equal(git("show", ":a"), "only staged");
});

test("a file written while going back stops it, and is kept", async (t) => {
  const { repo, put, path, git } = committed(t);
  put("b", "base");
  git("add", ".");
  git("commit", "-qm", "b");
  await checkpoint(repo, "First");
  put("a", "agent");
  put("b", "agent");
  const view = await inspect(repo);
  // Runs between the last look and the first write.
  intercept(t, '*"cat-file --batch"', `printf other > '${path("b")}'`);
  await assert.rejects(restore(repo, view, view.rows[0], idle), /b changed while going back/);
  assert.equal(readFileSync(path("b"), "utf8"), "other");
  assert.equal(readFileSync(path("a"), "utf8"), "base");
  assert.throws(() => statSync(path(".git/index.lock")));
  assert.deepEqual(readdirSync(repo.root).sort(), [".git", "a", "b"]);
});

for (const hidden of ["the file", "its folder"]) {
  test(`a new file is never stored when ${hidden} shuts others out`, async (t) => {
    const { repo, put, path, git } = committed(t);
    mkdirSync(path("d"));
    put("d/secret", "keep out " + hidden);
    chmodSync(path(hidden === "the file" ? "d/secret" : "d"), hidden === "the file" ? 0o600 : 0o700);
    const blob = git("hash-object", "d/secret");
    assert.deepEqual((await checkpoint(repo, "First")).skipped, ["d/secret"]);
    put("a", "later");
    const view = await inspect(repo);
    assert.doesNotMatch(await readDiff(repo, { checkpoint: view.rows[0].tree }), /keep out/);
    assert.throws(() => git("cat-file", "-e", blob));
    chmodSync(path("d"), 0o755);
    chmodSync(path("d/secret"), 0o644);
    await go(repo);
    assert.equal(readFileSync(path("d/secret"), "utf8"), "keep out " + hidden);
  });
}

test("listing and comparing store nothing", async (t) => {
  const { repo, put, git } = committed(t);
  await checkpoint(repo, "First");
  put("new", "only looked at");
  const count = () => git("count-objects", "-v");
  const before = count();
  const view = await inspect(repo);
  assert.match(await readDiff(repo, { checkpoint: view.rows[0].tree }), /only looked at/);
  assert.equal(count(), before);
});

test("folders and links made again get their modes", async (t) => {
  const { repo, put, path } = committed(t);
  mkdirSync(path("d"));
  chmodSync(path("d"), 0o750);
  put("d/f", "one");
  const mask = process.umask(0o077);
  symlinkSync("a", path("link"));
  process.umask(mask);
  const mode = lstatSync(path("link")).mode;
  await checkpoint(repo, "First");
  rmSync(path("d"), { recursive: true });
  rmSync(path("link"));
  await go(repo);
  assert.equal(statSync(path("d")).mode & 0o777, 0o750);
  assert.equal(lstatSync(path("link")).mode, mode);
});

test("other hard links keep their content, and a mode is never changed through one", async (t) => {
  const { repo, put, path } = committed(t);
  await checkpoint(repo, "First");
  put("a", "agent");
  linkSync(path("a"), path(".git/twin"));
  await go(repo);
  assert.equal(readFileSync(path("a"), "utf8"), "base");
  assert.equal(readFileSync(path(".git/twin"), "utf8"), "agent");
  await checkpoint(repo, "Again");
  linkSync(path("a"), path(".git/other"));
  chmodSync(path("a"), 0o600);
  await assert.rejects(go(repo), /a has other hard links/);
  assert.equal(statSync(path(".git/other")).mode & 0o777, 0o600);
});

for (const was of ["there", "deleted"]) {
  test(`a file ignored and untracked since, its file ${was} then, is never tracked again with new content`, async (t) => {
    const { repo, git, put, path } = committed(t);
    put("env", "public");
    git("add", "env");
    if (was === "deleted") rmSync(path("env"));
    await checkpoint(repo, "First");
    git("rm", "-q", "--cached", "env");
    put(".git/info/exclude", "env\n");
    put("env", "secret");
    put("a", "later");
    const state = git("status", "--porcelain");
    await assert.rejects(go(repo), /track env again/);
    assert.equal(git("status", "--porcelain"), state);
    assert.equal(readFileSync(path("a"), "utf8"), "later");
    assert.equal(readFileSync(path("env"), "utf8"), "secret");
    assert.equal((await inspect(repo)).rows.length, 1);
    renameSync(path("env"), path(".git/aside"));
    await go(repo);
    assert.equal(git("show", ":env"), "public");
  });
}

test("a file only untracked and ignored since is tracked again as it was", async (t) => {
  const { repo, git, put } = committed(t);
  put("env", "public");
  git("add", "env");
  const state = git("status", "--porcelain");
  await checkpoint(repo, "First");
  git("rm", "-q", "--cached", "env");
  put(".git/info/exclude", "env\n");
  await go(repo);
  assert.equal(git("status", "--porcelain"), state);
});

test("something staged right before the lock is kept, and nothing is touched", async (t) => {
  const { repo, git, put, path } = committed(t);
  await checkpoint(repo, "First");
  put("a", "agent");
  const view = await inspect(repo);
  put(".git/by-hand", "staged by hand");
  // Runs once the present is kept, after what is staged was last read and before the lock.
  intercept(t, '*"ls-tree -r -z"*', `(cd '${repo.root}' && [ -n "$GIT_OBJECT_DIRECTORY" ] && [ "$("$real" for-each-ref refs/command-chair | wc -l)" -eq 2 ] && unset GIT_OBJECT_DIRECTORY && "$real" update-index --add --cacheinfo 100644,$("$real" hash-object -w .git/by-hand),hand)`);
  await assert.rejects(restore(repo, view, view.rows[0], idle), /changed/);
  assert.equal(git("show", ":hand"), "staged by hand");
  assert.equal(readFileSync(path("a"), "utf8"), "agent");
  assert.throws(() => statSync(path(".git/index.lock")));
});

test("going back past new ignore rules names what they hid first", async (t) => {
  const { repo, git, put, path } = committed(t);
  await checkpoint(repo, "First");
  put(".gitignore", ".env\nnode_modules/\n");
  put(".env", "secret");
  mkdirSync(path("node_modules/deep"), { recursive: true });
  put("node_modules/x", "");
  put("node_modules/deep/y", "");
  const view = await inspect(repo);
  const objects = git("count-objects", "-v");
  const asked = await restore(repo, view, view.rows[0], idle);
  assert.deepEqual(asked.names, [".env", "node_modules/"]);
  assert.equal(git("count-objects", "-v"), objects);
  assert.equal(readFileSync(path(".gitignore"), "utf8"), ".env\nnode_modules/\n");
  put("node_modules/secret", "newer than the question");
  const again = await restore(repo, view, view.rows[0], idle, asked.token);
  assert.notEqual(again.token, asked.token);
  assert.equal((await inspect(repo)).rows.length, 1);
  await restore(repo, view, view.rows[0], idle, again.token);
  assert.throws(() => statSync(path(".gitignore")));
  assert.equal(readFileSync(path(".env"), "utf8"), "secret");
});

test("only what the older rules leave open is named", async (t) => {
  const { repo, git, put, path } = committed(t);
  mkdirSync(path("sub"));
  put(".git/info/exclude", "local\n");
  put(".gitignore", "*.log\n");
  put("sub/.gitignore", "kept\n");
  await checkpoint(repo, "First");
  put(".gitignore", "*.log\n*.key\n");
  for (const name of ["local", "x.log", "x.key", "sub/kept", "sub/y.key"]) put(name, "");
  await go(repo, ["sub/y.key", "x.key"]);
  // Back again, the rules only grow.
  await go(repo);
  assert.equal(git("status", "--porcelain", "-uall").includes(".key"), false);
});

test("an ignore file named in the settings and kept in the checkout counts too", async (t) => {
  const { repo, git, put } = committed(t);
  git("config", "core.excludesFile", "rules");
  put("rules", "other\n");
  await checkpoint(repo, "First");
  put("rules", "other\nsecret\n");
  put("other", "");
  put("secret", "");
  await go(repo, ["secret"]);
});

/** Whether this disk takes two spellings for one name, as macOS does. */
function folds(path) {
  writeFileSync(path(".git/É"), "");
  try { return !!statSync(path(".git/é")); } catch { return false; }
}

for (const [from, to, how] of [["É.txt", "é.txt", "mv"], ["É.txt", "é.txt", "git mv"], ["É/x", "é/x", "mv"], ["Read", "READ", "case kept"]]) {
  for (const tracked of how === "git mv" ? [true] : [true, false]) {
    test(`renamed in case only from ${from} by ${how}, ${tracked ? "" : "un"}tracked, comes back and undoes`, async (t) => {
      const { repo, git, put, path } = committed(t);
      if (!folds(path)) return t.skip("This disk tells the names apart.");
      if (how === "case kept") git("config", "core.ignorecase", "false");
      const top = (name) => name.split("/")[0];
      const names = () => readdirSync(repo.root).filter((n) => n !== ".git" && n !== "a").map((n) => n.normalize("NFC"));
      if (from.includes("/")) mkdirSync(path(top(from)));
      put(from, "text");
      if (tracked) { git("add", "."); git("commit", "-qm", "named"); }
      await checkpoint(repo, "First");
      if (how === "git mv") git("mv", "-f", from, to);
      else renameSync(path(top(from)), path(top(to)));
      await go(repo);
      assert.equal(readFileSync(path(from), "utf8"), "text");
      assert.equal(names().length, 1);
      await go(repo);
      assert.equal(readFileSync(path(to), "utf8"), "text");
      assert.equal(names().length, 1);
    });
  }
}

for (const by of ["a link outside", "a dotted path", "Git's own place", "info/exclude"]) {
  test(`an ignore file in the checkout, used through ${by}, is judged as it will be`, async (t) => {
    const { repo, git, put, path } = committed(t);
    let file = "rules";
    if (by === "a link outside") { symlinkSync(path("rules"), path(".git/link")); git("config", "core.excludesFile", path(".git/link")); }
    if (by === "a dotted path") git("config", "core.excludesFile", "./rules");
    if (by === "info/exclude") { mkdirSync(path(".git/info"), { recursive: true }); rmSync(path(".git/info/exclude"), { force: true }); symlinkSync("../../rules", path(".git/info/exclude")); }
    if (by === "Git's own place") {
      file = "git/ignore";
      mkdirSync(path("git"));
      const before = process.env.XDG_CONFIG_HOME;
      process.env.XDG_CONFIG_HOME = repo.root;
      t.after(() => { if (before === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = before; });
    }
    put(file, "*.log\n");
    await checkpoint(repo, "First");
    put(file, "*.log\nsecret\n");
    put("x.log", "");
    put("secret", "mine");
    await go(repo, ["secret"]);
    await go(repo);
  });
}

test("hard links between changed files don't stop going back", async (t) => {
  const { repo, git, put, path } = committed(t);
  put("c", "c");
  git("add", ".");
  git("commit", "-qm", "c");
  await checkpoint(repo, "First");
  put("a", "agent");
  linkSync(path("a"), path("b"));
  rmSync(path("c"));
  linkSync(path("a"), path("c"));
  await go(repo);
  assert.deepEqual(["a", "c"].map((f) => readFileSync(path(f), "utf8")), ["base", "c"]);
  assert.throws(() => statSync(path("b")));
  await go(repo);
  assert.deepEqual(["a", "b", "c"].map((f) => readFileSync(path(f), "utf8")), ["agent", "agent", "agent"]);
});

test("a private folder made again is shut even when going back stops", async (t) => {
  const { repo, git, put, path } = committed(t);
  mkdirSync(path("p"), { mode: 0o700 });
  put("p/s", "private");
  put("z", "base");
  git("add", ".");
  git("commit", "-qm", "p");
  await checkpoint(repo, "First");
  rmSync(path("p"), { recursive: true });
  put("z", "agent");
  const view = await inspect(repo);
  intercept(t, '*"cat-file --batch"', `printf other > '${path("z")}'`);
  await assert.rejects(restore(repo, view, view.rows[0], idle), /z changed while going back/);
  assert.equal(statSync(path("p")).mode & 0o777, 0o700);
});

test("writing files back gets as long as it needs", async (t) => {
  const { repo, put } = committed(t);
  await checkpoint(repo, "First");
  put("a", "agent");
  await go(repo);
  assert.equal(commands.findLast(({ args }) => args.includes("apply")).timeout, 600000);
});

test("names like Git's own path patterns block nothing", async (t) => {
  const { repo, put, path } = committed(t);
  put(".gitignore", "");
  await checkpoint(repo, "First");
  put(".gitignore", "x\n");
  put(":!a", "odd");
  put("x", "");
  await go(repo, ["x"]);
  assert.throws(() => statSync(path(":!a")));
});

test("a file ignored since is not taken for saved because another name has its content", async (t) => {
  const { repo, git, put, path } = committed(t);
  put("env", "public");
  git("add", "env");
  await checkpoint(repo, "First");
  git("rm", "-q", "--cached", "env");
  put(".git/info/exclude", "env\n");
  rmSync(path("env"));
  put("copy", "secret");
  linkSync(path("copy"), path("env"));
  await assert.rejects(go(repo), /track env again/);
});

for (const edited of ["after", "before and after"]) {
  test(`a file renamed in case only and edited ${edited} the checkpoint comes back and undoes`, async (t) => {
    const { repo, git, put, path } = committed(t);
    if (!folds(path)) return t.skip("This disk tells the names apart.");
    put("É.txt", "one");
    git("add", ".");
    git("commit", "-qm", "named");
    if (edited !== "after") renameSync(path("É.txt"), path("é.txt"));
    await checkpoint(repo, "First");
    if (edited === "after") renameSync(path("É.txt"), path("é.txt"));
    put("é.txt", "two");
    git("add", "a");
    const state = git("status", "--porcelain");
    await go(repo);
    assert.equal(readFileSync(path("é.txt"), "utf8"), "one");
    await go(repo);
    assert.equal(readFileSync(path("é.txt"), "utf8"), "two");
    assert.equal(git("status", "--porcelain"), state);
  });
}

test("a file only Git's index spells in another case comes back", async (t) => {
  const { repo, git, put, path } = committed(t);
  if (!folds(path)) return t.skip("This disk tells the names apart.");
  put("Read", "one");
  git("add", ".");
  git("commit", "-qm", "named");
  await checkpoint(repo, "First");
  git("mv", "-f", "Read", "read");
  renameSync(path("read"), path("Read"));
  put("Read", "two");
  await go(repo);
  assert.equal(readFileSync(path("Read"), "utf8"), "one");
  await go(repo);
  assert.equal(readFileSync(path("Read"), "utf8"), "two");
});

test("a folder renamed in case only asks nothing about what stays ignored", async (t) => {
  const { repo, git, put, path } = committed(t);
  if (!folds(path)) return t.skip("This disk tells the names apart.");
  mkdirSync(path("Dir"));
  put("Dir/.gitignore", "env\n");
  put("Dir/x", "x");
  git("add", ".");
  git("commit", "-qm", "dir");
  await checkpoint(repo, "First");
  git("mv", "Dir", "between");
  git("mv", "between", "dir");
  put("dir/env", "secret");
  await go(repo);
  assert.equal(readFileSync(path("dir/env"), "utf8"), "secret");
});

for (const kind of ["file", "folder"]) {
  test(`shared ignore rules behind a link to another ${kind} are asked about`, async (t) => {
    const { repo, git, put, path } = committed(t);
    for (const name of ["one", "two"]) {
      if (kind === "folder") mkdirSync(path(name));
      put(kind === "folder" ? name + "/ignore" : name, name === "one" ? "*.log\n" : "secret\n");
    }
    symlinkSync("one", path("cfg"));
    git("config", "core.excludesFile", kind === "folder" ? "cfg/ignore" : "cfg");
    git("add", ".");
    git("commit", "-qm", "rules");
    await checkpoint(repo, "First");
    rmSync(path("cfg"), { recursive: true });
    symlinkSync("two", path("cfg"));
    put(kind === "folder" ? "two/ignore" : "two", "secret\n*.log\n");
    put("secret", "mine");
    await go(repo, ["secret"]);
  });
}
