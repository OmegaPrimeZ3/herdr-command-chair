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

const person = (number, title, author, hours, additions, deletions, checks, draft = false) => ({
  number, title, author, url: page, createdAt: new Date(Date.now() - hours * 3600000).toISOString(),
  additions, deletions, checks, draft, head: String(number).padEnd(40, "a"), base: String(number).padEnd(40, "b"), baseRef: "main",
});
const WAITING = [
  person(152, "Remember the cart between visits", "sam-ortiz", 3, 9, 2, [check("Unit tests", "SUCCESS")]),
  person(149, "Show prices with their currency", "kim-lee", 26, 3, 1, [check("Lint", "SUCCESS"), check("Unit tests", "FAILURE")]),
];
const file = (path, hunk) => [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, ...hunk].join("\n");
const DIFFS = {
  152: [
    file("src/cart.js", ["@@ -1,2 +1,7 @@", " export const total = (cart) =>", "   cart.reduce((sum, item) => sum + item.price, 0);", "+", "+const KEY = \"cart\";", "+export const save = (cart) => localStorage.setItem(KEY, JSON.stringify(cart));", "+export const load = () => JSON.parse(localStorage.getItem(KEY));", "+export const clear = () => localStorage.removeItem(KEY);"]),
    file("docs/readme.md", ["@@ -1,3 +1,4 @@", " # Storefront", " ", "-The shop front.", "+The shop front. The cart is kept between visits.", "+Clearing it empties it."]),
  ].join("\n"),
  149: file("src/receipt.js", ["@@ -1 +1,3 @@", "-export const receipt = (order) => order.total;", "+const money = new Intl.NumberFormat(\"en\", { style: \"currency\", currency: \"USD\" });", "+", "+export const receipt = (order) => money.format(order.total);"]),
};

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
  waiting: async () => WAITING,
  prDiff: async (_repo, { number }) => DIFFS[number],
  sendReview: async () => {
    throw Object.assign(new Error("The simulation doesn't send reviews. Nothing left this computer."), { refused: true });
  },
  headRef: ({ number }) => `refs/pull/${number}/head`,
};
