// The runs the pipeline carries and each repository's settings for it, as kept
// in Herdr, and what the person can do to a run. pipeline.js moves them on.

import { setShared, shared } from "herdr";
import { demoRoot } from "./demorepo.js";
import { demoStep, isDemo } from "./demoswitch.js";
import { DEFAULTS, DEMO_AGENT, DEMO_ISSUE, demoRun, newRun } from "./pipelinemodel.js";
import { readSetting } from "./reposettings.js";

export const RUNS = "command-chair.pipeline";
export const SETTINGS = "command-chair.pipeline-settings";
export const DEMO_RUN = "command-chair.demo-pipeline"; // { from, held, at, cleared }: what was pressed on the sample.
const MOST_KEPT = 30;

export const allRuns = () => shared(RUNS) ?? [];
export const runById = (id) => allRuns().find((r) => r.id === id) ?? null;
/** Only for a change: setting it redraws every pane. */
const keep = (runs) => setShared(RUNS, runs);

export function save(id, patch) {
  const run = runById(id);
  if (!run || Object.entries(patch).every(([key, value]) => JSON.stringify(run[key]) === JSON.stringify(value))) return;
  keep(allRuns().map((r) => (r.id === id ? { ...r, ...patch } : r)));
}

export const drop = (id) => keep(allRuns().filter((r) => r.id !== id));

export const pipelineSettings = (repo) => ({ ...DEFAULTS, ...readSetting(SETTINGS, repo) });

/** Whether an agent started on an issue there would be carried on. */
export const carries = (repo) => !repo.on && !isDemo() && pipelineSettings(repo).on;

/**
 * Takes on the agent about to show up in the tab named `tab`, on a branch just
 * made. `repo` is its worktree's, and `tip` the commit the branch starts at.
 */
export function carry({ repo, branch, issue, tab, tip }, now = Date.now()) {
  const conf = pipelineSettings(repo);
  if (!conf.on) return;
  const id = `${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const run = newRun({ id, repo, branch, issue: issue.key, title: issue.title, tab, tip, conf }, now);
  keep([...allRuns().filter((r) => r.root !== repo.root), run].slice(-MOST_KEPT));
}

// ---- what's shown

const sample = () => {
  const { from = 0, held, at, cleared } = shared(DEMO_RUN) ?? {};
  return cleared ? null : demoRun(held ? at : demoStep() - from, { held, root: demoRoot() });
};

/** The run of this checkout, or in the simulation, which has no worktree for it, of this issue. */
export function runFor({ root, key }) {
  if (isDemo()) return root === demoRoot() || key === DEMO_ISSUE ? sample() : null;
  return (root && allRuns().find((r) => r.root === root)) || null;
}

export function runOfAgent(address) {
  if (isDemo()) return address === DEMO_AGENT ? sample() : null;
  return allRuns().find((r) => r.agent === address) ?? null;
}

// ---- what the person does

function change(run, real, demo) {
  if (!isDemo()) return real();
  const kept = shared(DEMO_RUN) ?? {};
  setShared(DEMO_RUN, { ...kept, ...demo(kept, demoStep()) });
}

export const pause = (run) => change(run,
  () => runById(run.id)?.state === "going" && save(run.id, { state: "paused" }),
  ({ from = 0 }, step) => ({ held: "paused", at: step - from }));

/** Time spent paused isn't time without progress. */
export const resume = (run, now = Date.now()) => change(run,
  () => runById(run.id)?.state === "paused" && save(run.id, { state: "going", why: "", changedAt: now }),
  ({ at }, step) => ({ held: null, from: step - at }));

export const stopRun = (run) => change(run,
  () => ["going", "paused"].includes(runById(run.id)?.state) && save(run.id, { state: "stopped", why: "You stopped it." }),
  ({ from = 0, held, at }, step) => ({ held: "stopped", at: held ? at : step - from }));

export const clearRun = (run) => change(run, () => drop(run.id), () => ({ cleared: true }));
