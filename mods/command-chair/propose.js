// Proposing the checked out branch: what goes into its pull request, then pushing
// it and creating one.

import { forgeFor } from "./forges/index.js";
import { commitsSince, push, pushPlace, readRepo } from "./repo.js";

/** What a new pull request would hold now, as { status, commits }: readRepo()'s, and its commits, oldest first. */
export async function previewPr(repo) {
  const status = await readRepo(repo);
  if (!status.branch || !status.trunk) throw new Error("No branch is checked out here to propose.");
  return { status, commits: await commitsSince(repo, status.trunk.ref) };
}

/** Creates one for the branch as `shown` by previewPr(). It's made from the remote's copy, so what isn't there yet is pushed. */
export async function createPr(repo, shown, message) {
  const forge = forgeFor(repo);
  await forge.ready(repo);
  const { branch, head, trunk, toPush } = await readRepo(repo);
  if (branch !== shown.branch) {
    throw new Error(`${branch ?? "No branch"} is checked out now, not ${shown.branch}. Nothing was pushed or created.`);
  }
  if (head !== shown.head || trunk?.name !== shown.trunk.name) {
    throw new Error(`${branch} has changed since this opened. Nothing was pushed or created. Look over what goes in now, then try again.`);
  }
  const { remote } = await pushPlace(repo, branch);
  if (remote !== "origin") {
    throw new Error(`${branch} is pushed to ${remote}, and a ${forge.noun} here can only come from origin. Nothing was pushed or created.`);
  }
  if (toPush !== 0) await push(repo, branch);
  await forge.createPr(repo, { branch, base: trunk.name, ...message });
}
