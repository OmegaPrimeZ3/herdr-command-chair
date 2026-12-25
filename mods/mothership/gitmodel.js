// Reads what git and gh print. Pure: no Herdr, so it runs in Node's tests.

/** `git status --porcelain=v2 --branch -z --no-renames` as staged and unstaged files. */
export function parseStatus(text) {
  const status = { branch: null, hasHead: true, upstream: null, ahead: 0, behind: 0, staged: [], unstaged: [] };
  for (const entry of text.split("\0").filter(Boolean)) {
    if (entry.startsWith("# ")) readHeader(status, entry);
    else if (entry.startsWith("? ")) status.unstaged.push({ path: entry.slice(2), mark: "A", fresh: true });
    else readChange(status, entry);
  }
  return status;
}

function readHeader(status, entry) {
  const [, key, ...rest] = entry.split(" ");
  const value = rest.join(" ");
  if (key === "branch.head") status.branch = value === "(detached)" ? null : value;
  if (key === "branch.oid") status.hasHead = value !== "(initial)";
  if (key === "branch.upstream") status.upstream = value;
  if (key === "branch.ab") [status.ahead, status.behind] = rest.map((n) => Math.abs(Number(n)));
}

// Fields before the path, by the entry's first letter.
const FIELDS = { 1: 8, u: 10 };

function readChange(status, entry) {
  const skip = FIELDS[entry[0]];
  if (!skip) return;
  const parts = entry.split(" ");
  const path = parts.slice(skip).join(" ");
  if (entry[0] === "u") {
    status.unstaged.push({ path, mark: "U" });
    return;
  }
  const [staged, unstaged] = parts[1];
  if (staged !== ".") status.staged.push({ path, mark: staged });
  if (unstaged !== ".") status.unstaged.push({ path, mark: unstaged });
}

/** `git worktree list --porcelain` as [{ path, branch }], without ones whose folder is gone. */
export function parseWorktrees(text) {
  return text.split("\n\n").flatMap((block) => {
    const lines = block.split("\n");
    const after = (word) => lines.find((l) => l.startsWith(`${word} `))?.slice(word.length + 1);
    if (!after("worktree") || lines.some((l) => l.startsWith("prunable"))) return [];
    return [{ path: after("worktree"), branch: after("branch")?.replace("refs/heads/", "") ?? null }];
  });
}

export const LOG_FORMAT = "%h%x1f%ct%x1f%s";

export function parseLog(text) {
  return text.split("\n").filter(Boolean).map((line) => {
    const [hash, seconds, ...subject] = line.split("\x1f");
    return { hash, at: Number(seconds) * 1000, subject: subject.join("\x1f") };
  });
}

/** { host, path } for a remote on some server, else null. */
export function parseRemote(url) {
  const match = /^(?:(?:https?|ssh|git):\/\/(?:[^@/]*@)?|[^@/\s]+@)([\w.-]+)(?::\d+(?=\/))?[/:](\S+?)(?:\.git)?\/?$/.exec(url.trim());
  return match ? { host: match[1].toLowerCase(), path: match[2] } : null;
}

const PASSED = ["SUCCESS", "NEUTRAL", "SKIPPED"];

/** One word on a pull request: what stands between it and a merge. */
export function prState(pr) {
  if (pr.state !== "OPEN") return pr.state === "MERGED" ? { text: "Merged", color: "done" } : { text: "Closed", color: "dim" };
  // A check run has a conclusion once it completes; a commit status has a state.
  const results = (pr.statusCheckRollup ?? []).map((c) => c.conclusion || c.state || "PENDING");
  const waiting = results.filter((r) => ["PENDING", "EXPECTED"].includes(r)).length;
  const failed = results.filter((r) => !PASSED.includes(r) && !["PENDING", "EXPECTED"].includes(r)).length;
  if (failed) return { text: `${failed} failing`, color: "blocked" };
  if (pr.reviewDecision === "CHANGES_REQUESTED") return { text: "Changes requested", color: "blocked" };
  if (waiting) return { text: `${waiting} running`, color: "working" };
  if (pr.isDraft) return { text: "Draft", color: "dim" };
  if (pr.reviewDecision === "REVIEW_REQUIRED") return { text: "Needs review", color: "working" };
  return { text: results.length ? "Checks passed" : "Open", color: "done" };
}
