// One worktree per issue, in the folder Herdr's own New worktree uses.

import { appHome, openOverlay, readTextFile, run, spaces } from "herdr";
import { parseWorktrees } from "./gitmodel.js";
import { branchFor, issueKeyOf } from "./issuebranch.js";
import { NETWORK_MS, READ, git, must } from "./repo.js";

const CHECKOUT_MS = 600000;
// Skips what the main checkout lacks, and never replaces a file.
const COPY = `
from=$1; to=$2; shift 2
for f; do
  [ -e "$from/$f" ] || continue
  [ -e "$to/$f" ] && continue
  mkdir -p "$(dirname "$to/$f")" && cp -R "$from/$f" "$to/$f" || exit 1
done`;

// The checkout on screen can be a worktree that gets removed; the main one stays.
export const inMain = (repo, args, timeout) => git({ ...repo, root: repo.main }, args, timeout);

/** Every checkout of the repository, the main one first, as parseWorktrees() gives them. */
export const listWorktrees = async (repo) => parseWorktrees(await inMain(repo, [...READ, "worktree", "list", "--porcelain"]));

/** The repository's issue worktrees, each with its issue's `key`. */
export async function issueWorktrees(repo) {
  return (await listWorktrees(repo))
    .map((w) => ({ ...w, key: issueKeyOf(w.branch) }))
    .filter((w) => w.key);
}

/**
 * This issue's worktree as { path, branch }, made if there is none. `copy` lists
 * files to bring over from the main checkout, and `base()` resolves with what a
 * new branch starts from. A worktree just made is `fresh`.
 */
export async function worktreeFor(repo, issue, copy = [], base = () => freshBase(repo)) {
  const there = (await issueWorktrees(repo)).find((w) => w.key === issue.key);
  if (there) return there;
  const branch = branchFor(issue);
  const path = `${await worktreeRoot(repo)}/${repo.name}/${branch.replaceAll("/", "-")}`;
  // The branch outlives a removed worktree, and the work on it goes on.
  const kept = await inMain(repo, ["branch", "--list", branch]);
  const how = kept.trim() ? [path, branch] : ["--no-track", "-b", branch, path, await base()];
  await inMain(repo, ["worktree", "add", ...how], CHECKOUT_MS);
  try {
    await must("sh", ["-c", COPY, "copy", repo.main, path, ...copy], { on: repo.on, timeout: CHECKOUT_MS });
  } catch (e) {
    // Nobody has worked in it yet. Left behind, it would pass for one that was set up.
    await inMain(repo, ["worktree", "remove", "--force", path]);
    throw e;
  }
  return { path, branch, fresh: true };
}

/** The remote's default branch as it is now. Without a remote, the main checkout's commit. */
export async function freshBase(repo) {
  const remotes = (await inMain(repo, ["remote"])).split("\n");
  if (!remotes.includes("origin")) return "HEAD";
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
