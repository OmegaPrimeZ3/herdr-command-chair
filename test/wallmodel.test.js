import test from "node:test";
import assert from "node:assert/strict";
import { arrange, cleanScreen, counts, dueForRead, grid, inView, isFinished } from "../mods/command-chair/wallmodel.js";

const body = (id, status, more) => ({ id, status, ...more });
const ids = (list) => list.map((b) => b.id);

test("waiting come first, then errors, working, finished and idle", () => {
  const fleet = [body("i", "idle"), body("d", "done"), body("w", "working"), body("u", "unknown"), body("e", "error"), body("b", "blocked")];
  assert.deepEqual(ids(arrange(fleet, new Map()).bodies), ["b", "e", "w", "u", "d", "i"]);
});

test("a tile only moves when its group changes", () => {
  const first = arrange([body("a", "working"), body("b", "working"), body("c", "working")], new Map());
  // The fleet lists them differently now.
  const same = arrange([body("c", "working"), body("a", "working"), body("b", "working")], first.memory);
  assert.deepEqual(ids(same.bodies), ["a", "b", "c"]);
  const asked = arrange([body("a", "working"), body("b", "blocked"), body("c", "working")], same.memory);
  assert.deepEqual(ids(asked.bodies), ["b", "a", "c"]);
  // Back to work, it goes after those already there. A new one does too.
  const back = arrange([body("n", "working"), body("a", "working"), body("b", "working"), body("c", "working")], asked.memory);
  assert.deepEqual(ids(back.bodies), ["a", "c", "n", "b"]);
});

test("finished and idle ones are the ones that can be hidden", () => {
  assert.deepEqual(["blocked", "error", "working", "unknown", "done", "idle"].map((status) => isFinished({ status })),
    [false, false, false, false, true, true]);
});

test("tiles are at least 260 x 120 and fill the space when they fit", () => {
  for (let n = 1; n <= 16; n += 1) {
    for (const [w, h] of [[600, 140], [900, 400], [1400, 800], [2400, 1300]]) {
      const g = grid(n, w, h);
      assert.ok(g.width >= 260 && g.height >= 120, `${n} in ${w} x ${h}`);
      assert.ok(g.columns * g.width + (g.columns - 1) * g.gap <= w, `${n} in ${w} x ${h} is too wide`);
      assert.equal(g.rows, Math.ceil(n / g.columns));
    }
  }
  const one = grid(1, 900, 400);
  assert.deepEqual([one.columns, one.width, one.height], [1, 900, 400]);
  const eight = grid(8, 1400, 800);
  assert.ok(eight.rows * eight.height + (eight.rows - 1) * eight.gap <= 800, "8 fit without scrolling");
});

test("too many to fit make as many columns as there's room for, and scroll", () => {
  const g = grid(16, 600, 300);
  assert.deepEqual([g.columns, g.rows, g.height], [2, 8, 120]);
});

test("in a space narrower than a tile there is one column", () => {
  assert.deepEqual([grid(3, 200, 500).columns, grid(3, 200, 500).width], [1, 200]);
});

test("only the tiles on screen count as shown", () => {
  const g = grid(16, 600, 300); // 2 columns of 120 px, 8 px apart.
  assert.deepEqual(inView(g, 16, 0, 300), [0, 6]);
  assert.deepEqual(inView(g, 16, 260, 300), [4, 10]);
  assert.deepEqual(inView(g, 16, 5000, 300), [16, 16]);
});

const clean = (text, lines = 20, columns = 80) => cleanScreen(text, { lines, columns });

test("escape sequences and trailing blank lines are left out", () => {
  const text = "\x1b[31mred\x1b[0m\x1b]0;title\x07 and \x1b]8;;http://x\x1b\\link\x1b]8;;\x1b\\\r\n\tnext\x07\x1b(B\n\n   \n";
  assert.deepEqual(clean(text), ["red and link", "  next"]);
  assert.deepEqual(clean(""), []);
});

