// GitHub through the person's own `gh` login: running it, and pull requests.

import { must } from "./repo.js";

export const gh = (args) => must("gh", args, { timeout: 60000 });
export const ghJson = async (args) => JSON.parse(await gh(args));

/** The branch's pull request, or null when it has none. */
export async function branchPr(slug, branch) {
  const found = await ghJson(["pr", "list", "--repo", slug, "--head", branch, "--state", "all", "--limit", "1",
    "--json", "number,title,url,state,isDraft,reviewDecision,statusCheckRollup"]);
  return found[0] ?? null;
}

/** GitHub's own form for a new pull request: the person writes and sends it there. */
export const newPrUrl = (slug, branch) =>
  `https://github.com/${slug}/pull/new/${branch.split("/").map(encodeURIComponent).join("/")}`;
