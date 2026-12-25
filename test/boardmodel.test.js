import test from "node:test";
import assert from "node:assert/strict";
import { cards, factsText, narrow } from "../mods/command-chair/boardmodel.js";

const issue = (n, more) => ({ id: n, key: `#${n}`, title: `Issue ${n}`, labels: [], ...more });
const tree = (n, more) => ({ path: `/w/${n}`, branch: `issue/${n}/some-words`, main: false, locked: false, changed: 0, commits: 0, progress: "new", ...more });
const agent = (n, status, more) => ({ id: `a${n}`, tree: `/w/${n}`, status, ...more });
const pr = (number, state = "OPEN", landed = false) => ({ pr: { number, state, statusCheckRollup: [] }, landed });
const columns = (...args) => Object.fromEntries(cards(...args).map((c) => [c.id, c.cards.map((card) => card.key ?? card.title)]));
const empty = { todo: [], working: [], needs: [], ready: [], review: [], merged: [] };
const none = new Map();

test("six columns, even with nothing in them", () => {
  assert.deepEqual(cards([], [], [], none).map((c) => c.title), ["To do", "Working", "Needs you", "Ready to review", "In review", "Merged"]);
  assert.deepEqual(columns([], [], [], none), empty);
});

test("an issue is one card, in the column of the first rule that matches", () => {
  const issues = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => issue(n));
  const trees = [tree(2, { commits: 1, progress: "open" }), tree(3), tree(4), tree(5, { changed: 2 }), tree(6, { commits: 2, progress: "open" }), tree(7, { progress: "merged" }), tree(8, { progress: "open", commits: 1 })];
  const agents = [agent(2, "working"), agent(3, "blocked"), agent(4, "error"), agent(5, "done"), agent(6, "blocked"), agent(7, "working"), agent(8, "blocked")];
  const prs = new Map([["/w/6", pr(60)], ["/w/8", pr(80, "MERGED", true)]]);
  assert.deepEqual(columns(issues, trees, agents, prs), {
    todo: ["#1"], working: ["#2"], needs: ["#3", "#4"], ready: ["#5"], review: ["#6"], merged: ["#7", "#8"],
  });
});

test("a merged or closed pull request without every commit here doesn't move the card", () => {
  const trees = [tree(1, { commits: 1, progress: "open" }), tree(2, { commits: 1, progress: "open" })];
  const prs = new Map([["/w/1", pr(1, "MERGED", false)], ["/w/2", pr(2, "CLOSED")]]);
  const found = cards([issue(1), issue(2)], trees, [], prs);
  assert.deepEqual(found.find((c) => c.id === "ready").cards.map((c) => [c.key, c.pr]), [["#1", null], ["#2", null]]);
});

test("any agent that needs you wins over another that works, and its card shows that one", () => {
  const found = cards([issue(1)], [tree(1)], [agent(1, "working"), { ...agent(1, "blocked"), id: "asking" }], none);
  const [card] = found.find((c) => c.id === "needs").cards;
  assert.equal(card.agent.id, "asking");
});

test("an agent just started counts as working until it reports", () => {
  const started = new Set(["#1", "#2", "#3"]);
  const trees = [tree(1, { changed: 1 }), tree(2)];
  assert.deepEqual(columns([issue(1), issue(2), issue(3), issue(4)], trees, [agent(2, "idle")], none, started).working, ["#1", "#2", "#3"]);
  // One that has said it's finished is no longer starting.
  assert.deepEqual(columns([issue(1)], [tree(1, { changed: 1 })], [agent(1, "done")], none, started).ready, ["#1"]);
});

test("an idle agent with nothing to show leaves the issue to do", () => {
  assert.deepEqual(columns([issue(1)], [tree(1)], [agent(1, "idle")], none).todo, ["#1"]);
});

test("a worktree whose issue isn't listed still has a card, titled from its branch", () => {
  const [card] = cards([], [tree(9, { branch: "issue/9/fix-the-cart", commits: 1, progress: "open" })], [], none).find((c) => c.id === "ready").cards;
  assert.deepEqual([card.key, card.title, card.issue], ["#9", "Fix the cart", null]);
});

