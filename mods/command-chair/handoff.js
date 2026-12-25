// Handing work to an agent: an issue in its own worktree, or a job in a checkout.
// An issue's words are other people's, so the agent is never sent them as its
// orders. It's told how to read the issue, or where a copy of it is.

import { agents, appHome, exec, focused, hc, knownAgents, panes, readTextFile, run, writeTextFile } from "herdr";
import { isDemo } from "./demoswitch.js";
import { briefName, briefText, taskFor } from "./handofftext.js";
import { isReviewer } from "./reviewers.js";
import { hcError } from "./messaging.js";
import { mustBeOn } from "./repo.js";
import { withSetup } from "./setupscript.js";
import { newSpace, spaceAt, worktreeFor } from "./worktrees.js";
import { setupFor } from "./worktreesetup.js";

/** Trackers no command line reads get a copy of the issue in a file. */
async function writeBrief({ tracker, config }, issue) {
  const folder = `${appHome()}/data/command-chair/issues`;
  await exec("mkdir", ["-p", folder]);
  const path = `${folder}/${briefName(tracker, config, issue)}`;
  await writeTextFile(path, briefText(tracker.name, issue), await readTextFile(path));
  return path;
}

async function taskOf(source, repo, issue, branch) {
  const { tracker, config } = source;
  const command = tracker.command?.(config, issue.id);
  // The copy is on this computer, so an agent elsewhere gets only the address.
  const brief = command || repo.on ? null : await writeBrief(source, issue);
  return taskFor(tracker.name, issue, { command, brief, branch });
}

export function selectedAgent() {
  const at = focused()?.terminal;
  return agents().find((a) => a.address === at) ?? null;
}

export function refuseInDemo() {
  if (isDemo()) throw new Error("The simulation doesn't start or message real agents.");
}

/** How to run the agent picked most often. */
async function usualAgent(on) {
  refuseInDemo();
  const agent = (await knownAgents({ on })).find((a) => a.installed);
  if (!agent) throw new Error("No coding agent is installed.");
  return agent.run;
}

/** Types `text` at an agent. Never forced: `hc` refuses while it's asking something, which this could answer. */
export async function send(address, text) {
  refuseInDemo();
  // After `--`, text that starts with a dash isn't read as an option.
  const r = await hc(["send", "--", address, text]);
  if (r.code !== 0) throw new Error(hcError(r.stderr));
}

/**
 * An agent in a space on the issue's worktree, set up first if it's new. With
 * `background` the person stays where they are. `base` is worktreeFor()'s.
 */
export async function startAgent(source, repo, issue, { background = false, base } = {}) {
  const agent = await usualAgent(repo.on);
  const { command, copy } = setupFor(repo);
  const { path, branch, fresh } = await worktreeFor(repo, issue, copy, base);
  const task = await taskOf(source, repo, issue, branch);
  const name = `${issue.key} ${issue.title}`.slice(0, 40);
  const first = { argv: fresh && command ? withSetup(command, agent) : agent, task, focus: !background };
  const space = spaceAt(path, repo.on);
  if (space) run("tab.new", { space: space.id, folder: path, name, ...first });
  else newSpace(path, repo.on, { name, tab: name, ...first });
}

export async function sendToAgent(agent, source, repo, issue) {
  await send(agent.address, await taskOf(source, repo, issue));
}

/** The agents working on `branch` in this checkout, or on whatever is checked out for null, as during a rebase. */
function agentsOn(repo, branch) {
  return agents().filter((a) => {
    const pane = panes().find((p) => p.terminal === a.address);
    const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
    return machine === (repo.on ?? null) && pane && (branch === null || pane.branch === branch) && `${pane.cwd}/`.startsWith(`${repo.root}/`);
  });
}

/** Those in the repository's issue `worktrees`, as [{ key, status }]. */
export function issueAgents(repo, worktrees) {
  return worktrees.flatMap(({ key, path, branch }) => agentsOn({ ...repo, root: path }, branch).map(({ status }) => ({ key, status })));
}

/** Those who may be given work. */
const writersOn = (repo, branch) => agentsOn(repo, branch).filter((a) => !isReviewer(a));

/** The one working on `branch` in this checkout: the selected one if it is, else the first. */
export function agentOn(repo, branch) {
  const here = writersOn(repo, branch);
  return here.find((a) => a.address === focused()?.terminal) ?? here[0] ?? null;
}

/** Whether that agent's folder is this checkout's, not a repository of its own inside it. */
async function worksIn(repo, { address }) {
  const { cwd } = panes().find((p) => p.terminal === address);
  const top = await exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], { cwd, on: repo.on }).catch(() => null);
  return top?.code === 0 && top.stdout.replace(/\r?\n$/, "") === repo.root;
}

/**
 * Gives a job to that agent, or to a new one in a tab named `name`. With `to`, an
 * address or null for a new one, only if that's still who would get it.
 */
export async function assign(repo, branch, name, task, { to } = {}) {
  const first = agentOn(repo, branch);
  let agent = null;
  for (const a of first ? new Set([first, ...writersOn(repo, branch)]) : []) {
    if (await worksIn(repo, a)) {
      agent = a;
      break;
    }
  }
  const argv = agent ? null : await usualAgent(repo.on);
  // Looking took a moment, in which another branch can have been checked out.
  await mustBeOn(repo, branch, "Nothing was sent.");
  if (to !== undefined && [agent, agentOn(repo, branch)].some((a) => (a?.address ?? null) !== to)) {
    throw new Error("The agent on this branch isn't the one the button named. Nothing was sent. Look again, then send.");
  }
  if (agent) await send(agent.address, task);
  else run("tab.new", { name, folder: repo.root, argv, task });
}
