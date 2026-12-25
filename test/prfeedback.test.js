import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const at = (file) => new URL(file, import.meta.url).href;
const stubs = JSON.stringify({ herdr: at("./app-stub.js"), "gpui-kit": at("./gpui-stub.js"), "gpui-base": at("./gpui-stub.js") });
register(`data:text/javascript,const stubs = ${encodeURIComponent(stubs)}; export const resolve = (name, at, next) => stubs[name] ? { url: stubs[name], shortCircuit: true } : next(name, at);`);
const { runOutbox } = await import("../mods/command-chair/outbox.js");
const { app } = await import("./app-stub.js");
const { byId, textOf } = await import("./gpui-stub.js");
const { PanelFrame } = await import("../mods/command-chair/panelframe.js");
const { RepoPanel } = await import("../mods/command-chair/panel.js");
const { PrFeedback } = await import("../mods/command-chair/prfeedback.js");
const { github } = await import("../mods/command-chair/forges/github.js");

function context() {
  const tasks = [];
  const cx = {
    notify() {},
    spawn(work) { tasks.push(work(cx)); },
    async settle() {
      runOutbox(cx);
      while (tasks.length) await Promise.all(tasks.splice(0));
    },
  };
  return cx;
}

const pr = { number: 5, state: "OPEN", updatedAt: "a", headRefOid: "h", statusCheckRollup: [] };
const found = {
  comments: [{ id: "1", author: "rev", path: "a.js", line: 2, text: "Why?\nMore", url: "https://a.b/1", resolved: false, read: "gh one" }],
  checks: [{ id: "8", name: "build", url: null, read: "gh log" }],
};

/** A card on a real repository, on the branch `work`, with an agent on it. `now` is what the forge says when asked again. */
async function card(t, now = pr, { data = found, shown = pr, asked = () => {} } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "command-chair-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
  git("init", "-q", "-b", "work");
  Object.assign(app, { agents: [{ address: "t1" }], panes: [{ terminal: "t1", cwd: root, branch: "work" }], focused: null, sent: [], started: [], ran: [], notices: [], before: null });
  const reads = t.mock.method(github, "feedback", async () => data);
  t.mock.method(github, "branchPr", async () => (asked(), now));
  const panel = new class extends RepoPanel { tick() {} }();
  panel.init();
  panel.show({ root, main: root, on: null, name: "r", remote: { host: "github.com", path: "o/r" } });
  const feedback = new PrFeedback(panel, () => {});
  const cx = context();
  feedback.read(cx, panel.repo, shown);
  await cx.settle();
  const draw = () => feedback.render({}, panel.repo, { branch: "work" }, shown);
  const press = async (id) => {
    byId(draw(), id).press(cx);
    await cx.settle();
  };
  return { panel, feedback, cx, git, reads, draw, press };
}

test("it's folded to one line, and read once until the pull request changes", async (t) => {
  const { feedback, cx, panel, reads, draw, press } = await card(t);
  assert.match(textOf(draw()), /1 comment, 1 failed check/);
  assert.doesNotMatch(textOf(draw()), /a\.js/);
  await press("git-pr-feedback");
  assert.match(textOf(draw()), /rev.*a\.js:2.*build/);
  feedback.read(cx, panel.repo, pr);
  assert.equal(reads.mock.callCount(), 1);
  feedback.read(cx, panel.repo, { ...pr, updatedAt: "b" });
  await cx.settle();
  assert.equal(reads.mock.callCount(), 2);
});

