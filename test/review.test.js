// Starting a review, following it and sending what it found, on real repositories.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const at = (file) => new URL(file, import.meta.url).href;
const stubs = JSON.stringify({ herdr: at("./app-stub.js"), "gpui-kit": at("./gpui-stub.js"), "gpui-base": at("./gpui-stub.js") });
register(`data:text/javascript,const stubs = ${encodeURIComponent(stubs)}; export const resolve = (name, at, next) => stubs[name] ? { url: stubs[name], shortCircuit: true } : next(name, at);`);
const { runOutbox } = await import("../mods/command-chair/outbox.js");
const { app, setShared, shared } = await import("./app-stub.js");
const mod = "../mods/command-chair/";
const { byId, textOf } = await import("./gpui-stub.js");
const { ReviewRole, reviewRow } = await import(`${mod}reviewview.js`);
const { agentOn } = await import(`${mod}handoff.js`);
const { pendingLaunch, runPending } = await import(`${mod}launcher.js`);
const { findRepo, readDiff } = await import(`${mod}repo.js`);
const { REVIEWS } = await import(`${mod}reviewmodel.js`);
const { changedPaths, followReviews, look, readNow, reviewFor, reviewable, sendFindings, startReview, tabOf } = await import(`${mod}review.js`);

const run = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
const choice = { id: "agent-codex", name: "Codex", argv: ["codex"] };

/** A repository on feat/x, one commit ahead of main. */
async function repository(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "command-chair-")));
  const made = [dir];
  t.after(() => made.forEach((folder) => rmSync(folder, { recursive: true, force: true })));
  Object.assign(app, { agents: [], panes: [], spaces: [{ id: "s", active: true, machine: null, tabs: [] }], ran: [], sent: [], started: [], sendFails: null });
  setShared(REVIEWS, []);
  run(dir, "init", "-q", "-b", "main", "a");
  const root = join(dir, "a");
  for (const [key, value] of [["user.name", "t"], ["user.email", "t@example.com"], ["commit.gpgsign", "false"]]) run(root, "config", key, value);
  const write = (file, text) => writeFileSync(join(root, file), text);
  const commit = (file, text) => {
    write(file, text);
    run(root, "add", ".");
    run(root, "commit", "-qm", file);
  };
  commit("a.txt", "one\n");
  run(root, "switch", "-qc", "feat/x");
  commit("b.txt", "two\n");
  return { root, write, commit, made, git: (...args) => run(root, ...args), repo: await findRepo({ tries: [root], on: null }) };
}

/** Starts one as the dialog does, and runs the launch as the map does. */
async function begin(r, more) {
  const job = await startReview({ repo: r.repo, branch: "feat/x", choice, what: "branch", look: "", space: "s", ...more });
  const waiting = [];
  runPending({ spawn: (work) => waiting.push(work()) });
  await Promise.all(waiting);
  assert.equal(await job.done, null);
  const review = reviewFor(r.repo);
  r.made.push(review.folder);
  return review;
}

const report = (review, findings) => {
  const path = join(review.folder, "findings.json");
  writeFileSync(`${path}.tmp`, JSON.stringify({ tip: review.tip, summary: "Done.", findings }));
  renameSync(`${path}.tmp`, path);
};
const finding = { path: "b.txt", line: 1, severity: "blocker", title: "Wrong", detail: "Say three." };

test("a review starts in its own tab, without taking the view, told what to compare and where to write", async (t) => {
  const r = await repository(t);
  const review = await begin(r);
  const [[command, args]] = app.started;
  assert.equal(command, "tab.new");
  assert.deepEqual([args.folder, args.space, args.focus, args.argv, args.name], [r.root, "s", false, ["codex"], review.tab]);
  assert.match(args.task, new RegExp(`git diff ${r.git("rev-parse", "main")} ${r.git("rev-parse", "HEAD")}`));
  assert.ok(args.task.includes(`${review.folder}/findings.json`));
  assert.ok(!review.folder.startsWith(r.root));
  assert.deepEqual([review.state, review.branch, review.tip], ["open", "feat/x", r.git("rev-parse", "HEAD")]);
});

