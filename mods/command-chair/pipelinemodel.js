// Carrying an issue from its agent through checks, a second agent's review and
// fixes, to ready: what to do next, and what to say about it. Pure.
//
// next() works from what is seen now, never from what was meant to happen. A
// round is one return to the agent with something to fix.

import { active } from "./checkmodel.js";
import { findingName } from "./reviewmodel.js";

export const DEFAULTS = { on: false, checks: true, review: false, reviewer: null, rounds: 3, fix: "blockers" };
export const MOST_ROUNDS = 5;
export const STALL_MS = 60 * 60000;
/** How long an agent or a worktree can be missing: right after a restart nothing is listed yet. */
export const GONE_MS = 20000;
/** An agent is idle for a moment between starting up and taking its task. */
export const SETTLE_MS = 10000;
/** A reviewer can sit idle this long before it starts on what it was told. */
export const REVIEWER_MS = 3 * 60000;
const RECHECKS = 3; // How often checks are run again because the files moved.
/** Said when something moved between a decision and doing it. It's decided again. */
export const NOT_NOW = "Not now: something changed.";

export const COMMIT_TASK = "Commit your work on this branch, but don't push: it's about to be reviewed.";
const QUEUED = "Waiting its turn: the most agents at once are being carried.";
const ASKED = "Waiting for your answer to its agent.";
const ASKED_REVIEWER = "Waiting for your answer to the reviewer.";
const THEIR_REVIEW = "Waiting for the review you asked for.";
const SLOW_REVIEWER = "Waiting for the reviewer to start.";
const LAUNCHING = "Waiting for another agent to finish starting.";
const SENT_BACK = { blockers: ["blocker"], "should-fix": ["blocker", "should-fix"] };

export const asRounds = (n) => Math.min(MOST_ROUNDS, Math.max(1, Math.round(n ?? DEFAULTS.rounds)));

/** Why these settings can't be saved, or null. `command` is the checks'. */
export function refusal({ on, checks, review, reviewer }, command) {
  if (!on) return null;
  if (!checks && !review) return "Tick at least one step.";
  if (checks && !command) return "Save a command under Checks first.";
  if (review && !reviewer) return "Pick who reviews.";
  return null;
}

/** "checks, then review, up to 3 rounds" */
export function planText({ checks, review, rounds }) {
  const steps = [checks && "checks", review && "review"].filter(Boolean).join(", then ");
  return `${steps}, up to ${rounds} ${rounds === 1 ? "round" : "rounds"}`;
}

export function newRun({ id, repo, branch, issue, title, tab, tip, conf }, now) {
  return {
    id, repo, root: repo.root, branch, issue, title, tab, startTip: tip, conf,
    agent: null, step: "build", round: 0, state: "going", why: "", startedAt: now, changedAt: now,
    sentAt: null, sentPrint: null, askedCommit: false, checkName: null, rechecks: 0,
    reviewId: null, reviewPrint: null, own: [], reviews: 0, sentFindings: [], readyPrint: null,
  };
}

// ---- what to do

const WAIT = { do: "wait" };
const move = (patch) => ({ do: "move", patch });
const stop = (why) => ({ do: "stop", why });
/** Says why nothing happens, once. */
const hold = (run, why) => ({ do: run.why === why ? "wait" : "move", patch: { why }, tell: why !== QUEUED, held: true });
const ready = (seen) => ({ do: "ready", patch: { state: "ready", step: "ready", why: "", reviewId: null, readyPrint: seen.print } });

/** What was asked of the agent, to tell later whether it did anything about it. */
const asked = (seen, now) => ({ sentAt: now, sentPrint: seen.print, changedAt: now });

/** One more return to the agent, or the end when there have been enough. */
function sendBack(run, seen, now, action, more) {
  if (run.round >= run.conf.rounds) return stop(`Still failing after ${run.round} ${run.round === 1 ? "round" : "rounds"}.`);
  return { ...action, patch: { ...asked(seen, now), step: "fix", round: run.round + 1, askedCommit: false, reviewId: null, checkName: null, rechecks: 0, ...more } };
}

const isIdle = ({ status, since }, now) => (status === "idle" || status === "done") && now - (since ?? 0) >= SETTLE_MS;

/**
 * Whether a check ran on exactly the files there are now. It's stamped when it
 * starts and when it ends, and the two and now have to be the same.
 */
const exact = ({ before, tip, dirty }, seen) =>
  tip === seen.tip && dirty === seen.dirty && before?.tip === tip && before?.dirty === dirty;
const finished = (check, command) => Boolean(check) && check.command === command && (check.result === "passed" || check.result === "failed");
const passedNow = ({ check, command, ...seen }) => finished(check, command) && check.result === "passed" && exact(check, seen);

/** The step in which the agent is waited for. */
const itsTurn = ({ round }) => (round > 0 ? "fix" : "build");

/** A reviewer reads the branch, so what isn't committed would be missed. Asked for once. */
function askCommit(run, seen, now) {
  if (run.askedCommit) return stop("Its work is still uncommitted after it was asked to commit.");
  return { do: "askCommit", patch: { ...asked(seen, now), step: itsTurn(run), askedCommit: true, reviewId: null, checkName: null } };
}

