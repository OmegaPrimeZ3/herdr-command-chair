import test from "node:test";
import assert from "node:assert/strict";
import {
  COMMIT_TASK, DEFAULTS, GONE_MS, REVIEWER_MS, SETTLE_MS, STALL_MS, asRounds, demoRun, newRun, next, planText, queued, refusal, runLabel, runNote,
} from "../mods/command-chair/pipelinemodel.js";

const NOW = 10_000_000;
const repo = { root: "/r/w", main: "/r/a", on: null };
const conf = { ...DEFAULTS, on: true, checks: true, review: true, reviewer: { id: "x", name: "X" } };
const run = (more = {}) => ({
  ...newRun({ id: "p1", repo, branch: "issue/5/x", issue: "#5", title: "X", tab: "#5 X", tip: "base", conf }, NOW - 60000),
  agent: "t1", changedAt: NOW - 1000, reviewPrint: "p1", readyPrint: "p1", ...more,
});
const idle = { status: "done", since: NOW - SETTLE_MS - 1 };
const working = { status: "working", since: NOW - 100 };
const seen = (more = {}) => ({
  queued: false, found: null, agent: idle, goneFor: 0, others: 0, unreadable: 0, worked: false, still: 0, branch: "issue/5/x", tip: "c1", dirty: "d", print: "p1",
  uncommitted: 0, command: "npm test", check: null, review: null, reviewer: null, launching: false, ...more,
});
const check = (result, { tip = "c1", dirty = "d", ...more } = {}) => ({
  name: "check-a", command: "npm test", tip, dirty, before: { tip, dirty }, result, code: result === "passed" ? 0 : 1, endedAt: NOW - 500, ...more,
});
const review = (more = {}) => ({ id: "v1", what: "branch", branch: "issue/5/x", tip: "c1", at: NOW - 30000, state: "done", findings: [], ...more });
const finding = (severity) => ({ severity, title: severity });
const step = (r, s) => next(run(r), seen(s), NOW);

test("an agent is found in the run's tab, and one that never shows stops it", () => {
  assert.deepEqual(step({ agent: null }, { found: "t7" }).patch, { agent: "t7", changedAt: NOW });
  assert.equal(step({ agent: null }, {}).do, "wait");
  assert.match(step({ agent: null }, { still: STALL_MS }).why, /never started/);
  assert.match(step({ agent: null }, { others: 2 }).why, /More than one/);
});

test("building lasts until the agent has done something and stayed idle", () => {
  // Idle before it has read its task.
  assert.equal(step({}, { tip: "base" }).do, "wait");
  assert.equal(step({}, { agent: working, worked: true }).do, "wait");
  assert.equal(step({}, { agent: { status: "idle", since: NOW - 1000 }, worked: true }).do, "wait");
  assert.equal(step({}, { worked: true }).patch.step, "check");
  // A commit, or a changed file, is proof enough, as when it wasn't watched at work.
  assert.equal(step({}, {}).patch.step, "check");
  assert.equal(step({}, { tip: "base", uncommitted: 1, conf }).do, "askCommit");
  assert.equal(step({ conf: { ...conf, checks: false } }, { worked: true }).patch.step, "review");
});

test("an agent that changed nothing isn't checked", () => {
  assert.match(step({}, { tip: "base", worked: true }).why, /without changing anything/);
});

test("uncommitted work before a review is asked for once", () => {
  const asked = step({}, { uncommitted: 2, worked: true });
  assert.equal(asked.do, "askCommit");
  assert.deepEqual([asked.patch.askedCommit, asked.patch.sentAt, asked.patch.round], [true, NOW, undefined]);
  const after = { ...asked.patch, sentAt: NOW - 20000 };
  // It hasn't got to it yet.
  assert.equal(step(after, { uncommitted: 2, agent: { status: "idle", since: NOW - 30000 } }).do, "wait");
  assert.equal(step(after, { worked: true }).patch.step, "check");
  assert.match(step(after, { uncommitted: 1, worked: true }).why, /still uncommitted/);
  // Nobody reads the branch, so nothing has to be committed.
  assert.equal(step({ conf: { ...conf, review: false } }, { uncommitted: 2, worked: true }).patch.step, "check");
});

test("checks are run until there's a result for the files as they are", () => {
  const at = { step: "check" };
  assert.equal(step(at, {}).do, "check");
  for (const stale of [{ tip: "c0" }, { dirty: "other" }, { command: "make" }]) assert.equal(step(at, { check: check("passed", stale) }).do, "check");
  for (const result of ["queued", "running"]) assert.equal(step(at, { check: check(result) }).do, "wait");
  assert.equal(step(at, { check: check("passed") }).patch.step, "review");
  assert.equal(step({ ...at, conf: { ...conf, review: false } }, { check: check("passed") }).do, "ready");
  assert.equal(step(at, { agent: working, check: check("passed") }).do, "wait");
});