test("ticked ones go to the branch's agent, which is told where to read them", async (t) => {
  const { draw, press, panel } = await card(t);
  await press("git-pr-feedback");
  assert.equal(byId(draw(), "git-pr-send"), undefined);
  await press("git-pr-tick-comment-0");
  await press("git-pr-tick-failed-0");
  assert.match(textOf(draw()), /Send 2 to its agent/);
  await press("git-pr-send");
  assert.equal(panel.error, null);
  const [to, task] = app.sent[0];
  assert.equal(to, "t1");
  assert.match(task, /#5.*gh one.*gh log/);
  assert.doesNotMatch(task, /Why/);
  assert.equal(byId(draw(), "git-pr-send"), undefined, "unticked once sent");
});

test("nothing is sent once another branch is checked out", async (t) => {
  const { git, press, panel } = await card(t);
  await press("git-pr-feedback");
  await press("git-pr-tick-comment-0");
  git("symbolic-ref", "HEAD", "refs/heads/other");
  await press("git-pr-send");
  assert.match(panel.error, /other is checked out now, not work\. Nothing was sent\./);
  assert.deepEqual(app.sent, []);
});

test("nothing is sent once the pull request has moved on", async (t) => {
  for (const now of [null, { ...pr, headRefOid: "new" }, { ...pr, state: "MERGED" }, { ...pr, number: 6 }]) {
    const { press, panel } = await card(t, now);
    await press("git-pr-feedback");
    await press("git-pr-tick-comment-0");
    await press("git-pr-send");
    assert.match(panel.error, /changed.*Nothing was sent/);
    assert.deepEqual(app.sent, []);
  }
});

test("a list read for an earlier commit isn't sent while it's being read again", async (t) => {
  const { feedback, cx, press, panel } = await card(t, { ...pr, headRefOid: "new" });
  await press("git-pr-feedback");
  await press("git-pr-tick-comment-0");
  const moved = { ...pr, headRefOid: "new", updatedAt: "b" };
  byId(feedback.render({}, panel.repo, { branch: "work" }, moved), "git-pr-send").press(cx);
  await cx.settle();
  assert.match(panel.error, /Nothing was sent/);
  assert.deepEqual(app.sent, []);
});

const other = () => {
  app.agents = [{ address: "t2" }];
  app.panes = [{ ...app.panes[0], terminal: "t2" }];
};
const nobody = () => { app.agents = []; };

test("nothing is sent once the agent the button named is gone or another one", async (t) => {
  for (const change of [nobody, other]) {
    const { press, panel } = await card(t, pr, { asked: () => change() });
    await press("git-pr-feedback");
    await press("git-pr-tick-comment-0");
    await press("git-pr-send");
    assert.match(panel.error, /agent.*Nothing was sent/);
    assert.deepEqual([app.sent, app.started], [[], []]);
  }
});

test("a new agent isn't started when one has appeared on the branch meanwhile", async (t) => {
  let appear = () => {};
  const { press, panel } = await card(t, pr, { asked: () => appear() });
  const [here, panes] = [app.agents, app.panes];
  nobody();
  await press("git-pr-feedback");
  await press("git-pr-tick-comment-0");
  appear = () => Object.assign(app, { agents: here, panes });
  await press("git-pr-send");
  assert.match(panel.error, /Nothing was sent/);
  assert.deepEqual([app.sent, app.started], [[], []]);
  appear = () => {};
  nobody();
  await press("git-pr-send");
  assert.equal(app.started.length, 1);
});

test("checks that share a page are ticked one at a time", async (t) => {
  const url = "https://ci.example/build";
  const checks = ["a", "b", "b"].map((name) => ({ id: null, name, url, read: null }));
  const { press, draw } = await card(t, pr, { data: { comments: [], checks } });
  await press("git-pr-feedback");
  await press("git-pr-tick-failed-1");
  assert.match(textOf(draw()), /Send 1 to/);
});

test("nothing is sent once a check has been run again on the same commit", async (t) => {
  const failed = { ...pr, statusCheckRollup: [{ name: "build", conclusion: "FAILURE" }] };
  let stale = 0;
  const { press, panel, feedback } = await card(t, { ...failed, statusCheckRollup: [{ name: "build", conclusion: "SUCCESS" }] }, { shown: failed });
  feedback.stale = () => { stale += 1; };
  await press("git-pr-feedback");
  await press("git-pr-tick-failed-0");
  await press("git-pr-send");
  assert.match(panel.error, /changed.*Nothing was sent/);
  assert.deepEqual([app.sent, stale], [[], 1]);
});

test("a list that was cut says so, also when nothing open is in what was read", async (t) => {
  const { draw } = await card(t, pr, { data: { comments: [], checks: [], cut: "The first 100 threads were looked at." } });
  assert.match(textOf(draw()), /first 100 threads/);
});

test("a failed send after the panel closes gives one notice", async t => {
  const { panel, press, draw } = await card(t);
  await press("git-pr-feedback");
  await press("git-pr-tick-comment-0");
  byId(draw(), "git-pr-send").press({ notify() {}, spawn() {} });
  new PanelFrame("git", "Git", panel).close();
  app.sendFails = "Waiting";
  const map = context();
  runOutbox(map);
  await map.settle();
  app.sendFails = null;
  assert.deepEqual(app.notices.map(n => n.body), ["Waiting"]);
});

test("a closed panel clears just the feedback that was sent", async t => {
  const { panel, press, draw, feedback } = await card(t);
  await press("git-pr-feedback");
  await press("git-pr-tick-comment-0");
  byId(draw(), "git-pr-send").press({ notify() {}, spawn() {} });
  feedback.ticked.add("new");
  new PanelFrame("git", "Git", panel).close();
  const map = context();
  await map.settle();
  assert.equal(app.sent.length, 1);
  assert.deepEqual([...feedback.ticked], ["new"]);
});

test("a simulation switch during delivery keeps successful feedback sent", async t => {
  const { setDemoStep } = await import("../mods/command-chair/demoswitch.js");
  const { panel, feedback, press } = await card(t);
  t.after(() => { app.launch = null; setDemoStep(null); });
  app.launch = { hc: async args => {
    app.sent.push(args.slice(2));
    setDemoStep(0);
    return { code: 0 };
  } };
  await press("git-pr-feedback");
  await press("git-pr-tick-comment-0");
  await press("git-pr-send");
  assert.equal(app.sent.length, 1);
  assert.equal(panel.error, null);
  assert.equal(feedback.ticked.size, 0);
  assert.deepEqual(app.notices, []);
});
