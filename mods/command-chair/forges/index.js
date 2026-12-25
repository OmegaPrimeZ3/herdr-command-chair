// Where a repository's pull requests live. A forge is an object with:
//
//   name                          what it's called
//   branchPr(repo, branch)        the branch's latest pull request, or null
//   createPr(repo, { branch, base, title, body })
//
// A pull request has the fields GitHub's command line gives: { number, title, url,
// state: "OPEN" | "MERGED" | "CLOSED", headRefOid, closedAt, isDraft, reviewDecision,
// statusCheckRollup: [{ name, conclusion | state }], reviews: [{ state, submittedAt }] }.
// `headRefOid` is the full hash of the last commit in it.

import { DEMO_REMOTE } from "../demorepo.js";
import { demo } from "./demo.js";
import { github } from "./github.js";

const FORGES = new Map([["github.com", github], [DEMO_REMOTE.host, demo]]);

/** The forge a repository's remote is on, or null when it's none of these. */
export const forgeFor = (repo) => FORGES.get(repo?.remote?.host) ?? null;
