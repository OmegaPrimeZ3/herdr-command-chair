import test from "node:test";
import assert from "node:assert/strict";
import { DAY_MS, MOST_SPANS, duration, observe, pack, prune, resume, rows, sentence, summary, ticks, unpack } from "../mods/command-chair/timelinemodel.js";

const MIN = 60000;
const body = (id, status, more = {}) => ({ id, name: id, parent: null, program: null, status, ...more });
const brief = (spans) => spans.map((s) => [s.id, s.status, s.from, s.to]);

test("a change of state closes the stretch and opens the next", () => {
  let spans = observe([], [body("a", "working")], 1000);
  assert.deepEqual(brief(spans), [["a", "working", 1000, null]]);
  assert.equal(observe(spans, [body("a", "working")], 2000), spans, "nothing changed, so nothing to write");
  spans = observe(spans, [body("a", "blocked")], 3000);
  assert.deepEqual(brief(spans), [["a", "working", 1000, 3000], ["a", "blocked", 3000, null]]);
});

test("an agent that exits has its stretch closed", () => {
  const spans = observe(observe([], [body("a", "working")], 1000), [], 5000);
  assert.deepEqual(brief(spans), [["a", "working", 1000, 5000]]);
});

test("a new name is kept without a new stretch", () => {
  const spans = observe([], [body("a", "working")], 1000);
  const renamed = observe(spans, [body("a", "working", { name: "Fix login" })], 2000);
  assert.deepEqual([renamed.length, renamed[0].name], [1, "Fix login"]);
});

test("time the app was away is a gap, never work", () => {
  const open = observe([], [body("a", "working"), body("b", "working")], 1000);
  const back = resume(open, 4000);
  assert.deepEqual(brief(back), [["a", "working", 1000, 4000], ["b", "working", 1000, 4000]]);
  // The agents aren't all known at once after a start.
  const some = observe(back, [], 9000);
  const later = observe(some, [body("a", "working")], 10000);
  assert.deepEqual(brief(later.slice(2)), [["a", "away", 4000, 10000], ["a", "working", 10000, null]]);
});

test("a stretch can't end before it began", () => {
  assert.equal(resume(observe([], [body("a", "idle")], 5000), 100)[0].to, 5000);
});

test("what's older than a day is dropped, and there are never too many", () => {
  const old = { id: "a", name: "a", parent: null, program: null, status: "idle", from: 0, to: 10 };
  const running = { ...old, id: "b", to: null };
  assert.deepEqual(prune([old, running], DAY_MS + 11).map((s) => s.id), ["b"]);
  const many = Array.from({ length: MOST_SPANS + 5 }, (_, i) => ({ ...old, id: `x${i}`, from: i, to: i + 1 }));
  const kept = prune([running, ...many], MOST_SPANS + 10);
  assert.equal(kept.length, MOST_SPANS);
  assert.equal(kept[0].id, "b", "one still going on is kept");
  assert.equal(kept[1].id, "x6", "the oldest go first");
});

test("it survives being written and read, without the end of an open stretch", () => {
  const claude = { name: "Claude Code", icon: "icons/claude.svg", tint: false };
  const spans = resume(observe([], [body("a", "working", { program: claude, name: "Lead" })], 1000), 2000)
    .concat({ id: "h", name: "helper", parent: "a", program: null, status: "blocked", from: 3000, to: null });
  const read = unpack(pack(spans, 8000));
  assert.equal(read.seen, 8000);
  assert.deepEqual(read.spans, spans);
});

test("a file that can't be read gives an empty timeline", () => {
  for (const text of [null, "", "{", "[]", '{"v":1,"spans":5}', '{"v":99}']) {
    assert.deepEqual(unpack(text), { spans: [], seen: null }, String(text));
  }
});

const span = (id, status, from, to, parent = null) => ({ id, name: id, parent, program: null, status, from: from * MIN, to: to === null ? null : to * MIN });

test("rows cover the range, with helpers under who launched them", () => {
  const got = rows([
    span("lead", "working", 0, 30),
    span("other", "idle", 5, 40),
    span("helper", "working", 10, 20, "lead"),
    span("gone", "working", 0, 2),
    span("lead", "blocked", 30, null),
  ], 8 * MIN, 40 * MIN);
  assert.deepEqual(got.map((r) => [r.id, r.depth]), [["lead", 0], ["helper", 1], ["other", 0]]);
  assert.deepEqual(got[0].stretches.map((s) => [s.status, s.from / MIN, s.to / MIN, s.start / MIN, s.length / MIN]),
    [["working", 8, 30, 0, 30], ["blocked", 30, 40, 30, 10]]);
  assert.equal(got[0].totals.working, 22 * MIN);
  assert.equal(got[0].totals.blocked, 10 * MIN);
});

test("a helper whose lead isn't in the range is listed by itself", () => {
  assert.deepEqual(rows([span("h", "working", 0, 9, "nobody")], 0, 10 * MIN).map((r) => r.depth), [0]);
});

test("it says how long people were waited for, and the longest wait", () => {
  const got = rows([span("Refund webhooks", "blocked", 0, 6), span("b", "blocked", 0, 5), span("b", "blocked", 7, 10), span("c", "error", 0, 30)], 0, 30 * MIN);
  const sum = summary(got);
  assert.equal(sum.waited, 14 * MIN);
  assert.equal(sentence(sum), "Waited for you 14 min in all. Longest: Refund webhooks, 6 min.");
  assert.equal(sentence(summary([])), "No agent has had to wait for you.");
});

test("lengths read plainly", () => {
  assert.deepEqual([500, 40000, 6 * MIN, 60 * MIN, 80 * MIN].map(duration), ["1 sec", "40 sec", "6 min", "1 h", "1 h 20 min"]);
});

test("time marks fall on round local times inside the range", () => {
  const from = new Date(2026, 0, 5, 9, 7).getTime();
  const marks = ticks(from, from + 60 * MIN);
  assert.deepEqual(marks.map((m) => new Date(m).getMinutes()), [15, 30, 45, 0]);
});
