// Putting uncommitted work aside and bringing it back. A repository's worktrees
// share one stash list, so an entry is known by its hash: its number can change.

import { STASH_FORMAT, parseStashes } from "./gitmodel.js";
import { HOOKS_MS, READ, git, must } from "./repo.js";
import { unmerged } from "./staging.js";

// Not through git(): its --literal-pathspecs makes stash leave new files behind.
const change = (repo, ...args) => must("git", ["stash", ...args], { cwd: repo.root, on: repo.on, timeout: HOOKS_MS });

export async function readStashes(repo) {
  return parseStashes(await git(repo, [...READ, "stash", "list", `--format=${STASH_FORMAT}`]));
}

/** Everything uncommitted, new files too. */
export const stash = (repo, name) => change(repo, "push", "--include-untracked", ...(name ? ["-m", name] : []));

async function numberOf(repo, hash) {
  const at = (await readStashes(repo)).findIndex((s) => s.hash === hash);
  if (at < 0) throw new Error("That stash is gone. Someone restored or deleted it.");
  return `stash@{${at}}`;
}

/** Brings one back and takes it off the list, unless it conflicts: then Git keeps it. */
export async function restoreStash(repo, hash) {
  if ((await unmerged(repo)).length) throw new Error("Nothing was restored. Fix the files under Conflicts first, then restore this stash.");
  const entry = await numberOf(repo, hash);
  try {
    await change(repo, "pop", entry);
  } catch (e) {
    if ((await unmerged(repo)).length) {
      throw new Error("Restored with conflicts. Fix the files under Conflicts. The stash is still in the list until you delete it.");
    }
    throw e;
  }
}

export const dropStash = async (repo, hash) => change(repo, "drop", await numberOf(repo, hash));
