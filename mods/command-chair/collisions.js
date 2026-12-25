// Which agents are changing the same files. Agents in worktrees of one repository
// are compared by what their branches change; in one checkout there is no telling
// whose change is whose, so sharing it while both are at work is the warning.

import { agents, panes, setShared, shared } from "herdr";
import { collide } from "./fleet.js";
import { READ, findRepo, git, trunkOf } from "./repo.js";

const SAVED = "command-chair.collisions";

/** [{ a, b, files }]: two agents' ids and the files both change, or null files for one checkout. */
export const collisions = () => shared(SAVED) ?? [];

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

/** Everything this checkout changes: its branch's commits, and what isn't committed. */
async function changedFiles(repo) {
  const trunk = await trunkOf(repo);
  const tracked = await git(repo, [...READ, "diff", "--name-only", "-z", ...(trunk ? ["--merge-base", trunk.ref] : ["HEAD"])]);
  const fresh = await git(repo, [...READ, "ls-files", "--others", "--exclude-standard", "-z"]);
  return [...new Set(`${tracked}${fresh}`.split("\0").filter(Boolean))];
}

export async function readCollisions() {
  const found = [];
  if (agents().length > 1) {
    const at = new Map(panes().map((p) => [p.terminal, p.cwd]));
    for (const a of agents()) {
      const cwd = at.get(a.address);
      const on = a.address.includes("/") ? a.address.split("/")[0] : null;
      const repo = cwd && await repoAt(on, cwd).catch(() => null);
      if (repo) found.push({ id: a.address, live: ["working", "blocked"].includes(a.status), project: JSON.stringify([on, repo.main]), repo });
    }
  }
  const roots = new Map();
  for (const { project, repo } of found) roots.set(project, new Set([...(roots.get(project) ?? []), repo.root]));
  const files = new Map();
  for (const { project, repo } of found) {
    // Only a repository checked out more than once can collide across checkouts.
    if (roots.get(project).size < 2 || files.has(repo.root)) continue;
    files.set(repo.root, await changedFiles(repo).catch(() => []));
  }
  const fresh = collide(found.map(({ id, live, project, repo }) => ({ id, live, project, root: repo.root, files: files.get(repo.root) ?? [] })));
  if (JSON.stringify(fresh) !== JSON.stringify(collisions())) setShared(SAVED, fresh);
}
