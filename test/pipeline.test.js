// The pipeline carrying issues on real repositories, with the views that show it.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const at = (file) => new URL(file, import.meta.url).href;
const stubs = JSON.stringify({ herdr: at("./app-stub.js"), "gpui-kit": at("./gpui-stub.js"), "gpui-base": at("./gpui-stub.js") });
register(`data:text/javascript,const stubs = ${encodeURIComponent(stubs)}; export const resolve = (name, at, next) => stubs[name] ? { url: stubs[name], shortCircuit: true } : next(name, at);`);
const { app, setShared, shared } = await import("./app-stub.js");
const { byId, textOf } = await import("./gpui-stub.js");
const mod = "../mods/command-chair/";
const { CHECK_SETTINGS, checkFor, onFinished, snapshot } = await import(`${mod}checks.js`);
const { issueAgents, startAgent } = await import(`${mod}handoff.js`);
const { identify } = await import(`${mod}reviewers.js`);
const { pendingLaunch, runPending } = await import(`${mod}launcher.js`);
const { advance, followRuns } = await import(`${mod}pipeline.js`);
const { COMMIT_TASK, GONE_MS, SETTLE_MS } = await import(`${mod}pipelinemodel.js`);
const { RUNS, SETTINGS, DEMO_RUN, allRuns, pause, resume, stopRun, runFor } = await import(`${mod}pipelineruns.js`);
const { PipelineSetup, pipelineRows, carryNote } = await import(`${mod}pipelineview.js`);
const { findRepo } = await import(`${mod}repo.js`);
const { saveSetting } = await import(`${mod}reposettings.js`);
const { look, readNow, reviewFor, sendFindings, startReview } = await import(`${mod}review.js`);
const { github } = await import(`${mod}trackers/github.js`);

const run = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
const issue = (n) => ({ id: n, key: `#${n}`, title: `Issue ${n}`, url: `https://github.com/o/a/issues/${n}`, comments: [] });
const conf = { on: true, checks: true, review: true, reviewer: { id: "agent-codex", name: "Codex" }, rounds: 3, fix: "blockers" };

/** A repository with the pipeline set to `settings`, and no agents. */
async function setup(t, settings = conf) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "command-chair-")));
  const made = [dir];
  const saved = process.env.HERDR_APP_HOME;
  t.after(() => {
    made.forEach((folder) => rmSync(folder, { recursive: true, force: true }));
    process.env.HERDR_APP_HOME = saved;
    app.launch = null;
  });
  process.env.HERDR_APP_HOME = dir;
  writeFileSync(join(dir, "settings.json"), JSON.stringify({ worktrees: { directory: join(dir, "trees") } }));
  Object.assign(app, { agents: [], panes: [], spaces: [], focused: null, active: true, layout: {}, ran: [], sent: [], started: [], notices: [], sendFails: null });
  for (const key of [RUNS, SETTINGS, DEMO_RUN, "command-chair.demo", "command-chair.started", "command-chair.checks", "command-chair.reviews", "command-chair.reviewers", "command-chair.log", CHECK_SETTINGS]) setShared(key, null);
  app.launch = {
    knownAgents: async () => [{ key: "codex", name: "Codex", installed: true, run: ["codex"] }],
    hc: async (args) => {
      if (args[0] === "templates") return { code: 0, stdout: '{"templates":[]}', stderr: "" };
      if (app.sendFails) return { code: 1, stdout: "", stderr: app.sendFails };
      app.sent.push(args.slice(args.indexOf("--") + 1));
      return { code: 0, stdout: "", stderr: "" };
    },
  };
  run(dir, "init", "-q", "-b", "main", "a");
  const root = join(dir, "a");
  for (const [key, value] of [["user.name", "t"], ["user.email", "t@example.com"], ["commit.gpgsign", "false"]]) run(root, "config", key, value);
  writeFileSync(join(root, "a.txt"), "one\n");
  run(root, "add", ".");
  run(root, "commit", "-qm", "first");
  const repo = await findRepo({ tries: [root], on: null });
  saveSetting(CHECK_SETTINGS, repo, { command: "npm test", auto: false });
  saveSetting(SETTINGS, repo, settings);
  return { dir, root, repo, made };
}

