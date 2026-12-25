// Worktrees for tasks and issues, in the folder Herdr's own New worktree uses.

import { appHome, openOverlay, readTextFile, run, spaces } from "herdr";
import { parseWorktrees } from "./gitmodel.js";
import { branchFor, issueKeyOf } from "./issuebranch.js";
import { NETWORK_MS, READ, git, must, trunkOf } from "./repo.js";

const CHECKOUT_MS = 600000;
// Skips what isn't there to copy, and never replaces a file.
const COPY = `
from=$1; to=$2; shift 2
for f; do
  [ -e "$from/$f" ] || continue
  [ -e "$to/$f" ] && continue
  mkdir -p "$(dirname "$to/$f")" && cp -R "$from/$f" "$to/$f" || exit 1
done`;

// The checkout on screen can be a worktree that gets removed; the main one, or a bare repository, stays.
export const inMain = (repo, args, timeout) => git({ ...repo, root: repo.main }, args, timeout);

/** Every checkout of the repository, the main one first if it has one, as parseWorktrees() gives them. */
export const listWorktrees = async (repo) => parseWorktrees(await inMain(repo, [...READ, "worktree", "list", "--porcelain"]));

/** The repository's issue worktrees, each with its issue's `key`. */
export async function issueWorktrees(repo) {
  return (await listWorktrees(repo))
    .map((w) => ({ ...w, key: issueKeyOf(w.branch) }))
    .filter((w) => w.key);
}

/** Where files Git ignores are copied from: the main checkout, or in a bare repository the one on the trunk, else any. */
export async function filesFolder(repo) {
  if (!repo.bare) return repo.main;
  const trees = await listWorktrees(repo);
  const trunk = await trunkOf({ ...repo, root: repo.main });
  return (trees.find((w) => w.branch === trunk?.name) ?? trees[0])?.path ?? repo.root;
}

/**
 * The last committed to of the issue's branches under `refs`, or undefined. One named after another
 * title counts too, as issues are renamed, but not once it's merged: then it may be about another
 * issue with this number, from before the project changed trackers. `trunk` finds what it's merged into.
 */
async function branchOf(repo, issue, refs, trunk) {
  const under = `${refs}/${branchFor(issue).split("/").slice(0, 2).join("/")}`;
  const list = async (...which) => (await inMain(repo, [...READ, "for-each-ref", "--sort=-committerdate", "--format=%(refname)", ...which, under]))
    .split("\n").map((ref) => ref.slice(refs.length + 1)).filter((name) => issueKeyOf(name) === issue.key);
  const own = branchFor(issue);
  const all = await list();
  if (all.includes(own)) return own;
  if (!all.length) return undefined;
  const into = await trunk();
  return (into ? await list(`--no-merged=${into}`) : all)[0];
}

/** The arguments of `git worktree add` for the issue's branch, after its path. */
async function checkoutOf(repo, issue, base) {
  // As it is on the remote now, or offline as last fetched.
  const known = async () => (await trunkOf({ ...repo, root: repo.main }))?.ref;
  const trunk = () => freshBase(repo).then((ref) => (ref === "HEAD" ? known() : ref), known);
  // The branch outlives a removed worktree, and the work on it goes on.
  const kept = await branchOf(repo, issue, "refs/heads", trunk);
  if (kept) return { branch: kept, how: [kept] };
  if (await hasOrigin(repo)) {
    const pattern = branchFor(issue).replace(/[^/]*$/, "*");
    // Pruned, so one deleted there after its merge doesn't come back.
    await inMain(repo, ["fetch", "--prune", "origin", `+refs/heads/${pattern}:refs/remotes/origin/${pattern}`], NETWORK_MS);
    const theirs = await branchOf(repo, issue, "refs/remotes/origin", trunk);
    if (theirs) return { branch: theirs, how: ["-b", theirs, `origin/${theirs}`] };
  }
  const branch = branchFor(issue);
  return { branch, how: ["--no-track", "-b", branch, await base()], made: true };
}

/**
 * This issue's worktree as { path, branch }, made if there is none. `copy` lists
 * files to bring over from filesFolder(), and `base()` resolves with what a
 * new branch starts from. A worktree just made is `fresh`, and `made` if its
 * branch is new too.
 */
export async function worktreeFor(repo, issue, copy = [], base = () => freshBase(repo)) {
  const there = (await issueWorktrees(repo)).find((w) => w.key === issue.key);
  if (there) return there;
  return addWorktree(repo, await checkoutOf(repo, issue, base), copy);
}

export async function taskWorktree(repo, branch, copy) {
  const base = (await inMain(repo, ["rev-parse", "--verify", (await freshBase(repo)) + "^{commit}"])).trim();
  return addWorktree(repo, { branch, base, how: ["--no-track", "-b", branch, base] }, copy);
}

async function addWorktree(repo, { branch, how, base, made }, copy) {
  const path = `${await worktreeRoot(repo)}/${repo.name}/${branch.replaceAll("/", "-")}`;
  const from = await filesFolder(repo);
  await inMain(repo, ["worktree", "add", ...how.slice(0, -1), path, how.at(-1)], CHECKOUT_MS);
  try {
    await must("sh", ["-c", COPY, "copy", from, path, ...copy], { on: repo.on, timeout: CHECKOUT_MS });
  } catch (e) {
    // Nobody has worked in it yet. Left behind, it would pass for one that was set up.
    await inMain(repo, ["worktree", "remove", "--force", path]);
    // Only tasks discard the new branch. Git refuses if anyone moved it.
    if (base) await inMain(repo, ["update-ref", "-d", "refs/heads/" + branch, base]).catch(() => {});
    throw e;
  }
  return { path, branch, fresh: true, made };
}

const hasOrigin = async (repo) => (await inMain(repo, ["remote"])).split("\n").includes("origin");

/** The remote's default branch as it is now. Without a remote, the main checkout's commit. */
export async function freshBase(repo) {
  if (!(await hasOrigin(repo))) return "HEAD";
  const head = await inMain(repo, ["ls-remote", "--symref", "origin", "HEAD"], NETWORK_MS);
  const trunk = /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(head)?.[1];
  if (!trunk) return "HEAD";
  await inMain(repo, ["fetch", "origin", `+refs/heads/${trunk}:refs/remotes/origin/${trunk}`], NETWORK_MS);
  await inMain(repo, ["remote", "set-head", "origin", trunk]); // So trunkOf() knows it too.
  return `origin/${trunk}`;
}

async function worktreeRoot(repo) {
  const settings = JSON.parse((await readTextFile(`${appHome()}/settings.json`)) ?? "{}");
  const folder = (settings.worktrees?.directory ?? "~/.herdr/worktrees").replace(/\/+$/, "");
  if (!folder.startsWith("~/")) return folder;
  const home = await must("sh", ["-c", 'printf %s "$HOME"'], { on: repo.on });
  return home + folder.slice(1);
}

// ---- their spaces

export const spaceAt = (path, on) => spaces().find((s) => s.folder === path && (s.machine ?? null) === (on ?? null));

export function newSpace(path, on, first) {
  run("space.new", { folder: path, machine: on ?? "", ...first });
}

/** Herdr's own dialog: it warns about uncommitted work and asks first. */
export function removeWorktree(path, on) {
  openOverlay({
    mod: "worktree", kind: "dialog", width: 440, height: 260,
    props: { action: "remove", folder: path, machine: on, space: spaceAt(path, on)?.id },
  });
}
