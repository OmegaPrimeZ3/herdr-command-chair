import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkList, mergeBlockers, prState } from "../mods/command-chair/prmodel.js";

const stub = new URL("./herdr-stub.js", import.meta.url).href;
register(`data:text/javascript,export const resolve = (name, at, next) => name === "herdr" ? { url: "${stub}", shortCircuit: true } : next(name, at);`);
const { forgeFor } = await import("../mods/command-chair/forges/index.js");
const { github } = await import("../mods/command-chair/forges/github.js");
const { gitlab } = await import("../mods/command-chair/forges/gitlab.js");
const { TRACKERS, noteToken, saveSource } = await import("../mods/command-chair/trackers/index.js");

/** Puts stand-ins for programs first on the PATH. Each is the body of a shell script; `$DIR` is theirs to write in. */
function programs(t, scripts) {
  const dir = mkdtempSync(join(tmpdir(), "command-chair-"));
  const path = process.env.PATH;
  t.after(() => {
    process.env.PATH = path;
    rmSync(dir, { recursive: true });
  });
  for (const [name, script] of Object.entries(scripts)) {
    writeFileSync(join(dir, name), `#!/bin/sh\nDIR="${dir}"\n${script}\n`);
    chmodSync(join(dir, name), 0o755);
  }
  process.env.PATH = `${dir}:${path}`;
  return dir;
}

/** Keychain stand-in: `tokens` by account. */
const keychain = (t, tokens) => programs(t, {
  security: `case "$5" in ${Object.entries(tokens).map(([account, token]) => `${account}) echo ${token};;`).join(" ")} *) exit 44;; esac`,
});

function serve(t, routes) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, { method, headers, body }) => {
    const { origin, pathname, searchParams } = new URL(url);
    calls.push({ at: `${method} ${pathname}`, origin, query: Object.fromEntries(searchParams), token: headers.Authorization, body: body && JSON.parse(body) });
    const [status, answer] = routes[`${method} ${pathname}`] ?? [404, { message: "404 Not found" }];
    return { ok: status < 400, status, text: async () => JSON.stringify(answer) };
  });
  return calls;
}

const open = (more) => ({ state: "OPEN", baseRefName: "main", mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", statusCheckRollup: [], ...more });

test("what blocks a merge is said in words, and only required checks count", () => {
  assert.deepEqual(mergeBlockers(open()), []);
  assert.deepEqual(mergeBlockers(open({ mergeStateStatus: "UNSTABLE", statusCheckRollup: [{ name: "extra", conclusion: "FAILURE" }] })), []);
  assert.deepEqual(mergeBlockers(open({ mergeable: "CONFLICTING", mergeStateStatus: "DIRTY", isDraft: true })), ["It's still a draft.", "It conflicts with main."]);
  assert.match(mergeBlockers(open({ mergeStateStatus: "BEHIND" }))[0], /behind main/);
  assert.match(mergeBlockers(open({ mergeable: "UNKNOWN", mergeStateStatus: "UNKNOWN" }))[0], /Still working out/);
  const checks = [{ name: "build", conclusion: "FAILURE", isRequired: true }, { name: "test", conclusion: "", isRequired: true }, { name: "extra", conclusion: "FAILURE" }];
  assert.deepEqual(mergeBlockers(open({ mergeStateStatus: "BLOCKED", reviewDecision: "REVIEW_REQUIRED", statusCheckRollup: checks })),
    ["Required checks failed: build.", "Required checks are still running: test.", "It needs an approving review."]);
  assert.match(mergeBlockers(open({ mergeStateStatus: "BLOCKED" }))[0], /rules for main/, "never nothing");
});

test("checks are listed with failures first, and only web pages can be opened", () => {
  const list = checkList({ statusCheckRollup: [{ name: "ok", conclusion: "SUCCESS", url: "https://a.b/1" }, { name: "slow", conclusion: "" }, { name: "bad", state: "ERROR", url: "file:///etc" }] });
  assert.deepEqual(list.map((c) => [c.name, c.text, c.color, c.url]), [["bad", "Failed", "blocked", null], ["slow", "Running", "working", null], ["ok", "Passed", "done", "https://a.b/1"]]);
});

const onGithub = { remote: { host: "github.com", path: "o/r" } };

test("github: reads checks with their pages, and which are required when it's blocked", async (t) => {
  const dir = programs(t, { gh: 'case "$1 $2" in "pr list") echo "[{\\"number\\":5}]";; "pr view") cat "$DIR/pr";; api*) cat "$DIR/api";; esac' });
  writeFileSync(join(dir, "pr"), JSON.stringify(open({ number: 5, mergeStateStatus: "BLOCKED", statusCheckRollup: [
    { __typename: "CheckRun", name: "build", status: "COMPLETED", conclusion: "FAILURE", detailsUrl: "https://github.com/o/r/1" },
    { __typename: "StatusContext", context: "ci/lint", state: "PENDING", targetUrl: "https://ci.example/2" }] })));
  writeFileSync(join(dir, "api"), JSON.stringify({ data: { repository: { pullRequest: { commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: [{ name: "build", isRequired: true }, { name: "ci/lint", isRequired: false }] } } } }] } } } } }));
  const pr = await github.branchPr(onGithub, "x");
  assert.deepEqual(pr.statusCheckRollup.map((c) => [c.name, c.url, c.isRequired]), [["build", "https://github.com/o/r/1", true], ["ci/lint", "https://ci.example/2", false]]);
  assert.deepEqual(mergeBlockers(pr), ["Required checks failed: build."]);
  writeFileSync(join(dir, "api"), "oops");
  assert.match(mergeBlockers(await github.branchPr(onGithub, "x"))[0], /rules for main/);
});

