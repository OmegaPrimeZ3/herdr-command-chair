// GitHub's pull requests, through the person's own `gh` login.

import { gh, ghJson } from "../github.js";

const FIELDS = "number,title,url,state,headRefOid,baseRefName,closedAt,isDraft,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup,reviews";

const REQUIRED = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) { pullRequest(number: $number) { commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes {
    ... on CheckRun { name isRequired(pullRequestNumber: $number) }
    ... on StatusContext { name: context isRequired(pullRequestNumber: $number) }
  } } } } } } } }
}`;

/** The names of the checks that must pass. */
async function requiredChecks({ remote }, number) {
  const [owner, name] = remote.path.split("/");
  const { data } = await ghJson(["api", "graphql", "-f", `owner=${owner}`, "-f", `name=${name}`, "-F", `number=${number}`, "-f", `query=${REQUIRED}`]);
  const checks = data.repository.pullRequest.commits.nodes[0]?.commit.statusCheckRollup?.contexts.nodes ?? [];
  return new Set(checks.filter((c) => c.isRequired).map((c) => c.name));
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
    const checks = (pr.statusCheckRollup ?? []).map((c) => {
      const name = c.name || c.context;
      return { name, conclusion: c.conclusion, state: c.state, url: c.detailsUrl || c.targetUrl, isRequired: required.has(name) };
    });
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
  howToRead({ remote }, { number }) {
    const at = `${number} --repo ${remote.path}`;
    return {
      checks: `See them with \`gh pr checks ${at}\` and \`gh run view <run id> --repo ${remote.path} --log-failed\`.`,
      comments: `Read them with \`gh pr view ${at} --comments\` and \`gh api repos/${remote.path}/pulls/${number}/comments\`.`,
    };
  },
};
