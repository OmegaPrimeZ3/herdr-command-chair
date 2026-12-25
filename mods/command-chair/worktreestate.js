// How each worktree stands: what's uncommitted, what's on no remote, and
// whether its branch has been merged.

import { forgeFor } from "./forges/index.js";
import { changedCount, parseStatus } from "./gitmodel.js";
import { READ, git, trunkOf } from "./repo.js";
import { hadCommits } from "./worktreemodel.js";
import { inMain } from "./worktrees.js";

const AT_ONCE = 4;

/** Like Promise.all over `items`, a few at a time. */
export async function eachOf(items, work) {
  const results = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await work(items[i]);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  return results;
}

const read = (repo, ...args) => inMain(repo, [...READ, ...args]);
const linesOf = (text) => text.split("\n").filter(Boolean);

/**
 * Adds to each of listWorktrees()'s `trees`:
 *   changed    uncommitted files, or null if its folder can't be read
 *   unpushed   commits on no remote, or null without a remote
 *   at         when its last commit was made, or null
 *   progress   its branch against the trunk, as last fetched: "merged", "new" (no
 *              commits of its own yet) or "open". null for the trunk and for no branch
 */
export async function readWorktrees(repo, trees, trunk) {
  if (trunk === undefined) trunk = await trunkOf(repo);
  const heads = [...new Set(trees.map((tree) => tree.head).filter(Boolean))];
  const times = heads.length ? linesOf(await read(repo, "log", "--no-walk", "--format=%H %ct", ...heads)) : [];
  const at = new Map(times.map((line) => line.split(" ")).map(([head, seconds]) => [head, Number(seconds) * 1000]));
  const inTrunk = new Set(trunk ? linesOf(await read(repo, "for-each-ref", `--merged=${trunk.ref}`, "--format=%(refname)", "refs/heads")) : []);
  const hasRemote = Boolean(await read(repo, "remote"));
  return eachOf(trees, async (tree) => ({
    ...tree,
    changed: await countChanges(repo, tree),
    unpushed: hasRemote && tree.head ? Number(await read(repo, "rev-list", "--count", tree.head, "--not", "--remotes")) : null,
    at: at.get(tree.head) ?? null,
    progress: await progressOf(repo, tree, trunk, inTrunk),
  }));
}

/**
 * Whether the branch's latest pull request was merged with everything committed here.
 * Squashing leaves none of the commits in the trunk, so only the forge knows.
 */
export const mergedByPr = async (repo, { branch, head }) => wentIn(repo, await forgeFor(repo).branchPr(repo, branch), head);

/** The same of a pull request already read: merged, with `head` its last commit or one before that. */
export async function wentIn(repo, pr, head) {
  if (pr?.state !== "MERGED" || !pr.headRefOid) return false;
  // Fails too when the commit isn't known here. Then there's no telling, so it isn't merged.
  return read(repo, "merge-base", "--is-ancestor", head, pr.headRefOid).then(() => true, () => false);
}

/** A locked worktree is listed even when its folder is gone, such as on a drive that isn't connected. */
async function countChanges(repo, { path }) {
  try {
    return changedCount(parseStatus(await git({ ...repo, root: path }, [...READ, "status", "--porcelain=v2", "-z", "--no-renames", "--untracked-files=all"])));
  } catch {
    return null;
  }
}

async function progressOf(repo, { branch, head }, trunk, inTrunk) {
  if (!branch || !head || branch === trunk?.name) return null;
  if (!inTrunk.has(`refs/heads/${branch}`)) return "open";
  const reflog = linesOf(await read(repo, "reflog", "show", "--format=%gs", `refs/heads/${branch}`, "--"));
  if (reflog.length) return hadCommits(reflog, branch) ? "merged" : "new";
  // Git forgets after 90 days. Then only a merge commit still tells the two apart.
  const line = linesOf(await read(repo, "rev-list", "--first-parent", trunk.ref));
  return line.includes(head) ? "new" : "merged";
}
