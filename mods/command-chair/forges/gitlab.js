// GitLab's merge requests, on gitlab.com or a company's own host, with the token
// saved for its issues.

import { cleanLog } from "../feedbackmodel.js";
import { failedChecks } from "../prmodel.js";
import { MAX_WAITING } from "../prreviewmodel.js";
import { gitlab as tracker, projectApi } from "../trackers/gitlab.js";
import { api, query } from "../trackers/http.js";
import { gitlabHosts } from "../trackers/index.js";
import { readToken } from "../trackers/secrets.js";

const nameOnly = (host) => host.split(":")[0];

/** The host to call for a remote, or null when it isn't known to run GitLab. A remote's address lacks the port. */
export const gitlabHost = (remote) =>
  gitlabHosts().find((host) => nameOnly(host) === remote.host) ?? tracker.suggest(remote)?.host ?? null;

/** Its API, with the token of that very host if there is one. */
async function connect({ remote }) {
  const host = gitlabHost(remote);
  const token = await readToken(tracker.token({ host }).account);
  return { host, token, call: projectApi({ host, project: remote.path }, token) };
}

async function connectToWrite(repo) {
  const api = await connect(repo);
  if (!api.token) throw new Error(`This needs a GitLab token. Open Settings, then Issues and tracker, choose GitLab and save one for ${api.host}. Nothing was sent.`);
  return api;
}

const STATE = { merged: "MERGED", closed: "CLOSED" };
const RESULT = { success: "SUCCESS", failed: "FAILURE", canceled: "CANCELLED", skipped: "SKIPPED" };
const UNDECIDED = ["unchecked", "checking", "preparing", "approvals_syncing", "cannot_be_merged_recheck"];
const MERGE_STATE = { mergeable: "CLEAN", conflict: "DIRTY", need_rebase: "BEHIND", draft_status: "DRAFT" };
const CI = ["ci_must_pass", "ci_still_running"];
// What the other fields can't say.
const BLOCKED_BY = {
  discussions_not_resolved: "Some of its threads aren't resolved.",
  merge_request_blocked: "Another merge request has to go in first.",
  status_checks_must_pass: "An outside status check hasn't passed.",
  commits_status: "Its branch is gone or has no commits.",
  security_policy_violations: "It breaks a security policy.",
};

function checkOf({ name, status, allow_failure: optional, web_url: url }, isRequired) {
  // A job nobody has to start or pass doesn't hold the pipeline up.
  const passes = optional && { failed: "NEUTRAL", manual: "SKIPPED" }[status];
  return { name, conclusion: passes || (RESULT[status] ?? "PENDING"), url, isRequired: isRequired && !optional };
}

/** The pipeline's jobs, and the pipeline itself when no job shows how it stands. */
async function checksOf(call, { head_pipeline: pipeline, detailed_merge_status: status }) {
  if (!pipeline) return [];
  const required = CI.includes(status);
  // They can be out of sight while the pipeline isn't, such as in a fork.
  const jobs = await call("GET", `/pipelines/${pipeline.id}/jobs?${query({ per_page: 100 })}`).catch(() => []);
  const checks = jobs.map((job) => checkOf(job, required));
  const whole = checkOf({ ...pipeline, name: "Pipeline" }, required);
  return checks.some((c) => c.conclusion === whole.conclusion) ? checks : [whole, ...checks];
}

/** Approvals, and other people's comments on the code. Comments take a token. */
async function reviewsOf(call, token, { iid, author }) {
  const [approvals, notes] = await Promise.all([
    call("GET", `/merge_requests/${iid}/approvals`).catch(() => null),
    token ? call("GET", `/merge_requests/${iid}/notes?${query({ sort: "desc", per_page: 100 })}`).catch(() => []) : [],
  ]);
  const said = notes.filter((n) => !n.system && n.resolvable && !n.resolved && n.author.id !== author.id);
  return {
    missing: approvals?.approvals_left > 0,
    reviews: [
      ...(approvals?.approved_by ?? []).map((a) => ({ state: "APPROVED", submittedAt: a.approved_at })),
      ...said.map((n) => ({ state: "COMMENTED", submittedAt: n.created_at })),
    ],
  };
}

