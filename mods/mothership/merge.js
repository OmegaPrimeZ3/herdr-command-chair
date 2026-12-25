// Merging one branch into the checked out one: what it brings in, doing it,
// and finishing or abandoning one that stopped on conflicts.

import { exec, readTextFile } from "herdr";
import { LOG_FORMAT, parseLog } from "./gitmodel.js";
import { HOOKS_MS, NETWORK_MS, READ, git } from "./repo.js";

/** Where both sides are, to notice either moving while the message is written. */
const tips = (repo, branch) => git(repo, [...READ, "rev-parse", "HEAD", `${branch.ref}^{commit}`, "--symbolic-full-name", "HEAD"]);

/**
 * What merging `branch` would bring in, oldest first: the commits on it since it
 * was split off or last merged. A remote's branch is fetched before looking.
 */
export async function previewMerge(repo, branch) {
  if (branch.remote) await git(repo, ["fetch", branch.name.split("/")[0]], NETWORK_MS);
  const at = await tips(repo, branch);
  const commits = parseLog(await git(repo, [...READ, "log", "--reverse", `--format=${LOG_FORMAT}`, `HEAD..${branch.ref}`]));
  return { branch, at, commits };
}

/** Merges what was previewed. Stopping on conflicts isn't an error: readMerge() then finds it. */
export async function merge(repo, { branch, at }, message) {
  // Git can't promise to bring uncommitted changes back when a merge is aborted.
  if (await git(repo, [...READ, "status", "--porcelain", "--untracked-files=no"])) {
    throw new Error("Commit or stash your changes first. Aborting a merge could lose them.");
  }
  if ((await tips(repo, branch)) !== at) {
    throw new Error("There are new commits since this opened. Cancel and open it again to include them.");
  }
  // Without a message there's only a commit if Git can't fast-forward.
  const how = message ? ["--no-ff", "-m", message] : ["-m", `Merge ${branch.name}`];
  try {
    await git(repo, ["merge", "--cleanup=scissors", ...how, branch.ref], HOOKS_MS);
  } catch (e) {
    if (!(await readMerge(repo))) throw e;
  }
}

/** The merge under way as { message }, or null. */
export async function readMerge(repo) {
  const at = { cwd: repo.root, on: repo.on };
  if ((await exec("git", ["rev-parse", "--quiet", "--verify", "MERGE_HEAD"], at)).code !== 0) return null;
  const path = (await git(repo, ["rev-parse", "--path-format=absolute", "--git-path", "MERGE_MSG"])).trim();
  const text = (await readTextFile(path, { on: repo.on })) ?? "";
  // Git notes the conflicts under a scissors line in our merges, and as # lines in others.
  const [message, notes] = text.split(/^# -+ >8 -+$/m);
  return { message: (notes === undefined ? text.replace(/^#.*\n?/gm, "") : message).trim() };
}

export const finishMerge = (repo, { message }) => git(repo, ["commit", "--cleanup=whitespace", "-m", message], HOOKS_MS);
export const abortMerge = (repo) => git(repo, ["merge", "--abort"]);
