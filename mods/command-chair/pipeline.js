// Moves the runs on: looks at what is there now, asks pipelinemodel.js for the
// one thing to do, and does it with what the app already does by hand. It never
// commits, pushes, merges, resets, answers an agent or starts a second builder.

import { agents, checking, notify, terminals, window as win } from "herdr";
import { agentLimit } from "./agentlimit.js";
import { active, fixTask } from "./checkmodel.js";
import { checkFor, requestCheck, settingsFor, snapshot } from "./checks.js";
import { isDemo } from "./demoswitch.js";
import { assign, writersOn } from "./handoff.js";
import { menu, pendingLaunch } from "./launcher.js";
import { COMMIT_TASK, NOT_NOW, SETTLE_MS, STALL_MS, next, queued } from "./pipelinemodel.js";
import { allRuns, drop, runById, save } from "./pipelineruns.js";
import { readStatus } from "./repo.js";
import { reviewFor, sendFindings, startReview } from "./review.js";
import { identify, reviewerAt } from "./reviewers.js";
import { record } from "./state.js";

const TRIES = 3; // How often something may fail before it stops.
const READY_MS = 15000; // How often a ready one's files are looked at.
// A send that couldn't be typed at once may still be waiting there. It gets this long.
const HELD_MS = 60000;
const AWAY_MS = 120000;

// Not kept: after a restart everything is looked at again.
const memory = new Map(); // By id: { busy, goneAt, unreadableAt, failures, worked, print, movedAt, at, lookedAt, notBefore }
const memoryOf = (id) => memory.get(id) ?? memory.set(id, { failures: 0 }).get(id);

let last = 0; // When the runs were last followed.

/** Time in which nothing was looked at, as while the computer slept, counts for nothing. */
function forgive(now) {
  const gap = now - last;
  if (last && gap > AWAY_MS) {
    for (const kept of memory.values()) {
      if (kept.movedAt) kept.movedAt += gap;
      kept.goneAt = kept.unreadableAt = null;
    }
  }
  last = now;
}

/** Call every few seconds. */
export function followRuns(cx) {
  if (checking() || isDemo()) return;
  const runs = allRuns().filter((r) => r.state === "going" || r.state === "ready");
  if (!runs.length) return;
  identify();
  const waiting = queued(runs, agentLimit());
  forgive(Date.now());
  for (const run of runs) {
    if (!memoryOf(run.id).busy) cx.spawn(() => advance(run.id, { waiting: waiting.has(run.id) }));
  }
}

const idle = (agent) => agent?.status === "idle" || agent?.status === "done";

/** Its agent's status, with Herdr's "blocked" told apart from an error, or null if it isn't listed. */
function agentOf(run) {
  const agent = agents().find((a) => a.address === run.agent);
  if (!agent) return null;
  const error = terminals().find((t) => t.address === run.agent)?.status === "error";
  return { status: error ? "error" : agent.status, since: agent.since };
}

/** Those in its worktree that aren't reviewers. */
const writers = (run) => writersOn(run.repo, null);

/** How long something has been so, remembered under `key`. */
function since(kept, key, so, now) {
  if (!so) {
    kept[key] = null;
    return 0;
  }
  kept[key] ??= now;
  return Math.max(1, now - kept[key]);
}

/**
 * A fingerprint of the checkout, with the uncommitted files counted, all of one
 * moment: null if HEAD moved in between, to look again next time.
 */
async function look(run, kept, now) {
  try {
    const { tip, branch, dirty } = await snapshot(run.repo);
    const { staged, unstaged, head } = await readStatus(run.repo);
    kept.unreadableAt = null;
    if (head !== tip) return null;
    const uncommitted = new Set([...staged, ...unstaged].map((f) => f.path)).size;
    return { tip, branch, dirty, print: `${tip} ${dirty}`, uncommitted, unreadable: 0 };
  } catch {
    return { unreadable: since(kept, "unreadableAt", true, now) };
  }
}

