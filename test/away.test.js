import test from "node:test";
import assert from "node:assert/strict";
import { AWAY_MS, HERE, canOpen, cut, isOver, linesFor, look } from "../mods/command-chair/away.js";

const LEFT = 1000;
const BACK = LEFT + AWAY_MS;
const ABSENCE = { from: LEFT, to: BACK };

const STATUS = { launch: "working", start: "working", blocked: "blocked", error: "error", finish: "done", leave: "working" };
const entry = (at, id, kind, extra = {}) => ({ at: LEFT + at, id, kind, name: id, status: STATUS[kind], issue: null, ...extra });
const body = (id, status, extra = {}) => ({ id, name: id, status, issue: null, ...extra });
/** The lines for entries given oldest first, as "id: text". */
const said = (entries, fleet) => linesFor([...entries].reverse(), ABSENCE, fleet).map((l) => `${l.id}: ${l.text}`);

test("away is 3 minutes without the window being active", () => {
  const gone = look(HERE, false, LEFT);
  assert.deepEqual(gone, { left: LEFT, open: null });
  assert.equal(look(gone, false, LEFT + 5000), gone);
  assert.deepEqual(look(gone, true, BACK - 1), HERE);
  assert.deepEqual(look(gone, true, BACK), { left: null, open: ABSENCE });
});

test("nothing changes while the person stays", () => {
  assert.equal(look(HERE, true, LEFT), HERE);
  const told = { left: null, open: ABSENCE };
  assert.equal(look(told, true, BACK + 5000), told);
});

test("short trips don't add up", () => {
  let state = look(HERE, false, 0);
  state = look(state, true, AWAY_MS - 1);
  state = look(state, false, AWAY_MS);
  assert.deepEqual(look(state, true, AWAY_MS + 10), HERE);
});

test("a dismissed absence doesn't come back, and one still open joins the next", () => {
  const next = look({ left: null, open: null }, false, BACK + 10);
  assert.deepEqual(look(next, true, BACK + 20), HERE);
  assert.deepEqual(look(next, true, BACK + 10 + AWAY_MS).open, { from: BACK + 10, to: BACK + 10 + AWAY_MS });

  const open = look({ left: null, open: ABSENCE }, false, BACK + 10);
  assert.deepEqual(look(open, true, BACK + 20).open, ABSENCE);
  assert.deepEqual(look(open, true, BACK + 10 + AWAY_MS).open, { from: LEFT, to: BACK + 10 + AWAY_MS });
});

test("an app restart while away still counts from when the person left", () => {
  const kept = JSON.parse(JSON.stringify(look(HERE, false, LEFT)));
  assert.deepEqual(look(kept, true, BACK + 60000).open, { from: LEFT, to: BACK + 60000 });
  assert.equal(look(kept, false, BACK), kept);
});

test("who waits comes first, the longest on top, then who finished, then who exited", () => {
  const entries = [
    entry(1, "quiet", "leave", { status: "unknown" }), entry(2, "dead", "leave"), entry(3, "done1", "finish"),
    entry(4, "asks1", "blocked"), entry(5, "done2", "finish"), entry(6, "asks2", "blocked"), entry(7, "last", "leave", { status: "unknown" }),
  ];
  const fleet = [body("asks2", "blocked"), body("asks1", "blocked"), body("done1", "done"), body("done2", "idle")];
  assert.deepEqual(said(entries, fleet), [
    "asks1: needs you", "asks2: needs you", "done2: finished", "done1: finished",
    "dead: exited while working", "last: exited", "quiet: exited",
  ]);
});

test("an error is said after who waits, until the agent goes on", () => {
  const error = entry(1, "a", "error");
  assert.deepEqual(said([error, entry(2, "b", "finish"), entry(3, "c", "blocked")], [body("a", "error"), body("b", "done"), body("c", "blocked")]),
    ["c: needs you", "a: hit an error", "b: finished"]);
  assert.deepEqual(said([error], [body("a", "working")]), []);
  for (const inside of [false, true]) assert.deepEqual(said([error, entry(2, "a", "leave", { status: "error", inside })], []), ["a: hit an error, exited"]);
});

test("only what happened during the absence counts", () => {
  const entries = [entry(-1, "before", "finish"), entry(0, "leaving", "finish"), entry(AWAY_MS, "back", "finish"), entry(AWAY_MS + 1, "after", "finish")];
  const fleet = ["before", "leaving", "back", "after"].map((id) => body(id, "done"));
  assert.deepEqual(said(entries, fleet), ["back: finished", "leaving: finished"]);
});

