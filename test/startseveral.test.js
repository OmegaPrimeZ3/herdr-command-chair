import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asLimit, once, planFor, planText, recentStarts, resultText, standing, startEach } from "../mods/command-chair/startplan.js";

const stub = new URL("./herdr-stub.js", import.meta.url).href;
register(`data:text/javascript,export const resolve = (name, at, next) => name === "herdr" ? { url: "${stub}", shortCircuit: true } : next(name, at);`);
const { freshBase, issueWorktrees, worktreeFor } = await import("../mods/command-chair/worktrees.js");

const issue = (n) => ({ id: n, key: `#${n}`, title: `Issue ${n}` });

test("the limit is 3 unless set, and stays between 1 and 10", () => {
  assert.deepEqual([undefined, null, 0, 4, 11].map(asLimit), [3, 3, 1, 4, 10]);
});

test("an issue with an agent is taken; only those at work use up room", () => {
  const agents = [{ key: "#1", status: "working" }, { key: "#2", status: "blocked" }, { key: "#3", status: "idle" }, { key: "#4", status: "done" }];
  const { taken, running } = standing(agents, new Set());
  assert.deepEqual([[...taken], running], [["#1", "#2", "#3", "#4"], 2]);
});

test("an agent just started counts before it reports, once, and not for ever", () => {
  const started = new Map([["#1", 1000]]);
  const at = (agents, now) => {
    const { taken, running } = standing(agents, recentStarts(started, now).map(([key]) => key));
    return [taken.has("#1"), running];
  };
  assert.deepEqual(at([], 2000), [true, 1]);
  assert.deepEqual(at([{ key: "#1", status: "idle" }], 2000), [true, 1]);
  assert.deepEqual(at([{ key: "#1", status: "working" }], 2000), [true, 1]);
  assert.deepEqual(at([{ key: "#1", status: "idle" }], 100000), [true, 0]);
  assert.deepEqual(at([], 100000), [false, 0]);
});

test("the button says how many fit, and which are left for later", () => {
  const five = [1, 2, 3, 4, 5].map(issue);
  const said = (issues, limit, running) => {
    const plan = planFor(issues, limit, running);
    return [plan.label, planText(plan)];
  };
  assert.deepEqual(said(five.slice(0, 1), 3, 0), ["Start 1 agent", "#1"]);
  assert.deepEqual(said(five.slice(0, 3), 3, 0), ["Start 3 agents", "#1, #2, #3"]);
  assert.deepEqual(said(five, 3, 1), ["Start 2, queue 3", "Now: #1, #2. Later: #3, #4, #5."]);
  assert.deepEqual(said(five.slice(0, 2), 1, 4), ["Queue 2", "Later: #1, #2."]);
});

test("what's only needed once is made once, even when it fails", async () => {
  let made = 0;
  const get = once(async () => {
    made += 1;
    throw new Error("offline");
  });
  await assert.rejects(get(), /offline/);
  await assert.rejects(get(), /offline/);
  assert.equal(made, 1);
});

test("worktrees are made one at a time from one fetch, and one failing doesn't stop the rest", async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "command-chair-")));
  t.after(() => rmSync(dir, { recursive: true }));
  process.env.HERDR_APP_HOME = dir;
  writeFileSync(join(dir, "settings.json"), JSON.stringify({ worktrees: { directory: join(dir, "trees") } }));
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
  const save = (cwd, subject) => git(cwd, "-c", "user.name=me", "-c", "user.email=me@example.com", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", subject);
  git(dir, "init", "-q", "--bare", "-b", "main", "origin.git");
  git(dir, "init", "-q", "-b", "main", "shop");
  const root = join(dir, "shop");
  save(root, "First");
  git(root, "remote", "add", "origin", join(dir, "origin.git"));
  git(root, "push", "-q", "origin", "main");
  git(dir, "clone", "-q", "origin.git", "mate");
  save(join(dir, "mate"), "Newer on the remote");
  git(join(dir, "mate"), "push", "-q", "origin", "main");
  // Something is in the way of the second one.
  mkdirSync(join(dir, "trees/shop/issue-2-issue-2"), { recursive: true });
  writeFileSync(join(dir, "trees/shop/issue-2-issue-2/file"), "");

  const repo = { root, main: root, on: null, name: "shop" };
  let fetches = 0;
  let busy = false;
  const base = once(() => {
    fetches += 1;
    return freshBase(repo);
  });
  const steps = [];
  const results = await startEach([1, 2, 3].map(issue), async (i) => {
    assert.equal(busy, false, "one at a time");
    busy = true;
    try {
      await worktreeFor(repo, i, [], base);
    } finally {
      busy = false;
    }
  }, (at, sofar) => steps.push([at, sofar.length]));

  assert.deepEqual(steps, [[1, 0], [2, 1], [3, 2]]);
  assert.equal(fetches, 1);
  assert.deepEqual(results.map((r) => [r.issue.key, r.error === null]), [["#1", true], ["#2", false], ["#3", true]]);
  assert.equal(resultText(results[0]), "#1 started");
  assert.match(resultText(results[1]), /^#2 didn't start: .*already exists/s);
  const made = await issueWorktrees(repo);
  assert.deepEqual(made.map((w) => w.key), ["#1", "#3"]);
  for (const { path } of made) assert.equal(git(path, "log", "-1", "--format=%s"), "Newer on the remote");
});

test("a queue start refuses a branch only on origin, even with another title", async t => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "command-chair-")));
  t.after(() => rmSync(dir, { recursive: true }));
  const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "pipe" });
  git("init", "-qb", "main");
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-m", "First");
  git("init", "-q", "--bare", "origin.git");
  git("remote", "add", "origin", join(dir, "origin.git"));
  git("push", "origin", "HEAD:refs/heads/issue/8/old");
  const repo = { root: dir, main: dir, name: "shop" };
  await assert.rejects(worktreeFor(repo, issue(8), [], undefined, made => {
    if (!made) throw new Error("Existing branch");
  }), /Existing branch/);
  assert.deepEqual(await issueWorktrees(repo), []);
});
