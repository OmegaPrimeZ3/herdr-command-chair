import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { hunkPatch, parseDiff } from "../mods/command-chair/difftext.js";

const stub = new URL("./herdr-stub.js", import.meta.url).href;
register(`data:text/javascript,export const resolve = (name, at, next) => name === "herdr" ? { url: "${stub}", shortCircuit: true } : next(name, at);`);
const { readDiff } = await import("../mods/command-chair/repo.js");
const { linesOf, movable, moveHunk } = await import("../mods/command-chair/stagehunk.js");

function setup(t) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "command-chair-")));
  t.after(() => rmSync(cwd, { recursive: true }));
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" });
  git("init", "-q", "-b", "main");
  for (const [key, value] of [["user.name", "me"], ["user.email", "me@example.com"], ["commit.gpgsign", "false"], ["core.autocrlf", "false"]]) git("config", key, value);
  const repo = { root: cwd, main: cwd, on: null };
  const write = (file, text) => {
    mkdirSync(dirname(join(cwd, file)), { recursive: true });
    writeFileSync(join(cwd, file), text);
  };
  const read = (file) => readFileSync(join(cwd, file), "utf8");
  const save = (file, text) => {
    write(file, text);
    git("add", "-A");
    git("commit", "-qm", "Save");
  };
  const diff = async (path, staged = false) => {
    const what = { file: { path }, staged };
    const files = parseDiff(linesOf(await readDiff(repo, what)));
    return { what, files, hunks: movable(what, files)?.hunks ?? [] };
  };
  const move = async (path, staged, index = 0) => {
    const { what, hunks } = await diff(path, staged);
    await moveHunk(repo, what, hunks[index]);
  };
  const index = (path) => git("show", `:${path}`);
  return { cwd, git, repo, write, read, save, diff, move, index };
}

const numbered = (edits = {}) => Array.from({ length: 40 }, (_, i) => edits[i + 1] ?? `line ${i + 1}`);
const text = (edits, end = "\n") => numbered(edits).join("\n") + end;

/** Stages the second of two hunks, then takes it back, for a file by this name and with these line ends. */
async function roundTrip(t, path, build = text) {
  const { save, write, read, diff, move, index, git } = setup(t);
  save(path, build({}));
  const edited = build({ 2: "TWO", 39: "THIRTY-NINE" });
  write(path, edited);
  const { files } = await diff(path);
  assert.deepEqual(files.map((f) => [f.path, f.mark, f.added, f.removed, f.hunks.length]), [[path, "M", 2, 2, 2]]);
  await move(path, false, 1);
  assert.equal(index(path), build({ 39: "THIRTY-NINE" }));
  assert.equal((await diff(path)).hunks.length, 1);
  await move(path, false);
  assert.equal(index(path), edited);
  assert.deepEqual((await diff(path)).files, []);
  await move(path, true, 0);
  assert.equal(index(path), build({ 39: "THIRTY-NINE" }));
  await move(path, true);
  assert.equal(git("diff", "--cached"), "");
  assert.equal(read(path), edited);
}

test("one hunk is staged and unstaged, whatever the file is called", async (t) => {
  for (const path of ["a.txt", "a b/c d.txt", "x b/x b", "tab\there.txt", 'quote".txt', "back\\slash.txt", "café.txt", "-dash.txt", "*.txt", "new\nline.txt", "bell\x07.txt"]) {
    await t.test(JSON.stringify(path), (t) => roundTrip(t, path));
  }
});

test("line ends are kept: CRLF, and none at the end of the file", async (t) => {
  await t.test("CRLF", (t) => roundTrip(t, "a.txt", (edits) => `${numbered(edits).join("\r\n")}\r\n`));
  await t.test("no newline", (t) => roundTrip(t, "a.txt", (edits) => text(edits, "")));
  const { save, write, move, index, git } = setup(t);
  save("a.txt", "one\ntwo\n");
  write("a.txt", "one\ntwo");
  await move("a.txt", false);
  assert.equal(index("a.txt"), "one\ntwo");
  await move("a.txt", true);
  assert.equal(git("diff", "--cached"), "");
});

