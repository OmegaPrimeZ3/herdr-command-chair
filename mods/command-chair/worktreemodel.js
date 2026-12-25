// Which worktrees are merged, and the order they're listed in. Pure.

import { isPast } from "./gitmodel.js";

/**
 * Whether a branch ever had commits of its own, from its reflog's subjects: made
 * here, or there already when it was checked out from the remote's branch.
 */
export function hadCommits(reflog, branch) {
  return reflog.some((entry) => /^(commit|cherry-pick|revert|am)\b/.test(entry)
    || (entry.startsWith("branch: Created from ") && entry.endsWith(`/${branch}`)));
}

/** Whether nothing is left to merge. `pr` is its branch's latest pull request, if any is known. */
export function isMerged({ progress, at }, pr) {
  if (progress !== "open") return progress === "merged";
  return pr?.state === "MERGED" && !isPast(pr, at);
}

/** The main checkout, then merged ones, then the rest, each by latest commit. */
export function inOrder(trees) {
  const rank = (tree) => (tree.main ? 0 : tree.merged ? 1 : 2);
  return [...trees].sort((a, b) => rank(a) - rank(b) || (b.at ?? 0) - (a.at ?? 0));
}