/** Starts an agent on issue `n` as Issues does, and has it show up working. */
async function start(found, n = 5) {
  await startAgent({ tracker: github, config: { repo: "o/a" } }, found.repo, issue(n));
  const carried = allRuns().find((r) => r.issue === `#${n}`);
  if (!carried) return null;
  const address = `t${n}`;
  app.panes.push({ terminal: address, branch: carried.branch, cwd: carried.root });
  app.agents.push({ address, tab: `tab${n}`, tab_name: carried.tab, status: "working", since: Date.now() });
  const work = {
    id: carried.id,
    root: carried.root,
    get run() { return allRuns().find((r) => r.id === carried.id); },
    agent: () => app.agents.find((a) => a.address === address),
    become(status, ago = SETTLE_MS + 1) { Object.assign(this.agent(), { status, since: Date.now() - ago }); },
    commit(file, text = `${file}\n`) {
      writeFileSync(join(carried.root, file), text);
      run(carried.root, "add", ".");
      run(carried.root, "commit", "-qm", file);
    },
    /** As many looks as it takes to have nothing more to do. */
    async look(more) {
      for (let i = 0; i < 6; i++) {
        const before = JSON.stringify([allRuns(), app.sent, app.started.length]);
        await advance(carried.id, more);
        if (pendingLaunch()) return;
        if (before === JSON.stringify([allRuns(), app.sent, app.started.length])) return;
      }
    },
  };
  await work.look();
  return work;
}

/** Has the check that was asked for run and end with `result`. `during` happens while it runs. */
async function checked(work, result, during) {
  const job = checkFor(work.run.repo);
  assert.equal(job.result, "queued");
  const stamp = async () => {
    const { tip, dirty } = await snapshot(work.run.repo);
    return { tip, dirty };
  };
  const before = await stamp();
  during?.();
  setShared("command-chair.checks", [{ ...job, ...await stamp(), before, result, code: result === "passed" ? 0 : 1, tail: "broke", endedAt: Date.now() + 1 }]);
}

/** Runs the reviewer's launch as the map does, and has it write `findings`. */
async function reviewed(work, findings) {
  const waiting = [];
  runPending({ spawn: (go) => waiting.push(go()) });
  await Promise.all(waiting);
  const review = reviewFor(work.run.repo);
  const path = join(review.folder, "findings.json");
  writeFileSync(`${path}.tmp`, JSON.stringify({ tip: review.tip, summary: "Done.", findings }));
  renameSync(`${path}.tmp`, path);
  await look(review);
  assert.ok(!existsSync(review.folder));
}

const blocker = { path: "b.txt", line: 1, severity: "blocker", title: "Wrong", detail: "Say three." };

test("an issue goes from its agent through checks, review and a fix to ready, told once", async (t) => {
  const found = await setup(t);
  const work = await start(found);
  assert.equal(work.run.agent, "t5");
  work.commit("b.txt");
  work.become("done");
  await work.look();
  await checked(work, "failed");
  await work.look();
  assert.deepEqual([work.run.step, work.run.round], ["fix", 1]);
  assert.match(app.sent.at(-1)[1], /Fix the failure from npm test/);
  assert.equal(app.sent.at(-1)[0], "t5");

  // It fixes it and leaves it uncommitted.
  work.become("working", 0);
  await work.look();
  writeFileSync(join(work.root, "b.txt"), "fixed\n");
  work.become("done");
  await work.look();
  assert.equal(app.sent.at(-1)[1], COMMIT_TASK);
  work.become("working", 0);
  await work.look();
  work.commit("b.txt", "fixed\n");
  work.become("done");
  await work.look();
  await checked(work, "passed");
  await work.look();
  assert.equal(app.started.length, 1, "the launch waits for the map");
  await reviewed(work, [blocker, { ...blocker, severity: "nit" }]);
  app.agents.push({ address: "t9", tab: "tab9", tab_name: reviewFor(work.run.repo).tab, status: "done", since: 0 });
  app.panes.push({ terminal: "t9", branch: work.run.branch, cwd: work.root });
  await work.look();
  assert.deepEqual([work.run.step, work.run.round], ["fix", 2]);
  assert.match(app.sent.at(-1)[1], /reviewed commit[^]*Wrong/);
  assert.equal(app.sent.at(-1)[0], "t5");

  work.become("working", 0);
  await work.look();
  work.commit("c.txt");
  work.become("done");
  await work.look();
  await checked(work, "passed");
  await work.look();
  await reviewed(work, []);
  app.active = false;
  await work.look();
  assert.deepEqual([work.run.state, work.run.step], ["ready", "ready"]);
  await work.look();
  assert.equal(app.notices.length, 1);
  assert.equal(shared("command-chair.log").filter((e) => e.kind === "ready").length, 1);
  const drawn = pipelineRows({}, { root: work.root });
  assert.match(textOf(drawn), /Ready to review.*Checks passed, reviewed/);
  // The builder was started once, and nothing but the two reviewers after it.
  assert.deepEqual(app.started.map(([, a]) => a.name.split(":")[0]), ["#5 Issue 5", "review", "review"]);
});

