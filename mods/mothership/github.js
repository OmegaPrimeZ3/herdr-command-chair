// The issue tracker: GitHub, through the person's own `gh` login. Another
// tracker is another module with these same functions.

import { must } from "./repo.js";

const LIMIT = 50;
const gh = (args) => must("gh", args, { timeout: 60000 });
const json = async (args) => JSON.parse(await gh(args));

export const listIssues = (slug, mine) =>
  json(["issue", "list", "--repo", slug, "--limit", String(LIMIT), ...(mine ? ["--assignee", "@me"] : []),
    "--json", "number,title,labels,assignees,updatedAt,url"]);

export const readIssue = (slug, number) =>
  json(["issue", "view", String(number), "--repo", slug, "--json", "number,title,body,author,state,labels,comments,url"]);

export const createIssue = (slug, title, body) =>
  gh(["issue", "create", "--repo", slug, "--title", title, "--body", body]);

export const commentOn = (slug, number, body) =>
  gh(["issue", "comment", String(number), "--repo", slug, "--body", body]);

export const setIssueOpen = (slug, number, open) =>
  gh(["issue", open ? "reopen" : "close", String(number), "--repo", slug]);

/** The branch's pull request, or null when it has none. */
export async function branchPr(slug, branch) {
  const found = await json(["pr", "list", "--repo", slug, "--head", branch, "--state", "all", "--limit", "1",
    "--json", "number,title,url,state,isDraft,reviewDecision,statusCheckRollup"]);
  return found[0] ?? null;
}

/** GitHub's own form for a new pull request: the person writes and sends it there. */
export const newPrUrl = (slug, branch) =>
  `https://github.com/${slug}/pull/new/${branch.split("/").map(encodeURIComponent).join("/")}`;