test("a result counts only for files that stayed the same while it ran and since", () => {
  const at = { step: "check", checkName: "check-a" };
  for (const result of ["passed", "failed"]) {
    const under = check(result, { before: { tip: "c0", dirty: "d" } });
    const again = step(at, { check: under });
    assert.deepEqual([again.do, again.patch.rechecks, again.patch.round], ["check", 1, undefined]);
    assert.match(step({ ...at, rechecks: 3 }, { check: under }).why, /keep changing/);
  }
  assert.equal(step(at, { check: check("passed", { before: undefined }) }).do, "check");
});

test("a failed check goes back to the agent, and stops at the limit", () => {
  const failed = { check: check("failed") };
  const sent = step({ step: "check" }, failed);
  assert.deepEqual([sent.do, sent.patch.step, sent.patch.round, sent.patch.sentPrint], ["sendFix", "fix", 1, "p1"]);
  assert.equal(step({ step: "check", round: 2 }, failed).patch.round, 3);
  assert.equal(step({ step: "check", round: 3 }, failed).why, "Still failing after 3 rounds.");
  assert.equal(step({ step: "check", round: 1, conf: { ...conf, rounds: 1 } }, failed).why, "Still failing after 1 round.");
});

test("after a fix, a result from before it isn't sent again", () => {
  assert.equal(step({ step: "check", round: 1, sentAt: NOW - 100 }, { check: check("failed") }).do, "check");
});