/** Building or fixing: the agent is at work until it has done something and stopped. */
function atWork(run, seen, now) {
  const { agent, tip, uncommitted, print, worked } = seen;
  if (!isIdle(agent, now)) return WAIT;
  const acted = run.sentAt === null
    ? worked || tip !== run.startTip || uncommitted > 0
    : worked || agent.since > run.sentAt || print !== run.sentPrint;
  if (!acted) return WAIT;
  if (run.conf.review && uncommitted > 0) return askCommit(run, seen, now);
  if (run.step === "build" && tip === run.startTip && !uncommitted) return stop("Its agent finished without changing anything.");
  return move({ step: run.conf.checks ? "check" : "review", reviewId: null, changedAt: now });
}

function checking(run, seen, now) {
  if (!isIdle(seen.agent, now)) return WAIT;
  if (!seen.command) return stop("There's no check command any more.");
  const { check } = seen;
  if (active(check)) return WAIT;
  if (finished(check, seen.command) && exact(check, seen)) {
    if (check.result === "passed") return run.conf.review ? move({ step: "review", rechecks: 0, changedAt: now }) : ready(seen);
    if (check.code == null) return stop("The checks couldn't run. Look at their output in Git.");
    // One that ended before the agent was asked to fix it says nothing about the fix.
    if (check.endedAt >= (run.sentAt ?? 0)) return sendBack(run, seen, now, { do: "sendFix" });
  } else if (finished(check, seen.command) && check.name === run.checkName) {
    if (run.rechecks >= RECHECKS) return stop("The files keep changing, so the checks never ran on them as they are.");
    return { do: "check", patch: { rechecks: run.rechecks + 1 } };
  }
  if (check?.result === "stopped" && check.name === run.checkName) return stop(`The checks didn't finish: ${check.reason ?? "Stopped"}.`);
  return { do: "check", patch: {} };
}

/** What has been sent, with what a review says was sent of it, by the run or by hand. */
const allSent = (run, review) => [...new Set([...run.sentFindings, ...(review?.sentFindings ?? [])])];

/** Only a review this run started counts. */
function reviewing(run, seen, now) {
  const { review } = seen;
  const mine = Boolean(review) && review.id === run.reviewId;
  if (mine && review.state === "open") {
    if (!review.quiet) return WAIT;
    return now - review.at < REVIEWER_MS ? hold(run, SLOW_REVIEWER) : stop("The reviewer stopped without findings.");
  }
  // The run lets go of a review as it sends it, so this one the person sent. Their agent has it now.
  if (mine && review.sent) {
    return move({ step: itsTurn(run), reviewId: null, checkName: null, sentFindings: allSent(run, review),
      sentAt: review.sent, sentPrint: run.reviewPrint, askedCommit: false, changedAt: now });
  }
  if (!isIdle(seen.agent, now)) return WAIT;
  if (run.reviewId && !mine) return stop(review ? "Another review was started on this branch." : "Its review is gone.");
  // The person's own is never replaced.
  if (review && !run.own.includes(review.id) && review.branch === run.branch && review.at >= run.startedAt) {
    return review.state === "open" ? hold(run, THEIR_REVIEW) : stop("You had this branch reviewed yourself, so that review wasn't replaced.");
  }
  if (mine) {
    if (review.state === "failed") return stop(`The review didn't finish. ${review.problem ?? ""}`.trim());
    // New commits are checked and reviewed again.
    if (review.tip !== seen.tip) return move({ step: run.conf.checks ? "check" : "review", reviewId: null, checkName: null, changedAt: now });
  }
  if (run.conf.checks && !passedNow(seen)) return move({ step: "check", reviewId: null, changedAt: now });
  if (mine) {
    const picked = review.findings.filter((f) => SENT_BACK[run.conf.fix].includes(f.severity));
    const again = picked.map(findingName).filter((name) => run.sentFindings.includes(name));
    if (again.length) return stop(`Its agent and the reviewer disagree. These came up again after they were sent: ${again.join("; ")}`);
    if (!picked.length) return seen.uncommitted > 0 ? askCommit(run, seen, now) : ready(seen);
    return sendBack(run, seen, now, { do: "sendFindings", picked }, { sentFindings: [...run.sentFindings, ...picked.map(findingName)] });
  }
  if (seen.launching) return hold(run, LAUNCHING);
  if (seen.uncommitted > 0) return askCommit(run, seen, now);
  if (run.reviews >= run.conf.rounds + 3) return stop("The branch keeps changing under the reviewer.");
  // The last one can have been sent by hand since the run was done with it.
  return { do: "review", patch: { reviews: run.reviews + 1, sentFindings: allSent(run, run.own.includes(review?.id) ? review : null), changedAt: now } };
}

const STEPS = { build: atWork, fix: atWork, check: checking, review: reviewing };