test("nothing starts when there's nothing to review, or another branch is out", async (t) => {
  const r = await repository(t);
  await assert.rejects(startReview({ repo: r.repo, branch: "feat/x", choice, what: "changes", look: "", space: "s" }), /Nothing is uncommitted/);
  r.git("switch", "-q", "main");
  await assert.rejects(startReview({ repo: r.repo, branch: "feat/x", choice, what: "branch", look: "", space: "s" }), /Nothing was started/);
  await assert.rejects(startReview({ repo: r.repo, branch: "main", choice, what: "branch", look: "", space: "s" }), /no commits/);
  assert.deepEqual([app.started, shared(REVIEWS)], [[], []]);
});

test("a launch that fails leaves no review behind", async (t) => {
  const r = await repository(t);
  const job = await startReview({ repo: r.repo, branch: "feat/x", choice: { ...choice, error: "Not installed." }, what: "branch", look: "", space: "s" });
  const { folder } = reviewFor(r.repo);
  runPending({ spawn: (work) => work() });
  assert.equal(await job.done, "Not installed.");
  assert.equal(reviewFor(r.repo), null);
  assert.ok(!existsSync(folder));
});

test("a launch that fails keeps the review that was there", async (t) => {
  const r = await repository(t);
  const first = await begin(r);
  report(first, [finding]);
  await look(first);
  const job = await startReview({ repo: r.repo, branch: "feat/x", choice: { ...choice, error: "Not installed." }, what: "branch", look: "", space: "s" });
  runPending({ spawn: (work) => work() });
  await job.done;
  assert.deepEqual([reviewFor(r.repo).id, reviewFor(r.repo).findings], [first.id, [finding]]);
});

test("the simulation's review gives three findings after 3 seconds, and starts and sends nothing", async (t) => {
  const r = await repository(t);
  setShared("command-chair.demo", 0);
  t.after(() => setShared("command-chair.demo", null));
  assert.equal(await startReview({ repo: r.repo, branch: "feat/x", choice, what: "branch", look: "", space: "s" }), null);
  const cx = { spawn: () => assert.fail("Nothing to read.") };
  const { at } = reviewFor(r.repo);
  followReviews(cx, at + 2000);
  assert.equal(reviewFor(r.repo).state, "open");
  followReviews(cx, at + 3000);
  const done = reviewFor(r.repo);
  assert.equal(done.findings.length, 3);
  await assert.rejects(sendFindings(r.repo, done, done.findings, {}, null), /simulation/);
  assert.deepEqual([app.started, app.sent, app.ran.filter((line) => line.includes("mktemp"))], [[], [], []]);
});

test("the findings file is read once it's there, then deleted with its folder", async (t) => {
  const r = await repository(t);
  const review = await begin(r);
  await look(review);
  assert.equal(reviewFor(r.repo).state, "open");
  report(review, [finding]);
  await look(review);
  const done = reviewFor(r.repo);
  assert.deepEqual([done.state, done.findings, done.summary], ["done", [finding], "Done."]);
  assert.ok(!existsSync(review.folder));
});

test("findings that don't fit are refused and left where they are", async (t) => {
  const r = await repository(t);
  const review = await begin(r);
  writeFileSync(join(review.folder, "findings.json"), "{}");
  await look(review);
  const failed = reviewFor(r.repo);
  assert.equal(failed.state, "failed");
  assert.match(failed.problem, /set form.*findings\.json/);
  assert.equal(readFileSync(join(review.folder, "findings.json"), "utf8"), "{}");
});

test("a reviewer that stops, or whose terminal closes, with no file is said to", async (t) => {
  const r = await repository(t);
  const review = await begin(r);
  const tabs = app.spaces[0].tabs;
  tabs.push({ id: "tab", name: review.tab });
  app.agents = [{ address: "t9", tab_name: review.tab, status: "idle" }];
  await look(review);
  assert.ok(!reviewFor(r.repo).quiet, "it may only be starting");
  await look(reviewFor(r.repo));
  assert.equal(reviewFor(r.repo).quiet, true);
  app.agents[0].status = "working";
  await look(reviewFor(r.repo));
  assert.equal(reviewFor(r.repo).quiet, false);
  tabs.length = 0;
  app.agents = [];
  const old = { ...reviewFor(r.repo), at: Date.now() - 60000 };
  for (let i = 0; i < 3; i++) await look(old);
  assert.equal(reviewFor(r.repo).state, "failed");
  assert.match(reviewFor(r.repo).problem, /closed before/);
});

