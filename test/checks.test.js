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
const { snapshot, agentCheck, CheckWatcher, checkFor, requestCheck, stopCheck, CHECK_SETTINGS, onFinished } = await import("../mods/command-chair/checks.js");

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
    if (verb === "run") assert.deepEqual(args.slice(-6), ["--", "sh", "-c", 'exec "${SHELL:-/bin/sh}" -ilc "$1"', "check", "npm test"]);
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

test("with no command, Git offers to set up checks until that's dismissed for the repository", t => {
  const repo = checkout(t);
  const other = { ...checkout(t) };
  const opened = [];
  app.launch = { openOverlay: (spec) => opened.push(spec) };
  t.after(() => { app.launch = null; });
  const rows = (of) => checkRows({}, { repo: of }, { branch: "main" });
  byId(rows(repo), "checks-set-up").press({ notify() {} });
  assert.deepEqual([opened[0].props.section, opened[0].props.repo.root], ["checks", repo.root]);
  byId(rows(repo), "checks-set-up-dismiss").press({ notify() {} });
  assert.deepEqual(rows(repo), []);
  assert.ok(byId(rows(other), "checks-set-up"));
  assert.deepEqual(rows({ ...other, on: "elsewhere" }), []);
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
  const panel = { repo, send: (_cx, _label, _to, go) => go() };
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

function runner(t) {
  const repo = checkout(t);
  const branch = "issue/1/test";
  setShared(CHECK_SETTINGS, { [JSON.stringify([null, repo.main])]: { command: "npm test", auto: true } });
  const watcher = new CheckWatcher();
  const calls = [];
  const terminal = { address: "t7", cwd: repo.root, state: "live", created_ms: Date.now() };
  app.hc = ([verb, ...args]) => {
    calls.push(verb);
    if (verb === "run") {
      terminal.name = checkFor(repo).name;
      terminal.argv = args.slice(args.indexOf("--") + 1);
      if (terminal.lost) throw new Error("Lost reply");
    }
    const terminals = terminal.name ? [terminal] : [];
    return { code: 0, stdout: JSON.stringify(verb === "ls" ? { terminals } : terminal) };
  };
  return { repo, branch, watcher, terminal, calls };
}

test("a lost launch reply still leaves one live check that can be stopped", async t => {
  const { repo, branch, watcher, terminal, calls } = runner(t);
  terminal.lost = true;
  requestCheck(repo, branch);
  await watcher.poll();
  await watcher.poll();
  assert.equal(checkFor(repo).result, "running");
  requestCheck(repo, branch);
  stopCheck(checkFor(repo));
  await watcher.poll();
  assert.equal(calls.filter(c => c === "run").length, 1);
  assert.ok(calls.includes("kill"));
});

test("a live terminal supersedes a failed launch record after restart", async t => {
  const { repo, watcher, terminal } = runner(t);
  Object.assign(terminal, { name: "check-live", argv: ["sh", "-c", "npm test"] });
  setShared("command-chair.checks", [{ ...repo, demo: false, name: terminal.name, result: "failed", endedAt: 5 }]);
  await watcher.poll();
  assert.equal(checkFor(repo).result, "running");
  assert.ok(!checkFor(repo).endedAt);
});

for (const changed of [true, false]) test("repeat an automatic check only for new work, changed=" + changed, async t => {
  const { repo, branch, watcher, terminal, calls } = runner(t);
  requestCheck(repo, branch, true);
  await watcher.poll();
  if (changed) writeFileSync(join(repo.root, "work"), "later");
  requestCheck(repo, branch, true);
  requestCheck(repo, branch, true);
  Object.assign(terminal, { state: "finished", exit_code: 0 });
  await watcher.poll();
  assert.equal(calls.filter(c => c === "run").length, changed ? 2 : 1);
});

test("a nested worktree on another branch never inherits its parent's mark", t => {
  const { repo } = runner(t);
  setShared("command-chair.checks", [{ ...repo, branch: "main", result: "passed" }]);
  app.panes = [{ terminal: "t9", branch: "issue/2/test", cwd: join(repo.root, ".claude/worktrees/x") }];
  assert.equal(agentCheck({ id: "t9", hasPane: true }), undefined);
});

test("a report written by the check belongs to the result, later edits age it", async t => {
  const { repo, branch, watcher, terminal } = runner(t);
  requestCheck(repo, branch);
  await watcher.poll();
  writeFileSync(join(repo.root, "report.xml"), "check");
  Object.assign(terminal, { state: "finished", exit_code: 1 });
  await watcher.poll();
  assert.ok(!old(checkFor(repo), await snapshot(repo)));
  writeFileSync(join(repo.root, "report.xml"), "later");
  assert.ok(old(checkFor(repo), await snapshot(repo)));
});

test("only active windows refresh, four visible checkouts per turn", async t => {
  const { repo, branch, watcher } = runner(t);
  const records = Array.from({ length: 6 }, (_, i) => ({ ...repo, name: "check-" + i, root: join(repo.root, String(i)),
    branch, tip: "abc", demo: false, result: "passed" }));
  setShared("command-chair.checks", records);
  app.panes = records.slice(0, 5).map((r, i) => ({ pane: "p" + i, cwd: r.root, branch, terminal: "t" + i }));
  const fleet = app.panes.map(p => ({ id: p.terminal, hasPane: true }));
  app.active = false;
  t.after(() => { app.active = true; });
  app.ran = [];
  await watcher.refresh(fleet);
  assert.equal(app.ran.length, 0);
  app.active = true;
  await watcher.refresh(fleet);
  assert.equal(app.ran.length, 4);
  await watcher.refresh(fleet);
  assert.ok(checkFor(records[4]).old);
  assert.ok(!checkFor(records[5]).old);
});

test("checks queued by the previous app session are stopped on startup", async t => {
  const { repo, branch, watcher, calls } = runner(t);
  setShared("command-chair.checks", [{ ...repo, branch, demo: false, command: "npm test", name: "check-old", result: "queued" }]);
  await watcher.poll();
  assert.equal(checkFor(repo).result, "stopped");
  assert.ok(!calls.includes("run"));
});

test("Run is disabled while Git is busy", t => {
  const { repo, branch } = runner(t);
  const rows = checkRows({}, { repo, busy: "Pushing" }, { branch });
  assert.ok(!("press" in byId(rows, "checks-run")));
});

test("the time the computer slept isn't counted against a check", async t => {
  const repo = checkout(t);
  const began = Date.now();
  const job = { ...repo, name: "check-long", demo: false, address: "t5", result: "running", startedAt: began - 60000 };
  setShared("command-chair.checks", [job]);
  const asked = [];
  app.hc = ([verb]) => {
    asked.push(verb);
    const terminal = { ...job, state: "live" };
    return { code: 0, stdout: JSON.stringify(verb === "ls" ? { terminals: [terminal] } : terminal) };
  };
  t.mock.timers.enable({ apis: ["Date"], now: began });
  const watcher = new CheckWatcher();
  await watcher.poll();
  t.mock.timers.setTime(began + 70 * 60000);
  await watcher.poll();
  assert.ok(!asked.includes("kill"));
  assert.equal(checkFor(repo).result, "running");
});
