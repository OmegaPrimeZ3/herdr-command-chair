// GitHub's pull requests, through the person's own `gh` login.

import { appHome, exec, writeTextFile } from "herdr";
import { cleanLog } from "../feedbackmodel.js";
import { gh, ghJson } from "../github.js";
import { failedChecks } from "../prmodel.js";
import { MAX_WAITING } from "../prreviewmodel.js";
import { reason } from "../trackers/http.js";

const FIELDS = "number,title,url,state,headRefOid,baseRefName,closedAt,isDraft,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup,reviews,updatedAt";

const REQUIRED = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) { pullRequest(number: $number) { commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes {
    ... on CheckRun { name isRequired(pullRequestNumber: $number) }
    ... on StatusContext { name: context isRequired(pullRequestNumber: $number) }
  } } } } } } } }
}`;

const checkOf = (c, isRequired) => ({ name: c.name || c.context, conclusion: c.conclusion, state: c.state, url: c.detailsUrl || c.targetUrl, ...(isRequired && { isRequired: isRequired.has(c.name || c.context) }) });

const WAITING = "number,title,author,url,createdAt,additions,deletions,statusCheckRollup,isDraft,headRefOid,baseRefOid,baseRefName";
const EVENTS = { approve: "APPROVE", changes: "REQUEST_CHANGES", comment: "COMMENT" };
const STATES = { approve: "APPROVED", changes: "CHANGES_REQUESTED", comment: "COMMENTED" };

/** Every page of a list, as one. */
const allOf = async (endpoint) => (await ghJson(["api", endpoint, "--paginate", "--slurp"])).flat();
const sameText = (a, b) => (a ?? "").replaceAll("\r\n", "\n").trim() === (b ?? "").replaceAll("\r\n", "\n").trim();
const sameTexts = (a, b) => a.length === b.length && JSON.stringify(a.map((t) => t.replaceAll("\r\n", "\n").trim()).sort()) === JSON.stringify(b.map((t) => t.replaceAll("\r\n", "\n").trim()).sort());

/** Posts JSON from a file, so nothing a person wrote is on a command line. */
async function post(endpoint, data) {
  const folder = `${appHome()}/data/command-chair`;
  const path = `${folder}/post-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.json`;
  await exec("mkdir", ["-p", folder]);
  await writeTextFile(path, JSON.stringify(data), null);
  try {
    // Unless GitHub itself said no, it may have arrived.
    const lost = (why) => Object.assign(new Error(`No answer from GitHub. ${why}`), { lost: true });
    const r = await exec("gh", ["api", endpoint, "--method", "POST", "--input", path], { timeout: 60000 }).catch((e) => {
      throw lost(e?.message ?? e);
    });
    if (r.code === 0) return;
    if (!/\(HTTP 4\d\d\)/.test(r.stderr)) throw lost(r.stderr.trim());
    throw new Error(`GitHub didn't take it. ${reason(r.stdout) || r.stderr.trim()}`);
  } finally {
    await exec("rm", ["-f", "--", path]);
  }
}

/** The names of the checks that must pass. */
async function requiredChecks(repo, number) {
  const pr = await askAbout(repo, number, REQUIRED);
  const checks = pr.commits.nodes[0]?.commit.statusCheckRollup?.contexts.nodes ?? [];
  return new Set(checks.filter((c) => c.isRequired).map((c) => c.name));
}