test("lines that look like a diff's own don't confuse it", async (t) => {
  const { save, write, diff, move, index } = setup(t);
  save("a.sql", "-- old\nkeep\n\n");
  write("a.sql", "++ new\nkeep\n\ndiff --git a/x b/x\n@@ -1 +1 @@\n");
  const [file] = (await diff("a.sql")).files;
  assert.deepEqual([file.path, file.added, file.removed, file.hunks.length], ["a.sql", 3, 1, 1]);
  await move("a.sql", false);
  assert.equal(index("a.sql"), "++ new\nkeep\n\ndiff --git a/x b/x\n@@ -1 +1 @@\n");
});

test("the person's own Git settings don't get in the way", async (t) => {
  const settings = [["diff.noprefix", "true"], ["diff.mnemonicPrefix", "true"], ["diff.context", "0"], ["diff.suppressBlankEmpty", "true"], ["apply.whitespace", "fix"], ["apply.ignoreWhitespace", "change"], ["color.ui", "always"], ["diff.upper.textconv", "tr a-z A-Z <"]];
  const { git, save, write, diff, move, index } = setup(t);
  for (const [key, value] of settings) git("config", key, value);
  write(".gitattributes", "*.txt diff=upper\n");
  save("a.txt", text({ 3: "" }));
  write("a.txt", text({ 2: "trailing  \t", 3: "", 39: "last" }));
  assert.equal((await diff("a.txt")).hunks.length, 2);
  await move("a.txt", false);
  assert.equal(index("a.txt"), text({ 2: "trailing  \t", 3: "" }));
});

test("new and deleted files", async (t) => {
  const { git, save, write, read, diff, move, index, repo, cwd } = setup(t);
  save("old.txt", "old\n");
  write("new.txt", "new\n");
  const what = { file: { path: "new.txt", mark: "A", fresh: true }, staged: false };
  const fresh = parseDiff(linesOf(await readDiff(repo, what)));
  assert.deepEqual(fresh.map((f) => [f.path, f.mark, f.added]), [["new.txt", "A", 1]]);
  assert.equal(movable(what, fresh), null, "an untracked file has nothing to stage by hunk");

  git("add", "-N", "new.txt");
  await move("new.txt", false);
  assert.equal(index("new.txt"), "new\n");
  assert.equal((await diff("new.txt", true)).files[0].mark, "A");
  await move("new.txt", true);
  assert.equal(git("status", "--porcelain"), "?? new.txt\n");
  assert.equal(read("new.txt"), "new\n");

  rmSync(join(cwd, "old.txt"));
  assert.equal((await diff("old.txt")).files[0].mark, "D");
  await move("old.txt", false);
  assert.equal(git("diff", "--cached", "--name-status"), "D\told.txt\n");
  await move("old.txt", true);
  assert.equal(git("diff", "--cached"), "");
  assert.equal(git("status", "--porcelain"), " D old.txt\n?? new.txt\n");
});

test("a changed mode stays behind when a hunk is staged, and has no hunk itself", async (t) => {
  const { git, cwd, save, write, diff, move, index } = setup(t);
  save("run.sh", text());
  write("run.sh", text({ 2: "TWO" }));
  chmodSync(join(cwd, "run.sh"), 0o755);
  await move("run.sh", false);
  assert.equal(index("run.sh"), text({ 2: "TWO" }));
  assert.match(git("ls-files", "-s"), /^100644/);
  const { files, hunks } = await diff("run.sh");
  assert.deepEqual([files[0].path, hunks.length], ["run.sh", 0]);
});

test("binary files are named but have no hunks", async (t) => {
  const { save, write, diff } = setup(t);
  save("a b.bin", "\0one");
  write("a b.bin", "\0two");
  const { files, hunks } = await diff("a b.bin");
  assert.deepEqual([files[0].path, files[0].binary, hunks.length], ["a b.bin", true, 0]);
});

