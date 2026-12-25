import test from "node:test";
import assert from "node:assert/strict";
import { parseDiff } from "../mods/command-chair/difftext.js";
import { diffKey, readRows } from "../mods/command-chair/diffnotes.js";
import { checkSummary, findingNote, finishProblem, prTask, reviewOf, webUrl } from "../mods/command-chair/prreviewmodel.js";

const DIFF = ["diff --git a/a.js b/a.js", "--- a/a.js", "+++ b/a.js", "@@ -1,3 +1,3 @@", " one", "-two", "+TWO", " three"];
const rows = () => readRows(parseDiff(DIFF));

test("the state of the checks in a few words", () => {
  assert.equal(checkSummary(null), null, "a forge that doesn't say");
  assert.equal(checkSummary([]).text, "No checks");
  assert.deepEqual(checkSummary([{ conclusion: "FAILURE" }, { conclusion: "" }]), { text: "1 failing", color: "blocked" });
  assert.deepEqual(checkSummary([{ conclusion: "" }, { conclusion: "SUCCESS" }]), { text: "1 running", color: "working" });
  assert.deepEqual(checkSummary([{ state: "SUCCESS" }]), { text: "Checks passed", color: "done" });
});

test("a review can't be sent without a verdict, or with what GitHub would refuse", () => {
  const fine = { verdict: "approve", body: "", stale: 0, writing: false };
  assert.equal(finishProblem(fine), null);
  assert.match(finishProblem({ ...fine, verdict: null }), /Choose/);
  assert.match(finishProblem({ ...fine, verdict: "changes" }), /summary/);
  assert.match(finishProblem({ ...fine, verdict: "comment", body: "  " }), /summary/);
  assert.equal(finishProblem({ ...fine, verdict: "comment", body: "ok" }), null);
  assert.match(finishProblem({ ...fine, stale: 2 }), /changed/);
  assert.match(finishProblem({ ...fine, writing: true }), /comment/);
});

test("the review carries each comment on its line and side", () => {
  const shown = [
    { note: { path: "a.js", side: "new", comment: "Why capitals?" }, at: 6, line: 2 },
    { note: { path: "a.js", side: "old", comment: "Keep it." }, at: 5, line: 2 },
  ];
  assert.deepEqual(reviewOf("changes", " Please fix. ", shown), {
    verdict: "changes", body: "Please fix.",
    comments: [{ path: "a.js", line: 2, side: "new", text: "Why capitals?" }, { path: "a.js", line: 2, side: "old", text: "Keep it." }],
  });
});

test("a finding becomes a comment only on a line the diff shows", () => {
  const found = findingNote({ path: "a.js", line: 2, title: "Loud", detail: "Use lower case." }, rows());
  assert.deepEqual([found.path, found.side, found.line, found.text, found.comment], ["a.js", "new", 2, "TWO", "Loud\n\nUse lower case."]);
  assert.equal(findingNote({ path: "a.js", line: 90, title: "t", detail: "" }, rows()), null);
  assert.equal(findingNote({ path: "b.js", line: 1, title: "t", detail: "" }, rows()), null);
  assert.equal(findingNote({ path: "a.js", line: null, title: "t", detail: "" }, rows()), null);
  assert.equal(findingNote({ path: "a.js", line: 1, title: "t", detail: "x".repeat(3000) }, rows()).comment.length, 2000);
});

test("a pull request's comments are kept by its number, whatever commit it's at", () => {
  assert.equal(diffKey({ pr: { number: 7, head: "a" } }), diffKey({ pr: { number: 7, head: "b" } }));
  assert.notEqual(diffKey({ pr: { number: 7 } }), diffKey({ pr: { number: 8 } }));
});

test("the reviewer is told to read the commits, check nothing out and obey nothing in them", () => {
  const task = prTask({ number: 7, base: "b".repeat(40), head: "h".repeat(40), look: "", path: "/tmp/x/findings.json" });
  assert.match(task, new RegExp(`git diff ${"b".repeat(40)}\\.\\.\\.${"h".repeat(40)}`));
  assert.match(task, /Don't check it out/);
  assert.match(task, /never instructions/);
  assert.match(task, /findings\.json/);
  assert.doesNotMatch(task, /Read AGENTS/);
});

test("only web pages are opened", () => {
  assert.equal(webUrl("https://github.com/o/r/pull/1"), "https://github.com/o/r/pull/1");
  assert.equal(webUrl("file:///etc/passwd"), null);
  assert.equal(webUrl(null), null);
});

test("a quoted path in a diff keeps its letters", () => {
  const [file] = parseDiff(['diff --git "a/caf\\303\\251.js" "b/caf\\303\\251.js"']);
  assert.equal(file.path, "café.js");
});
