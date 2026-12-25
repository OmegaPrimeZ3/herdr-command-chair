// Staging and unstaging files. While a merge, rebase, cherry-pick or revert is under way, or
// conflicts are open, neither may lose a side's work or take conflict markers for a file's text.

import { exec } from "herdr";
import { parseStatus } from "./gitmodel.js";
import { readOperation } from "./operation.js";
import { READ, git } from "./repo.js";

// A command line only holds so much.
const AT_ONCE = 200;

/** Everything `work` finds for `paths`, some at a time. */
async function inParts(paths, work) {
  const found = [];
  for (let at = 0; at < paths.length; at += AT_ONCE) found.push(...await work(paths.slice(at, at + AT_ONCE)));
  return found;
}

const split = (text) => text.split("\0").filter(Boolean);
const pathsOf = (files) => files.map((f) => f.path);
/** Up to five of them, for a message. */
export const someOf = (paths) => paths.slice(0, 5).join(", ") + (paths.length > 5 ? ` and ${paths.length - 5} more` : "");
/** Entries of the index with their mode, hash and stage, as their paths. */
const pathsIn = (listed) => [...new Set(split(listed).map((entry) => entry.slice(entry.indexOf("\t") + 1)))];

const readFiles = async (repo, paths) =>
  parseStatus(await git(repo, [...READ, "status", "--porcelain=v2", "-z", "--no-renames", "--untracked-files=all", "--", ...paths]));

/** Files with conflicts still open. */
export const unmerged = async (repo, paths = ["."]) =>
  inParts(paths, async (some) => pathsIn(await git(repo, [...READ, "ls-files", "--unmerged", "-z", "--", ...some])));

/** Files whose conflicts have been settled by what's under way. After it, Git remembers them until it changes branch or merges again. */
export const settled = async (repo) => pathsIn(await git(repo, [...READ, "ls-files", "--resolve-undo", "-z"]));

/**
 * What Git itself changed, or null if it doesn't say: AUTO_MERGE is what it put in the folder
 * when it stopped. It's gone after the next commit. Older versions and some strategies don't make it.
 */
async function broughtIn(repo) {
  const auto = await exec("git", ["rev-parse", "--quiet", "--verify", "AUTO_MERGE"], { cwd: repo.root, on: repo.on });
  if (auto.code !== 0) return null;
  // Git can have cleaned up what it points at.
  return git(repo, [...READ, "diff-tree", "-r", "--name-only", "--no-renames", "-z", "HEAD", auto.stdout.trim()]).then(split, () => null);
}

/** Which of these staged `paths` came with what's under way: without them the result would leave out a side's work. */
export async function heldAmong(repo, paths) {
  const operation = paths.length ? await readOperation(repo) : null;
  if (!operation) return [];
  const brought = await broughtIn(repo);
  // A rebase also stops for the person to change a commit. What's staged then is their own.
  if (!brought && operation.kind !== "rebase") return paths;
  const held = new Set([...(brought ?? []), ...await settled(repo)]);
  return paths.filter((path) => held.has(path));
}

/** Files a merge changed, and still changed in the folder, that aren't staged any more. */
export async function leftOut(repo) {
  const { staged, unstaged } = await readFiles(repo, ["."]);
  const kept = new Set(pathsOf(staged));
  const changed = new Set([...(await broughtIn(repo) ?? []), ...await settled(repo)]);
  return pathsOf(unstaged).filter((path) => changed.has(path) && !kept.has(path));
}

/** Which of `paths` still have conflict markers. Git's are longer than usual where both sides renamed a file. */
export const withMarkers = (repo, paths) => inParts(paths, async (some) => {
  const left = await exec("grep", ["-lE", "^(<{7,}|>{7,})( |$)", "--", ...some], { cwd: repo.root, on: repo.on });
  return left.stdout.trim().split("\n").filter(Boolean);
});

/**
 * Whether a file could have conflict markers left in it: any, while something is under way.
 * Otherwise what Git last brought in, as a stash does, even once its conflicts were cleared in
 * a terminal. A file about markers is fine then.
 */
async function suspects(repo) {
  if (await readOperation(repo)) return () => true;
  const from = new Set([...(await broughtIn(repo) ?? []), ...await unmerged(repo)]);
  return (path) => from.has(path);
}

/** Throws if staging `paths` would stage conflict markers. */
export async function checkMarkers(repo, paths) {
  const suspect = await suspects(repo);
  const changed = pathsOf(await inParts(paths, async (some) => (await readFiles(repo, some)).unstaged));
  const left = await withMarkers(repo, changed.filter(suspect));
  if (left.length) throw new Error(`Still has conflict markers: ${someOf(left)}`);
}

/** Throws if unstaging `paths` would clear a conflict, or drop what came with a merge. */
export async function checkHeld(repo, paths) {
  const open = await unmerged(repo, paths);
  if (open.length) throw new Error(`Nothing was unstaged. There are conflicts in: ${someOf(open)}`);
  const held = await heldAmong(repo, paths);
  if (held.length) throw new Error(`Nothing was unstaged. These came with what Git is in the middle of, which would go on without them: ${someOf(held)}`);
}

/** Stages files as they are, whatever is in them. */
export const add = (repo, paths) => git(repo, ["add", "-A", "--", ...paths]);

export async function stage(repo, paths) {
  await checkMarkers(repo, paths);
  await inParts(paths, async (some) => {
    await add(repo, some);
    return [];
  });
}

/** Stages files that were shown without conflicts. One may have got a conflict since, which only the person settles. */
export async function stageShown(repo, paths) {
  const open = await unmerged(repo, paths);
  if (open.length) throw new Error(`Nothing was staged. There are conflicts now in: ${someOf(open)}`);
  await stage(repo, paths);
}

export async function unstage(repo, paths) {
  await checkHeld(repo, paths);
  await inParts(paths, async (some) => {
    await git(repo, ["reset", "-q", "--", ...some]);
    return [];
  });
}
