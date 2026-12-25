// Merging one branch into the checked out one: what it brings in, doing it,
// and finishing or abandoning one that stopped on conflicts.

import { exec, readTextFile } from "herdr";
import { LOG_FORMAT, parseLog } from "./gitmodel.js";
import { HOOKS_MS, NETWORK_MS, READ, git, must } from "./repo.js";
import { leftOut, settled, someOf, unmerged } from "./staging.js";

/** Where both sides are, to notice either moving while the message is written. */
const tips = (repo, branch) => git(repo, [...READ, "rev-parse", "HEAD", `${branch.ref}^{commit}`, "--symbolic-full-name", "HEAD"]);

/**
 * What merging `branch` into `target`, the checked out one, would bring in, oldest first: the commits on it since it
 * was split off or last merged. A remote's branch is fetched before looking.
 */
export async function previewMerge(repo, branch, target) {
  if (branch.remote) await git(repo, ["fetch", branch.name.split("/")[0]], NETWORK_MS);
  // Fetching takes a while, so this is asked about the same moment as the tips.
  const at = await tips(repo, branch);
  if (at.trim().split("\n").pop() !== `refs/heads/${target}`) throw new Error(`${target} isn't checked out any more. Cancel and open this again.`);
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
    // readMerge() has to tell a message's own lines from Git's notes.
    await git(repo, ["-c", "core.commentChar=#", "merge", "--cleanup=scissors", ...how, branch.ref], HOOKS_MS);
  } catch (e) {
    if ((await unmerged(repo)).length) return;
    if (await readMerge(repo)) throw new Error(`The merge isn't finished. Fix this and press Finish merge, or Abort. ${e.message}`);
    throw e;
  }
}

// `git hook run` would do, but only since Git 2.36.
const PRE_MERGE = `hook=$(git rev-parse --git-path hooks/pre-merge-commit) && if [ -x "$hook" ]; then "$hook"; fi`;

/** What Git's own notes start with in a merge begun in a terminal. */
async function commentMark(repo) {
  const set = await exec("git", ["config", "--get-regexp", "^core\\.comment(char|string)$"], { cwd: repo.root, on: repo.on });
  const mark = /^\S+ (.+)$/.exec(set.stdout.trim().split("\n").pop())?.[1] ?? "auto";
  return mark === "auto" ? "#" : mark;
}

/** The message without the notes after it. A line like "#12" isn't one: Git leaves a space or a tab. */
function withoutNotes(text, mark) {
  const lines = text.split("\n");
  const isNote = (line) => !line.trim() || line === mark || line.startsWith(`${mark} `) || line.startsWith(`${mark}\t`);
  return lines.slice(0, lines.findLastIndex((line) => !isNote(line)) + 1).join("\n");
}

/** The merge under way as { message }, or null. */
export async function readMerge(repo) {
  const at = { cwd: repo.root, on: repo.on };
  if ((await exec("git", ["rev-parse", "--quiet", "--verify", "MERGE_HEAD"], at)).code !== 0) return null;
  const path = (await git(repo, ["rev-parse", "--path-format=absolute", "--git-path", "MERGE_MSG"])).trim();
  const text = (await readTextFile(path, { on: repo.on })) ?? "";
  // Git notes the conflicts under a scissors line in our merges, and right after the message in others.
  const [message, notes] = text.split(/^.+ -{24} >8 -{24}$/m);
  return { message: (notes === undefined ? withoutNotes(text, await commentMark(repo)) : message).trim() };
}

export async function finishMerge(repo, { message }) {
  const left = await leftOut(repo);
  if (left.length) throw new Error(`These changed in the merge but aren't staged, so it would leave them out. Stage them first: ${someOf(left)}`);
  // `git commit` runs every other hook. Like Git, this one only runs if there were no conflicts.
  if (!(await settled(repo)).length) await must("sh", ["-c", PRE_MERGE], { cwd: repo.root, on: repo.on, timeout: HOOKS_MS });
  await git(repo, ["commit", "--cleanup=whitespace", "-m", message], HOOKS_MS);
}
export const abortMerge = (repo) => git(repo, ["merge", "--abort"]);