test("nothing is said when agents only started, or nothing happened", () => {
  assert.deepEqual(said([], [body("a", "working")]), []);
  assert.deepEqual(said([entry(1, "a", "launch"), entry(2, "b", "start")], [body("a", "working"), body("b", "working")]), []);
});

test("an agent that went through several states gets one line, with the latest", () => {
  const through = (...kinds) => kinds.map((kind, i) => entry(i, "a", kind));
  assert.deepEqual(said(through("blocked", "start", "finish"), [body("a", "done")]), ["a: finished"]);
  assert.deepEqual(said(through("finish", "start", "blocked"), [body("a", "blocked")]), ["a: needs you"]);
  assert.deepEqual(said(through("finish", "start"), [body("a", "working")]), []);
  assert.deepEqual(said(through("finish", "start", "leave"), []), ["a: exited while working"]);
  assert.deepEqual(said(through("finish", "leave"), []), ["a: finished, exited"]);
});

test("what's no longer true isn't said", () => {
  const blocked = [entry(1, "a", "blocked")];
  for (const now of ["working", "done", "idle"]) assert.deepEqual(said(blocked, [body("a", now)]), [], now);
  const finished = [entry(1, "a", "finish")];
  for (const now of ["working", "blocked"]) assert.deepEqual(said(finished, [body("a", now)]), [], now);
  assert.deepEqual(said([entry(1, "a", "leave")], [body("a", "working")]), [], "one that's back hasn't exited");
});

test("one first seen already waiting needs an answer", () => {
  assert.deepEqual(said([entry(1, "a", "launch", { status: "blocked" })], [body("a", "blocked")]), ["a: needs you"]);
  assert.deepEqual(said([entry(1, "a", "launch")], [body("a", "blocked")]), [], "it began waiting after the person came back");
});

test("an exit says what it cut short, and closing an idle agent isn't news", () => {
  const exit = (status) => said([entry(1, "a", "leave", { status })], []);
  assert.deepEqual(exit("blocked"), ["a: exited unanswered"]);
  assert.deepEqual(exit("idle"), []);
  assert.deepEqual(exit("done"), []);
  assert.deepEqual(exit(undefined), [], "entries from before the log kept the status");
});

test("a sub-agent that goes when it's done isn't said to have been cut short, and can't be opened", () => {
  const [line] = linesFor([entry(1, "a#1", "leave", { inside: true })], ABSENCE, [body("a", "working")]);
  assert.deepEqual([line.text, line.kind, line.body], ["exited", "leave", null]);
});

test("one that exited while the app was closed is only said to have finished if it had", () => {
  assert.deepEqual(said([entry(1, "a", "finish"), entry(2, "b", "blocked"), entry(3, "c", "start")], []), ["a: finished, exited"]);
});

test("a line has the agent's present name and issue, or the log's once it's gone", () => {
  const entries = [entry(1, "here", "finish", { issue: "#1" }), entry(2, "gone", "leave", { issue: "#2" })];
  const here = body("here", "done", { name: "New name", issue: "#3" });
  const lines = linesFor(entries, ABSENCE, [here]);
  assert.deepEqual(lines.map((l) => [l.name, l.issue, l.body]), [["New name", "#3", here], ["gone", "#2", null]]);
});

test("a long list is cut, never for a single one more", () => {
  const lines = (n) => Array.from({ length: n }, (_, i) => i);
  assert.deepEqual(cut(lines(5), 0), { shown: lines(5), rest: "" });
  assert.deepEqual(cut(lines(6), 0), { shown: lines(4), rest: "and 2 more" });
  assert.deepEqual(cut(lines(8), 3), { shown: lines(4), rest: "and 4 more, 3 still working" });
  assert.equal(cut(lines(1), 1).rest, "1 still working");
});

test("it closes once there's nothing left to open, but an exit alone stays to be read", () => {
  const fleet = [body("a", "working")];
  const exited = [{ body: null }];
  const finished = [{ body: fleet[0] }, ...exited];
  assert.equal(canOpen(finished), true);
  assert.equal(canOpen(exited), false);
  assert.equal(isOver([], fleet, false), true);
  assert.equal(isOver(finished, fleet, true), false);
  assert.equal(isOver(exited, fleet, true), true);
  assert.equal(isOver(exited, fleet, false), false);
  assert.equal(isOver([], [], true), false, "the agents aren't known yet after a restart");
});