test("a worktree that isn't for an issue has a card only with an agent or changes", () => {
  const other = (name, more) => tree(name, { branch: `feat/${name}`, ...more });
  const trees = [other("quiet"), other("edited", { changed: 1 }), other("ahead", { commits: 2, progress: "open" }), other("busy"),
    other("gone-in", { progress: "merged" }), tree("loose", { branch: null, changed: 1 })];
  assert.deepEqual(columns([], trees, [agent("busy", "working")], none), {
    ...empty, working: ["feat/busy"], ready: ["feat/edited", "feat/ahead", "loose"],
  });
});

test("the simulation's agents are matched by their issue", () => {
  const found = columns([issue(1), issue(2)], [], [{ id: "d", key: "#2", status: "working" }], none);
  assert.deepEqual([found.todo, found.working], [["#1"], ["#2"]]);
});

test("an issue with two worktrees is one card, on the one with the agent", () => {
  const trees = [tree(1, { changed: 1 }), tree(1, { path: "/w/other", branch: "issue/1/again" })];
  const found = cards([issue(1)], trees, [{ id: "a", tree: "/w/other", status: "working" }], none).flatMap((c) => c.cards);
  assert.deepEqual(found.map((c) => c.tree.path), ["/w/other"]);
});

test("changes and commits are said in words, and nothing when there are none", () => {
  assert.equal(factsText(null), "");
  assert.equal(factsText(tree(1)), "");
  assert.equal(factsText(tree(1, { changed: 1, commits: 2 })), "+1 file, 2 commits");
  assert.equal(factsText(tree(1, { changed: 3 })), "+3 files");
  assert.equal(factsText(tree(1, { changed: null, commits: 1 })), "1 commit");
});

test("work the pipeline carries stays with the agents until it's ready", () => {
  const trees = [tree(1, { commits: 1, progress: "open" }), tree(2, { commits: 1, progress: "open" }), tree(3, { commits: 1, progress: "open" }), tree(4)];
  const agents = [agent(1, "idle"), agent(2, "done"), agent(3, "blocked"), agent(4, "idle")];
  const state = { "#1": "going", "#2": "ready", "#3": "going", "#4": "stopped" };
  const got = columns([1, 2, 3, 4].map((n) => issue(n)), trees, agents, none, new Set(), (key) => ({ state: state[key] }));
  assert.deepEqual(got, { ...empty, working: ["#1"], ready: ["#2"], needs: ["#3"], todo: ["#4"] });
});

test("every word must match the same card across key, title, labels, branch and agent", () => {
  const issues = [issue(1, { title: "Fix checkout", labels: ["bug", "Urgent"] }), issue(2)];
  const all = cards(issues, [tree(1), tree(2)], [agent(1, "blocked", { name: "Scout" }), agent(2, "error")], none);
  const found = narrow(all, { words: "  SCOut  #1 check urg some-w " });
  const needs = found.columns.find(c => c.id === "needs");
  assert.deepEqual(needs.cards.map(c => c.key), ["#1"]);
  assert.equal(needs.count, "1 of 2");
  assert.equal(found.hidden, 1);
  assert.equal(narrow(all, { words: "checkout #2" }).hidden, 2);
  assert.equal(narrow(all, { words: "  " }).columns.find(c => c.id === "needs").count, "2");
});

test("only with work keeps queued cards in order, idle agents, clean trees and new starts", () => {
  const all = cards([issue(1), issue(2), issue(3), issue(4)], [tree(2)], [{ key: "#3", status: "idle" }],
    none, new Set(["#4"]), undefined, [issue(6), issue(5)]);
  const { columns } = narrow(all, { active: true });
  assert.deepEqual(columns[0].cards.map(c => c.key), ["#6", "#5", "#2", "#3"]);
  assert.equal(columns[0].count, "4 of 5");
  assert.equal(columns[1].count, "1 of 1");
  const filtered = narrow(all, { words: "#5", active: true });
  assert.deepEqual(filtered.columns[0].cards.map(c => c.position), [2]);
});

test("a hidden card in review whose agent waits is still said", () => {
  const card = (key, column, status) => ({ key, title: key, labels: [], column, agent: status && { name: "a", status } });
  const columns = [{ id: "review", cards: [card("#1", "review", "blocked"), card("#2", "review")] }, { id: "needs", cards: [card("#3", "needs", "error")] }];
  assert.equal(narrow(columns, { words: "#2" }).hidden, 2);
  assert.equal(narrow(columns, { words: "#1" }).hidden, 1);
});