test("github: a fork's pull request from a branch of the same name isn't the branch's", async (t) => {
  const dir = programs(t, { gh: 'echo "$*" >> "$DIR/calls"; case "$2" in list) cat "$DIR/list";; view) echo "{\\"number\\":$3,\\"state\\":\\"OPEN\\"}";; esac' });
  const list = (...all) => writeFileSync(join(dir, "list"), JSON.stringify(all.map(([number, isCrossRepository]) => ({ number, isCrossRepository }))));
  list([9, true], [8, true], [5, false], [4, false]);
  assert.equal((await github.branchPr(onGithub, "x")).number, 5);
  assert.match(readFileSync(join(dir, "calls"), "utf8"), /^pr list --repo o\/r --head x /);
  list([9, true]);
  assert.equal(await github.branchPr(onGithub, "x"), null);
});

test("github: says how to fix a missing or logged out gh, and leaves other errors as they are", async (t) => {
  const says = (script) => programs(t, { gh: script });
  says('echo "To get started with GitHub CLI, please run:  gh auth login" >&2; exit 4');
  await assert.rejects(github.branchPr(onGithub, "x"), /aren't logged in.*`gh auth login`/);
  says('echo "HTTP 401: Bad credentials" >&2; echo "Try authenticating with:  gh auth login -h github.com" >&2; exit 1');
  await assert.rejects(github.branchPr(onGithub, "x"), /aren't logged in/);
  says('echo "error connecting to api.github.com" >&2; exit 1');
  await assert.rejects(github.branchPr(onGithub, "x"), /^Error: error connecting to api\.github\.com$/);
  process.env.PATH = says("");
  rmSync(join(process.env.PATH, "gh"));
  await assert.rejects(github.branchPr(onGithub, "x"), /isn't installed.*cli\.github\.com/);
});

test("github: offers the ways allowed, and merges only the commit that was shown", async (t) => {
  const dir = programs(t, { gh: 'printf "%s\\0" "$@" > "$DIR/args"; cat "$DIR/out" 2>/dev/null; exit 0' });
  const may = { mergeCommitAllowed: true, squashMergeAllowed: true, rebaseMergeAllowed: false, viewerDefaultMergeMethod: "SQUASH", viewerPermission: "WRITE" };
  writeFileSync(join(dir, "out"), JSON.stringify(may));
  assert.deepEqual((await github.mergeWays(onGithub)).map((way) => way.id), ["squash", "merge"]);
  writeFileSync(join(dir, "out"), JSON.stringify({ ...may, viewerPermission: "READ" }));
  await assert.rejects(github.mergeWays(onGithub), /can't merge in o\/r/);
  await github.mergePr(onGithub, { number: 5, headRefOid: "abc" }, "squash");
  assert.deepEqual(readFileSync(join(dir, "args"), "utf8").split("\0").slice(0, -1), ["pr", "merge", "5", "--repo", "o/r", "--squash", "--match-head-commit", "abc"]);
});

const AT = "/api/v4/projects/g%2Fs%2Fr";
const onGitlab = { root: "/r", main: "/r", on: null, remote: { host: "gitlab.com", path: "g/s/r" } };
const mr = (more) => ({
  iid: 9, title: "T", web_url: "https://gitlab.com/g/s/r/-/merge_requests/9", state: "opened", draft: false, sha: "abc", target_branch: "main", source_project_id: 1, target_project_id: 1,
  merged_at: null, closed_at: null, detailed_merge_status: "mergeable", user: { can_merge: true }, author: { id: 1 }, head_pipeline: { id: 3, status: "success", web_url: "https://gitlab.com/p/3" }, ...more,
});
const routes = (found, jobs = [{ name: "test", status: "success", allow_failure: false, web_url: "https://gitlab.com/j/1" }]) => ({
  [`GET ${AT}/merge_requests`]: [200, [{ iid: 9 }]], [`GET ${AT}/merge_requests/9`]: [200, found], [`GET ${AT}/pipelines/3/jobs`]: jobs ? [200, jobs] : [404, {}],
  [`GET ${AT}/merge_requests/9/approvals`]: [200, { approvals_left: 0, approved_by: [{ approved_at: "2026-01-01T00:00:00Z" }] }],
  [`GET ${AT}/merge_requests/9/notes`]: [200, [{ system: false, resolvable: true, resolved: false, author: { id: 2 }, created_at: "2026-01-02T00:00:00Z" }, { system: false, resolvable: true, author: { id: 1 } }, { system: true, author: { id: 2 } }]],
});

test("gitlab: a merge request reads like a pull request, with jobs as checks and approvals as reviews", async (t) => {
  keychain(t, { "gitlab:gitlab.com": "tok" });
  const calls = serve(t, routes(mr()));
  const pr = await gitlab.branchPr(onGitlab, "feat/x");
  assert.deepEqual([pr.number, pr.state, pr.headRefOid, pr.baseRefName, pr.reviewDecision], [9, "OPEN", "abc", "main", "APPROVED"]);
  assert.deepEqual(pr.statusCheckRollup, [{ name: "test", conclusion: "SUCCESS", url: "https://gitlab.com/j/1", isRequired: false }]);
  assert.deepEqual(pr.reviews.map((r) => r.state), ["APPROVED", "COMMENTED"]);
  assert.deepEqual(mergeBlockers(pr), []);
  assert.equal(calls[0].query.source_branch, "feat/x");
  assert.ok(calls.every((c) => c.origin === "https://gitlab.com" && c.token === "Bearer tok"));
});

test("gitlab: says what blocks a merge request", async (t) => {
  keychain(t, { "gitlab:gitlab.com": "tok" });
  const blockers = async (more, jobs) => {
    t.mock.restoreAll();
    serve(t, routes(mr(more), jobs));
    return mergeBlockers(await gitlab.branchPr(onGitlab, "x"));
  };
  const failed = { head_pipeline: { id: 3, status: "failed" } };
  const jobs = [{ name: "test", status: "failed" }, { name: "try", status: "failed", allow_failure: true }];
  assert.deepEqual(await blockers({ detailed_merge_status: "ci_must_pass", ...failed }, jobs), ["Required checks failed: test."]);
  assert.deepEqual(await blockers({ detailed_merge_status: "ci_must_pass", ...failed }, null), ["Required checks failed: Pipeline."], "jobs out of sight");
  assert.deepEqual(await blockers({ detailed_merge_status: "conflict" }), ["It conflicts with main."]);
  assert.deepEqual(await blockers({ detailed_merge_status: "draft_status", draft: true }), ["It's still a draft."]);
  assert.deepEqual(await blockers({ detailed_merge_status: "not_approved" }), ["It needs an approving review."]);
  assert.deepEqual(await blockers({ detailed_merge_status: "discussions_not_resolved" }), ["Some of its threads aren't resolved."]);
  assert.match((await blockers({ detailed_merge_status: "need_rebase" }))[0], /behind main/);
  assert.match((await blockers({ detailed_merge_status: "checking" }))[0], /Still working out/);
  assert.match((await blockers({ detailed_merge_status: "something_new" }))[0], /rules for main/);
  assert.match((await blockers({ user: { can_merge: false } }))[0], /can't merge into main/);
  serve(t, routes(mr({ state: "merged", merged_at: "2026-01-03T00:00:00Z" })));
  assert.equal(prState(await gitlab.branchPr(onGitlab, "x")).text, "Merged");
});

test("gitlab: a fork's merge request from a branch of the same name isn't the branch's", async (t) => {
  keychain(t, { "gitlab:gitlab.com": "tok" });
  const fork = { iid: 11, source_project_id: 2, target_project_id: 1 };
  const all = routes(mr());
  all[`GET ${AT}/merge_requests`] = [200, [fork, { iid: 9, source_project_id: 1, target_project_id: 1 }]];
  serve(t, all);
  assert.equal((await gitlab.branchPr(onGitlab, "x")).number, 9);
  all[`GET ${AT}/merge_requests`] = [200, [fork]];
  assert.equal(await gitlab.branchPr(onGitlab, "x"), null);
});

test("gitlab: creates, lists the ways allowed, and merges the commit that was shown without deleting its branch", async (t) => {
  keychain(t, { "gitlab:gitlab.com": "tok" });
  const project = { merge_method: "merge", squash_option: "default_on" };
  const calls = serve(t, { [`GET ${AT}`]: [200, project], [`POST ${AT}/merge_requests`]: [201, {}], [`PUT ${AT}/merge_requests/9/merge`]: [200, {}] });
  const ways = async (more) => {
    Object.assign(project, more);
    return (await gitlab.mergeWays(onGitlab)).map((way) => way.name);
  };
  assert.deepEqual(await ways({}), ["Squash", "Merge commit"]);
  assert.deepEqual(await ways({ squash_option: "never" }), ["Merge commit"]);
  assert.deepEqual(await ways({ squash_option: "always" }), ["Squash"]);
  assert.deepEqual(await ways({ merge_method: "ff", squash_option: "default_off" }), ["Fast-forward", "Squash"]);
  await gitlab.createPr(onGitlab, { branch: "x", base: "main", title: "A", body: "B" });
  assert.deepEqual(calls.at(-1).body, { source_branch: "x", target_branch: "main", title: "A", description: "B" });
  await gitlab.mergePr(onGitlab, { number: 9, headRefOid: "abc" }, "squash");
  assert.deepEqual(calls.at(-1).body, { sha: "abc", squash: true, should_remove_source_branch: false });
});

test("gitlab: without a token public projects are read, and writing explains what's needed", async (t) => {
  keychain(t, { "gitlab:git.corp.example": "theirs" });
  const all = routes(mr({ user: { can_merge: false } }), null);
  const calls = serve(t, all);
  const pr = await gitlab.branchPr(onGitlab, "x");
  assert.deepEqual([pr.number, mergeBlockers(pr)], [9, []]);
  assert.ok(calls.every((c) => c.token === undefined), "another host's token stays home");
  const count = calls.length;
  for (const write of [gitlab.ready(onGitlab), gitlab.createPr(onGitlab, {}), gitlab.mergeWays(onGitlab), gitlab.mergePr(onGitlab, pr, "merge")]) {
    await assert.rejects(write, /needs a GitLab token.*gitlab\.com/);
  }
  assert.equal(calls.length, count);
  delete all[`GET ${AT}/merge_requests`];
  assert.equal(await gitlab.branchPr(onGitlab, "x"), null, "a private project");
});

test("a company's host is GitLab once its token or its issues are set up", async (t) => {
  const [tracker] = TRACKERS.filter((one) => one.id === "gitlab");
  const at = (host) => ({ ...onGitlab, remote: { host, path: "g/s/r" } });
  assert.equal(forgeFor(at("gitlab.com")), gitlab);
  assert.equal(forgeFor(at("github.com")), github);
  assert.equal(forgeFor({ remote: null }), null);
  assert.equal(forgeFor(at("git.corp.example")), null);
  noteToken(tracker, { host: "git.corp.example:8443" });
  assert.equal(forgeFor(at("git.corp.example")), gitlab);
  assert.equal(forgeFor(at("code.example")), null);
  saveSource(at("code.example"), { tracker, config: { host: "code.example", project: "g/s/r" } });
  assert.equal(forgeFor(at("code.example")), gitlab);
  keychain(t, { "gitlab:git.corp.example:8443": "tok" });
  const calls = serve(t, {});
  await assert.rejects(gitlab.branchPr(at("git.corp.example"), "x"), /404/);
  assert.deepEqual([calls[0].origin, calls[0].token], ["https://git.corp.example:8443", "Bearer tok"]);
  const closes = (host) => gitlab.closes(onGitlab, { tracker, config: { host } });
  assert.deepEqual([closes("gitlab.com"), closes("code.example")], [true, false]);
});

test("the simulation has one that can be merged and one that can't", async () => {
  const repo = { remote: { host: "demo.invalid" } };
  const demo = forgeFor(repo);
  assert.equal(mergeBlockers(await demo.branchPr(repo, "feat/checkout")).length, 2);
  const pr = await demo.branchPr(repo, "feat/tax");
  assert.deepEqual(mergeBlockers(pr), []);
  await demo.mergePr(repo, pr, (await demo.mergeWays(repo))[0].id);
  assert.equal((await demo.branchPr(repo, "feat/tax")).state, "MERGED");
});

test("the command an agent reads a GitHub issue with prints the issue itself, not only its comments", async () => {
  const { github: tracker } = await import("../mods/command-chair/trackers/github.js");
  assert.equal(tracker.command({ project: "o/r" }, 7), "gh issue view 7 --repo o/r --json title,body,comments");
});

const threads = (...nodes) => JSON.stringify({ data: { repository: { pullRequest: { reviewThreads: { nodes } } } } });
const said = (databaseId, login, body) => ({ databaseId, author: login && { login }, body, url: `https://github.com/o/r/pull/5#discussion_r${databaseId}` });
const failedOn = (...checks) => ({ number: 5, statusCheckRollup: [{ name: "ok", conclusion: "SUCCESS" }, ...checks] });

test("github: feedback is the unresolved threads, and the failed checks with the jobs their pages name", async (t) => {
  const dir = programs(t, { gh: 'printf "%s " "$@" >> "$DIR/calls"; cat "$DIR/api"' });
  writeFileSync(join(dir, "api"), threads(
    { isResolved: false, path: "src/a.js", line: 4, comments: { nodes: [said(11, "rev", "Why?"), said(12, null, "Because.")] } },
    { isResolved: true, path: "src/b.js", line: 1, comments: { nodes: [said(13, "rev", "Done")] } },
    { isResolved: false, path: "src/c.js", line: null, originalLine: 9, comments: { nodes: [said(14, "rev", "Old")] } }));
  const { comments, checks } = await github.feedback(onGithub, failedOn(
    { name: "build", conclusion: "FAILURE", url: "https://github.com/o/r/actions/runs/7/job/8" },
    { name: "outside", state: "ERROR", url: "https://ci.example/2" }));
  assert.deepEqual(comments.map((c) => [c.id, c.author, c.path, c.line, c.resolved]), [["11", "rev", "src/a.js", 4, false], ["14", "rev", "src/c.js", 9, false]]);
  assert.equal(comments[0].text, "Why?\n\nReply by ghost:\nBecause.");
  assert.match(comments[0].read, /^gh api repos\/o\/r\/pulls\/5\/comments --paginate --jq .*\.id == 11 or \.in_reply_to_id == 11/);
  assert.deepEqual(checks.map((c) => [c.id, c.name, c.read]), [
    ["8", "build", "gh run view --job 8 --repo o/r --log-failed"], [null, "outside", null]]);
  assert.match(readFileSync(join(dir, "calls"), "utf8"), /api graphql -f owner=o -f name=r -F number=5/);
});

test("github: a check's log is the end of the failed steps, however long it is", async (t) => {
  programs(t, { gh: '[ "$*" = "run view --job 8 --repo o/r --log-failed" ] || exit 2; i=0; while [ $i -lt 450 ]; do i=$((i+1)); printf "\\033[31mline %s\\033[0m\\n" $i; done' });
  const log = (await github.checkLog(onGithub, { id: "8" })).split("\n");
  assert.deepEqual([log.length, log[0], log.at(-1)], [200, "line 251", "line 450"]);
  programs(t, { gh: 'echo "run 7 is still in progress" >&2; exit 1' });
  await assert.rejects(github.checkLog(onGithub, { id: "8" }), /still in progress/);
});

const note = (id, username, body, more) => ({ id, body, system: false, resolvable: true, resolved: false, author: { username }, ...more });

test("gitlab: feedback is the unresolved discussions and the failed jobs, and a log is the end of a job's trace", async (t) => {
  keychain(t, { "gitlab:gitlab.com": "tok" });
  const calls = serve(t, {
    [`GET ${AT}/merge_requests/9/discussions`]: [200, [
      { id: "abc", notes: [note(1, "rev", "Why?", { position: { new_path: "a.js", new_line: 3 } }), note(2, "me", "So.", {})] },
      { id: "def", notes: [note(3, "rev", "Done", { resolved: true })] },
      { id: "eee", notes: [note(4, "bot", "added 1 commit", { system: true, resolvable: false })] },
      { id: "fff", notes: [note(5, "rev", "Gone", { position: { new_path: "b.js", old_path: "b.js", old_line: 7 } })] }]],
    [`GET ${AT}/jobs/21/trace`]: [200, "kept as text"],
  });
  const pr = { number: 9, url: "https://gitlab.com/g/s/r/-/merge_requests/9", statusCheckRollup: [
    { name: "test", conclusion: "FAILURE", url: "https://gitlab.com/g/s/r/-/jobs/21" }, { name: "Pipeline", conclusion: "FAILURE", url: "https://gitlab.com/g/s/r/-/pipelines/3" }] };
  const { comments, checks } = await gitlab.feedback(onGitlab, pr);
  assert.deepEqual(comments.map((c) => [c.id, c.author, c.path, c.line, c.url]), [
    ["abc", "rev", "a.js", 3, `${pr.url}#note_1`], ["fff", "rev", "b.js", 7, `${pr.url}#note_5`]]);
  assert.equal(comments[0].text, "Why?\n\nReply by me:\nSo.");
  assert.equal(comments[0].read, 'glab api --hostname gitlab.com "projects/g%2Fs%2Fr/merge_requests/9/discussions/abc"');
  assert.deepEqual(checks.map((c) => [c.id, c.read]), [["21", "glab ci trace 21 -R https://gitlab.com/g/s/r"], [null, null]]);
  assert.equal(await gitlab.checkLog(onGitlab, checks[0]), JSON.stringify("kept as text"));
  assert.ok(calls.every((c) => c.origin === "https://gitlab.com" && c.token === "Bearer tok"));
});

test("gitlab: without a token no discussions are asked for", async (t) => {
  keychain(t, {});
  const calls = serve(t, {});
  assert.deepEqual(await gitlab.feedback(onGitlab, { number: 9, statusCheckRollup: [] }), { comments: [], checks: [], cut: null });
  assert.equal(calls.length, 0);
});

test("the simulation has two comments and a failed check with a log", async () => {
  const repo = { remote: { host: "demo.invalid" } };
  const demo = forgeFor(repo);
  const { comments, checks } = await demo.feedback(repo, await demo.branchPr(repo, "feat/checkout"));
  assert.deepEqual([comments.length, checks.length], [2, 1]);
  assert.ok((await demo.checkLog(repo, checks[0])).includes("\n"));
});

test("github: says when threads or replies were left out", async (t) => {
  const dir = programs(t, { gh: 'cat "$DIR/api"' });
  const cut = async (moreThreads, moreReplies) => {
    const thread = { isResolved: false, path: "a", line: 1, comments: { pageInfo: { hasNextPage: moreReplies }, nodes: [said(1, "rev", "x")] } };
    writeFileSync(join(dir, "api"), JSON.stringify({ data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: moreThreads }, nodes: [thread] } } } } }));
    return (await github.feedback(onGithub, failedOn())).cut;
  };
  assert.equal(await cut(false, false), null);
  assert.equal(await cut(true, false), "The first 100 threads were looked at. Open the page for the rest.");
  assert.equal(await cut(false, true), "Only the first 50 comments of a long thread are shown. Open the page for the rest.");
});

