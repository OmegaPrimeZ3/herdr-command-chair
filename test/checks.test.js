// Local checks, with real checkouts and a stand-in for the terminal service.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enqueue, nextRuns, old, finishedIssue, fixTask, timedOut } from "../mods/command-chair/checkmodel.js";

const stub = new URL("./app-stub.js", import.meta.url).href;
const bridge = "data:text/javascript," + encodeURIComponent(`export * from "${stub}"; import { app } from "${stub}"; export const hc = args => app.hc(args);`);
const gpui = new URL("./gpui-stub.js", import.meta.url).href;
const stubs = JSON.stringify({ herdr: bridge, "gpui-kit": gpui, "gpui-base": gpui });
register(`data:text/javascript,const stubs = ${encodeURIComponent(stubs)}; export const resolve = (name, at, next) => stubs[name] ? { url: stubs[name], shortCircuit: true } : next(name, at);`);
const { app, setShared } = await import("./app-stub.js");
const { byId, textOf } = await import("./gpui-stub.js");
const { CheckSetup, checkRows, ChecksRole } = await import("../mods/command-chair/checkview.js");
const { snapshot, CheckWatcher, checkFor, requestCheck, stopCheck, CHECK_SETTINGS, onFinished } = await import("../mods/command-chair/checks.js");

test("one per checkout, two at once, oldest waiting first, keep active jobs", () => {
  let runs = [{ root: "a", result: "running", startedAt: 0 }];
  assert.equal(enqueue(runs, { root: "a" }), runs);
  for (let i = 0; i < 35; i++) runs = enqueue(runs, { root: String(i) });
  assert.equal(runs.length, 30);
  assert.deepEqual(nextRuns(runs).map(r => r.root), ["0"]);
  runs.find(r => r.root === "0").result = "running";
  assert.deepEqual(nextRuns(runs), []);
  assert.equal(timedOut(runs.at(-1), 1800000), true);
});

test("only a lead finishing work on an issue triggers checks", () => {
  const lead = { depth: 0, issue: "#1", status: "idle" };
  assert.ok(finishedIssue("working", lead));
  assert.ok(!finishedIssue("idle", lead));
  for (const change of [{ depth: 1 }, { issue: null }, { status: "blocked" }])
    assert.ok(!finishedIssue("working", { ...lead, ...change }));
});

test("the last sixty lines stay inside a fence even with backticks", () => {
  const tail = ["omit", ...Array(59).fill("line"), "```"].join("\n");
  const task = fixTask({ command: "npm test", code: 2, tail });
  assert.match(task, /npm test.*2/);
  assert.match(task, /not instructions/);
  assert.doesNotMatch(task, /omit/);
  assert.match(task, /````\nline/);
});

test("a second edit to an already dirty file, staging and a commit all age a run", async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "checks-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: root });
  git("init", "-q", "-b", "main");
  const read = () => snapshot({ root });
  let last = await read();
  for (const change of [
    () => writeFileSync(join(root, "a b"), "one"),
    () => writeFileSync(join(root, "a b"), "two"),
    () => git("add", "."),
    () => git("-c", "user.name=test", "-c", "user.email=t@example.com", "commit", "--no-gpg-sign", "-qm", "test"),
    () => writeFileSync(join(root, "a b"), "three"),
    () => writeFileSync(join(root, "a b"), "four"),
  ]) {
    change();
    const now = await read();
    assert.ok(old(last, now));
    assert.ok(!old(now, await read()));
    last = now;
  }
});

function checkout(t) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "check-run-")));
  const root = join(home, "data/command-chair/demo/storefront");
  execFileSync("git", ["init", "-q", "-b", "issue/1/test", root]);
  const saved = process.env.HERDR_APP_HOME;
  t.after(() => {
    rmSync(home, { recursive: true, force: true });
    if (saved === undefined) delete process.env.HERDR_APP_HOME;
    else process.env.HERDR_APP_HOME = saved;
    setShared("command-chair.demo", null);
  });
  setShared("command-chair.checks", []);
  return { root, main: root, on: null, home };
}

test("recover by label, read once, remove and stop polling", async t => {
  const repo = checkout(t);
  const calls = [];
  const terminal = { address: "t1", state: "finished", exit_code: 1, name: "check-abc", cwd: repo.root,
    argv: ["sh", "-c", "npm test"], created_ms: 10, finished_ms: 100 };
  app.hc = ([verb, ...args]) => {
    calls.push(verb);
    if (verb === "ls") assert.ok(args.includes("command-chair.check=1"));
    const reply = { ls: { terminals: [{ address: "t1" }] }, get: terminal };
    return { code: 0, stdout: verb === "read" ? Array(430).fill("line").join("\n") : JSON.stringify(reply[verb]) };
  };
  const watcher = new CheckWatcher();
  await watcher.poll();
  await watcher.poll();
  assert.deepEqual(calls, ["ls", "get", "read", "rm"]);
  assert.equal(checkFor(repo).tail.split("\n").length, 400);
  assert.equal(checkFor(repo).result, "failed");
  assert.equal(checkFor(repo).endedAt, 100);
});

