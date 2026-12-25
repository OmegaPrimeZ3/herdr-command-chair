// Where a repository's pull requests live. A forge is an object with:
//
//   name                          what it's called
//   noun, mark                    what it calls one, and what goes before its number
//   closes(repo, source)          whether "Closes #12" in one closes that source's issue. Optional
//   ready(repo)                   throws what's missing, such as a token, to create or merge one
//   requests(repo, since)         optional, open when since is null, otherwise merged since
//                                 that ISO date. { cut, items: [{ number, title, url, branch,
//                                 head, mergeHash, merged (milliseconds or null) }] }, no forks
//   branchPr(repo, branch)        the branch's latest pull request, or null. Never one from a
//                                 fork, whose branch only has the same name
//   createPr(repo, { branch, base, title, body })
//   mergeWays(repo)               the ways the repository allows, its usual one first:
//                                 [{ id, name, about }]. Throws why the person can't merge
//   mergePr(repo, pr, way)        merges it by a way's id, unless its last commit is no longer
//                                 pr.headRefOid. Keeps the branch, and never bypasses a rule
//   howToRead(repo, pr)           { checks, comments }: a sentence each, telling an agent where
//
// Two more are optional, and a forge without one shows less:
//   feedback(repo, pr)            { comments: [{ id, author, path, line, text, url, resolved, read }],
//                                 checks: [{ id, name, url, read }], cut }: its unresolved review
//                                 threads, and its failed checks. `text` is the whole thread.
//                                 `read` is a command that prints one, or null. A check's `id`
//                                 is null when it has no log here. `cut` says in a sentence
//                                 what a limit left out, or is null
//   checkLog(repo, check)         the last 200 lines of one of those checks' log, as text
//
// Reviewing other people's is optional too. A forge without `waiting` shows nothing of it,
// and one without `sendReview` only shows the diffs:
//   waiting(repo)                 the open ones asking for the person's review, the latest first:
//                                 [{ number, title, author, url, createdAt, additions, deletions,
//                                 checks, draft, head, base, baseRef }], 51 at most. `head` is its
//                                 last commit and `base` that of the branch `baseRef` it goes into,
//                                 as full hashes. `additions`,
//                                 `deletions` and `checks` (as statusCheckRollup below) are null
//                                 where the forge doesn't say. null when it can't be asked
//   prDiff(repo, pr)              its diff at `pr.head`, as text
//   sendReview(repo, pr, review)  { verdict: "approve" | "changes" | "comment", body,
//                                 comments: [{ path, line, side: "new" | "old", text }] } in one
//                                 call naming `pr.head`. Refused if it, `pr.base` or
//                                 `pr.baseRef` has moved
//                                 Resolves with the review's id. An error with `refused` set
//                                 means it wasn't sent; after any other it may have been
//   headRef(pr)                   the ref to fetch its commits by
//
// A pull request has the fields GitHub's command line gives: { number, title, url,
// state: "OPEN" | "MERGED" | "CLOSED", updatedAt, headRefOid, baseRefName, closedAt, isDraft,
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