test("gitlab: says when discussions were left out", async (t) => {
  keychain(t, { "gitlab:gitlab.com": "tok" });
  const page = Array.from({ length: 100 }, (_, i) => ({ id: `d${i}`, notes: [note(i, "rev", "x", { resolved: true })] }));
  const calls = serve(t, { [`GET ${AT}/merge_requests/9/discussions`]: [200, page] });
  const { cut } = await gitlab.feedback(onGitlab, { number: 9, statusCheckRollup: [] });
  assert.equal(cut, "The first 500 discussions were looked at. Open the page for the rest.");
  assert.equal(calls.length, 5);
});

test("gitlab: lists what names the person as reviewer, and gives a diff of the listed commit only", async (t) => {
  keychain(t, { "gitlab:gitlab.com": "tok" });
  const calls = serve(t, {
    "GET /api/v4/user": [200, { username: "me" }],
    [`GET ${AT}/merge_requests`]: [200, [{ iid: 9, title: "T", author: { username: "sam" }, web_url: "https://gitlab.com/g/s/r/-/merge_requests/9", created_at: "2026-01-01T00:00:00Z", draft: false, target_branch: "main", sha: "abc" }]],
    [`GET ${AT}/merge_requests/9/raw_diffs`]: [200, "diff"],
    [`GET ${AT}/merge_requests/9`]: [200, mr()],
  });
  const [waiting] = await gitlab.waiting(onGitlab);
  assert.deepEqual([waiting.number, waiting.author, waiting.head, waiting.checks, waiting.additions], [9, "sam", "abc", null, null]);
  assert.equal(calls.find((c) => c.at === `GET ${AT}/merge_requests`).query.reviewer_username, "me");
  assert.equal(calls.find((c) => c.at === `GET ${AT}/merge_requests`).query.per_page, "51");
  assert.equal(waiting.createdAt, "2026-01-01T00:00:00Z");
  await gitlab.prDiff(onGitlab, { number: 9, head: "abc" });
  await assert.rejects(gitlab.prDiff(onGitlab, { number: 9, head: "old" }), /new commits/);
  assert.equal(gitlab.sendReview, undefined);
});
