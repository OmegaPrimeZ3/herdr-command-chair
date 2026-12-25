// Starting an agent on someone's pull request. Its commits are fetched and never
// checked out: its files, with any instructions or hooks in them, would become the
// agent's own, and the person's work stays as it is.

import { isDemo } from "./demoswitch.js";
import { forgeFor } from "./forges/index.js";
import { NETWORK_MS, git, readStatus } from "./repo.js";
import { keyFor, launchReviewer, mayStart, newReview } from "./review.js";
import { prTask } from "./prreviewmodel.js";

/** Returns the launch to wait for, or null in the simulation, where nothing is fetched or started. */
export async function startPrReview({ repo, pr, choice, look, space }) {
  const demo = isDemo();
  mayStart();
  let branch = null;
  if (!demo) {
    const ref = forgeFor(repo).headRef(pr);
    await git(repo, ["fetch", "--no-tags", "--no-write-fetch-head", "--no-recurse-submodules", "origin", ref, pr.base], NETWORK_MS);
    for (const commit of [pr.head, pr.base]) {
      await git(repo, ["cat-file", "-e", `${commit}^{commit}`]).catch(() => {
        throw new Error("Its commits aren't the ones listed any more. Nothing was started. Close this and open it again.");
      });
    }
    const status = await readStatus(repo);
    branch = status.branch ?? status.head; // The launcher starts only while this is still out.
  }
  const review = newReview(choice, { checkout: keyFor(repo, pr.number), on: repo.on, what: "pr", base: pr.base, tip: pr.head });
  const task = (path) => prTask({ number: pr.number, base: pr.base, head: pr.head, look, path });
  return launchReviewer({ repo, branch, choice, space, review, task, demo });
}
