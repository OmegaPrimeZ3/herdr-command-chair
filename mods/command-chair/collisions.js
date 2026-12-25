// Which agents are changing the same files. Agents in worktrees of one repository
// are compared by what their branches change; in one checkout there is no telling
// whose change is whose, so sharing it while both are at work is the warning.

import { agents, panes, setShared, shared } from "herdr";
import { demoCollisions } from "./demo.js";
import { demoStep, isDemo } from "./demoswitch.js";
import { collide } from "./fleet.js";
import { helpers, machineOf } from "./handoff.js";
import { isReviewer } from "./reviewers.js";
import { BRANCH_FORMAT, TRUNK_REFS, pickTrunk } from "./gitmodel.js";
import { READ, checkoutKey, findRepo, git, readStatus } from "./repo.js";

const SAVED = "command-chair.collisions";
// Checkouts take turns being read, so that each is within three rounds.
const EACH_TIME = 4;
const ROUNDS = 3;

/** [{ a, b, files }]: two agents' ids and the files both change, or null files for one checkout. */
export const collisions = () => (isDemo() ? demoCollisions(demoStep()) : shared(SAVED) ?? []);

const repos = new Map(); // By machine and folder. Which repository a folder is in rarely changes.

async function repoAt(on, cwd) {
  const key = JSON.stringify([on, cwd]);
  if (!repos.has(key)) {
    const repo = await findRepo({ tries: [cwd], on });
    if (!repo) return null;
    repos.set(key, repo);
  }
  return repos.get(key);
}

let known = new Map(); // By checkoutKey(): { turn, tips, committed, files } as last read.
let turns = 0;

/** The branches others merge into, with their commits: the same for all of a repository's worktrees. */
const readTrunks = (repo) => git(repo, [...READ, "for-each-ref", `--format=${BRANCH_FORMAT}%09%(objectname)`, ...TRUNK_REFS]);

/** Everything this checkout changes: its branch's commits, and what isn't committed. */
async function readFiles(repo, trunks, before) {
  const { head, staged, unstaged } = await readStatus(repo);
  const trunk = pickTrunk(trunks);
  // The commits' files stay the same until either branch moves.
  const tips = `${head} ${trunks}`;
  const committed = tips === before?.tips ? before.committed
    : trunk && head ? (await git(repo, [...READ, "diff", "--name-only", "-z", `${trunk.ref}...HEAD`])).split("\0").filter(Boolean) : [];
  return { tips, committed, files: [...new Set([...committed, ...[...staged, ...unstaged].map((f) => f.path)])] };
}

/** Reads the checkouts that have waited longest, and forgets those not in `repos`. */
async function readSome(repos) {
  known = new Map([...repos.keys()].flatMap((key) => (known.has(key) ? [[key, known.get(key)]] : [])));
  turns += 1;
  const lastTurn = (key) => known.get(key)?.turn ?? 0;
  const due = [...repos].sort(([a], [b]) => lastTurn(a) - lastTurn(b)).slice(0, Math.max(EACH_TIME, Math.ceil(repos.size / ROUNDS)));
  const trunks = new Map(); // By project.
  for (const [key, { project, repo }] of due) {
    if (!trunks.has(project)) trunks.set(project, await readTrunks(repo).catch(() => ""));
    const read = await readFiles(repo, trunks.get(project), known.get(key)).catch(() => ({ files: [] }));
    known.set(key, { ...read, turn: turns });
  }
}

export async function readCollisions() {
  if (isDemo()) return; // It has its own.
  const found = [];
  const at = new Map(panes().map((p) => [p.terminal, p.cwd]));
  const everyone = [
    // A reviewer changes nothing: whoever it reviews stands for the branch.
    ...agents().filter((a) => !isReviewer(a)).map((a) => ({ id: a.address, cwd: at.get(a.address), live: ["working", "blocked"].includes(a.status) })),
    ...helpers().map((t) => ({ id: t.address, cwd: t.cwd, helper: true })),
  ];
  if (everyone.length > 1) {
    const asked = new Map(); // Several often share a folder.
    for (const { id, cwd, live = false, helper } of everyone) {
      const on = machineOf(id);
      const folder = JSON.stringify([on, cwd]);
      if (!asked.has(folder)) asked.set(folder, cwd ? await repoAt(on, cwd).catch(() => null) : null);
      const repo = asked.get(folder);
      if (!repo) continue;
      const project = JSON.stringify([on, repo.main]);
      // Helpers of one checkout work there together, so only the first of them stands for its changes.
      if (helper && found.some((f) => f.project === project && f.repo.root === repo.root)) continue;
      found.push({ id, live, project, repo });
    }
  }
  const roots = new Map();
  for (const { project, repo } of found) roots.set(project, new Set([...(roots.get(project) ?? []), repo.root]));
  // Only a repository checked out more than once can collide across checkouts.
  await readSome(new Map(found.filter(({ project }) => roots.get(project).size > 1).map((f) => [checkoutKey(f.repo), f])));
  const fresh = collide(found.map(({ id, live, project, repo }) => ({ id, live, project, root: repo.root, files: known.get(checkoutKey(repo))?.files ?? [] })));
  if (JSON.stringify(fresh) !== JSON.stringify(collisions())) setShared(SAVED, fresh);
}
