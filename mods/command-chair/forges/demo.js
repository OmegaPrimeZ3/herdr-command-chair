// The simulation's pull requests, in memory.

import { WAYS } from "./github.js";

const page = "https://example.com/";
const check = (name, conclusion, isRequired = false) => ({ name, conclusion, url: page, isRequired });
const pr = (number, title, more) => ({
  number, title, url: page, state: "OPEN", headRefOid: null, baseRefName: "main", closedAt: null, isDraft: false,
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

const comment = (id, author, path, line, text) => ({ id, author, path, line, text, url: page, resolved: false, read: null });
const FEEDBACK = {
  comments: [
    comment("1", "sam-ortiz", "src/pay.js", 2, "What happens when saving fails? The card has been charged by then.\n\nReply by dana-reyes:\nGood point. It needs to be refunded, or saved first."),
    comment("2", "kim-lee", "src/pay.test.js", 1, "This imports pay but never calls it. Can we test a refused card?"),
  ],
  checks: [{ id: "unit-tests", name: "Unit tests", url: page, read: null }],
};
const LOG = `> storefront@1.0.0 test
> node --test

not ok 1 - a refused card isn't charged
  Expected values to be strictly equal: 0 !== 1
  at src/pay.test.js:8:10

# tests 4
# pass 3
# fail 1
Error: Process completed with exit code 1.`;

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
  feedback: async (_repo, { number }) => (number === 140 ? FEEDBACK : { comments: [], checks: [] }),
  checkLog: async () => LOG,
};