test("only a branch made now is carried, and only while it's turned on", async (t) => {
  const found = await setup(t);
  run(found.root, "branch", "issue/6/issue-6");
  assert.equal(await start(found, 6), null);
  saveSetting(SETTINGS, found.repo, { ...conf, on: false });
  assert.equal(await start(found, 7), null);
  assert.deepEqual(carryNote({}, found.repo), []);
  saveSetting(SETTINGS, found.repo, conf);
  assert.match(textOf(carryNote({}, found.repo)), /checks, then review, up to 3 rounds/);
});

test("nothing is typed at an agent that waits for an answer, and it goes on once answered", async (t) => {
  const found = await setup(t, { ...conf, review: false });
  const work = await start(found);
  work.commit("b.txt");
  work.become("done");
  await work.look();
  await checked(work, "failed");
  work.become("blocked");
  app.active = false;
  await work.look();
  assert.match(work.run.why, /your answer/);
  assert.equal(work.run.state, "going");
  assert.deepEqual([app.sent, app.notices.length], [[], 1]);
  work.become("done");
  await work.look();
  assert.equal(app.sent.length, 1);
});

test("a send that hc refuses is tried again, never forced, then given up", async (t) => {
  const found = await setup(t, { ...conf, review: false });
  const work = await start(found);
  work.commit("b.txt");
  work.become("done");
  await work.look();
  await checked(work, "failed");
  app.sendFails = "error: it's asking something";
  app.ran = [];
  for (let i = 0; i < 3; i++) {
    assert.equal(work.run.state, "going");
    await advance(work.id);
  }
  assert.deepEqual([work.run.state, work.run.round], ["stopped", 0]);
  assert.match(work.run.why, /asking/);
});

test("what is no longer as it was seen is never sent", async (t) => {
  const found = await setup(t, { ...conf, review: false });
  const work = await start(found);
  work.commit("b.txt");
  work.become("done");
  await work.look();
  await checked(work, "failed");
  // The file changes after the run was looked at, while it asks who gets the message.
  app.before = (line) => {
    if (line.includes("--show-toplevel")) writeFileSync(join(work.root, "late.txt"), "late\n");
  };
  t.after(() => { app.before = null; });
  await advance(work.id);
  assert.deepEqual([app.sent, work.run.round], [[], 0]);
});

test("another branch, another agent or an exit stops it and says why", async (t) => {
  const found = await setup(t);
  const odd = [
    [5, /branch changed/, (w) => run(w.root, "switch", "-qc", "other")],
    [6, /More than one/, (w) => {
      app.agents.push({ address: "x", tab_name: "mine", status: "idle" });
      app.panes.push({ terminal: "x", branch: w.run.branch, cwd: w.root });
    }],
    [7, /exited/, (w) => { app.agents = app.agents.filter((a) => a !== w.agent()); }],
  ];
  for (const [n, why, change] of odd) {
    const work = await start(found, n);
    work.become("done");
    change(work);
    await advance(work.id);
    await advance(work.id, { now: Date.now() + GONE_MS });
    assert.equal(work.run.state, "stopped", `#${n}`);
    assert.match(work.run.why, why);
  }
  assert.equal(app.sent.length, 0);
});

