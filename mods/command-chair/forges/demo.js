// The simulation's pull requests, in memory.

const pr = (number, title, more) => ({
  number, title, url: "https://example.com/", state: "OPEN", headRefOid: null, closedAt: null, isDraft: false, reviewDecision: "", statusCheckRollup: [], reviews: [], ...more,
});
const byBranch = new Map([
  ["feat/checkout", pr(140, "Pay on one page", { statusCheckRollup: [{ name: "Unit tests", conclusion: "FAILURE" }, { name: "Lint", conclusion: "SUCCESS" }] })],
]);

export const demo = {
  name: "the simulation",
  branchPr: async (_repo, branch) => byBranch.get(branch) ?? null,
  createPr: async (_repo, { branch, title }) => { byBranch.set(branch, pr(141 + byBranch.size, title)); },
};
