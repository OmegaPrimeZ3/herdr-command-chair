// The pull requests of a repository's worktree branches, asked for one by one and
// kept a while. The list of worktrees and the board use it.

import { forgeFor } from "./forges/index.js";
import { eachOf, wentIn } from "./worktreestate.js";

const PR_MS = 120000; // One request per branch, and GitHub limits them by the hour.

const keyOf = (tree) => `${tree.branch} ${tree.head}`;

export class PrLookup {
  known = new Map(); // By keyOf(): { pr, merged, at }, as last asked.
  last = new Map(); // By branch: its pull request, from before the latest commit.
  asking = false;
  problem = null; // Why the last one asked couldn't be read.

  /** { pr, merged } for a worktree, `merged` when everything committed there went in with it. */
  get(tree) {
    return this.known.get(keyOf(tree)) ?? { pr: this.last.get(tree.branch) ?? null, merged: false };
  }

  /** Looks up the branches of `trees` Git can't tell are merged. Nothing waits for it. */
  ask(cx, repo, trees) {
    const forge = forgeFor(repo);
    if (!forge || this.asking) return;
    const due = trees.filter((tree) => {
      const known = this.known.get(keyOf(tree));
      return tree.progress === "open" && tree.branch && !known?.merged && !(Date.now() - known?.at < PR_MS);
    });
    if (!due.length) return;
    this.asking = true;
    cx.spawn(async (cx) => {
      let problem = null;
      await eachOf(due, async (tree) => {
        let { pr } = this.get(tree);
        let merged = false;
        try {
          pr = await forge.branchPr(repo, tree.branch);
          merged = await wentIn(repo, pr, tree.head);
        } catch (e) {
          problem = String(e?.message ?? e).split("\n")[0].slice(0, 300);
        }
        this.known.set(keyOf(tree), { pr, merged, at: Date.now() });
        this.last.set(tree.branch, pr);
      });
      this.problem = problem;
      this.asking = false;
      cx.notify();
    });
  }
}
