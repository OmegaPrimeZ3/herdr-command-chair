// GitHub's pull requests, through the person's own `gh` login.

import { gh, ghJson } from "../github.js";

const FIELDS = "number,title,url,state,headRefOid,closedAt,isDraft,reviewDecision,statusCheckRollup,reviews";

export const github = {
  name: "GitHub",
  async branchPr({ remote }, branch) {
    const found = await ghJson(["pr", "list", "--repo", remote.path, "--head", branch, "--state", "all", "--limit", "1", "--json", FIELDS]);
    return found[0] ?? null;
  },
  createPr: ({ remote }, { branch, base, title, body }) =>
    gh(["pr", "create", "--repo", remote.path, "--head", branch, "--base", base, `--title=${title}`, `--body=${body}`]),
};