function decide(run, seen, now) {
  if (seen.queued) return hold(run, QUEUED);
  // While it waits for the person, or anything else it names, no time passes.
  const stalled = !run.why && seen.still >= STALL_MS;
  if (!run.agent) {
    if (seen.others > 0) return stop("More than one agent works in its worktree.");
    if (seen.found) return move({ agent: seen.found, changedAt: now });
    return stalled ? stop("Its agent never started.") : WAIT;
  }
  if (!seen.agent) return seen.goneFor >= GONE_MS ? stop("Its agent exited.") : WAIT;
  if (seen.others > 0) return stop("More than one agent works in its worktree.");
  if (seen.unreadable) return seen.unreadable >= GONE_MS ? stop("Its worktree can't be read.") : WAIT;
  // Not looked at while the agent works or waits.
  if (seen.branch !== undefined && seen.branch !== run.branch) return stop(`Its branch changed: ${seen.branch ?? "no branch"} is checked out.`);
  if (seen.agent.status === "error") return stop("Its agent hit an error.");
  if (seen.agent.status === "blocked") return hold(run, ASKED);
  if (run.step === "review" && seen.review?.id === run.reviewId && seen.reviewer?.status === "blocked") return hold(run, ASKED_REVIEWER);
  if (stalled) return stop("No progress for 60 minutes.");
  return STEPS[run.step](run, seen, now);
}

/** Work that goes on, or files that move, after "ready" make it untrue. */
function afterReady(run, seen) {
  const moved = seen.print !== undefined && (seen.print !== run.readyPrint || seen.branch !== run.branch);
  return seen.agent?.status === "working" || moved || seen.unreadable >= GONE_MS ? { do: "drop" } : WAIT;
}

/**
 * The one thing to do with `run`, as { do, patch?, why?, picked?, tell? }. `do` is
 * "wait", "move", "stop", "ready", "drop", or something to carry out: "check",
 * "sendFix", "askCommit", "review", "sendFindings". `patch` changes the run once
 * it's done. `seen` is:
 *   queued       more are being carried than may run at once
 *   found        the address of the agent in the run's tab, before it's known
 *   agent        { status, since } of the run's agent, or null if it isn't listed
 *   goneFor      for how long it hasn't been, in ms
 *   others       other agents in the worktree, reviewers aside
 *   unreadable   for how long the worktree couldn't be read, or 0
 *   worked       the agent was seen at work since it was last asked for something
 *   still        for how long nothing has moved, in ms
 *   branch, tip, dirty, print, uncommitted   the checkout now, if it was looked at
 *   command, check              the checks' command and the checkout's last run
 *   review, reviewer, launching the checkout's latest review, its agent, a tab being opened
 */
export function next(run, seen, now) {
  if (run.state === "ready") return afterReady(run, seen);
  if (run.state !== "going") return WAIT;
  const action = decide(run, seen, now);
  // Answered, or whatever it waited for is over. Time spent waiting isn't time without progress.
  if (run.why && !action.held && action.do !== "stop") return move({ why: "", changedAt: now });
  return action;
}

// ---- what's said

const WORDS = { build: "Building", check: "Checking", fix: "Fixing", review: "Reviewing", ready: "Ready to review" };

/** "Reviewing, round 2 of 3" */
export function runLabel({ state, step, round, conf }) {
  const text = round > 0 && step !== "ready" ? `${WORDS[step]}, round ${round} of ${conf.rounds}` : WORDS[step];
  return state === "paused" ? `Paused: ${text.toLowerCase()}` : state === "stopped" ? "Stopped" : text;
}

/** The line under it: why it waits or stopped, or what "ready" rests on. */
export function runNote({ state, why, conf }) {
  if (state !== "ready") return why;
  if (!conf.checks) return "Reviewed";
  return conf.review ? "Checks passed, reviewed" : "Checks passed";
}

/** The going runs there's no room for yet: in each repository, those started after the first `limit`. */
export function queued(runs, limit) {
  const count = new Map();
  return new Set([...runs].filter((r) => r.state === "going").sort((a, b) => a.startedAt - b.startedAt).filter((r) => {
    const where = JSON.stringify([r.repo.on, r.repo.main]);
    count.set(where, (count.get(where) ?? 0) + 1);
    return count.get(where) > limit;
  }).map((r) => r.id));
}

// ---- the simulation

// One step a frame, about 40 seconds in all.
const SCRIPT = ["build 0", "build 0", "build 0", "check 0", "check 0", "fix 1", "fix 1", "check 1",
  "review 1", "review 1", "fix 2", "fix 2", "check 2", "review 2", "review 2"];
export const DEMO_ISSUE = "#128";
export const DEMO_AGENT = "demo-lead-1";

/** The sample run `frames` after it began. */
export function demoRun(frames, { held, root }) {
  const [step, round] = (SCRIPT[frames] ?? "ready 2").split(" ");
  const conf = { checks: true, review: true, rounds: 3 };
  const state = held ?? (step === "ready" ? "ready" : "going");
  return {
    id: "demo", root, issue: DEMO_ISSUE, agent: DEMO_AGENT, step, round: Number(round), conf, state,
    why: held === "stopped" ? "You stopped it." : "",
  };
}