test("pausing and stopping are obeyed, and no more run than the limit", async (t) => {
  const found = await setup(t);
  setShared("command-chair.agent-limit", 1);
  t.after(() => setShared("command-chair.agent-limit", null));
  const first = await start(found, 5);
  const second = await start(found, 6);
  first.commit("b.txt");
  first.become("done");
  pause(first.run);
  await first.look();
  assert.equal(checkFor(first.run.repo), undefined);
  resume(first.run);
  const jobs = [];
  followRuns({ spawn: (go) => jobs.push(go()) });
  await Promise.all(jobs);
  assert.match(second.run.why, /turn/);
  await first.look();
  assert.ok(checkFor(first.run.repo));
  stopRun(first.run);
  assert.match(first.run.why, /You stopped it/);
  const buttons = pipelineRows({}, { root: second.root });
  byId(buttons, "pipeline-stop").press({ notify() {} });
  assert.equal(second.run.state, "stopped");
});

test("in the simulation it goes by itself, and reaches nothing", async (t) => {
  const found = await setup(t);
  const work = await start(found);
  setShared("command-chair.demo", 0);
  app.ran = [];
  followRuns({ spawn: () => assert.fail("Nothing to look at.") });
  await advance(work.id);
  const demo = () => runFor({ key: "#128" });
  assert.equal(demo().step, "build");
  setShared("command-chair.demo", 8);
  pause(demo());
  setShared("command-chair.demo", 30);
  assert.deepEqual([demo().step, demo().state], ["review", "paused"]);
  resume(demo());
  assert.deepEqual([demo().step, demo().state], ["review", "going"]);
  setShared("command-chair.demo", 37);
  assert.equal(demo().state, "ready");
  assert.deepEqual([app.ran, app.sent, app.started.length], [[], [], 1]);
});

test("the settings are saved for the repository once they make sense", async (t) => {
  const { repo } = await setup(t, null);
  const tasks = [];
  const cx = { notify() {}, spawn: (go) => tasks.push(go(cx)) };
  const view = new PipelineSetup();
  view.show(repo);
  const press = (id) => byId(view.render({}), id).press(cx);
  press("pipeline-on");
  press("pipeline-review");
  press("pipeline-save");
  assert.match(textOf(view.render({})), /Pick who reviews/);
  view.tick(cx);
  await Promise.all(tasks);
  press("pipeline-reviewer-agent-codex");
  press("pipeline-rounds-less");
  press("pipeline-fix-should-fix");
  press("pipeline-save");
  assert.match(textOf(view.render({})), /Saved\./);
  const saved = Object.values(shared(SETTINGS))[0];
  assert.deepEqual([saved.on, saved.review, saved.reviewer.name, saved.rounds, saved.fix], [true, true, "Codex", 2, "should-fix"]);
});

test("the board's card says the step, and its buttons don't open the card", async (t) => {
  const found = await setup(t);
  const work = await start(found);
  const { cardRun } = await import(`${mod}pipelineview.js`);
  const drawn = () => cardRun({}, { id: "c", key: "#5", tree: { path: work.root } });
  assert.match(textOf(drawn()), /Building.*Pause.*Stop/);
  let stopped = 0;
  byId(drawn(), "board-pipeline-pause-c").press({ notify() {}, stop_propagation: () => { stopped += 1; } });
  assert.deepEqual([work.run.state, stopped], ["paused", 1]);
  assert.match(textOf(drawn()), /Paused: building.*Resume/);
});

/** A run that has committed and whose checks are asked for. */
async function atChecks(t, settings = { ...conf, review: false }, n = 5) {
  const found = await setup(t, settings);
  const work = await start(found, n);
  work.commit("b.txt");
  work.become("done");
  await work.look();
  return { found, work };
}

/** One whose reviewer has been asked for and not yet launched. */
async function atReview(t, settings = { ...conf, checks: false }) {
  const found = await setup(t, settings);
  const work = await start(found);
  work.commit("b.txt");
  work.become("done");
  await work.look();
  assert.ok(pendingLaunch());
  return { found, work };
}

const launch = async () => {
  const waiting = [];
  runPending({ spawn: (go) => waiting.push(go()) });
  await Promise.all(waiting);
};
/** Does `what` once, as the command matching `when` is about to run. */
function during(t, when, what) {
  let done = false;
  app.before = (line) => {
    if (done || !when(line)) return;
    done = true;
    what();
  };
  t.after(() => { app.before = null; });
}

