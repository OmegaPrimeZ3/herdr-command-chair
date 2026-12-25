// What a pull request's fields mean: its checks, what blocks it, what's new. Pure.

const PASSED = ["SUCCESS", "NEUTRAL", "SKIPPED"];
const WAITING = ["PENDING", "EXPECTED"];
// A check run has a conclusion once it completes; a commit status has a state.
const resultOf = (check) => check.conclusion || check.state || "PENDING";

const isWaiting = (check) => WAITING.includes(resultOf(check));
const isFailing = (check) => !PASSED.includes(resultOf(check)) && !isWaiting(check);
const nameOf = (check) => check.name || check.context || "a check";

// Whoever reports a check picks its address, so only web pages are opened.
const webUrl = (url) => (/^https?:\/\//.test(url ?? "") ? url : null);

/** The failed ones as [{ name, url }]. */
export const failedChecks = (pr) => (pr.statusCheckRollup ?? []).filter(isFailing).map((check) => ({ name: nameOf(check), url: webUrl(check.url) }));

export const failingChecks = (pr) => failedChecks(pr).map((check) => check.name);

const RESULT = {
  SUCCESS: "Passed", NEUTRAL: "Neutral", SKIPPED: "Skipped", PENDING: "Running", EXPECTED: "Waiting", FAILURE: "Failed", ERROR: "Failed",
  CANCELLED: "Cancelled", TIMED_OUT: "Timed out", ACTION_REQUIRED: "Needs action", STARTUP_FAILURE: "Didn't start", STALE: "Out of date",
};

/** Its checks as [{ name, url, text, color }]: failing ones first, then those still running. */
export function checkList(pr) {
  const rank = (check) => (isFailing(check) ? 0 : isWaiting(check) ? 1 : 2);
  return [...(pr.statusCheckRollup ?? [])].sort((a, b) => rank(a) - rank(b)).map((check) => {
    const result = resultOf(check);
    const color = ["blocked", "working", result === "SUCCESS" ? "done" : "dim"][rank(check)];
    return { name: nameOf(check), url: webUrl(check.url), text: RESULT[result] ?? "Failed", color };
  });
}

/** What keeps an open one from being merged, a sentence each. None: it can be. */
export function mergeBlockers(pr) {
  const base = pr.baseRefName;
  const conflicts = pr.mergeable === "CONFLICTING" || pr.mergeStateStatus === "DIRTY";
  const found = [
    pr.isDraft && "It's still a draft.",
    conflicts && `It conflicts with ${base}.`,
    pr.mergeStateStatus === "BEHIND" && `It's behind ${base}. Merge ${base} into it and push.`,
    pr.blockedBy,
    ...(pr.mergeStateStatus === "BLOCKED" ? unmetRules(pr) : []),
  ].filter(Boolean);
  if (found.length) return found;
  if (pr.mergeStateStatus === "BLOCKED") return [`The rules for ${base} aren't met yet. Its page says which.`];
  return isUndecided(pr) ? ["Still working out whether it can be merged."] : [];
}

function unmetRules(pr) {
  const required = (pr.statusCheckRollup ?? []).filter((check) => check.isRequired);
  const names = (checks) => checks.map(nameOf).join(", ");
  const failing = required.filter(isFailing);
  const waiting = required.filter(isWaiting);
  return [
    failing.length && `Required checks failed: ${names(failing)}.`,
    waiting.length && `Required checks are still running: ${names(waiting)}.`,
    pr.reviewDecision === "CHANGES_REQUESTED" && "A reviewer asked for changes.",
    pr.reviewDecision === "REVIEW_REQUIRED" && "It needs an approving review.",
  ];
}

/** Whether the forge hasn't said yet if an open one can be merged: it works that out when first asked. */
export const isUndecided = (pr) => pr.state === "OPEN" && (pr.mergeable === "UNKNOWN" || pr.mergeStateStatus === "UNKNOWN");

/** Whether a merged or closed pull request is behind us: the branch has been committed to since. */
export const isPast = (pr, at) => pr.state !== "OPEN" && at > Date.parse(pr.closedAt);

/** Whether a reviewer had something to say after `at`, the time of the latest commit. */
export function reviewedSince(pr, at) {
  return (pr.reviews ?? []).some((r) => ["CHANGES_REQUESTED", "COMMENTED"].includes(r.state) && Date.parse(r.submittedAt) > at);
}

/** One word on a pull request: what stands between it and a merge. */
export function prState(pr) {
  if (pr.state !== "OPEN") return pr.state === "MERGED" ? { text: "Merged", color: "done" } : { text: "Closed", color: "dim" };
  const checks = pr.statusCheckRollup ?? [];
  const waiting = checks.filter(isWaiting).length;
  const failed = failingChecks(pr).length;
  if (failed) return { text: `${failed} failing`, color: "blocked" };
  if (pr.mergeable === "CONFLICTING") return { text: "Conflicts", color: "blocked" };
  if (pr.reviewDecision === "CHANGES_REQUESTED") return { text: "Changes requested", color: "blocked" };
  if (waiting) return { text: `${waiting} running`, color: "working" };
  if (pr.isDraft) return { text: "Draft", color: "dim" };
  if (pr.reviewDecision === "REVIEW_REQUIRED") return { text: "Needs review", color: "working" };
  return { text: checks.length ? "Checks passed" : "Open", color: "done" };
}