const THREADS = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) { pullRequest(number: $number) { reviewThreads(first: 100) { pageInfo { hasNextPage } nodes {
    isResolved path line originalLine comments(first: 50) { pageInfo { hasNextPage } nodes { databaseId author { login } body url } }
  } } } }
}`;

/** A query about one pull request, giving what it asked of it. */
async function askAbout({ remote }, number, query) {
  const [owner, name] = remote.path.split("/");
  const { data } = await ghJson(["api", "graphql", "-f", `owner=${owner}`, "-f", `name=${name}`, "-F", `number=${number}`, "-f", `query=${query}`]);
  return data.repository.pullRequest;
}

const author = (comment) => comment.author?.login ?? "ghost"; // GitHub's name for a deleted account.

function commentOf({ remote }, number, { path, line, originalLine, comments: { nodes: [first, ...replies] } }) {
  const id = Number(first.databaseId);
  const whole = `.[] | select(.id == ${id} or .in_reply_to_id == ${id}) | {by: .user.login, path, line, body}`;
  return {
    id: String(id), author: author(first), path, line: line ?? originalLine ?? null, url: first.url, resolved: false,
    text: [first.body, ...replies.map((reply) => `Reply by ${author(reply)}:\n${reply.body}`)].join("\n\n"),
    read: `gh api repos/${remote.path}/pulls/${number}/comments --paginate --jq '${whole}'`,
  };
}

/** A check run by GitHub Actions has its job's number in its page's address. Others have no log here. */
function failedCheck({ remote }, { name, url }) {
  const id = /^https:\/\/github\.com\/[^/]+\/[^/]+\/actions\/runs\/\d+\/job\/(\d+)/.exec(url ?? "")?.[1] ?? null;
  return { id, name, url, read: id && `gh run view --job ${id} --repo ${remote.path} --log-failed` };
}

/** What the query left behind, in a sentence or two, or null. */
function cutOf({ pageInfo }, open) {
  return [
    pageInfo?.hasNextPage && "The first 100 threads were looked at.",
    open.some((thread) => thread.comments.pageInfo?.hasNextPage) && "Only the first 50 comments of a long thread are shown.",
  ].filter(Boolean).map((text) => `${text} Open the page for the rest.`).join(" ") || null;
}

export const WAYS = {
  merge: { id: "merge", name: "Merge commit", about: "Keeps its commits and adds one for the merge." },
  squash: { id: "squash", name: "Squash", about: "Turns its commits into one." },
  rebase: { id: "rebase", name: "Rebase", about: "Puts its commits on top, without one for the merge." },
};

export const github = {
  name: "GitHub",
  noun: "pull request",
  mark: "#",
  closes: (_repo, { tracker }) => tracker.id === "github",
  ready: async () => {}, // `gh` says itself when it isn't logged in.
  async requests(repo, since) {
    const state = since ? ["--state", "merged", "--search", `merged:>=${since}`] : ["--state", "open"];
    const fields = "number,title,url,headRefName,headRefOid,mergeCommit,mergedAt,isCrossRepository";
    const all = await ghJson(["pr", "list", "--repo", repo.remote.path, ...state, "--limit", "100", "--json", fields]);
    return { cut: all.length === 100, items: all.filter((p) => !p.isCrossRepository).map((p) => ({
      number: p.number, title: p.title, url: p.url, branch: p.headRefName, head: p.headRefOid,
      mergeHash: p.mergeCommit?.oid, merged: since ? Date.parse(p.mergedAt) : null,
    })) };
  },
  async branchPr(repo, branch) {
    const at = ["--repo", repo.remote.path];
    // Those of forks have the same `--head`, so there can be many before the repository's own.
    const all = await ghJson(["pr", "list", ...at, "--head", branch, "--state", "all", "--limit", "100", "--json", "number,isCrossRepository"]);
    const own = all.find((p) => !p.isCrossRepository);
    if (!own) return null;
    const pr = await ghJson(["pr", "view", String(own.number), ...at, "--json", FIELDS]);
    // One more request, so only when the answer matters. Without it the card still says it's blocked.
    const asks = pr.state === "OPEN" && pr.mergeStateStatus === "BLOCKED";
    const required = asks ? await requiredChecks(repo, pr.number).catch(() => new Set()) : new Set();
    const checks = (pr.statusCheckRollup ?? []).map((c) => checkOf(c, required));
    return { ...pr, statusCheckRollup: checks };
  },
  createPr: ({ remote }, { branch, base, title, body }) =>
    gh(["pr", "create", "--repo", remote.path, "--head", branch, "--base", base, `--title=${title}`, `--body=${body}`]),
  async mergeWays({ remote }) {
    const may = await ghJson(["repo", "view", remote.path, "--json", "mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed,viewerDefaultMergeMethod,viewerPermission"]);
    if (!["WRITE", "MAINTAIN", "ADMIN"].includes(may.viewerPermission)) throw new Error(`Your GitHub account can't merge in ${remote.path}.`);
    const ways = [may.mergeCommitAllowed && WAYS.merge, may.squashMergeAllowed && WAYS.squash, may.rebaseMergeAllowed && WAYS.rebase].filter(Boolean);
    const usual = (way) => way.id === may.viewerDefaultMergeMethod?.toLowerCase();
    return [...ways.filter(usual), ...ways.filter((way) => !usual(way))];
  },
  mergePr: ({ remote }, { number, headRefOid }, way) =>
    gh(["pr", "merge", String(number), "--repo", remote.path, `--${way}`, "--match-head-commit", headRefOid]),
  async waiting({ remote }) {
    const all = await ghJson(["pr", "list", "--repo", remote.path, "--state", "open", "--search", "review-requested:@me", "--limit", String(MAX_WAITING + 1), "--json", WAITING]);
    return all.map((pr) => ({
      number: pr.number, title: pr.title, author: pr.author?.login ?? "ghost", url: pr.url, createdAt: pr.createdAt,
      additions: pr.additions, deletions: pr.deletions, checks: (pr.statusCheckRollup ?? []).map((c) => checkOf(c)),
      draft: pr.isDraft, head: pr.headRefOid, base: pr.baseRefOid, baseRef: pr.baseRefName,
    }));
  },
  // `gh pr diff` gives whatever it is by now; this is of the commits named.
  prDiff: ({ remote }, { base, head }) => gh(["api", `repos/${remote.path}/compare/${base}...${head}`, "-H", "Accept: application/vnd.github.diff"]),
  async sendReview({ remote }, { number, head, base, baseRef }, { verdict, body, comments }) {
    const now = await ghJson(["pr", "view", String(number), "--repo", remote.path, "--json", "headRefOid,baseRefOid,baseRefName"]);
    if (now.headRefOid !== head) throw new Error("It has new commits since you read it, so nothing was sent. Close this and open it again. Your comments are kept.");
    if (now.baseRefName !== baseRef || now.baseRefOid !== base) throw new Error("The branch it goes into has changed since you read it, so nothing was sent. Close this and open it again. Your comments are kept.");
    await post(`repos/${remote.path}/pulls/${number}/reviews`, {
      commit_id: head, event: EVENTS[verdict], body,
      comments: comments.map(({ path, line, side, text }) => ({ path, line, side: side === "old" ? "LEFT" : "RIGHT", body: text })),
    });
  },
  async findReview({ remote }, { number, head }, { verdict, body, comments }) {
    const reviews = `repos/${remote.path}/pulls/${number}/reviews`;
    const { login } = await ghJson(["api", "user"]);
    const alike = (await allOf(reviews)).filter((r) => r.user?.login === login && r.commit_id === head && r.state === STATES[verdict] && sameText(r.body, body));
    for (const { id } of alike) {
      const there = await allOf(`${reviews}/${id}/comments`);
      if (sameTexts(there.map((c) => c.body), comments.map((c) => c.text))) return true;
    }
    return false;
  },
  headRef: ({ number }) => `refs/pull/${number}/head`,
  async feedback(repo, pr) {
    const { reviewThreads } = await askAbout(repo, pr.number, THREADS);
    const open = reviewThreads.nodes.filter((thread) => !thread.isResolved && thread.comments.nodes.length);
    return {
      comments: open.map((thread) => commentOf(repo, pr.number, thread)),
      checks: failedChecks(pr).map((check) => failedCheck(repo, check)),
      cut: cutOf(reviewThreads, open),
    };
  },
  async checkLog({ remote }, { id }) {
    return cleanLog(await gh(["run", "view", "--job", id, "--repo", remote.path, "--log-failed"], { tail: 200 }));
  },
  howToRead({ remote }, { number }) {
    const at = `${number} --repo ${remote.path}`;
    return {
      checks: `See them with \`gh pr checks ${at}\` and \`gh run view <run id> --repo ${remote.path} --log-failed\`.`,
      comments: `Read them with \`gh pr view ${at} --comments\` and \`gh api repos/${remote.path}/pulls/${number}/comments\`.`,
    };
  },
};
