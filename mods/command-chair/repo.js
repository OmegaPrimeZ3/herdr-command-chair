// Which repository the Git and Issues panels are about, and every git command it runs.

import { exec, focused, home, panes, setShared, shared, spaces } from "herdr";
import { DEMO_REMOTE, demoRoot, isDemoRoot } from "./demorepo.js";
import { isDemo } from "./demoswitch.js";
import { BRANCH_FORMAT, LOG_FORMAT, TRUNK_REFS, pickTrunk, parseBranches, parseLog, parseRemote, parseStatus, parseWorktrees } from "./gitmodel.js";

export const NETWORK_MS = 120000;
// Commits, merges and pushes run the repository's hooks, which may run its tests.
export const HOOKS_MS = 600000;
const LOG_COUNT = 100;
// Reads leave the index alone, so they never get in the way of an agent's git.
export const READ = ["--no-optional-locks"];

export async function must(command, args, options) {
  const r = await exec(command, args, options);
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim() || `${command} failed (${r.code})`);
  return r.stdout;
}

const activeSpace = () => spaces().find((s) => s.active);
const pickKey = (space) => `command-chair.repo.${space?.id}`;
export const pickRepo = (root) => setShared(pickKey(activeSpace()), root);

/** What settings are kept under: the same for all of a repository's worktrees. */
export const repoKey = (repo) => JSON.stringify([repo.on, repo.main]);

/** Where to look: the focused pane's folder, then the repo picked for this space. */
export function place() {
  if (isDemo()) return { on: null, folders: [], tries: [demoRoot()] };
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
 * The first of `tries` inside a repository, or null. `root` is the checkout there and
 * `main` the repository's first one: they differ in a worktree. A `bare` repository has
 * only worktrees, so its `main` is the repository itself, and `checkouts` are their folders.
 */
export async function findRepo({ tries, on }) {
  for (const cwd of tries) {
    const top = await exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"], { cwd, on }).catch(() => null);
    if (top?.code !== 0) continue;
    const [root, common] = top.stdout.split(/\r?\n/);
    const bare = (await exec("git", ["rev-parse", "--is-bare-repository"], { cwd: common, on })).stdout.trim() === "true";
    const main = common.endsWith("/.git") ? common.slice(0, -"/.git".length) : bare ? common : root;
    const origin = await exec("git", ["remote", "get-url", "origin"], { cwd: root, on });
    const remote = isDemoRoot(main) ? DEMO_REMOTE : origin.code === 0 ? parseRemote(origin.stdout) : null;
    if (!bare) return { root, main, on, name: main.split("/").pop(), remote };
    const trees = await exec("git", [...READ, "worktree", "list", "--porcelain"], { cwd: common, on });
    return { root, main, on, name: bareName(main), remote, bare, checkouts: parseWorktrees(trees.stdout).map((w) => w.path) };
  }
  return null;
}

/** "proj" for both proj.git and proj/.bare. */
const bareName = (path) => path.replace(/\/\.[^/]*$/, "").replace(/\.git$/, "").split("/").pop();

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
  return { ...status, toPush: await countToPush(repo, status), log, trunk: await trunkOf(repo) };
}

/** Commits the branch's own copy on the remote lacks, or null when there is no copy. `ahead` is about its upstream, which can be another branch. */
async function countToPush(repo, { branch, hasHead, upstream, ahead }) {
  if (!branch || !hasHead || !upstream) return null;
  const { remote, isUpstream } = await pushPlace(repo, branch);
  if (isUpstream) return ahead;
  const range = `refs/remotes/${remote}/${branch}..refs/heads/${branch}`;
  return git(repo, [...READ, "rev-list", "--count", range]).then(Number, () => null);
}

/** The branch others merge into, as last fetched, or null. */
export async function trunkOf(repo) {
  return pickTrunk(await git(repo, [...READ, "for-each-ref", `--format=${BRANCH_FORMAT}`, ...TRUNK_REFS]));
}

/** The checked out branch's own commits, oldest first. */
export async function commitsSince(repo, ref) {
  return parseLog(await git(repo, [...READ, "log", "--reverse", `--format=${LOG_FORMAT}`, `${ref}..HEAD`]));
}

/** Every branch, the latest commit first. */
export async function readBranches(repo) {
  return parseBranches(await git(repo, [...READ, "for-each-ref", "--sort=-committerdate", `--format=${BRANCH_FORMAT}`, "refs/heads", "refs/remotes"]));
}

