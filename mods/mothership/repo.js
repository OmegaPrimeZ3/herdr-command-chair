// Which repository the Git and Issues panels are about, and every git command it runs.

import { exec, focused, home, panes, setShared, shared, spaces } from "herdr";
import { LOG_FORMAT, parseLog, parseRemote, parseStatus } from "./gitmodel.js";

export const NETWORK_MS = 120000;
const LOG_COUNT = 100;
// Reads leave the index alone, so they never get in the way of an agent's git.
const READ = ["--no-optional-locks"];

export async function must(command, args, options) {
  const r = await exec(command, args, options);
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim() || `${command} failed (${r.code})`);
  return r.stdout;
}

const activeSpace = () => spaces().find((s) => s.active);
const pickKey = (space) => `mothership.repo.${space?.id}`;
export const pickRepo = (root) => setShared(pickKey(activeSpace()), root);

/** Where to look: the focused pane's folder, then the repo picked for this space. */
export function place() {
  const space = activeSpace();
  const at = focused();
  const pane = panes().find((p) => p.pane === at?.pane);
  const here = pane?.cwd ?? at?.cwd;
  const picked = shared(pickKey(space));
  return {
    on: space?.machine ?? null,
    picked,
    folders: [here, space?.folder].filter(Boolean),
    tries: [here, picked, space?.folder].filter(Boolean),
  };
}

/**
 * The first of `tries` inside a repository, or null. `root` is the checkout there
 * and `main` the repository's first one: they differ in a worktree.
 */
export async function findRepo({ tries, on }) {
  for (const cwd of tries) {
    const top = await exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"], { cwd, on }).catch(() => null);
    if (top?.code !== 0) continue;
    const [root, common] = top.stdout.split(/\r?\n/);
    const main = common.endsWith("/.git") ? common.slice(0, -"/.git".length) : root;
    const origin = await exec("git", ["remote", "get-url", "origin"], { cwd: root, on });
    return { root, main, on, name: main.split("/").pop(), remote: origin.code === 0 ? parseRemote(origin.stdout) : null };
  }
  return null;
}

/** Repositories right under the terminal's or the space's folder, to pick from. */
export async function nearbyRepos({ folders, on }) {
  // Searching the whole home folder would make macOS ask about Documents, Photos and more.
  const search = [...new Set(folders)].filter((f) => f !== home());
  if (!search.length) return [];
  const found = await exec("find", [...search, "-maxdepth", "2", "-name", ".git"], { on });
  return found.stdout.split("\n").filter(Boolean).map((p) => p.replace(/\/\.git$/, "")).sort();
}

export const git = (repo, args, timeout) => must("git", ["--literal-pathspecs", ...args], { cwd: repo.root, on: repo.on, timeout });

export async function readRepo(repo) {
  const status = parseStatus(await git(repo, [...READ, "status", "--porcelain=v2", "--branch", "-z", "--no-renames", "--untracked-files=all"]));
  const log = status.hasHead ? parseLog(await git(repo, [...READ, "log", `-${LOG_COUNT}`, `--format=${LOG_FORMAT}`])) : [];
  return { ...status, log };
}

export async function readBranches(repo) {
  const out = await git(repo, ["for-each-ref", "--sort=-committerdate", "--format=%(refname:short)", "refs/heads"]);
  return out.split("\n").filter(Boolean);
}

export const stage = (repo, paths) => git(repo, ["add", "-A", "--", ...paths]);
export const unstage = (repo, paths) => git(repo, ["reset", "-q", "--", ...paths]);
export const commit = (repo, message) => git(repo, ["commit", "-m", message]);
export const switchBranch = (repo, name) => git(repo, ["switch", name]);
export const createBranch = (repo, name) => git(repo, ["switch", "-c", name]);
export const fetchRemote = (repo) => git(repo, ["fetch", "--prune"], NETWORK_MS);
/** Only ever fast-forwards: a merge is for the person or an agent to do. */
export const pull = (repo) => git(repo, ["pull", "--ff-only"], NETWORK_MS);
export const push = (repo, upstream) =>
  git(repo, upstream ? ["push"] : ["push", "-u", "origin", "HEAD"], NETWORK_MS);

/** The diff of a file or a commit, as text. */
export async function readDiff(repo, { file, staged, hash }) {
  const plain = ["--no-color", "--no-ext-diff"];
  if (hash) return git(repo, [...READ, "show", "--stat", "--patch", ...plain, hash]);
  if (!file.fresh) return git(repo, [...READ, "diff", ...plain, ...(staged ? ["--cached"] : []), "--", file.path]);
  // An untracked file is compared with nothing; git exits 1 when they differ.
  const r = await exec("git", ["diff", "--no-index", ...plain, "--", "/dev/null", file.path], { cwd: repo.root, on: repo.on });
  if (r.code > 1) throw new Error(r.stderr.trim());
  return r.stdout;
}
