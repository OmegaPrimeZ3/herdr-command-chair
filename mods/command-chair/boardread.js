// How the repository's worktrees stand for the board: as the list of worktrees
// reads them, plus each branch's own commits.

import { READ, trunkOf } from "./repo.js";
import { inMain, listWorktrees } from "./worktrees.js";
import { eachOf, readWorktrees } from "./worktreestate.js";

/** { trunk, trees }: readWorktrees(), each with `commits` the trunk lacks. */
export async function readBoardTrees(repo) {
  const trunk = await trunkOf({ ...repo, root: repo.main }, true);
  const trees = await readWorktrees(repo, await listWorktrees(repo), trunk);
  const own = async ({ branch, head }) => (trunk && head && branch !== trunk.name
    ? Number(await inMain(repo, [...READ, "rev-list", "--count", `${trunk.ref}..${head}`]))
    : 0);
  return { trunk, trees: await eachOf(trees, async (tree) => ({ ...tree, commits: await own(tree) })) };
}