const decisionOf = (status, missing, reviews) => {
  if (status === "requested_changes") return "CHANGES_REQUESTED";
  if (status === "not_approved" || missing) return "REVIEW_REQUIRED";
  return reviews.some((r) => r.state === "APPROVED") ? "APPROVED" : "";
};

async function prOf(call, token, mr) {
  const status = mr.detailed_merge_status;
  const undecided = UNDECIDED.includes(status);
  const open = !STATE[mr.state];
  const [checks, { missing, reviews }] = open
    ? await Promise.all([checksOf(call, mr), reviewsOf(call, token, mr)])
    : [[], { missing: false, reviews: [] }];
  return {
    number: mr.iid, title: mr.title, url: mr.web_url, state: STATE[mr.state] ?? "OPEN", headRefOid: mr.sha, baseRefName: mr.target_branch,
    closedAt: mr.merged_at ?? mr.closed_at, updatedAt: mr.updated_at, isDraft: mr.draft,
    mergeable: undecided ? "UNKNOWN" : status === "conflict" ? "CONFLICTING" : "MERGEABLE",
    mergeStateStatus: undecided ? "UNKNOWN" : MERGE_STATE[status] ?? "BLOCKED",
    // Without a token nobody can merge: asking to is what explains that.
    blockedBy: BLOCKED_BY[status] ?? (token && mr.user?.can_merge === false ? `Your GitLab account can't merge into ${mr.target_branch}.` : null),
    reviewDecision: decisionOf(status, missing, reviews), statusCheckRollup: checks, reviews,
  };
}

const PAGE = 100;
const MAX_PAGES = 5;

/** As { all, cut }. The system's own notes are discussions too, which is why one page can be too few. */
async function discussionsOf(call, number) {
  const all = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const some = await call("GET", `/merge_requests/${number}/discussions?${query({ per_page: PAGE, page })}`);
    all.push(...some);
    if (some.length < PAGE) return { all, cut: null };
  }
  return { all, cut: `The first ${all.length} discussions were looked at. Open the page for the rest.` };
}

const isOpen = ({ notes: [first, ...rest] }) => !first.system && [first, ...rest].some((n) => n.resolvable && !n.resolved);

function commentOf({ remote }, { number, url }, { id, notes: [first, ...replies] }) {
  const at = first.position;
  const project = encodeURIComponent(remote.path);
  return {
    id, author: first.author.username, path: at?.new_line ? at.new_path : at?.old_path ?? at?.new_path ?? null,
    line: at?.new_line ?? at?.old_line ?? null, url: `${url}#note_${first.id}`, resolved: false,
    text: [first.body, ...replies.map((reply) => `Reply by ${reply.author.username}:\n${reply.body}`)].join("\n\n"),
    read: /^\w+$/.test(id) ? `glab api --hostname ${gitlabHost(remote)} "projects/${project}/merge_requests/${number}/discussions/${id}"` : null,
  };
}

/** A job has its number in its page's address. The pipeline itself has no log. */
function failedCheck({ remote }, { name, url }) {
  const id = /\/-\/jobs\/(\d+)$/.exec(url ?? "")?.[1] ?? null;
  return { id, name, url, read: id && `glab ci trace ${id} -R https://${gitlabHost(remote)}/${remote.path}` };
}

