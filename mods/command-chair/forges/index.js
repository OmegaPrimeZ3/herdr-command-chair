// Where a repository's pull requests live. A forge is an object with:
//
//   name                          what it's called
//   noun, mark                    what it calls one, and what goes before its number
//   closes(repo, source)          whether "Closes #12" in one closes that source's issue. Optional
//   ready(repo)                   throws what's missing, such as a token, to create or merge one
//   branchPr(repo, branch)        the branch's latest pull request, or null. Never one from a
//                                 fork, whose branch only has the same name
//   createPr(repo, { branch, base, title, body })
//   mergeWays(repo)               the ways the repository allows, its usual one first:
//                                 [{ id, name, about }]. Throws why the person can't merge
//   mergePr(repo, pr, way)        merges it by a way's id, unless its last commit is no longer
//                                 pr.headRefOid. Keeps the branch, and never bypasses a rule
//   howToRead(repo, pr)           { checks, comments }: a sentence each, telling an agent where
//
// A pull request has the fields GitHub's command line gives: { number, title, url,
// state: "OPEN" | "MERGED" | "CLOSED", headRefOid, baseRefName, closedAt, isDraft,
// reviewDecision, reviews: [{ state, submittedAt }],
// mergeable: "MERGEABLE" | "CONFLICTING" | "UNKNOWN",
// mergeStateStatus: "CLEAN" | "BLOCKED" | "BEHIND" | "UNKNOWN" and others,
// statusCheckRollup: [{ name, conclusion | state, url, isRequired }] }.
// `headRefOid` is the full hash of the last commit in it. `isRequired` is only sure to be
// there while it's BLOCKED. `blockedBy` can add a sentence on what else blocks it.

import { DEMO_REMOTE } from "../demorepo.js";
import { demo } from "./demo.js";
import { github } from "./github.js";
import { gitlab, gitlabHost } from "./gitlab.js";

const FORGES = new Map([["github.com", github], [DEMO_REMOTE.host, demo]]);

/** The forge a repository's remote is on, or null when it's none of these. */
export function forgeFor(repo) {
  const remote = repo?.remote;
  if (!remote) return null;
  return FORGES.get(remote.host) ?? (gitlabHost(remote) ? gitlab : null);
}