const RULE = "─".repeat(100);

test("an empty input frame and what's under it is left out", () => {
  assert.deepEqual(clean(`Done.\n\n${RULE}\n❯\u00a0\n${RULE}\n  ⏵⏵ auto mode on (shift+tab to cycle)\n`), ["Done."]);
  assert.deepEqual(clean("Done.\n╭──────────╮\n│ >        │\n╰──────────╯\n  ? for shortcuts"), ["Done."]);
  assert.deepEqual(clean(`Done.\n──────── fix-login ──\n> \n${RULE}`), ["Done."]);
  assert.deepEqual(clean("Done.\n> \n\n"), ["Done."]);
});

test("what's under an empty frame stays, but for the hints it knows", () => {
  const box = `${RULE}\n❯\u00a0\n${RULE}`;
  assert.deepEqual(clean(`${box}\nBuild failed\nRetry? [y/N]`), ["Build failed", "Retry? [y/N]"]);
  assert.deepEqual(clean(`Done.\n${box}\n  ⏸ plan mode on (shift+tab to cycle)\n  2 files changed\n  esc to interrupt`), ["Done.", "  2 files changed"]);
});

test("a frame with something in it stays", () => {
  const draft = `Done.\n${RULE}\n❯ and also the tests\n${RULE}`;
  assert.equal(clean(draft, 20, 200).length, 4);
  const question = "╭──────╮\n│ Run it? │\n│ ❯ 1. Yes │\n╰──────╯";
  assert.equal(clean(question).length, 4);
  // Two rules around nothing that looks like a prompt are somebody's output.
  assert.equal(clean(`${RULE}\n\n${RULE}`).length, 3);
});

test("an empty frame far above the bottom is output, not the input", () => {
  const text = `╭───╮\n│ > │\n╰───╯\n${"line\n".repeat(12)}`;
  assert.equal(clean(text).length, 15);
});

test("the last lines that fit are kept, and long ones cut", () => {
  assert.deepEqual(clean("one\ntwo\nthree", 2), ["two", "three"]);
  assert.deepEqual(clean("abcdefghij", 5, 6), ["abcde…"]);
  assert.deepEqual(clean(RULE, 5, 6), ["──────"]);
  assert.deepEqual(clean("😀😀😀😀", 5, 3), ["😀😀…"]);
  assert.deepEqual(clean("text", 0), []);
});

test("a screen is read every 3 seconds, a quiet one every 15, a changed one at once", () => {
  const at = 100000;
  const working = body("w", "working", { since: 1, activity: "a" });
  const idle = body("i", "idle", { since: 1, activity: "" });
  const last = (b) => ({ at, stamp: dueForRead(b, undefined, at).stamp });
  assert.ok(dueForRead(working, undefined, at).due);
  assert.ok(!dueForRead(working, last(working), at + 2999).due);
  assert.ok(dueForRead(working, last(working), at + 3000).due);
  assert.ok(!dueForRead(idle, last(idle), at + 14999).due);
  assert.ok(dueForRead(idle, last(idle), at + 15000).due);
  // Its status changed: no need to wait 15 seconds, but never under 3.
  assert.ok(dueForRead({ ...idle, status: "done", since: 2 }, last(idle), at + 3000).due);
  assert.ok(!dueForRead({ ...idle, since: 2 }, last(idle), at + 1000).due);
  // One that couldn't be read waits too.
  assert.ok(!dueForRead(working, { ...last(working), failed: true }, at + 3000).due);
});

test("the header counts each group there is", () => {
  const fleet = ["blocked", "working", "unknown", "done", "done"].map((status, i) => body(String(i), status));
  assert.deepEqual(counts(fleet).map((c) => c.label), ["1 waiting", "2 working", "2 finished"]);
});

test("a picture's placeholders are left out", () => {
  assert.deepEqual(cleanScreen("one\n \u{10EEEE}\u0305\u{10EEEE}\ntwo", { lines: 9, columns: 40 }), ["one", "two"]);
});