test("checks that couldn't run, or were stopped, stop it", () => {
  assert.match(step({ step: "check" }, { check: check("failed", { code: null }) }).why, /couldn't run/);
  const stopped = check("stopped", { reason: "Stopped" });
  assert.match(step({ step: "check", checkName: "check-a" }, { check: stopped }).why, /didn't finish: Stopped/);
  // One stopped before this run asked for it is run again.
  assert.equal(step({ step: "check" }, { check: stopped }).do, "check");
  assert.match(step({ step: "check" }, { command: "" }).why, /no check command/);
});

test("a fix is over once the agent has acted on it", () => {
  const at = { step: "fix", round: 1, sentAt: NOW - 30000, sentPrint: "p1" };
  const before = { status: "done", since: NOW - 40000 };
  assert.equal(step(at, { agent: before }).do, "wait");
  for (const acted of [{ agent: before, worked: true }, { agent: { status: "idle", since: NOW - 15000 } }, { agent: before, print: "p2" }]) {
    assert.equal(step(at, acted).patch.step, "check");
  }
});

const reviewingIt = { step: "review", reviewId: "v1", own: ["v1"] };
const passed = { check: check("passed") };

test("a review is started, waited for, and its blockers sent back", () => {
  const started = step({ step: "review" }, passed);
  assert.deepEqual([started.do, started.patch.reviews], ["review", 1]);
  assert.match(step({ step: "review" }, { ...passed, launching: true }).patch.why, /another agent/);
  assert.equal(step(reviewingIt, { ...passed, review: review({ state: "open" }) }).do, "wait");
  assert.match(step(reviewingIt, { ...passed, review: review({ state: "failed", problem: "Not JSON." }) }).why, /Not JSON/);
  assert.equal(step(reviewingIt, { ...passed, review: review() }).do, "ready");
  assert.equal(step(reviewingIt, { ...passed, review: review({ findings: [finding("should-fix"), finding("nit")] }) }).do, "ready");

  const found = review({ findings: [finding("blocker"), finding("should-fix"), finding("nit")] });
  const sent = step(reviewingIt, { ...passed, review: found });
  assert.deepEqual([sent.do, sent.picked.map((f) => f.severity), sent.patch.round, sent.patch.reviewId], ["sendFindings", ["blocker"], 1, null]);
  assert.deepEqual(sent.patch.sentFindings, ["undefined: blocker"]);
  const more = step({ ...reviewingIt, conf: { ...conf, fix: "should-fix" } }, { ...passed, review: found });
  assert.deepEqual(more.picked.map((f) => f.severity), ["blocker", "should-fix"]);
  assert.match(step({ ...reviewingIt, round: 3 }, { ...passed, review: found }).why, /after 3 rounds/);
});

test("a finding that was sent once and comes up again stops it", () => {
  const found = review({ findings: [{ path: "a.js", severity: "blocker", title: "Wrong" }, { path: "b.js", severity: "blocker", title: "New" }] });
  assert.match(step({ ...reviewingIt, sentFindings: ["a.js: Wrong"] }, { ...passed, review: found }).why, /disagree.*a\.js: Wrong$/);
});

test("a reviewer slow to start is given three minutes", () => {
  const quiet = (at) => ({ ...passed, review: review({ state: "open", quiet: true, at }) });
  assert.match(step(reviewingIt, quiet(NOW - REVIEWER_MS + 1000)).patch.why, /reviewer to start/);
  assert.match(step(reviewingIt, quiet(NOW - REVIEWER_MS)).why, /without findings/);
});

test("a review of work that has moved is followed by checks and another", () => {
  const moved = { tip: "c2", review: review() };
  assert.equal(step(reviewingIt, moved).patch.step, "check");
  const unchecked = { ...reviewingIt, conf: { ...conf, checks: false } };
  assert.deepEqual([step(unchecked, moved).patch.step, step(unchecked, moved).patch.reviewId], ["review", null]);
  assert.equal(step(reviewingIt, { ...passed, review: review(), print: "p2", uncommitted: 1 }).do, "askCommit");
  assert.match(step({ step: "review", own: ["v1"], reviews: 6 }, { ...passed, review: review() }).why, /keeps changing/);
});

test("only the run's own review counts, and the person's is never replaced", () => {
  const theirs = (more) => ({ ...passed, review: review({ id: "v9", ...more }) });
  for (const what of ["branch", "changes"]) {
    assert.match(step({ step: "review" }, theirs({ what, state: "open" })).patch.why, /you asked for/);
    assert.match(step({ step: "review" }, theirs({ what })).why, /wasn't replaced/);
  }
  // One from before the run, as at a path used again, says nothing about it.
  assert.equal(step({ step: "review" }, theirs({ at: 0 })).do, "review");
  // The run's last one is done with, so another takes its place.
  assert.equal(step({ step: "review", own: ["v1"] }, { ...passed, review: review() }).do, "review");
  assert.match(step(reviewingIt, theirs({})).why, /Another review/);
  assert.match(step(reviewingIt, passed).why, /gone/);
});

test("a question to the person holds it, and it goes on once answered", () => {
  for (const at of ["build", "check", "fix", "review"]) {
    const asked = step({ step: at }, { agent: { status: "blocked", since: NOW } });
    assert.deepEqual([asked.do, asked.tell], ["move", true]);
    assert.equal(step({ step: at, ...asked.patch }, { agent: { status: "blocked" }, still: STALL_MS }).do, "wait");
    assert.deepEqual(step({ step: at, ...asked.patch }, { agent: working }).patch, { why: "", changedAt: NOW });
  }
  const reviewer = step(reviewingIt, { review: review({ state: "open" }), reviewer: { status: "blocked" } });
  assert.match(reviewer.patch.why, /the reviewer/);
});

test("anything that isn't as expected stops it, at every step", () => {
  const odd = [
    [{ others: 1 }, /More than one/],
    [{ branch: "main" }, /Its branch changed: main/],
    [{ branch: null }, /no branch/],
    [{ agent: { status: "error" } }, /hit an error/],
    [{ agent: null, goneFor: GONE_MS }, /exited/],
    [{ unreadable: GONE_MS }, /can't be read/],
  ];
  for (const at of ["build", "check", "fix", "review"]) {
    for (const [s, why] of odd) assert.match(step({ step: at, sentAt: at === "fix" ? 0 : null }, s).why, why);
    assert.equal(step({ step: at }, { agent: null, goneFor: GONE_MS - 1 }).do, "wait");
    assert.equal(step({ step: at }, { unreadable: 1 }).do, "wait");
    assert.match(step({ step: at }, { agent: working, still: STALL_MS }).why, /60 minutes/);
  }
  // Not looked at while the agent works.
  assert.equal(step({}, { agent: working, branch: undefined }).do, "wait");
});

test("paused and stopped runs are left alone; ready ends when work goes on or the files move", () => {
  for (const state of ["paused", "stopped"]) assert.equal(step({ state }, { others: 3, agent: null, goneFor: 1e9 }).do, "wait");
  const done = { state: "ready", step: "ready" };
  assert.equal(step(done, {}).do, "wait");
  assert.equal(step(done, { agent: null, print: undefined, branch: undefined }).do, "wait");
  for (const change of [{ agent: working }, { print: "p2" }, { branch: "main" }, { unreadable: GONE_MS }]) assert.equal(step(done, change).do, "drop");
});

test("only so many are carried at once in a repository, the earliest first", () => {
  const of = (id, startedAt, more = {}) => ({ id, startedAt, state: "going", repo, ...more });
  const runs = [of("c", 3), of("a", 1), of("b", 2), of("paused", 0, { state: "paused" }), of("other", 9, { repo: { ...repo, main: "/r/b" } })];
  assert.deepEqual([...queued(runs, 2)], ["c"]);
  const waiting = step({}, { queued: true });
  assert.deepEqual([waiting.do, waiting.tell], ["move", false]);
  assert.equal(step({ ...waiting.patch, changedAt: 0 }, { queued: true }).do, "wait");
  assert.deepEqual(step({ ...waiting.patch, changedAt: 0 }, {}).patch, { why: "", changedAt: NOW });
});

test("from a new agent to ready, with a failed check and a blocker on the way", () => {
  let r = run({ agent: null, changedAt: NOW });
  const did = [];
  let worked = false;
  const see = (s, now) => {
    worked ||= s.agent?.status === "working";
    const action = next(r, seen({ worked, ...s }), now);
    const started = action.do === "review" ? { reviewId: `v${r.reviews + 1}`, own: [...r.own, `v${r.reviews + 1}`], reviewPrint: s.print ?? "p1" } : {};
    r = { ...r, ...action.patch, ...started };
    if (action.patch?.sentAt) worked = false;
    if (!["wait", "move"].includes(action.do)) did.push(action.do);
  };
  const at = (n) => NOW + n * 60000;
  const rest = (n) => ({ status: "idle", since: at(n) - SETTLE_MS });
  const fixed = { tip: "c2", print: "p2" };
  const again = { tip: "c3", print: "p3" };
  see({ found: "t1" }, at(0));
  see({ agent: working, tip: "base" }, at(1));
  see({ agent: rest(2) }, at(2));
  see({ agent: rest(3) }, at(3));
  see({ agent: rest(4), check: check("failed", { endedAt: at(4) }) }, at(4));
  see({ agent: { status: "working" } }, at(5));
  see({ agent: rest(6), ...fixed }, at(6));
  see({ agent: rest(7), ...fixed }, at(7));
  see({ agent: rest(8), ...fixed, check: check("passed", { tip: "c2" }) }, at(8));
  see({ agent: rest(9), ...fixed, check: check("passed", { tip: "c2" }) }, at(9));
  see({ agent: rest(10), ...fixed, check: check("passed", { tip: "c2" }), review: review({ tip: "c2", at: at(9), findings: [finding("blocker")] }) }, at(10));
  see({ agent: { status: "working" } }, at(11));
  see({ agent: rest(12), ...again }, at(12));
  see({ agent: rest(13), ...again }, at(13));
  see({ agent: rest(14), ...again, check: check("passed", { tip: "c3" }) }, at(14));
  see({ agent: rest(15), ...again, check: check("passed", { tip: "c3" }) }, at(15));
  see({ agent: rest(16), ...again, check: check("passed", { tip: "c3" }), review: review({ id: "v2", tip: "c3", at: at(15) }) }, at(16));
  assert.deepEqual(did, ["check", "sendFix", "check", "review", "sendFindings", "check", "review", "ready"]);
  assert.deepEqual([r.state, r.round, r.readyPrint], ["ready", 2, "p3"]);
});

test("what's said of a run", () => {
  assert.equal(runLabel(run({ step: "review", round: 2 })), "Reviewing, round 2 of 3");
  assert.equal(runLabel(run({ step: "check" })), "Checking");
  assert.equal(runLabel(run({ step: "fix", round: 1, state: "paused" })), "Paused: fixing, round 1 of 3");
  assert.equal(runLabel(run({ state: "stopped" })), "Stopped");
  const done = run({ step: "ready", state: "ready", round: 2 });
  assert.deepEqual([runLabel(done), runNote(done)], ["Ready to review", "Checks passed, reviewed"]);
  assert.equal(runNote({ ...done, conf: { ...conf, review: false } }), "Checks passed");
  assert.equal(runNote({ ...done, conf: { ...conf, checks: false } }), "Reviewed");
  assert.equal(planText(conf), "checks, then review, up to 3 rounds");
  assert.match(COMMIT_TASK, /don't push/);
});

test("settings say what's missing", () => {
  const on = { ...DEFAULTS, on: true };
  assert.equal(refusal(DEFAULTS, ""), null);
  assert.match(refusal({ ...on, checks: false }, "x"), /at least one/);
  assert.match(refusal(on, ""), /command/);
  assert.match(refusal({ ...on, review: true }, "x"), /who reviews/);
  assert.equal(refusal(on, "x"), null);
  assert.deepEqual([undefined, 0, 3, 9].map(asRounds), [3, 1, 3, 5]);
});

test("the simulation's run goes through every step in about 40 seconds", () => {
  const steps = Array.from({ length: 16 }, (_, i) => demoRun(i, { root: "/d" }));
  assert.deepEqual([...new Set(steps.map((r) => r.step))], ["build", "check", "fix", "review", "ready"]);
  assert.equal(steps.findIndex((r) => r.state === "ready") * 2.6, 39);
  assert.equal(demoRun(4, { held: "paused", root: "/d" }).state, "paused");
});

test("time spent waiting for the person isn't time without progress", () => {
  const answered = step({ why: "Waiting for your answer to its agent." }, { agent: working, still: STALL_MS });
  assert.deepEqual(answered.patch, { why: "", changedAt: NOW });
});