test("the map looks for the file every 5 seconds, and only while a review is open", async (t) => {
  const r = await repository(t);
  const review = await begin(r);
  app.spaces[0].tabs.push({ id: "tab", name: review.tab });
  let looks = 0;
  const cx = { spawn: (work) => { looks += 1; return work(); } };
  const now = Date.now();
  followReviews(cx, now);
  await new Promise(setImmediate);
  followReviews(cx, now + 1000);
  assert.equal(looks, 1);
  report(review, []);
  followReviews(cx, now + 5000);
  await new Promise((done) => setTimeout(done, 50));
  assert.equal(reviewFor(r.repo).state, "done");
  followReviews(cx, now + 20000);
  assert.equal(looks, 2);
});

test("the reviewer is never taken for the agent on the branch", async (t) => {
  const r = await repository(t);
  const review = await begin(r);
  app.panes = [{ terminal: "t1", branch: "feat/x", cwd: r.root }, { terminal: "t9", branch: "feat/x", cwd: r.root }];
  app.agents = [{ address: "t9", tab_name: review.tab, status: "idle" }];
  assert.equal(agentOn(r.repo, "feat/x"), null);
  app.agents.push({ address: "t1", tab_name: "work", status: "idle" });
  report(review, [finding]);
  await look(review);
  const done = reviewFor(r.repo);
  await sendFindings(r.repo, done, done.findings, await readNow(r.repo, done), "t1");
  assert.deepEqual(app.sent.map(([to]) => to), ["t1"]);
  assert.match(app.sent[0][1], /opinions[^]*b\.txt:1: Wrong/);
  assert.ok(reviewFor(r.repo).sent);
});

test("sending refuses once the work has moved on from what was shown", async (t) => {
  const r = await repository(t);
  const review = await begin(r);
  report(review, [finding]);
  await look(review);
  const done = reviewFor(r.repo);
  let shown = await readNow(r.repo, done);
  r.commit("c.txt", "more\n");
  await assert.rejects(sendFindings(r.repo, done, done.findings, shown, null), /nothing was sent/);
  // Shown as old already, and it moves again while the button is there.
  shown = await readNow(r.repo, done);
  r.commit("d.txt", "more\n");
  await assert.rejects(sendFindings(r.repo, done, done.findings, shown, null), /nothing was sent/);
  shown = await readNow(r.repo, done);
  r.git("switch", "-q", "main");
  await assert.rejects(sendFindings(r.repo, done, done.findings, shown, null), /nothing was sent/);
  assert.deepEqual([app.sent, app.started.length], [[], 1]);
});

test("an uncommitted review knows its files and how the work stood", async (t) => {
  const r = await repository(t);
  r.write("a.txt", "changed\n");
  r.write("new file.txt", "new\n");
  r.write("another.txt", "");
  const review = await begin(r, { what: "changes" });
  assert.equal((await readNow(r.repo, review)).print, review.print);
  assert.deepEqual((await changedPaths(r.repo, review)).sort(), ["a.txt", "another.txt", "new file.txt"]);
});

test("a finding in a branch opens that file's part of the branch's diff", async (t) => {
  const r = await repository(t);
  r.commit("c.txt", "three\n");
  const review = await begin(r);
  assert.deepEqual(await changedPaths(r.repo, review), ["b.txt", "c.txt"]);
  const diff = await readDiff(r.repo, { since: review.trunk.ref, path: "c.txt" });
  assert.ok(diff.includes("c.txt") && !diff.includes("b.txt"));
  assert.equal((await reviewable(r.repo)).commits, 2);
});