/** Which of `paths` still have conflict markers. Git's are longer than usual where both sides renamed a file. */
export async function withMarkers(repo, paths) {
  const left = await exec("grep", ["-lE", "^(<{7,}|>{7,})( |$)", "--", ...paths], { cwd: repo.root, on: repo.on });
  return left.stdout.trim().split("\n").filter(Boolean);
}

/** Stages `paths`. Any of `conflicts` among them must be free of conflict markers. */
export async function stage(repo, paths, conflicts = []) {
  if (conflicts.length) {
    const left = await withMarkers(repo, conflicts);
    if (left.length) throw new Error(`Still has conflict markers: ${left.join(", ")}`);
  }
  return git(repo, ["add", "-A", "--", ...paths]);
}

export const unstage = (repo, paths) => git(repo, ["reset", "-q", "--", ...paths]);
export const commit = (repo, message) => git(repo, ["commit", "-m", message], HOOKS_MS);
/** A remote's branch gets a local one that follows it. */
export const switchBranch = (repo, { name, remote }) => git(repo, ["switch", ...(remote ? ["--track"] : []), name]);
export const createBranch = (repo, name) => git(repo, ["switch", "-c", name]);
export const fetchRemote = (repo) => git(repo, ["fetch", "--prune"], NETWORK_MS);

/** Only ever fast-forwards. When both sides have commits, the person merges with a message. */
export async function pull(repo) {
  try {
    await git(repo, ["pull", "--ff-only"], NETWORK_MS);
  } catch (e) {
    if (/diverg|not possible to fast-forward/i.test(e.message)) throw new Error("You and the remote both have new commits. Press Pull again to merge them.");
    throw e;
  }
}

/**
 * The remote a branch is pushed to: the one it follows a branch of its own name on, else
 * the one set for pushing, else origin. `follows` is whether it has any upstream.
 */
export async function pushPlace(repo, branch) {
  const format = "--format=%(upstream:remotename)%09%(upstream:remoteref)%09%(upstream)%09%(upstream:track)";
  const [from, ref, upstream, track] = (await git(repo, [...READ, "for-each-ref", format, `refs/heads/${branch}`])).replace("\n", "").split("\t");
  const follows = Boolean(upstream) && track !== "[gone]";
  if (from && from !== "." && ref === `refs/heads/${branch}`) return { remote: from, isUpstream: true, follows };
  const set = await exec("git", ["config", "--get", "remote.pushDefault"], { cwd: repo.root, on: repo.on });
  return { remote: set.stdout.trim() || "origin", isUpstream: false, follows };
}

/** Pushes `branch` to its own name, whatever `push.default` or its upstream says. An upstream it has is kept. */
export async function push(repo, branch) {
  const { remote, follows } = await pushPlace(repo, branch);
  if (remote === "origin" && !(await git(repo, ["remote"])).split("\n").includes("origin")) {
    throw new Error("There's no remote named origin to push to. Add one with `git remote add origin <address>`.");
  }
  await git(repo, ["push", ...(follows ? [] : ["-u"]), remote, `refs/heads/${branch}:refs/heads/${branch}`], HOOKS_MS);
}

// Whatever the person's own diff settings are, `git apply` must be able to read these.
const DIFF = [...READ, "-c", "core.quotePath=false"];
const PLAIN = ["--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/"];

/** The diff of a file, a commit, a stash, or all of a branch's commits `since` a ref, as text. */
export async function readDiff(repo, { file, staged, hash, stash, since }) {
  if (since) return git(repo, [...DIFF, "diff", "--stat", "--patch", ...PLAIN, `${since}...HEAD`]);
  if (stash) return git(repo, [...DIFF, "stash", "show", "--include-untracked", "--stat", "--patch", ...PLAIN, stash]);
  if (hash) return git(repo, [...DIFF, "show", "--stat", "--patch", ...PLAIN, hash]);
  const exact = [...PLAIN, "--no-textconv", "--unified=3", "--submodule=short"];
  if (!file.fresh) return git(repo, [...DIFF, "diff", ...exact, ...(staged ? ["--cached"] : []), "--", file.path]);
  // An untracked file is compared with nothing; git exits 1 when they differ.
  const r = await exec("git", [...DIFF, "diff", "--no-index", ...PLAIN, "--", "/dev/null", file.path], { cwd: repo.root, on: repo.on });
  if (r.code > 1) throw new Error(r.stderr.trim());
  return r.stdout;
}