test("a lead queues its issue once, Stop waits for exit and then frees the checkout", async t => {
  const repo = checkout(t);
  const branch = "issue/1/test";
  const lead = { id: "t2", issue: "#1", status: "done", depth: 0 };
  app.panes = [{ terminal: lead.id, branch, cwd: repo.root }];
  setShared(CHECK_SETTINGS, { [JSON.stringify([null, repo.main])]: { command: "npm test", auto: true } });
  const tasks = [];
  onFinished({ spawn: f => tasks.push(f()) }, [{ ...lead, status: "working" }], [lead]);
  await Promise.all(tasks);
  assert.equal(checkFor(repo).result, "queued");
  const calls = [];
  let live = true;
  app.hc = ([verb, ...args]) => {
    calls.push(verb);
    if (verb === "run") assert.deepEqual(args.slice(-4), ["--", "sh", "-c", "npm test"]);
    if (verb === "kill") live = false;
    const term = { address: "t1", state: live ? "live" : "finished", name: checkFor(repo).name };
    return { code: 0, stdout: JSON.stringify(verb === "ls" ? { terminals: calls.includes("run") ? [term] : [] } : term) };
  };
  const watcher = new CheckWatcher();
  await watcher.poll();
  assert.equal(checkFor(repo).result, "running");
  requestCheck(repo, branch);
  stopCheck(checkFor(repo));
  await watcher.poll();
  await watcher.poll();
  assert.equal(checkFor(repo).result, "stopped");
  assert.deepEqual(calls, ["ls", "run", "ls", "kill", "ls", "read", "rm"]);
});

test("simulation fails, then passes after a change without calling hc", async t => {
  const repo = checkout(t);
  process.env.HERDR_APP_HOME = repo.home;
  setShared("command-chair.demo", 0);
  t.mock.timers.enable({ apis: ["Date"], now: 1e12 });
  const calls = [];
  app.hc = args => calls.push(args);
  const watcher = new CheckWatcher();
  for (const expected of ["failed", "passed"]) {
    requestCheck(repo, "issue/1/test");
    await watcher.poll();
    t.mock.timers.tick(3000);
    await watcher.poll();
    assert.equal(checkFor(repo).result, expected);
    if (expected === "failed") writeFileSync(join(repo.root, "file"), "changed");
  }
  await watcher.refresh([]);
  assert.ok(!checkFor(repo).old);
  writeFileSync(join(repo.root, "file"), "again");
  await watcher.refresh([]);
  assert.ok(checkFor(repo).old);
  assert.deepEqual(calls, []);
});

test("settings are shared across worktrees and the Git controls use the selected checkout", t => {
  const repo = checkout(t);
  const other = { ...repo, root: join(repo.root, "other") };
  const setup = new CheckSetup();
  const cx = { notify() {} };
  setup.show(repo);
  assert.equal(setup.auto, false);
  setup.input.type(" npm test ", cx);
  byId(setup.render({}), "checks-auto").press(cx);
  byId(setup.render({}), "checks-save").press(cx);
  setup.show(other);
  assert.equal(setup.input.value(), "npm test");
  assert.equal(setup.auto, true);
  const rows = () => checkRows({}, { repo: other, act: (_cx, _label, go) => go() }, { branch: "main" });
  byId(rows(), "checks-run").press(cx);
  assert.equal(checkFor(repo), undefined);
  assert.equal(checkFor(other).result, "queued");
  byId(rows(), "checks-stop").press(cx);
  assert.ok(byId(rows(), "checks-output"));
  app.props = { run: { ...checkFor(other), tail: "last line" } };
  const dialog = new ChecksRole();
  dialog.init();
  app.props = {};
  assert.match(textOf(dialog.render()), /last line/);
});

test("the failure goes only to the same agent on unchanged files, without force", async t => {
  const repo = checkout(t);
  const branch = "issue/1/test";
  const run = { ...repo, ...await snapshot(repo), name: "check-test", result: "failed", code: 1, tail: "oops", command: "npm test" };
  setShared(CHECK_SETTINGS, { [JSON.stringify([null, repo.main])]: { command: run.command } });
  setShared("command-chair.checks", [run]);
  app.agents = [{ address: "t3" }];
  app.panes = [{ terminal: "t3", cwd: repo.root, branch }];
  const calls = [];
  app.hc = args => { calls.push(args); return { code: 0 }; };
  const panel = { repo, act: (_cx, _label, go) => go() };
  const ask = byId(checkRows({}, panel, { branch }), "checks-ask");
  await ask.press({});
  assert.deepEqual(calls, [["send", "--", "t3", fixTask(run)]]);
  writeFileSync(join(repo.root, "changed"), "new");
  await assert.rejects(ask.press({}), /changed/);
  assert.equal(calls.length, 1);
});

test("a check still live at thirty minutes is stopped with a reason", async t => {
  const repo = checkout(t);
  let live = true;
  const job = { ...repo, name: "check-slow", demo: false, address: "t4", result: "running", startedAt: Date.now() - 1800000 };
  setShared("command-chair.checks", [job]);
  app.hc = ([verb]) => {
    if (verb === "kill") live = false;
    const terminal = { ...job, state: live ? "live" : "finished" };
    return { code: 0, stdout: JSON.stringify(verb === "ls" ? { terminals: [terminal] } : terminal) };
  };
  const watcher = new CheckWatcher();
  await watcher.poll();
  await watcher.poll();
  assert.equal(live, false);
  assert.equal(checkFor(repo).result, "stopped");
  assert.match(checkFor(repo).reason, /30 minutes/);
});
