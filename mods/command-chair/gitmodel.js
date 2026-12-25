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

/** How many files are uncommitted. One can be both staged and changed again since. */
export const changedCount = (status) => new Set([...status.staged, ...status.unstaged].map((f) => f.path)).size;

/**
 * `git worktree list --porcelain` as [{ path, branch, head, main, locked }], without
 * ones whose folder is gone. `head` is null before the first commit.
 */
export function parseWorktrees(text) {
  return text.split("\n\n").flatMap((block, i) => {
    const lines = block.split("\n");
    const after = (word) => lines.find((l) => l.startsWith(`${word} `))?.slice(word.length + 1);
    if (!after("worktree") || lines.some((l) => l === "bare" || l.startsWith("prunable"))) return [];
    return [{
      path: after("worktree"),
      branch: after("branch")?.replace("refs/heads/", "") ?? null,
      head: /[^0]/.test(after("HEAD") ?? "") ? after("HEAD") : null,
      main: i === 0, // Git lists it first.
      locked: lines.some((l) => /^locked( |$)/.test(l)),
    }];
  });
}

export const LOG_FORMAT = "%h%x1f%ct%x1f%an%x1f%ae%x1f%s";

export function parseLog(text) {
  return text.split("\n").filter(Boolean).map((line) => {
    const [hash, seconds, author, email, ...subject] = line.split("\x1f");
    return { hash, at: Number(seconds) * 1000, author, email, subject: subject.join("\x1f") };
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

export const TRUNK_REFS = ["refs/remotes/origin/HEAD", "refs/remotes/origin/main", "refs/remotes/origin/master", "refs/heads/main", "refs/heads/master"];

/** The branch others merge into as { ref, name }, from TRUNK_REFS in BRANCH_FORMAT, or null. */
export function pickTrunk(text) {
  const found = new Map(text.split("\n").filter(Boolean).map((line) => line.split("\t")));
  const first = TRUNK_REFS.find((r) => found.has(r));
  const ref = first && (found.get(first) || first);
  return ref ? { ref, name: ref.replace(/^refs\/(heads|remotes\/origin)\//, "") } : null;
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

/** A pull request's first message. One commit speaks for itself; otherwise the branch's name does. */
export function prMessage(branch, commits, closes) {
  const words = branch.split("/").pop().replace(/[-_]+/g, " ").trim();
  const title = commits.length === 1 ? commits[0].subject : words.charAt(0).toUpperCase() + words.slice(1);
  return { title, body: [commits.map((c) => `- ${c.subject}`).join("\n"), closes].filter(Boolean).join("\n\n") };
}

/** The author's email and picture from one of GitHub's commits, or null when it knows no account. */
export function avatarOf(commit) {
  const email = commit.commit?.author?.email;
  const id = /^https:\/\/avatars\.githubusercontent\.com\/(\w+)\/(\d+)(\?|$)/.exec(commit.author?.avatar_url ?? "");
  return email && id ? { email: email.toLowerCase(), file: `${id[1]}-${id[2]}.png`, url: `https://avatars.githubusercontent.com/${id[1]}/${id[2]}?s=48` } : null;
}

const PASSED = ["SUCCESS", "NEUTRAL", "SKIPPED"];

const WAITING = ["PENDING", "EXPECTED"];
// A check run has a conclusion once it completes; a commit status has a state.
const resultOf = (check) => check.conclusion || check.state || "PENDING";

export function failingChecks(pr) {
  return (pr.statusCheckRollup ?? []).filter((c) => ![...PASSED, ...WAITING].includes(resultOf(c))).map((c) => c.name || c.context || "a check");
}

/** Whether a merged or closed pull request is behind us: the branch has been committed to since. */
export const isPast = (pr, at) => pr.state !== "OPEN" && at > Date.parse(pr.closedAt);

/** Whether a reviewer had something to say after `at`, the time of the latest commit. */
export function reviewedSince(pr, at) {
  return (pr.reviews ?? []).some((r) => ["CHANGES_REQUESTED", "COMMENTED"].includes(r.state) && Date.parse(r.submittedAt) > at);
}

/** One word on a pull request: what stands between it and a merge. */
export function prState(pr) {
  if (pr.state !== "OPEN") return pr.state === "MERGED" ? { text: "Merged", color: "done" } : { text: "Closed", color: "dim" };
  const results = (pr.statusCheckRollup ?? []).map(resultOf);
  const waiting = results.filter((r) => WAITING.includes(r)).length;
  const failed = failingChecks(pr).length;
  if (failed) return { text: `${failed} failing`, color: "blocked" };
  if (pr.reviewDecision === "CHANGES_REQUESTED") return { text: "Changes requested", color: "blocked" };
  if (waiting) return { text: `${waiting} running`, color: "working" };
  if (pr.isDraft) return { text: "Draft", color: "dim" };
  if (pr.reviewDecision === "REVIEW_REQUIRED") return { text: "Needs review", color: "working" };
  return { text: results.length ? "Checks passed" : "Open", color: "done" };
}