test("the dialog starts a review, shows what was found with blockers ticked, and sends those", async (t) => {
  const r = await repository(t);
  const tasks = [];
  const timers = [];
  const cx = { notify() {}, spawn: (work) => tasks.push(work(cx)), timer: { every: (_ms, work) => timers.push(work) } };
  const settle = async () => {
    while (tasks.length) await Promise.all(tasks.splice(0));
  };
  app.props = { repo: r.repo, fresh: true, space: "s", overlay: "o" };
  app.launch = { knownAgents: async () => [{ key: "codex", name: "Codex", installed: true, run: ["codex"] }], hc: async (args) => {
    if (args[0] === "templates") return { code: 0, stdout: '{"templates":[]}', stderr: "" };
    app.sent.push(args.slice(2));
    return { code: 0, stdout: "", stderr: "" };
  } };
  t.after(() => { app.launch = null; });
  const view = new ReviewRole();
  view.init(cx);
  await settle();
  let drawn = view.render();
  assert.match(textOf(drawn), /Who reviews it\?.*Codex.*The branch since main.*1 commit/);
  byId(drawn, "review-start").press(cx);
  for (let i = 0; !pendingLaunch() && i < 500; i++) await new Promise((done) => setTimeout(done, 10));
  runPending(cx);
  await settle();
  const review = reviewFor(r.repo);
  r.made.push(review.folder);
  assert.match(textOf(view.render()), /Being reviewed by Codex/);
  assert.match(textOf(reviewRow({}, r.repo, review.tip)), /Being reviewed by Codex/);

  report(review, [finding, { ...finding, path: "../outside", severity: "nit", title: "Elsewhere" }]);
  await look(review);
  timers[0](cx);
  await settle();
  drawn = view.render();
  assert.match(textOf(drawn), /Send 1 to a new agent/);
  assert.ok(byId(drawn, "review-place-0"));
  assert.equal(byId(drawn, "review-place-1"), undefined);
  assert.match(textOf(drawn), /\.\.\/outside/);
  byId(drawn, "review-send").press(cx);
  runOutbox(cx);
  await settle();
  assert.equal(app.started.at(-1)[1].name, "review findings");
  assert.match(textOf(view.render()), /Sent\./);
});

test("uncommitted work that moves again while an old review is shown isn't sent", async (t) => {
  const r = await repository(t);
  r.write("a.txt", "changed\n");
  const review = await begin(r, { what: "changes" });
  report(review, [finding]);
  await look(review);
  const done = reviewFor(r.repo);
  r.write("a.txt", "again\n");
  const shown = await readNow(r.repo, done);
  r.write("a.txt", "and again\n");
  await assert.rejects(sendFindings(r.repo, done, done.findings, shown, null), /nothing was sent/);
  assert.deepEqual([app.sent, app.started.length], [[], 1]);
  // Old, but still as shown: it goes.
  await sendFindings(r.repo, done, done.findings, await readNow(r.repo, done), null);
  assert.equal(app.started.length, 2);
});

test("a renamed reviewer is still the reviewer, by its ids", async (t) => {
  const r = await repository(t);
  const review = await begin(r);
  const tabs = app.spaces[0].tabs;
  tabs.push({ id: "tab9", name: review.tab });
  app.panes = [{ terminal: "t9", branch: "feat/x", cwd: r.root }];
  app.agents = [{ address: "t9", tab: "tab9", tab_name: review.tab, status: "working" }];
  followReviews({ spawn: (work) => work() });
  await new Promise((done) => setTimeout(done, 20));
  tabs[0].name = app.agents[0].tab_name = "mine now";
  assert.equal(agentOn(r.repo, "feat/x"), null);
  assert.equal(tabOf(review).id, "tab9");
  for (let i = 0; i < 3; i++) await look({ ...reviewFor(r.repo), at: 0 });
  assert.equal(reviewFor(r.repo).state, "open");
  // Someone else's tab that takes the old name isn't it.
  app.panes.push({ terminal: "t1", branch: "feat/x", cwd: r.root });
  app.agents.push({ address: "t1", tab: "tab1", tab_name: review.tab, status: "idle" });
  assert.equal(agentOn(r.repo, "feat/x").address, "t1");
});