test("a file that became a link can't be staged by hunk", async (t) => {
  const { cwd, save, diff } = setup(t);
  save("a.txt", "one\n");
  rmSync(join(cwd, "a.txt"));
  symlinkSync("elsewhere", join(cwd, "a.txt"));
  const { files, hunks } = await diff("a.txt");
  assert.deepEqual([files.map((f) => f.mark), hunks], [["D", "A"], []]);
});

test("a commit lists its files, and a hunk of a renamed one makes a patch Git takes", async (t) => {
  const { git, cwd, repo, save, write, index } = setup(t);
  write("gone.txt", "gone\n");
  write("pic.bin", "\0one");
  save("old name.txt", text());
  renameSync(join(cwd, "old name.txt"), join(cwd, "new\tname.txt"));
  rmSync(join(cwd, "gone.txt"));
  write("pic.bin", "\0two");
  save("new\tname.txt", text({ 2: "TWO", 39: "LAST" }));
  const files = parseDiff(linesOf(await readDiff(repo, { hash: "HEAD" })));
  assert.deepEqual(files.map((f) => [f.path, f.oldPath, f.mark, f.added, f.removed, f.binary]), [
    ["gone.txt", null, "D", 0, 1, false],
    ["new\tname.txt", "old name.txt", "R", 2, 2, false],
    ["pic.bin", null, "M", 0, 0, true],
  ]);
  git("reset", "-q", "--hard", "HEAD~1");
  const patch = hunkPatch(files[1], files[1].hunks[1]);
  execFileSync("git", ["apply", "--cached"], { cwd, input: patch });
  assert.equal(index("new\tname.txt"), text({ 39: "LAST" }));
  execFileSync("git", ["apply", "--cached", "--reverse"], { cwd, input: patch });
  assert.equal(git("diff", "--cached"), "");
});

test("a conflicted file's diff is read but not staged by hunk", async (t) => {
  const { git, save, diff } = setup(t);
  save("a b.txt", "one\n");
  git("switch", "-qc", "x");
  save("a b.txt", "theirs\n");
  git("switch", "-q", "main");
  save("a b.txt", "ours\n");
  assert.throws(() => git("merge", "x"));
  const { files, hunks } = await diff("a b.txt");
  assert.deepEqual([files[0].path, files[0].combined, files[0].hunks.length, files[0].added, files[0].removed], ["a b.txt", true, 1, 5, 0]);
  assert.deepEqual(hunks, []);
});

test("a hunk that changed since says so and changes nothing", async (t) => {
  const { git, repo, save, write, read, diff } = setup(t);
  save("a.txt", text());
  write("a.txt", text({ 2: "TWO" }));
  const { what, hunks } = await diff("a.txt");
  const later = text({ 2: "something else" });
  write("a.txt", later);
  await assert.rejects(moveHunk(repo, what, hunks[0]), /has changed since this was read, so nothing was staged/);
  assert.equal(git("diff", "--cached"), "");
  assert.equal(read("a.txt"), later);

  git("add", "a.txt");
  const staged = await diff("a.txt", true);
  git("reset", "-q");
  await assert.rejects(moveHunk(repo, staged.what, staged.hunks[0]), /nothing was unstaged/);
  assert.equal(git("diff", "--cached"), "");
});

test("long lines and hunks are staged whole, or not at all", async (t) => {
  const { git, repo, save, write, diff, move, index } = setup(t);
  save("a.txt", "one\n");
  const long = `${"😀é".repeat(40000)}\n`;
  write("a.txt", long);
  await move("a.txt", false);
  assert.equal(index("a.txt"), long);
  write("a.txt", "x".repeat(300000));
  await assert.rejects(move("a.txt", false), /too long to move by itself\. Stage the whole file/);
  assert.equal(index("a.txt"), long);
  write("a.txt", Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]));
  const { what, hunks } = await diff("a.txt");
  await assert.rejects(moveHunk(repo, what, hunks[0]), /UTF-8/);
  git("reset", "-q");
  assert.equal(git("diff", "--cached"), "");
});