export const gitlab = {
  name: "GitLab",
  noun: "merge request",
  mark: "!",
  closes: ({ remote }, { tracker: { id }, config }) => id === tracker.id && nameOnly(config.host) === remote.host,
  ready: connectToWrite,
  async requests(repo, since) {
    const { call } = await connect(repo);
    const state = since ? { state: "merged", updated_after: since } : { state: "opened" };
    const all = await call("GET", `/merge_requests?${query({ ...state, order_by: "updated_at", sort: "desc", per_page: 100 })}`);
    return { cut: all.length === 100, items: all.filter((m) => m.source_project_id === m.target_project_id).map((m) => ({
      number: m.iid, title: m.title, url: m.web_url, branch: m.source_branch, head: m.sha,
      mergeHash: m.merge_commit_sha ?? m.squash_commit_sha, merged: since ? Date.parse(m.merged_at) : null,
    })) };
  },
  async branchPr(repo, branch) {
    const { call, token } = await connect(repo);
    const latest = `/merge_requests?${query({ source_branch: branch, state: "all", order_by: "created_at", sort: "desc", per_page: 100 })}`;
    const all = await call("GET", latest).catch((e) => {
      if (token) throw e;
      return []; // A private project hides itself. Saying "none" lets creating one explain the token.
    });
    const found = all.find((mr) => mr.source_project_id === mr.target_project_id); // A fork's can have the same name.
    return found ? prOf(call, token, await call("GET", `/merge_requests/${found.iid}`)) : null;
  },
  async createPr(repo, { branch, base, title, body }) {
    const { call } = await connectToWrite(repo);
    await call("POST", "/merge_requests", { source_branch: branch, target_branch: base, title, description: body });
  },
  async mergeWays(repo) {
    const { call } = await connectToWrite(repo);
    const { merge_method: method, squash_option: squashing } = await call("GET", "");
    const forward = method === "ff";
    const merge = forward
      ? { id: "merge", name: "Fast-forward", about: "Adds its commits as they are, without one for the merge." }
      : { id: "merge", name: "Merge commit", about: "Keeps its commits and adds one for the merge." };
    const squash = { id: "squash", name: "Squash", about: forward ? "Turns its commits into one." : "Turns its commits into one, and adds one for the merge." };
    return { always: [squash], never: [merge], default_on: [squash, merge] }[squashing] ?? [merge, squash];
  },
  async mergePr(repo, { number, headRefOid }, way) {
    const { call } = await connectToWrite(repo);
    await call("PUT", `/merge_requests/${number}/merge`, { sha: headRefOid, squash: way === "squash", should_remove_source_branch: false });
  },
  async feedback(repo, pr) {
    const { call, token } = await connect(repo);
    const { all, cut } = token ? await discussionsOf(call, pr.number) : { all: [], cut: null }; // Comments take a token.
    return {
      cut,
      comments: all.filter(isOpen).map((discussion) => commentOf(repo, pr, discussion)),
      checks: failedChecks(pr).map((check) => failedCheck(repo, check)),
    };
  },
  // GitLab's list says neither the size nor the checks, and reviews aren't sent from here.
  async waiting(repo) {
    const { host, token, call } = await connect(repo);
    if (!token) return null; // Without one nothing says who the person is.
    const me = await api("GitLab", `https://${host}/api/v4`, { Authorization: `Bearer ${token}` })("GET", "/user");
    const asked = { state: "opened", reviewer_username: me.username, order_by: "updated_at", per_page: MAX_WAITING + 1 };
    return (await call("GET", `/merge_requests?${query(asked)}`)).map((mr) => ({
      number: mr.iid, title: mr.title, author: mr.author.username, url: mr.web_url, createdAt: mr.created_at,
      additions: null, deletions: null, checks: null, draft: mr.draft, head: mr.sha, base: null, baseRef: mr.target_branch,
    }));
  },
  async prDiff(repo, { number, head }) {
    const { call } = await connect(repo);
    const text = await call("GET", `/merge_requests/${number}/raw_diffs`, undefined, String);
    if ((await call("GET", `/merge_requests/${number}`)).sha !== head) throw new Error("It has new commits. Close this and open it again.");
    return text ?? "";
  },
  async checkLog(repo, { id }) {
    const { call } = await connect(repo);
    return cleanLog(await call("GET", `/jobs/${id}/trace`, undefined, String));
  },
  howToRead({ remote }, { number, url }) {
    const project = `https://${gitlabHost(remote)}/${remote.path}`;
    return {
      checks: `See them at ${url}/pipelines, or read a job's log with \`glab ci trace <job id> -R ${project}\`.`,
      comments: `Read them at ${url}, or with \`glab mr view ${number} --comments -R ${project}\`.`,
    };
  },
};
