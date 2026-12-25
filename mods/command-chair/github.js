// GitHub through the person's own `gh` login: running it, and pull requests.

import { must } from "./repo.js";

export const gh = (args) => must("gh", args, { timeout: 60000 });
export const ghJson = async (args) => JSON.parse(await gh(args));

/** The branch's pull request, or null when it has none. */
export async function branchPr(slug, branch) {
  const found = await ghJson(["pr", "list", "--repo", slug, "--head", branch, "--state", "all", "--limit", "1",
    "--json", "number,title,url,state,closedAt,isDraft,reviewDecision,statusCheckRollup,reviews"]);
  return found[0] ?? null;
}

export const createPr = (slug, { branch, base, title, body }) =>
  gh(["pr", "create", "--repo", slug, "--head", branch, "--base", base, `--title=${title}`, `--body=${body}`]);