/** The dialog on a finished review with `found`. */
async function dialog(t, r, found) {
  const review = await begin(r);
  report(review, found);
  await look(review);
  const tasks = [];
  const cx = { notify() {}, spawn: (work) => tasks.push(work(cx)), timer: { every() {} } };
  const settle = async () => {
    while (tasks.length) await Promise.all(tasks.splice(0));
  };
  app.props = { repo: r.repo, fresh: false, space: "s", overlay: "o" };
  const view = new ReviewRole();
  view.init(cx);
  await settle();
  app.sent = []; // The stub counts `hc templates` as one.
  const press = async (id) => {
    byId(view.render(), id).press(cx);
    await settle();
  };
  return { view, press };
}

test("the findings go to the agent the button named, or nowhere", async (t) => {
  const r = await repository(t);
  const agent = (address) => {
    app.panes = [{ terminal: address, branch: "feat/x", cwd: r.root }];
    app.agents = [{ address, tab: `tab-${address}`, tab_name: "work", status: "idle" }];
  };
  agent("t1");
  const { view } = await dialog(t, r, [finding]);
  for (const change of [() => agent("t2"), () => { app.agents = []; }]) {
    agent("t1");
    const drawn = view.render();
    assert.match(textOf(drawn), /Send 1 to its agent/);
    change();
    const tasks = [];
    const cx = { notify() {}, spawn: (work) => tasks.push(work(cx)) };
    byId(drawn, "review-send").press(cx);
    runOutbox(cx);
    while (tasks.length) await Promise.all(tasks.splice(0));
    assert.match(view.error, /Nothing was sent/);
  }
  const drawn = view.render();
  assert.match(textOf(drawn), /Send 1 to a new agent/);
  agent("t1");
  const tasks = [];
  const cx = { notify() {}, spawn: (work) => tasks.push(work(cx)) };
  byId(drawn, "review-send").press(cx);
  runOutbox(cx);
  while (tasks.length) await Promise.all(tasks.splice(0));
  assert.match(view.error, /Nothing was sent/);
  assert.deepEqual([app.sent, app.started.length], [[], 1]);
});

test("all of a long finding can be read before it's sent", async (t) => {
  const r = await repository(t);
  const long = { ...finding, title: `${"t".repeat(300)}TITLE-END`, detail: `${"d".repeat(2000)}DETAIL-END`, path: `${"p/".repeat(150)}PATH-END` };
  const { view, press } = await dialog(t, r, [long, { ...finding, title: "Short" }]);
  assert.doesNotMatch(textOf(view.render()), /-END/);
  assert.equal(byId(view.render(), "review-more-1"), undefined);
  await press("review-more-0");
  const text = textOf(view.render());
  for (const end of ["TITLE-END", "DETAIL-END", "PATH-END"]) assert.ok(text.includes(end), end);
});

test("two started at the same moment don't overwrite each other's launch", async (t) => {
  const r = await repository(t);
  const start = () => startReview({ repo: r.repo, branch: "feat/x", choice, what: "branch", look: "", space: "s" });
  const [first, second] = await Promise.allSettled([start(), start()]);
  assert.deepEqual([first.status, second.status].sort(), ["fulfilled", "rejected"]);
  runPending({ spawn: (work) => work() });
  await (first.value ?? second.value).done;
  r.made.push(reviewFor(r.repo).folder);
  assert.equal(app.started.length, 1);
});

test("closing the review immediately still records the sent findings", async t => {
  const r = await repository(t);
  const { view } = await dialog(t, r, [finding]);
  byId(view.render(), "review-send").press({ notify() {}, spawn() {} });
  view.close();
  const tasks = [];
  runOutbox({ spawn: work => tasks.push(work()) });
  await Promise.all(tasks);
  assert.equal(app.started.at(-1)[1].name, "review findings");
  assert.equal(reviewFor(r.repo).sentFindings.length, 1);
});

