// The board and Issues edit the same queues. Only the map drains them.
import { notify, setShared, shared } from "herdr";
import { agentLimit } from "./agentlimit.js";
import { DEMO_REMOTE, demoRoot, isDemoRoot } from "./demorepo.js";
import { demoStep, isDemo } from "./demoswitch.js";
import { issueAgents, startAgent, startedOn } from "./handoff.js";
import { allRuns } from "./pipelineruns.js";
import { append, move, occupancy, skipReason } from "./queuemodel.js";
import { findRepo, repoKey } from "./repo.js";
import { currentFleet, record } from "./state.js";
import { clientFor, sourceFor } from "./trackers/index.js";
import { issueWorktrees } from "./worktrees.js";

const SAVED = "command-chair.queue";
const SESSION = Math.random().toString(36);
const queues = () => shared(SAVED) ?? {};
const identity = ({ tracker, config }) => JSON.stringify([tracker.id, config]);
const inMode = repo => isDemoRoot(repo.main) === isDemo();

export function queueFor(repo) {
  const queue = queues()[repoKey(repo)] ?? { items: [], session: SESSION };
  return { ...queue, paused: queue.session !== SESSION };
}

function save(repo, { items, session, sample }) {
  const all = { ...queues() };
  if (items.length || sample) all[repoKey(repo)] = { items, session, sample: sample ?? null };
  else {
    delete all[repoKey(repo)];
    full.delete(repoKey(repo));
  }
  setShared(SAVED, all);
}

export async function resetSampleQueue() {
  const repo = { on: null, main: demoRoot(), remote: DEMO_REMOTE };
  const source = sourceFor(repo);
  const client = await clientFor(source);
  const issues = await Promise.all([119, 112].map(id => client.read(id)));
  save(repo, { items: entries(repo, source, issues), session: SESSION });
}

function entries(repo, source, issues) {
  return issues.map(({ id, key, title }) => ({
    repo: repoKey(repo), root: repo.bare ? repo.root : repo.main, on: repo.on,
    source: identity(source), id, key, title, addedAt: Date.now(),
  }));
}

export function enqueue(repo, source, issues) {
  if (!inMode(repo)) throw new Error("The repository changed. Look again.");
  const queue = queueFor(repo);
  save(repo, { ...queue, items: append(queue.items, entries(repo, source, issues)) });
}

export function changeQueue(repo, key, by) {
  if (!inMode(repo)) return;
  const queue = queueFor(repo);
  save(repo, { ...queue, items: move(queue.items, key, by) });
}

export function pauseQueue(repo, paused) {
  if (inMode(repo)) save(repo, { ...queueFor(repo), session: paused ? null : SESSION });
}

export function atWork(repo, trees) {
  if (isDemo()) {
    const agents = currentFleet().filter(body => body.issue).map(body => ({ key: body.issue, status: body.status }));
    return occupancy(agents, queueFor(repo).sample ?? [], []);
  }
  return occupancy(issueAgents(repo, trees), startedOn(repo), allRuns().filter(run => repoKey(run.repo) === repoKey(repo)));
}

// Shared by panes. Hold the place through the Git and tracker reads of a whole batch.
const busy = new Map();
export function releaseOwned(owner) {
  for (const [key, lock] of busy) if (lock.owner === owner) busy.delete(key);
}

export function reserve(repo, owner) {
  const key = repoKey(repo);
  if (busy.has(key)) return null;
  const lock = { owner };
  busy.set(key, lock);
  const release = () => { if (release.active()) busy.delete(key); };
  release.active = () => busy.get(key) === lock;
  return release;
}

function tell(item, kind, note) {
  const name = item.key + " " + item.title;
  record([{ kind, body: { id: "queue-" + item.repo + item.key, name, issue: item.key, status: null, note } }], []);
  if (kind === "stopped") notify({ title: name, body: note, level: "warning" });
}

// A pause, a new first issue or a place taken meanwhile is no failure.
const changed = new Error("The queue changed.");

// Recheck live agents each tick. While full, refresh the worktree list only twice a minute.
const full = new Map();

async function next(repo, item, active) {
  const current = () => {
    const { paused, items } = queueFor(repo);
    return active() && inMode(repo) && !paused && items[0]?.key === item.key && items[0].addedAt === item.addedAt;
  };
  const check = () => {
    if (!current()) throw changed;
    const source = sourceFor(repo);
    if (!source || identity(source) !== item.source) throw new Error("The tracker changed. Check its settings.");
    return source;
  };
  try {
    if (!current()) return;
    const found = await findRepo({ tries: [item.root], on: item.on });
    if (!found || repoKey(found) !== item.repo) throw new Error("Can't find this repository. Check its folder.");
    repo = found;
    const source = check();
    const trees = await issueWorktrees(repo);
    check();
    if (atWork(repo, trees).running >= agentLimit()) {
      full.set(item.repo, { trees, until: Date.now() + 30000 });
      return;
    }
    const client = await clientFor(source);
    check();
    const issue = await client.read(item.id);
    check();
    if (issue.key !== item.key || issue.id !== item.id) throw new Error("The issue changed. Check it on the board.");
    const verify = (trees, branch = false) => {
      check();
      const { taken, running } = atWork(repo, trees);
      const skip = skipReason(issue, taken, branch);
      if (skip) throw Object.assign(new Error(skip), { skip: true });
      if (running >= agentLimit()) throw changed;
    };
    verify(trees, trees.some(tree => tree.key === item.key && tree.branch !== item.branch));
    let expectedTip = item.tip;
    const beforeNew = (creating, branch, tip, dirty) => {
      verify(trees, !creating && (branch !== item.branch || tip !== item.tip));
      if (dirty) throw Object.assign(new Error("The worktree has changes."), { skip: true });
      if (creating) {
        // Save before Git starts. Closing the pane can cancel the await, but Git keeps running.
        expectedTip = tip;
        const queue = queueFor(repo);
        save(repo, { ...queue, items: [{ ...item, branch, tip }, ...queue.items.slice(1)] });
      }
    };
    await startAgent(source, repo, issue, {
      background: true, beforeNew,
      beforeStart: currentTrees => verify(currentTrees, currentTrees.some(tree => tree.key === item.key && tree.head !== expectedTip)),
    });
    changeQueue(repo, item.key, 0);
    tell(item, "ready", "Started from the queue.");
  } catch (e) {
    if (e === changed || !current()) return;
    if (e.skip) {
      changeQueue(repo, item.key, 0);
      tell(item, "waiting", "Skipped. " + e.message);
    } else {
      pauseQueue(repo, true);
      // Git may mention an authenticated remote in its error.
      const reason = String(e.message ?? e).replace(/https?:\/\/\S+/gi, "the remote").slice(0, 240);
      tell(item, "stopped", "Queue paused. " + reason);
    }
  }
}

export function followQueue(cx, owner) {
  for (const [key, queue] of Object.entries(queues())) {
    const item = queue.items[0];
    if (!item || queue.session !== SESSION) continue;
    const [on, main] = JSON.parse(key);
    const repo = { on, main };
    if (!inMode(repo)) continue;
    if (isDemo()) {
      if (demoStep() >= 6 && !queue.sample) {
        save(repo, { ...queue, items: queue.items.slice(1), sample: [item.key] });
        tell(item, "ready", "Started in the simulation.");
      }
      continue;
    }
    const last = full.get(key);
    if (last && Date.now() < last.until && atWork(repo, last.trees).running >= agentLimit()) continue;
    full.delete(key);
    const release = reserve(repo, owner);
    if (release) cx.spawn(async () => {
      try { await next(repo, item, release.active); } finally { release(); }
    });
  }
}