test("A: a result for files that moved while it ran is checked again, three times at most", async (t) => {
  const { work } = await atChecks(t);
  for (let i = 0; i < 3; i++) {
    await checked(work, "passed", () => work.commit(`during-${i}.txt`));
    await work.look();
    assert.deepEqual([work.run.state, work.run.step, work.run.round], ["going", "check", 0], `time ${i}`);
  }
  await checked(work, "passed", () => work.commit("again.txt"));
  await work.look();
  assert.equal(work.run.state, "stopped");
  assert.match(work.run.why, /keep changing/);
});

test("B: Stop pressed at the last moment sends nothing", async (t) => {
  const { work } = await atChecks(t);
  await checked(work, "failed");
  let asked = false;
  // The last thing run before typing is the look at which branch is out.
  app.before = (line) => {
    if (line.includes("--show-toplevel")) asked = true;
    else if (asked && line.includes("branch --show-current")) stopRun(work.run);
  };
  t.after(() => { app.before = null; });
  await advance(work.id);
  assert.deepEqual([work.run.state, app.sent], ["stopped", []]);
});

test("B: a send held by the person's draft is given up on quickly and tried later", async (t) => {
  const { work } = await atChecks(t);
  await checked(work, "failed");
  const usual = app.launch.hc;
  const tried = [];
  app.launch.hc = async (args) => {
    tried.push(args.slice(0, 4));
    throw new Error("timed out");
  };
  for (let i = 0; i < 5; i++) await advance(work.id, { now: Date.now() + i * 61000 });
  assert.deepEqual(tried[0], ["send", "--if", "idle", "--"]);
  assert.equal(tried.length, 5);
  assert.deepEqual([work.run.state, work.run.round], ["going", 0]);
  // Not at once again: what is waiting there gets its minute.
  await advance(work.id, { now: Date.now() + 4 * 61000 + 3000 });
  assert.equal(tried.length, 5);
  app.launch.hc = usual;
  await advance(work.id, { now: Date.now() + 6 * 61000 });
  assert.deepEqual([work.run.round, app.sent.length], [1, 1]);
});

test("B: no check is queued for a run that was stopped while it was looked at", async (t) => {
  const found = await setup(t, { ...conf, review: false });
  const work = await start(found);
  work.commit("b.txt");
  work.become("done");
  for (let i = 0; i < 6 && work.run.step !== "check"; i++) await advance(work.id);
  during(t, (line) => line.startsWith("bash"), () => work.become("working", 0));
  await advance(work.id);
  assert.equal(checkFor(work.run.repo), undefined);
});

test("B: Stop or Pause while a reviewer is being readied, or before it opens, starts none", async (t) => {
  const found = await setup(t, { ...conf, checks: false });
  for (const [n, when] of [[5, "readied"], [6, "queued"]]) {
    const work = await start(found, n);
    work.commit("b.txt");
    work.become("done");
    if (when === "readied") during(t, (line) => line.includes("mktemp"), () => stopRun(work.run));
    await work.look();
    if (when === "queued") pause(work.run);
    await launch();
    assert.equal(app.started.filter(([, a]) => a.name.startsWith("review")).length, 0, when);
    assert.equal(reviewFor(work.run.repo), null, when);
    if (when === "queued") {
      resume(work.run);
      await work.look();
      assert.ok(pendingLaunch(), "it asks again");
      await launch();
    }
    app.started = app.started.filter(([, a]) => !a.name.startsWith("review"));
  }
});

test("C: a finding that comes up again isn't sent again", async (t) => {
  const { work } = await atReview(t);
  await reviewed(work, [blocker]);
  await work.look();
  assert.equal(app.sent.length, 1);
  work.become("working", 0);
  await work.look();
  work.become("done");
  await work.look();
  await reviewed(work, [{ ...blocker, detail: "Still." }]);
  await work.look();
  assert.deepEqual([work.run.state, app.sent.length], ["stopped", 1]);
  assert.match(work.run.why, /disagree.*b\.txt: Wrong/);
});

