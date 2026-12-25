// GitLab's merge requests, on gitlab.com or a company's own host, with the token
// saved for its issues.

import { gitlab as tracker, projectApi } from "../trackers/gitlab.js";
import { query } from "../trackers/http.js";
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
  if (!api.token) throw new Error(`This needs a GitLab token. Press the sliders in Issues, choose GitLab and save one for ${api.host}. Nothing was sent.`);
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
    closedAt: mr.merged_at ?? mr.closed_at, isDraft: mr.draft,
    mergeable: undecided ? "UNKNOWN" : status === "conflict" ? "CONFLICTING" : "MERGEABLE",
    mergeStateStatus: undecided ? "UNKNOWN" : MERGE_STATE[status] ?? "BLOCKED",
    // Without a token nobody can merge: asking to is what explains that.
    blockedBy: BLOCKED_BY[status] ?? (token && mr.user?.can_merge === false ? `Your GitLab account can't merge into ${mr.target_branch}.` : null),
    reviewDecision: decisionOf(status, missing, reviews), statusCheckRollup: checks, reviews,
  };
}

export const gitlab = {
  name: "GitLab",
  noun: "merge request",
  mark: "!",
  closes: ({ remote }, { tracker: { id }, config }) => id === tracker.id && nameOnly(config.host) === remote.host,
  ready: connectToWrite,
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
  howToRead({ remote }, { number, url }) {
    const project = `https://${gitlabHost(remote)}/${remote.path}`;
    return {
      checks: `See them at ${url}/pipelines, or read a job's log with \`glab ci trace <job id> -R ${project}\`.`,
      comments: `Read them at ${url}, or with \`glab mr view ${number} --comments -R ${project}\`.`,
    };
  },
};
