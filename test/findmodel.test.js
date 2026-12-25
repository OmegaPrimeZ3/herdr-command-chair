import test from "node:test";
import assert from "node:assert/strict";
import { find, remember, segments, settle } from "../mods/command-chair/findmodel.js";

const entry = (kind, title, more = {}) => ({ id: `${kind}:${title}`, kind, title, detail: "", words: "", rank: 0, ...more });
const titles = (rows) => rows.map((r) => r.title);

test("starts of words come before inside words, which come before letters in order", () => {
  const rows = find([
    entry("issue", "Far bigger enclosure"),
    entry("issue", "Afresh start"),
    entry("issue", "Fresh coat"),
  ], "fre");
  assert.deepEqual(titles(rows), ["Fresh coat", "Afresh start", "Far bigger enclosure"]);
});

test("letters in order find a title, and the matched ones are lit", () => {
  const [row] = find([entry("agent", "Refund webhooks"), entry("agent", "Checkout redesign")], "rfw");
  assert.equal(row.title, "Refund webhooks");
  assert.deepEqual(row.lit, [0, 2, 7]);
  assert.deepEqual(segments("Refund", [0, 2]), [
    { text: "R", on: true }, { text: "e", on: false }, { text: "f", on: true }, { text: "und", on: false },
  ]);
});

test("every typed word has to be there, in the title or the other words", () => {
  const all = [entry("agent", "Refund webhooks", { words: "codex storefront" }), entry("agent", "Refund totals")];
  assert.deepEqual(titles(find(all, "refund codex")), ["Refund webhooks"]);
  assert.deepEqual(find(all, "refund zebra"), []);
});

test("a title match beats one in the other words", () => {
  const all = [entry("agent", "Other", { words: "tax" }), entry("command", "Tax report")];
  assert.deepEqual(titles(find(all, "tax")), ["Tax report", "Other"]);
});

test("equal matches go by kind, then the urgent and the recent, then their own order", () => {
  const all = [
    entry("command", "go a"),
    entry("agent", "go b", { rank: 2 }),
    entry("agent", "go c", { rank: 1 }),
    entry("agent", "go d", { rank: 3 }),
    entry("agent", "go e", { rank: 4, waiting: true }),
  ];
  assert.deepEqual(titles(find(all, "go", ["agent:go d"])), ["go e", "go d", "go c", "go b", "go a"]);
});

test("a leading sign narrows to one kind", () => {
  const all = [
    entry("command", "Show Git"), entry("issue", "#128 Show tax", { words: "#128" }),
    entry("agent", "Show-off"), entry("file", "show.js"),
  ];
  assert.deepEqual(titles(find(all, ">sho")), ["Show Git"]);
  assert.deepEqual(titles(find(all, "#128")), ["#128 Show tax"]);
  assert.deepEqual(titles(find(all, "@ sho")), ["Show-off"]);
  assert.deepEqual(titles(find(all, "/")), ["show.js"]);
});

test("at most 8 of a kind and 40 in all", () => {
  const kinds = ["agent", "space", "issue", "worktree", "branch", "file"];
  const all = kinds.flatMap((kind) => Array.from({ length: 12 }, (_, i) => entry(kind, `same ${kind} ${i}`)));
  const rows = find(all, "same");
  assert.equal(rows.length, 40);
  assert.equal(rows.filter((r) => r.kind === "agent").length, 8);
});

test("nothing typed: the agents by urgency, then the last five places gone to", () => {
  const all = [
    entry("agent", "quiet", { rank: 9 }), entry("agent", "asking later", { rank: 2, waiting: true }),
    entry("agent", "asking first", { rank: 1, waiting: true }),
    ...[1, 2, 3, 4, 5, 6].map((n) => entry("branch", `b${n}`)),
  ];
  const recent = ["branch:b6", "branch:gone", "agent:quiet", "branch:b1", "branch:b2", "branch:b3", "branch:b4", "branch:b5"];
  assert.deepEqual(titles(find(all, "  ", recent)), ["asking first", "asking later", "quiet", "b6", "b1", "b2", "b3", "b4"]);
});

test("an exact key comes before a longer one that starts the same", () => {
  const all = [
    entry("issue", "#680 Later", { key: "#680", rank: 0 }), entry("issue", "#68 Find anything", { key: "#68", rank: 1 }),
    entry("issue", "PROJ-70 Later", { key: "PROJ-70", rank: 2 }), entry("issue", "PROJ-7 Sooner", { key: "PROJ-7", rank: 3 }),
    entry("agent", "68 agents", {}),
  ];
  assert.equal(find(all, "#68")[0].title, "#68 Find anything");
  assert.equal(find(all, "68")[0].title, "#68 Find anything");
  assert.equal(find(all, "proj-7")[0].title, "PROJ-7 Sooner");
});

test("what was gone to is kept latest first, once, five of them", () => {
  assert.deepEqual(remember(["a", "b", "c", "d", "e"], "c"), ["c", "a", "b", "d", "e"]);
  assert.deepEqual(remember(["a", "b", "c", "d", "e"], "f"), ["f", "a", "b", "c", "d"]);
});

test("late results don't move the selected row", () => {
  const rows = (...ids) => ids.map((id) => ({ id }));
  assert.deepEqual(settle(rows("a", "b", "c"), rows("x", "a", "c", "b"), "b"), rows("a", "b", "x", "c"));
  assert.deepEqual(settle(rows("a", "b"), rows("x", "a"), "b"), rows("x", "a"), "the selected one is gone");
  assert.deepEqual(settle([], rows("x"), null), rows("x"));
});