test("D: the person's own review is neither replaced nor taken for the run's", async (t) => {
  const found = await setup(t, { ...conf, checks: false });
  const work = await start(found);
  work.commit("b.txt");
  const choice = { id: "agent-codex", name: "Codex", argv: ["codex"] };
  await startReview({ repo: work.run.repo, branch: work.run.branch, choice, what: "branch", look: "" });
  await launch();
  const theirs = reviewFor(work.run.repo).id;
  work.become("done");
  await work.look();
  assert.match(work.run.why, /review you asked for/);
  await reviewed(work, [blocker]);
  await work.look();
  assert.deepEqual([work.run.state, reviewFor(work.run.repo).id, app.sent.length], ["stopped", theirs, 0]);
});

test("E: a reviewer slow to start is given three minutes, and it's said", async (t) => {
  const { work } = await atReview(t);
  await launch();
  const quiet = () => setShared("command-chair.reviews", [{ ...reviewFor(work.run.repo), quiet: true }]);
  quiet();
  await work.look();
  assert.equal(work.run.state, "going");
  assert.match(work.run.why, /reviewer/);
  await advance(work.id, { now: Date.now() + 3 * 60000 });
  assert.equal(work.run.state, "stopped");
});

test("F: ready is gone once the branch or the files move", async (t) => {
  for (const [n, change] of [[5, (w) => w.commit("mine.txt")], [6, (w) => writeFileSync(join(w.root, "edit.txt"), "x\n")]]) {
    const { work } = await atChecks(t, { ...conf, review: false }, n);
    await checked(work, "passed");
    await work.look();
    assert.equal(work.run.state, "ready");
    await advance(work.id);
    assert.equal(work.run.state, "ready");
    change(work);
    await advance(work.id, { now: Date.now() + 60000 });
    assert.equal(work.run, undefined);
  }
});

test("G: a working agent costs no fingerprint, and its edits no redraw", async (t) => {
  const found = await setup(t);
  const work = await start(found);
  app.ran = [];
  app.saved = [];
  for (let i = 0; i < 3; i++) {
    writeFileSync(join(work.root, "b.txt"), `${i}\n`);
    await advance(work.id);
  }
  work.become("blocked");
  await work.look();
  assert.deepEqual(app.ran.filter((line) => line.startsWith("bash")), []);
  assert.equal(app.saved.filter((key) => key === RUNS).length, 1, "only to say that it waits");
});

test("G: an agent still editing after an hour isn't given up on, one that changes nothing is", async (t) => {
  const found = await setup(t);
  const work = await start(found);
  writeFileSync(join(work.root, "b.txt"), "still at it\n");
  await advance(work.id, { now: Date.now() + 61 * 60000 });
  assert.equal(work.run.state, "going");
  await advance(work.id, { now: Date.now() + 122 * 60000 });
  assert.match(work.run.why, /60 minutes/);
});

test("1: with a review, uncommitted work is never ready, wherever it came from", async (t) => {
  const { work } = await atReview(t);
  await reviewed(work, []);
  // Come up after the review, as a test report or an edit would.
  writeFileSync(join(work.root, "late.txt"), "late\n");
  await work.look();
  assert.deepEqual([work.run.state, app.sent.map(([, text]) => text)], ["going", [COMMIT_TASK]]);
  work.become("working", 0);
  await work.look();
  work.become("done");
  await work.look();
  assert.equal(work.run.state, "stopped");
  assert.match(work.run.why, /still uncommitted/);
});

test("1: uncommitted work before the reviewer is started is asked for first", async (t) => {
  const { work } = await atChecks(t, conf);
  await checked(work, "passed");
  writeFileSync(join(work.root, "late.txt"), "late\n");
  await work.look();
  await checked(work, "passed");
  await work.look();
  assert.deepEqual([app.sent.map(([, text]) => text), pendingLaunch()], [[COMMIT_TASK], null]);
});

test("2: a commit made while the files are looked at decides nothing", async (t) => {
  const { work } = await atChecks(t);
  await checked(work, "passed");
  during(t, (line) => line.includes("status --porcelain=v2"), () => work.commit("meanwhile.txt"));
  await advance(work.id);
  assert.deepEqual([work.run.state, work.run.step], ["going", "check"]);
});

