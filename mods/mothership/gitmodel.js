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

export const LOG_FORMAT = "%h%x1f%ct%x1f%an%x1f%s";

export function parseLog(text) {
  return text.split("\n").filter(Boolean).map((line) => {
    const [hash, seconds, author, ...subject] = line.split("\x1f");
    return { hash, at: Number(seconds) * 1000, author, subject: subject.join("\x1f") };
  });
}

export const STASH_FORMAT = "%H%x1f%ct%x1f%gs";

/** `git stash list`, latest first. One made without a name has a null `name`. */
export function parseStashes(text) {
  return text.split("\n").filter(Boolean).map((line) => {
    const [hash, seconds, ...rest] = line.split("\x1f");
    const [, kind, branch, name] = /^(WIP on|On) (.+?): (.*)$/.exec(rest.join("\x1f")) ?? [];
    return { hash, at: Number(seconds) * 1000, branch: branch ?? "", name: kind === "WIP on" ? null : name ?? rest.join("\x1f") };
  });
}

export const BRANCH_FORMAT = "%(refname)%09%(symref)";

/** `git for-each-ref` as [{ name, ref, remote }]. A remote's HEAD only points at another one. */
export function parseBranches(text) {
  return text.split("\n").filter(Boolean).flatMap((line) => {
    const [ref, symref] = line.split("\t");
    if (symref) return [];
    return [{ ref, name: ref.replace(/^refs\/(heads|remotes)\//, ""), remote: ref.startsWith("refs/remotes/") }];
  });
}

/** Branches to switch to: a remote's is left out when there is a local one by its name. */
export function switchable(branches) {
  const local = new Set(branches.filter((b) => !b.remote).map((b) => b.name));
  return branches.filter((b) => !b.remote || !local.has(b.name.slice(b.name.indexOf("/") + 1)));
}

export function mergeMessage(from, into, commits) {
  return { title: `Merge ${from} into ${into}`, body: commits.map((c) => `- ${c.subject} (${c.hash})`).join("\n") };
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