/** For how long neither the step nor the files have moved. Not kept, so a restart starts the time over. */
function still(run, kept, print, now) {
  const at = JSON.stringify([run.step, run.round, run.changedAt]);
  // The first look at one that has been at it for an hour has nothing to compare with: it gets another.
  const moved = print !== undefined && print !== kept.print && (kept.print !== undefined || now - kept.movedAt >= STALL_MS);
  if (moved || (kept.at !== undefined && at !== kept.at)) kept.movedAt = now;
  kept.movedAt ??= now;
  kept.at = at;
  if (print !== undefined) kept.print = print;
  return now - kept.movedAt;
}

/**
 * Whether the files have to be looked at: when the agent has stopped and there
 * is something to decide, and before giving up on one that may still be at it.
 */
function mustLook(run, kept, agent, review, check, now) {
  if (agent?.status === "blocked") return false; // Until the person has answered.
  if (kept.movedAt !== undefined && now - kept.movedAt >= STALL_MS) return true;
  if (!idle(agent) || now - (agent.since ?? 0) < SETTLE_MS) return false;
  if (run.step === "check") return !active(check);
  return !(run.step === "review" && review?.state === "open");
}

/** What next() is told. */
async function see(run, waiting, now) {
  const kept = memoryOf(run.id);
  if (run.state === "ready") {
    const agent = agentOf(run);
    // It has been told. Whether it still holds matters once someone looks.
    if (win()?.active === false || agent?.status === "working" || now - (kept.lookedAt ?? 0) < READY_MS) return { agent };
    const files = await look(run, kept, now);
    if (files) kept.lookedAt = now;
    return files && { agent, ...files };
  }
  if (waiting) {
    kept.movedAt = now;
    return { queued: true };
  }
  const here = writers(run);
  if (!run.agent) {
    const own = here.filter((a) => a.tab_name === run.tab);
    return { found: own.length === 1 ? own[0].address : null, others: own.length > 1 ? own.length : 0, still: still(run, kept, undefined, now) };
  }
  const agent = agentOf(run);
  if ((run.step === "build" || run.step === "fix") && ["working", "blocked"].includes(agent?.status)) kept.worked = true;
  const review = reviewFor(run.repo);
  const check = checkFor(run.repo) ?? null;
  const files = mustLook(run, kept, agent, review, check, now) ? await look(run, kept, now) : { unreadable: 0 };
  if (!files) return null;
  return {
    agent, goneFor: since(kept, "goneAt", !agent, now), others: here.filter((a) => a.address !== run.agent).length,
    worked: Boolean(kept.worked), still: still(run, kept, files.print, now), ...files,
    command: settingsFor(run.repo).command,
    check,
    review,
    reviewer: review && review.id === run.reviewId && review.state === "open" ? reviewerAt(review.tab).agent : null,
    launching: Boolean(pendingLaunch()),
  };
}

const later = () => Object.assign(new Error(NOT_NOW), { later: true });

/** With nothing awaited: the run still goes on, and its agent is still the only one and idle. */
function mustStillGo(run) {
  if (isDemo() || runById(run.id)?.state !== "going" || !idle(agentOf(run)) || writers(run).some((a) => a.address !== run.agent)) throw later();
}

/** The files are as they were decided on. */
async function mustBeAsSeen(run, seen) {
  const now = await snapshot(run.repo);
  if (now.branch !== run.branch || now.tip !== seen.tip || now.dirty !== seen.dirty) throw later();
}

/** How a message is sent: only to an idle agent, looked at again right before. */
const carefully = (run, seen) => ({ check: () => mustBeAsSeen(run, seen), last: () => mustStillGo(run), ifIdle: true });

const say = (run, name, task, seen) => assign(run.repo, run.branch, name, task, { to: run.agent, ...carefully(run, seen) });

