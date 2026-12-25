// Handing work to an agent: an issue in its own worktree, or a job in a checkout.
// An issue's words are other people's, so the agent is never sent them as its
// orders. It's told how to read the issue, or where a copy of it is.

import { agents, appHome, exec, focused, hc, knownAgents, panes, readTextFile, run, setShared, shared, writeTextFile, terminals } from "herdr";
import { isDemoRoot } from "./demorepo.js";
import { isDemo } from "./demoswitch.js";
import { briefName, briefText, taskFor } from "./handofftext.js";
import { isReviewer } from "./reviewers.js";
import { hcError } from "./messaging.js";
import { carries, carry } from "./pipelineruns.js";
import { findRepo, git, mustBeOn, repoKey } from "./repo.js";
import { withSetup } from "./setupscript.js";
import { recentStarts } from "./startplan.js";
import { clientFor } from "./trackers/index.js";
import { issueWorktrees, newSpace, spaceAt, worktreeFor } from "./worktrees.js";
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

/** Nothing real starts in the simulation, nor on its repository once it's over. */
/** What a window opened in the simulation is about isn't real, also once the simulation is over. */
function refuseLeftover(repo) {
  if (isDemoRoot(repo.main)) throw new Error("The simulation is over, so nothing was started or sent.");
}

function checkMayStart(repo) {
  refuseInDemo();
  refuseLeftover(repo);
}

/** How to run the agent picked most often. */
async function usualAgent(on) {
  refuseInDemo();
  const agent = (await knownAgents({ on })).find((a) => a.installed);
  if (!agent) throw new Error("No coding agent is installed.");
  return agent.run;
}

// `hc send` waits, up to a minute, for what the person is typing there. Longer
// than it takes otherwise, and short enough that what was looked at still holds.
const AT_ONCE_MS = 8000;

/** Types only at an idle agent and only if that works right away. Else it wasn't sent, and throws to try later. */
async function sendAtOnce(address, text) {
  const began = Date.now();
  const r = await exec("hc", ["send", "--if", "idle", "--", address, text], { timeout: AT_ONCE_MS }).catch(() => null);
  if (!r || (r.code !== 0 && Date.now() - began >= AT_ONCE_MS)) {
    throw Object.assign(new Error("It couldn't be typed right away, so it wasn't sent."), { later: true });
  }
  return r;
}

/** Types `text` at an agent. Never forced: `hc` refuses while it's asking something, which this could answer. */
export async function send(address, text, { ifIdle = false } = {}) {
  refuseInDemo();
  // After `--`, text that starts with a dash isn't read as an option.
  const r = ifIdle ? await sendAtOnce(address, text) : await hc(["send", "--", address, text]);
  if (r.code !== 0) throw new Error(hcError(r.stderr));
}

/**
 * An agent in a space on the issue's worktree, set up first if it's new. With
 * `background` the person stays where they are. `base` is worktreeFor()'s.
 * beforeNew checks the branch before checkout. beforeStart checks the limit at launch.
 * Refuses when the issue has an agent already, or had one started a moment ago.
 */
export async function startAgent(source, repo, issue, { background = false, base, beforeNew, beforeStart } = {}) {
  checkMayStart(repo);
  const agent = await usualAgent(repo.on);
  const { command, copy } = setupFor(repo);
  const { path, branch, fresh, made } = await worktreeFor(repo, issue, copy, base, beforeNew);
  const task = await taskOf(source, repo, issue, branch);
  // The pipeline takes only work that begins here, never a branch with a past.
  const carried = made && carries(repo) && await startOf(path, repo.on);
  const name = `${issue.key} ${issue.title}`.slice(0, 40);
  const first = { argv: fresh && command ? withSetup(command, agent) : agent, task, focus: !background };
  const trees = beforeStart && await issueWorktrees(repo);
  const space = spaceAt(path, repo.on);
  // Getting here takes a while. Nothing is awaited between these checks and the launch.
  checkMayStart(repo);
  if (trees && !trees.some(tree => tree.branch === branch)) throw new Error("The worktree changed. Check its branch.");
  beforeStart?.(trees);
  if (writersOn({ ...repo, root: path }, branch).length) throw new Error("It already has an agent.");
  if (startedOn(repo).has(issue.key)) throw new Error("An agent was just started on it. Give it a minute.");
  if (space) run("tab.new", { space: space.id, folder: path, name, ...first });
  else newSpace(path, repo.on, { name, tab: name, ...first });
  noteStarted(repo, issue.key);
  if (carried) carry({ ...carried, branch, issue, tab: name });
}

/** A new worktree's repository and the commit it starts at. */
async function startOf(path, on) {
  const repo = await findRepo({ tries: [path], on });
  return { repo, tip: (await git(repo, ["rev-parse", "HEAD"])).trim() };
}

/** The whole issue, as it is now. One closed since it was listed gets no agent. */
export async function openIssue(source, id) {
  const issue = await (await clientFor(source)).read(id);
  if (!issue.open) throw new Error("It has been closed.");
  return issue;
}