test("a pipeline and the dialog cannot both send the same review while delivery waits", async t => {
  const r = await repository(t);
  const { view } = await dialog(t, r, [finding]);
  const review = reviewFor(r.repo);
  const shown = view.read.now;
  byId(view.render(), "review-send").press({ notify() {}, spawn() {} });
  view.close();
  const tasks = [];
  runOutbox({ spawn: work => tasks.push(work()) });
  await assert.rejects(sendFindings(r.repo, review, review.findings, shown, null, { ifIdle: true }), /sending/i);
  await Promise.all(tasks);
  assert.equal(app.started.filter(([, args]) => args.name === "review findings").length, 1);
});

test("the simulation's reviews don't push out real ones", async (t) => {
  const r = await repository(t);
  const real = Array.from({ length: 20 }, (_, i) => ({ id: `r${i}`, checkout: `c${i}`, state: "done", at: i }));
  setShared("command-chair.reviews", real);
  setShared("command-chair.demo", 0);
  t.after(() => ["command-chair.demo", "command-chair.demo-reviews", "command-chair.reviews"].forEach((key) => setShared(key, null)));
  await startReview({ repo: r.repo, branch: "feat/x", choice, what: "branch", look: "", space: "s" });
  assert.equal(reviewFor(r.repo).demo, true);
  setShared("command-chair.demo", null);
  assert.equal(reviewFor(r.repo), null);
  assert.deepEqual(shared("command-chair.reviews"), real);
});

test("leaving the simulation while its review is being readied starts nothing real", async (t) => {
  const r = await repository(t);
  setShared("command-chair.demo", 0);
  t.after(() => setShared("command-chair.demo", null));
  const started = startReview({ repo: r.repo, branch: "feat/x", choice, what: "branch", look: "", space: "s" });
  setShared("command-chair.demo", null);
  assert.equal(await started, null);
});

test("an expired review send releases its lock and a late task cannot start an agent", async t => {
  const r = await repository(t);
  const { view } = await dialog(t, r, [finding]);
  const review = reviewFor(r.repo);
  const shown = view.read.now;
  const tasks = [];
  let resume;
  const wait = new Promise(resolve => { resume = resolve; });
  app.before = () => wait;
  t.after(() => { app.before = null; });
  byId(view.render(), "review-send").press({ notify() {}, spawn() {} });
  view.close();
  const map = { spawn: work => tasks.push(work()) };
  runOutbox(map, 1000);
  runOutbox(map, 91000);
  app.before = null;
  resume();
  await Promise.all(tasks);
  assert.equal(app.started.filter(([, args]) => args.name === "review findings").length, 0);
  assert.equal(reviewFor(r.repo).sent, review.sent);
  await assert.rejects(sendFindings(r.repo, review, review.findings, shown, null, { ifIdle: true }), /unknown|check the agent/i);
  await sendFindings(r.repo, review, review.findings, shown, null);
  assert.equal(app.started.filter(([, args]) => args.name === "review findings").length, 1);
});

test("a lost pipeline send warns, then allows a manual send without a late duplicate", async t => {
  const r = await repository(t);
  const { view } = await dialog(t, r, [finding]);
  const review = reviewFor(r.repo);
  let resume;
  const wait = new Promise(resolve => { resume = resolve; });
  let entered;
  const reading = new Promise(resolve => { entered = resolve; });
  app.before = () => { entered(); return wait; };
  app.notices = [];
  t.after(() => { app.before = null; resume(); });
  const pipeline = sendFindings(r.repo, review, review.findings, view.read.now, null, { ifIdle: true }).catch(e => e);
  await reading;
  runOutbox({ spawn() {} }, Date.now() + 90001);
  app.before = null;
  const warning = textOf(view.render());
  const tasks = [];
  const cx = { notify() {}, spawn: work => tasks.push(work(cx)) };
  byId(view.render(), "review-send").press(cx);
  runOutbox(cx);
  while (tasks.length) await Promise.all(tasks.splice(0));
  const manual = reviewFor(r.repo).sent;
  resume();
  await pipeline;
  assert.ok(manual, view.error);
  assert.match(warning, /Check the agent/);
  assert.equal(app.notices.length, 1);
  assert.equal(app.started.filter(([, args]) => args.name === "review findings").length, 1);
  assert.equal(reviewFor(r.repo).deliveryUnknown, false);
});
