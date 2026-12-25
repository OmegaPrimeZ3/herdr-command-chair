// The simulation's pull requests, in memory.

import { WAYS } from "./github.js";

const page = "https://example.com/";
const check = (name, conclusion, isRequired = false) => ({ name, conclusion, url: page, isRequired });
const pr = (number, title, more) => ({
  number, title, url: page, state: "OPEN", headRefOid: null, baseRefName: "main", closedAt: null, isDraft: false, isCrossRepository: false,
  mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", reviewDecision: "", statusCheckRollup: [], reviews: [], ...more,
});
const byBranch = new Map([
  ["feat/checkout", pr(140, "Pay on one page", {
    mergeStateStatus: "BLOCKED", reviewDecision: "REVIEW_REQUIRED",
    statusCheckRollup: [check("Lint", "SUCCESS", true), check("Preview", ""), check("Unit tests", "FAILURE", true)],
  })],
  ["feat/tax", pr(141, "Round the tax to a cent", {
    reviewDecision: "APPROVED", statusCheckRollup: [check("Lint", "SUCCESS"), check("Unit tests", "SUCCESS"), check("Deploy", "SKIPPED")],
  })],
]);

export const demo = {
  name: "the simulation",
  noun: "pull request",
  mark: "#",
  ready: async () => {},
  branchPr: async (_repo, branch) => byBranch.get(branch) ?? null,
  createPr: async (_repo, { branch, title }) => { byBranch.set(branch, pr(140 + byBranch.size, title)); },
  mergeWays: async () => Object.values(WAYS),
  mergePr: async (_repo, { number }) => {
    const [branch, merged] = [...byBranch].find(([, p]) => p.number === number);
    byBranch.set(branch, { ...merged, state: "MERGED", closedAt: new Date().toISOString() });
  },
  howToRead: () => ({ checks: "", comments: "" }),
};