// When agents were started lately: one takes a moment to report itself.
const STARTED = "command-chair.started";
const recent = () => recentStarts(Object.entries(shared(STARTED) ?? {}), Date.now());
const noteStarted = (repo, key) => setShared(STARTED, { ...Object.fromEntries(recent()), [JSON.stringify([repoKey(repo), key])]: Date.now() });

/** The keys of the repository's issues an agent was just started on. */
export function startedOn(repo) {
  return new Set(recent().map(([id]) => JSON.parse(id)).filter(([where]) => where === repoKey(repo)).map(([, key]) => key));
}

export async function sendToAgent(agent, source, repo, issue, last) {
  checkMayStart(repo);
  const task = await taskOf(source, repo, issue);
  last?.();
  if (!agents().some(a => a.address === agent.address)) throw new Error("This agent is no longer running.");
  await send(agent.address, task);
}

/** The agents working on `branch` in this checkout, or on whatever is checked out for null, as during a rebase. */
export function agentsOn(repo, branch) {
  return agents().filter((a) => {
    const pane = panes().find((p) => p.terminal === a.address);
    const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
    return machine === (repo.on ?? null) && pane && (branch === null || pane.branch === branch) && `${pane.cwd}/`.startsWith(`${repo.root}/`);
  });
}

export const machineOf = (address) => (address.includes("/") ? address.split("/")[0] : null);

/** The helpers without a pane whose folder is known, such as those of `hc run`. Only to show: agents() has none. */
export const helpers = () => terminals().filter((t) => t.parent && (t.state ?? "live") === "live" && t.cwd && !panes().some((p) => p.terminal === t.address));

/** Those started in this checkout. */
export const helpersIn = (repo) => helpers().filter((t) => machineOf(t.address) === (repo.on ?? null) && `${t.cwd}/`.startsWith(`${repo.root}/`));

/** Those who may be given work: a reviewer isn't the issue's agent. */
export const writersOn = (repo, branch) => agentsOn(repo, branch).filter((a) => !isReviewer(a));

/** Those in the repository's issue `worktrees`, as [{ key, status }]. */
export function issueAgents(repo, worktrees) {
  return worktrees.flatMap(({ key, path, branch }) => writersOn({ ...repo, root: path }, branch).map(({ status }) => ({ key, status })));
}

/** The one working on `branch` in this checkout: the selected one if it is, else the first. */
export function agentOn(repo, branch) {
  const here = writersOn(repo, branch);
  return here.find((a) => a.address === focused()?.terminal) ?? here[0] ?? null;
}

const folderOf = address => panes().find(p => p.terminal === address)?.cwd;

/** Keep the order and folders at the press, even if another agent gets focus. */
export function candidatesFor(repo, branch) {
  const here = writersOn(repo, branch).map(a => a.address);
  const selected = focused()?.terminal;
  const order = here.includes(selected) ? [selected, ...here.filter(id => id !== selected)] : here;
  return order.map(address => ({ address, cwd: folderOf(address) }));
}

async function workingRoot(repo, cwd) {
  if (!cwd) return null;
  const top = await exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], { cwd, on: repo.on }).catch(() => null);
  return top?.code === 0 ? top.stdout.replace(/\r?\n$/, "") : null;
}

/** Whether that agent's folder is this checkout's, not a repository of its own inside it. */
export async function worksIn(repo, { address }, cwd = folderOf(address)) {
  return await workingRoot(repo, cwd) === repo.root;
}

/**
 * Gives a job to that agent, or to a new one in a tab named `name`. With `to`, an
 * address or null for a new one, only if that's still who would get it. A branch
 * reserves several `candidates` until Git rules out nested checkouts. `check` throws
 * if anything else has changed, and is asked after looking. `last` is the same with
 * nothing awaited between it and the typing. `ifIdle` is send()'s.
 */
export async function assign(repo, branch, name, task, { to, candidates, check, last, ifIdle } = {}) {
  if (!isDemo()) refuseLeftover(repo);
  const changed = "The agent on this branch isn't the one the button named. Nothing was sent. Look again, then send.";
  const stillHere = ({ address, cwd }) => folderOf(address) === cwd && writersOn(repo, branch).some(a => a.address === address);
  let agent = null;
  for (const candidate of candidates ?? candidatesFor(repo, branch)) {
    if (!stillHere(candidate)) throw new Error(changed);
    const root = await workingRoot(repo, candidate.cwd);
    if (!root) throw new Error("Couldn't check the agent's folder. Nothing was sent.");
    if (root === repo.root) {
      agent = candidate;
      break;
    }
  }
  const argv = agent ? null : await usualAgent(repo.on);
  // Looking took a moment, in which another branch can have been checked out.
  await check?.();
  await mustBeOn(repo, branch, "Nothing was sent.");
  if (agent && !stillHere(agent)) throw new Error(changed);
  if (candidates && !agent && writersOn(repo, branch).some(a => !candidates.some(c => c.address === a.address))) throw new Error(changed);
  if (to !== undefined && [agent, agentOn(repo, branch)].some(a => (a?.address ?? null) !== to)) throw new Error(changed);
  checkMayStart(repo);
  last?.();
  if (agent) await send(agent.address, task, { ifIdle });
  else run("tab.new", { name, folder: repo.root, argv, task });
}
