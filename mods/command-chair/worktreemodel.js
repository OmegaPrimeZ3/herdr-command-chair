// Telling a merged branch from a new one, and the order worktrees are listed in. Pure.

/**
 * Whether a branch ever had commits of its own, from its reflog's subjects: made
 * here, or there already when it was checked out from the remote's branch.
 */
export function hadCommits(reflog, branch) {
  return reflog.some((entry) => /^(commit|cherry-pick|revert|am)\b/.test(entry)
    || (entry.startsWith("branch: Created from ") && entry.endsWith(`/${branch}`)));
}

/** The main checkout, then merged ones, then the rest, each by latest commit. */
export function inOrder(trees) {
  const rank = (tree) => (tree.main ? 0 : tree.merged ? 1 : 2);
  return [...trees].sort((a, b) => rank(a) - rank(b) || (b.at ?? 0) - (a.at ?? 0));
}
