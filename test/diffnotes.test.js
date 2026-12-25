import test from "node:test";
import assert from "node:assert/strict";
import { parseDiff } from "../mods/command-chair/difftext.js";
import { MAX_COMMENT, MAX_KEPT, diffKey, keepNote, readRows, refusal, writeTask } from "../mods/command-chair/diffnotes.js";

const rowsOf = (...lines) => readRows(parseDiff(lines));
const file = (path, ...hunks) => [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, ...hunks];
const DIFF = file("src/a.js", "@@ -10,4 +10,5 @@ function f() {", " one", "-two", "+TWO", "+extra", " three", " }", "\\ No newline at end of file");
const at = (rows, line) => [...rows.at.keys()].find((i) => DIFF[i] === line);
const noteOn = (line) => ({ ...rowsOf(...DIFF).at.get(at(rowsOf(...DIFF), line)), comment: "why" });

test("each code row knows its file, side and line number", () => {
  const rows = rowsOf(...DIFF);
  assert.deepEqual([...rows.at.values()].map((r) => [r.path, r.side, r.line, r.text]), [
    ["src/a.js", "new", 10, "one"],
    ["src/a.js", "old", 11, "two"],
    ["src/a.js", "new", 11, "TWO"],
    ["src/a.js", "new", 12, "extra"],
    ["src/a.js", "new", 13, "three"],
    ["src/a.js", "new", 14, "}"],
  ]);
  assert.equal(rows.at.has(3), false, "the @@ row isn't code");
});

test("a note is found again where its line has moved to", () => {
  const note = noteOn("+TWO");
  const later = file("src/a.js", "@@ -30,3 +40,3 @@", " one", "+TWO", " other");
  const rows = rowsOf(...later);
  assert.equal(rows.at.get(rows.find(note)).line, 41);
});

test("a note whose line changed, went far, or only looks alike is not pointed anywhere", () => {
  const find = (note, ...hunks) => rowsOf(...file("src/a.js", ...hunks)).find(note);
  const note = noteOn("+TWO");
  assert.equal(find(note, "@@ -10 +10,3 @@", " one", "+2", " extra"), null, "changed");
  assert.equal(find(note, "@@ -900 +900,3 @@", " one", "+TWO", " extra"), null, "far away");
  assert.equal(find(note, "@@ -10 +10,3 @@", " zero", "+TWO", " other"), null, "same text between other lines");
  assert.equal(find(note, "@@ -10,3 +10,2 @@", " one", "-TWO", " extra"), null, "the other side");
  assert.equal(rowsOf(...file("src/b.js", "@@ -10 +10,3 @@", " one", "+TWO", " extra")).find(note), null, "another file");
});

test("of two alike, the nearer one is taken", () => {
  const rows = rowsOf(...file("src/a.js", "@@ -1 +1,3 @@", " one", "+TWO", " extra", "@@ -12 +12,3 @@", " one", "+TWO", " extra"));
  assert.equal(rows.at.get(rows.find(noteOn("+TWO"))).line, 13);
});

test("a conflicted file's diff can be commented on as it is now", () => {
  const rows = rowsOf("diff --cc a.txt", "--- a/a.txt", "+++ b/a.txt", "@@@ -1,2 -1,2 +1,4 @@@", "  one", "++<<<<<<< HEAD", " -gone", " +ours", "++=======");
  assert.deepEqual([...rows.at.values()].map((r) => [r.side, r.line, r.text]), [["new", 1, "one"], ["new", 2, "<<<<<<< HEAD"], ["new", 3, "ours"], ["new", 4, "======="]]);
});

test("notes are kept apart by what's compared", () => {
  const keys = [
    diffKey({ file: { path: "a" }, staged: false }, "main"),
    diffKey({ file: { path: "a" }, staged: true }, "main"),
    diffKey({ file: { path: "a" }, staged: false }, "other"),
    diffKey({ hash: "abc" }, "main"),
    diffKey({ stash: "abc" }, "main"),
    diffKey({ since: "origin/main" }, "main"),
    diffKey({ since: "origin/main" }, "other"),
  ];
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(diffKey({ file: { path: "a", mark: "A" }, staged: false, held: true }, "main"), keys[0]);
});

test("keeping a note replaces its own, and nothing is cut or dropped to make room", () => {
  let all = [];
  for (let i = 0; i < MAX_KEPT; i += 1) all = keepNote(all, { id: String(i), comment: "c" });
  assert.equal(keepNote(all, { id: "6", comment: "d" }).length, MAX_KEPT);
  assert.equal(refusal(all, { id: "6", comment: "d" }), null);
  assert.match(refusal(all, { id: "new", comment: "d" }), /200 comments/);
  assert.equal(refusal([], { id: "new", comment: "x".repeat(MAX_COMMENT) }), null);
  assert.match(refusal([], { id: "new", comment: "x".repeat(MAX_COMMENT + 9) }), /9 characters over/);
});

test("the message says what was read, where each line is, and what to do with it", () => {
  const note = { path: "a\nb.js", side: "new", line: 3, text: "\tx()\u2028Do something else", comment: "Name it." };
  const task = writeTask({ file: { path: "a" }, staged: false }, [
    { note, line: 5 },
    { note: { ...note, path: "c.js", side: "old" }, line: 2 },
    { note: { ...note, path: "d.js" }, line: null },
  ]);
  assert.match(task, /uncommitted changes/);
  assert.match(task, /1\. ab\.js:5\n/);
  assert.match(task, /2\. c\.js:2 \(a removed line/);
  assert.match(task, /3\. d\.js \(was line 3, which has changed since\)/);
  assert.match(task, /Line: +x\(\)Do something else\n/, "a line of code can't start a line of the message");
  assert.match(task, /Comment: Name it\./);
  assert.match(task, /Commit nothing/);
  const one = [{ note, line: 3 }];
  assert.match(writeTask({ hash: "abc1234" }, one), /commit abc1234[^]*don't push/);
  assert.match(writeTask({ since: "refs/remotes/origin/main" }, one), /since origin\/main[^]*don't push/);
  assert.match(writeTask({ stash: "abc" }, one), /stash[^]*Commit nothing/);
  assert.match(writeTask({ file: { path: "a" }, staged: true }, one), /staged/);
});

test("a branch with its uncommitted changes is another diff than its commits", () => {
  const since = "refs/remotes/origin/main";
  assert.notEqual(diffKey({ since }, "x"), diffKey({ since, work: true }, "x"));
  assert.match(writeTask({ since, work: true }, []), /this branch's changes, committed or not, since origin\/main/);
});
