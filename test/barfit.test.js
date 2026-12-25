import test from "node:test";
import assert from "node:assert/strict";
import { barShows, boardWraps, headerSize, moreMark, rangesFold, tabFit, tallies } from "../mods/command-chair/barfit.js";

test("what goes from the bar as it narrows: count words, then names and labels, then counts", () => {
  assert.deepEqual(barShows(1500), { words: true, roomy: true, counts: true });
  assert.deepEqual(barShows(1499), { words: false, roomy: true, counts: true });
  assert.deepEqual(barShows(1199), { words: false, roomy: false, counts: true });
  assert.deepEqual(barShows(899), { words: false, roomy: false, counts: false });
  assert.deepEqual(barShows(undefined), barShows(1800), "before it's measured");
});

test("all tabs show while each has 76px and the gap before it", () => {
  assert.deepEqual(tabFit(8 * 80 + 28, 8, 0), { shown: [0, 1, 2, 3, 4, 5, 6, 7], more: [] });
  assert.equal(tabFit(undefined, 40, 0).shown.length, 40, "before it's measured");
});

test("the rest go behind more, and the active tab takes the last shown place", () => {
  assert.deepEqual(tabFit(8 * 80 + 27, 8, 0), { shown: [0, 1, 2, 3, 4, 5], more: [6, 7] });
  assert.deepEqual(tabFit(108 + 3 * 80, 8, 6), { shown: [0, 1, 6], more: [2, 3, 4, 5, 7] });
  assert.deepEqual(tabFit(50, 3, 2), { shown: [2], more: [0, 1] }, "one always shows");
});

test("more has the most urgent mark behind it", () => {
  assert.equal(moreMark(["idle", "working", "done", "error", "blocked"]), "blocked");
  assert.equal(moreMark(["working", "done", "error"]), "error");
  assert.equal(moreMark(["working", "done"]), "done");
  assert.equal(moreMark(["idle", null, "working"]), "working");
  assert.equal(moreMark(["idle", null]), undefined);
});

test("counts are the ones above zero, errors first", () => {
  assert.deepEqual(tallies({ working: 6, blocked: 2, error: 1, done: 2, idle: 0, unknown: 4 }),
    [{ status: "error", text: "1 error", count: 1 }, { status: "working", text: "6 working", count: 6 }, { status: "done", text: "2 done", count: 2 }]);
  assert.equal(tallies({ error: 2, working: 0, done: 0, idle: 0 })[0].text, "2 errors");
  assert.deepEqual(tallies({ error: 0, working: 0, done: 0, idle: 0 }), []);
});

test("a view's header labels all views, the shown one, or folds them into one button", () => {
  assert.deepEqual([800, 799, 640, 639, undefined].map(headerSize), ["full", "short", "short", "menu", "full"]);
});

test("the timeline's ranges fold into one button where four don't fit", () => {
  assert.deepEqual([640, 639, 300].map((w) => rangesFold(w, false)), [false, true, true]);
  assert.deepEqual([900, 899].map((w) => rangesFold(w, true)), [false, true], "Show terminals takes room");
  assert.equal(rangesFold(undefined, true), false);
});

test("under 400 the board's filters take a row of their own", () => {
  assert.deepEqual([400, 399, 300, undefined].map(boardWraps), [false, true, true, false]);
});

test("what tabFit shows fits at 76px a tab, with the gaps, \"more\" and +", () => {
  for (let room = 188; room < 1400; room += 1) {
    const { shown, more } = tabFit(room, 12, 0);
    const parts = [...shown.map(() => 76), ...(more.length ? [76] : []), 28];
    assert.ok(parts.reduce((a, b) => a + b) + 4 * (parts.length - 1) <= room, `${room}`);
  }
});