async function review(run, seen) {
  const { repo, conf, branch } = run;
  const { list } = await menu({ tries: [repo.root], on: repo.on });
  const choice = list.find((c) => c.id === conf.reviewer.id);
  if (!choice || choice.error) return halt(run, `${conf.reviewer.name} can't be started. ${choice?.error ?? "It isn't installed."}`);
  let queued = false;
  // Asked when the launch is queued, and again as its tab is about to open.
  const check = () => {
    mustStillGo(run);
    if (!queued && reviewFor(repo)?.id !== seen.review?.id) throw later();
  };
  const space = agents().find((a) => a.address === run.agent)?.space;
  const job = await startReview({ repo, branch, choice, what: "branch", look: "", space, check });
  queued = true;
  const { id } = reviewFor(repo);
  save(run.id, { reviewId: id, reviewPrint: seen.print, own: [...run.own, id] });
  job.done.then((error) => {
    if (!error) return;
    if (runById(run.id)?.reviewId === id) save(run.id, { reviewId: null });
    // Refused because the simulation began meanwhile: it goes on after it.
    if (error !== NOT_NOW && !isDemo()) halt(run, `The reviewer didn't start. ${error}`);
  });
}

const EFFECTS = {
  check: (run) => {
    mustStillGo(run);
    save(run.id, { checkName: requestCheck(run.repo, run.branch) ?? null });
  },
  sendFix: (run, seen) => say(run, "checks", fixTask(seen.check), seen),
  askCommit: (run, seen) => say(run, "commit", COMMIT_TASK, seen),
  sendFindings: (run, seen, { picked }) => sendFindings(
    run.repo, seen.review, picked, { tip: seen.tip, print: null }, run.agent, carefully(run, seen)),
  review,
};
const SENDS = new Set(["sendFix", "askCommit", "sendFindings"]);

/** In the log, and as a notice when the person is elsewhere. */
function tell(run, kind, note) {
  const name = `${run.issue} ${run.title}`;
  record([{ kind, body: { id: `pipeline-${run.id}`, name, issue: run.issue, status: null, note } }], []);
  if (win()?.active === false) notify({ title: name, body: note, level: kind === "ready" ? "success" : "warning" });
}

/** Only a run that's going can stop: one stopped or paused meanwhile stays as it is. */
function halt(run, why) {
  if (runById(run.id)?.state !== "going") return;
  save(run.id, { state: "stopped", why });
  tell(run, "stopped", why);
}

/** Looks at one run and does at most one thing with it. */
export async function advance(id, { waiting = false, now = Date.now() } = {}) {
  const kept = memoryOf(id);
  if (kept.busy || isDemo() || checking()) return;
  kept.busy = true;
  let action = null;
  try {
    const run = runById(id);
    if (!run) return;
    const seen = await see(run, waiting, now);
    if (!seen) return;
    const current = runById(id);
    // The person can have paused or stopped it while it was looked at.
    if (!current || current.state !== run.state || isDemo()) return;
    action = next(current, seen, now);
    if (action.do === "wait") return;
    if (action.do === "drop") return drop(id);
    if (action.do === "stop") return halt(current, action.why);
    if (SENDS.has(action.do) && now < (kept.notBefore ?? 0)) return;
    await EFFECTS[action.do]?.(current, seen, action);
    if (runById(id)?.state === "stopped") return;
    save(id, action.patch);
    kept.failures = 0;
    if (action.patch?.sentAt) kept.worked = false;
    if (action.do === "ready") tell(current, "ready", "Ready to review.");
    else if (action.tell) tell(current, "waiting", action.patch.why);
  } catch (e) {
    // Tried again on the next look, which may find things as they should be.
    const run = runById(id);
    if (e.later && SENDS.has(action?.do)) kept.notBefore = now + HELD_MS;
    // What moved, and another launch in the way, are only a matter of waiting.
    if (!e.later && !pendingLaunch()) kept.failures += 1;
    if (run && kept.failures >= TRIES) halt(run, String(e?.message ?? e).slice(0, 300));
  } finally {
    kept.busy = false;
  }
}