test("3: findings the person sent by hand aren't sent again", async (t) => {
  const { work } = await atReview(t);
  await reviewed(work, [blocker]);
  const theirs = reviewFor(work.run.repo);
  await sendFindings(work.run.repo, theirs, theirs.findings, await readNow(work.run.repo, theirs), "t5");
  assert.equal(app.sent.length, 1);
  await work.look();
  assert.equal(app.sent.length, 1, "not before the agent has got to them either");
  work.become("working", 0);
  await work.look();
  work.become("done");
  await work.look();
  await reviewed(work, [blocker]);
  await work.look();
  assert.equal(app.sent.length, 1);
  assert.match(work.run.why, /disagree.*Wrong/);
});

test("4: an hour waiting for the person's answer isn't an hour without progress", async (t) => {
  const found = await setup(t);
  const work = await start(found);
  work.become("blocked");
  await work.look();
  const later = Date.now() + 2 * 3600000;
  work.become("working", -2 * 3600000);
  await advance(work.id, { now: later });
  await advance(work.id, { now: later + 3000 });
  assert.deepEqual([work.run.state, work.run.why], ["going", ""]);
});

test("5: a run that was stopped keeps its reason", async (t) => {
  const found = await setup(t, { ...conf, checks: false });
  const work = await start(found);
  work.commit("b.txt");
  work.become("done");
  // Stopped while it asks what can review, which then turns out to be nothing.
  app.launch.knownAgents = async () => {
    stopRun(work.run);
    return [];
  };
  await work.look();
  assert.equal(work.run.why, "You stopped it.");
});

test("the Git panel's line has the checks line's dot", async (t) => {
  const found = await setup(t);
  const work = await start(found);
  const [row] = pipelineRows({ accent: "#abc" }, { root: work.root });
  const head = row.kids[0];
  assert.equal(head.kids.length, 4, "a dot, the label, Pause and Stop");
  assert.deepEqual(textOf(head.kids[0]), "");
});

/** The reviewer's own agent, seen working in the run's checkout. */
function reviewerSeen(work, status) {
  const { tab } = reviewFor(work.run.repo);
  const agent = { address: "t90", tab: "tab90", tab_name: tab, status, since: Date.now() };
  app.panes.push({ terminal: "t90", branch: work.run.branch, cwd: work.root });
  app.agents.push(agent);
  identify();
  return agent;
}

test("a reviewer that finishes starts no checks, and isn't the issue's agent", async (t) => {
  const { work } = await atReview(t);
  await launch();
  const reviewer = reviewerSeen(work, "done");
  saveSetting(CHECK_SETTINGS, work.run.repo, { command: "npm test", auto: true });
  const body = { id: reviewer.address, issue: "#5", depth: 0, status: "done" };
  const tasks = [];
  onFinished({ spawn: (go) => tasks.push(go()) }, [{ ...body, status: "working" }], [body]);
  await Promise.all(tasks);
  assert.equal(checkFor(work.run.repo), undefined);

  app.agents = [reviewer]; // The builder has exited.
  const tree = { key: "#5", path: work.root, branch: work.run.branch };
  assert.deepEqual(issueAgents(work.run.repo, [tree]), []);
});

test("the simulation beginning while a reviewer is queued doesn't stop the run", async (t) => {
  const { work } = await atReview(t);
  setShared("command-chair.demo", 0);
  await launch();
  await new Promise(setImmediate);
  setShared("command-chair.demo", null);
  assert.equal(work.run.state, "going");
  assert.equal(work.run.reviewId, null);
});

test("an hour in which the computer slept isn't an hour without progress", async (t) => {
  const { work } = await atReview(t);
  await launch();
  reviewerSeen(work, "working");
  const cx = { spawn: (go) => go() };
  const began = Date.now();
  t.mock.timers.enable({ apis: ["Date"], now: began });
  followRuns(cx);
  for (let i = 0; i < 50; i++) await new Promise(setImmediate);
  t.mock.timers.setTime(began + 70 * 60000);
  followRuns(cx);
  for (let i = 0; i < 50; i++) await new Promise(setImmediate);
  assert.equal(work.run.state, "going", work.run.why);
});

test("a run that waits for an answer costs nothing, nor a ready one in the background", async (t) => {
  const { work } = await atReview(t);
  work.become("blocked", 0);
  await advance(work.id);
  app.ran = [];
  await advance(work.id, { now: Date.now() + 90 * 60000 });
  assert.deepEqual(app.ran, []);
});
