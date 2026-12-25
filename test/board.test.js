import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, rmSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const at = (file) => new URL(file, import.meta.url).href;
const stubs = JSON.stringify({ herdr: at("./app-stub.js"), "gpui-kit": at("./gpui-stub.js"), "gpui-base": at("./gpui-stub.js") });
register(`data:text/javascript,const stubs = ${encodeURIComponent(stubs)}; export const resolve = (name, at, next) => stubs[name] ? { url: stubs[name], shortCircuit: true } : next(name, at);`);
const { app, shared, setShared } = await import("./app-stub.js");
const { byId, textOf } = await import("./gpui-stub.js");
const mod = "../mods/command-chair/";
const { BoardRole } = await import(`${mod}board.js`);
const { readBoardTrees } = await import(`${mod}boardread.js`);
const { IssuesPanel } = await import(`${mod}issuespanel.js`);
const { findRepo, readDiff } = await import(`${mod}repo.js`);
const { startAgent, startedOn } = await import(`${mod}handoff.js`);
const { github } = await import(`${mod}trackers/github.js`);
const { sourceFor } = await import(`${mod}trackers/index.js`);

const run = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();

/** A repository on GitHub with a worktree for issue 5, one commit and one uncommitted file in it. */
async function setup(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "command-chair-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  Object.assign(app, { agents: [], panes: [], spaces: [], focused: null, active: true, layout: {}, ran: [], started: [] });
  for (const key of ["command-chair.demo", "command-chair.started", "command-chair.queue", "command-chair.agent-limit"]) setShared(key, null);
  process.env.HERDR_APP_HOME = dir;
  const root = join(dir, "a");
  const tree = join(dir, "five");
  run(dir, "init", "-q", "-b", "main", "a");
  for (const [key, value] of [["user.name", "t"], ["user.email", "t@example.com"], ["commit.gpgsign", "false"]]) run(root, "config", key, value);
  const save = (cwd, file) => {
    writeFileSync(join(cwd, file), `${file}\n`);
    run(cwd, "add", ".");
    run(cwd, "commit", "-qm", file);
  };
  save(root, "first");
  run(root, "remote", "add", "origin", "https://github.com/some/a.git");
  run(root, "worktree", "add", "-q", "-b", "issue/5/fix-it", tree);
  save(tree, "done");
  writeFileSync(join(tree, "first"), "edited\n");
  return { dir, root, tree, save, repo: await findRepo({ tries: [root], on: null }) };
}

function context() {
  const tasks = [];
  const cx = {
    notify() {},
    spawn(work) { tasks.push(work(cx)); },
    opened: [],
    open_url: (url) => cx.opened.push(url),
    async settle() {
      while (tasks.length) await Promise.all(tasks.splice(0));
    },
  };
  return cx;
}

const issue = (id) => ({ id, key: `#${id}`, title: `Issue ${id}`, labels: ["bug"], people: [], updated: "2026-01-01", open: true, author: "a", body: "", comments: [] });

/** A board showing `repo`, whose tracker has issues 5 and 6. */
async function board(t, repo, client = {}) {
  t.mock.method(github, "client", () => ({ list: async () => [issue(5), issue(6)], read: async (id) => issue(id), ...client }));
  const cx = context();
  const role = new BoardRole();
  app.checking = true;
  role.init(cx);
  role.finder.repo = repo; // As the finder would, which needs a focused pane.
  role.show(repo);
  role.tick(cx);
  await cx.settle();
  return { cx, role, press: (id) => byId(role.render(), id).press({ ...cx, stop_propagation() {} }) };
}

const column = (role, id) => role.columns().find((c) => c.id === id).cards;

test("worktrees are read with their branch's own commits", async (t) => {
  const { repo } = await setup(t);
  const { trunk, trees } = await readBoardTrees(repo);
  assert.equal(trunk.name, "main");
  assert.deepEqual(trees.map((w) => [w.branch, w.changed, w.commits]), [["main", 0, 0], ["issue/5/fix-it", 1, 1]]);
});

test("the diff to review has what isn't committed too", async (t) => {
  const { repo, tree } = await setup(t);
  const text = await readDiff({ ...repo, root: tree }, { since: "refs/heads/main", work: true });
  assert.match(text, /\+done/);
  assert.match(text, /\+edited/);
});

test("the board puts each issue where it stands, and names what comes next", async (t) => {
  const { repo, tree } = await setup(t);
  const { role } = await board(t, repo);
  assert.deepEqual(column(role, "ready").map((c) => c.key), ["#5"]);
  assert.deepEqual(column(role, "todo").map((c) => c.key), ["#6"]);
  const drawn = role.render();
  assert.match(textOf(byId(drawn, `board-card-${tree}`)), /#5 .*Issue 5 .*\+1 file, 1 commit .*Review diff/);
  assert.match(textOf(byId(drawn, "board-card-#6")), /Start an agent/);

  app.agents = [{ address: "t1", status: "working", program: { name: "Claude" }, space: "s" }];
  app.panes = [{ pane: "p1", terminal: "t1", cwd: tree, branch: "issue/5/fix-it" }];
  assert.deepEqual(column(role, "working").map((c) => [c.key, c.agent.id]), [["#5", "t1"]]);
});

test("an issue that got an agent meanwhile isn't given a second one", async (t) => {
  const { repo, tree } = await setup(t);
  let read = 0;
  const { cx, role, press } = await board(t, repo, { read: async (id) => { read += 1; return issue(id); } });
  run(repo.root, "worktree", "add", "-q", "-b", "issue/6/other", `${tree}-six`);
  app.agents = [{ address: "t2", status: "working" }];
  app.panes = [{ pane: "p2", terminal: "t2", cwd: `${tree}-six`, branch: "issue/6/other" }];
  press("board-go-#6");
  await cx.settle();
  assert.equal(role.error, "It already has an agent.");
  assert.equal(read, 0);
});

test("a closed issue is given no agent", async (t) => {
  const { repo } = await setup(t);
  const { cx, role, press } = await board(t, repo, { read: async (id) => ({ ...issue(id), open: false }) });
  press("board-go-#6");
  await cx.settle();
  assert.equal(role.error, "It has been closed.");
  assert.equal(startedOn(repo).size, 0);
});

test("an agent noted as just started is remembered for its repository only, for a minute", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1e12 });
  const repo = { on: null, main: "/r" };
  setShared("command-chair.started", { [JSON.stringify([JSON.stringify([null, "/r"]), "#1"])]: Date.now() });
  assert.deepEqual([...startedOn(repo)], ["#1"]);
  assert.equal(startedOn({ on: null, main: "/other" }).size, 0);
  t.mock.timers.tick(61000);
  assert.equal(startedOn(repo).size, 0);
  assert.ok(shared("command-chair.started"));
});

test("a card's title shows the issue in the Issues panel", async (t) => {
  const { repo, tree } = await setup(t);
  const { press } = await board(t, repo);
  press(`board-title-${tree}`);
  const cx = context();
  const panel = new IssuesPanel();
  panel.init(cx);
  panel.show(repo);
  panel.tick(cx);
  await cx.settle();
  assert.deepEqual(panel.at, { view: "issue", id: 5 });
});

test("nothing is read while the board is hidden or the window is in the background", async (t) => {
  const { repo } = await setup(t);
  const { cx, role } = await board(t, repo);
  for (const [shown, active] of [[false, true], [true, false]]) {
    app.layout = { id: "stage", active: shown ? "board" : "map" };
    app.active = active;
    app.ran = [];
    role.watch(cx);
    await cx.settle();
    assert.deepEqual(app.ran, []);
  }
  app.layout = {};
});

/** Issue 6 gets a worktree without work, so that starting on it asks no remote for anything. */
function treeForSix({ repo, tree }) {
  run(repo.root, "worktree", "add", "-q", "-b", "issue/6/other", `${tree}-six`);
  return `${tree}-six`;
}
const agentIn = (cwd) => {
  app.agents = [{ address: "t2", status: "working", pane_name: "Claude", space: "s" }];
  app.panes = [{ pane: "p2", terminal: "t2", cwd, branch: "issue/6/other" }];
};
/** `read` that waits until it's let go. */
function slow() {
  let release;
  const released = new Promise((resolve) => { release = resolve; });
  let asked = false;
  const read = async (id) => {
    asked = true;
    await released;
    return issue(id);
  };
  const reached = async () => {
    while (!asked) await new Promise(setImmediate);
  };
  return { read, release, reached };
}

test("starting launches an agent once, then refuses while it's taking a moment to report", async (t) => {
  const found = await setup(t);
  treeForSix(found);
  await board(t, found.repo);
  const source = sourceFor(found.repo);
  await startAgent(source, found.repo, issue(6));
  await assert.rejects(startAgent(source, found.repo, issue(6)), /just started/);
  assert.deepEqual(app.started.map(([name]) => name), ["space.new"]);
});

test("an agent that appears while the issue is read isn't given company", async (t) => {
  const found = await setup(t);
  const six = treeForSix(found);
  const wait = slow();
  const { cx, role, press } = await board(t, found.repo, { read: wait.read });
  press(`board-go-${six}`);
  await wait.reached();
  agentIn(six);
  wait.release();
  await cx.settle();
  assert.equal(role.error, "It already has an agent.");
  assert.deepEqual(app.started, []);
});

test("the simulation going on or off leaves nothing of the other's to see, read or start", async (t) => {
  const found = await setup(t);
  const six = treeForSix(found);
  const { cx, role } = await board(t, found.repo);
  const pressed = byId(role.render(), `board-go-${six}`);
  setShared("command-chair.demo", 0);
  assert.equal(byId(role.render(), `board-card-${six}`), undefined);
  assert.equal(byId(role.render(), "board-columns"), undefined);
  app.ran = [];
  role.reload(cx);
  pressed.press({ ...cx, stop_propagation() {} });
  await cx.settle();
  assert.deepEqual([app.ran, app.started], [[], []]);
});

test("turning the simulation on while a start is under way launches nothing", async (t) => {
  const found = await setup(t);
  const six = treeForSix(found);
  t.after(() => { app.before = null; });
  // By the time the worktrees are listed to make one, the agent has been picked.
  const { cx, press } = await board(t, found.repo, {
    read: async (id) => {
      app.before = (line) => { if (line.includes("worktree list")) setShared("command-chair.demo", 0); };
      return issue(id);
    },
  });
  press(`board-go-${six}`);
  await cx.settle();
  assert.deepEqual(app.started, []);
});

test("the simulation's repository gets no real agent after the simulation is over", async (t) => {
  const { repo } = await setup(t);
  const demo = { ...repo, main: "/x/data/command-chair/demo/storefront" };
  await assert.rejects(startAgent(sourceFor(repo), demo, issue(6)), /simulation/);
  assert.deepEqual(app.started, []);
});

test("a card with an agent says who it is and what it's doing", async (t) => {
  const found = await setup(t);
  const six = treeForSix(found);
  const { role } = await board(t, found.repo);
  agentIn(six);
  assert.match(textOf(byId(role.render(), `board-card-${six}`)), /Claude .*Working/);
});

test("a list that was cut says so under To do", async (t) => {
  const { repo } = await setup(t);
  const many = (n) => Array.from({ length: n }, (_, i) => issue(100 + i));
  const said = async (n) => {
    const { role } = await board(t, repo, { list: async () => many(n) });
    return textOf(byId(role.render(), "board-column-todo")).includes("The newest 50 are shown.");
  };
  assert.equal(await said(49), false);
  assert.equal(await said(50), true);
});

test("both cards name the other issue for a committed conflict", async t => {
  const found = await setup(t);
  const six = treeForSix(found);
  writeFileSync(join(six, "done"), "different\n");
  run(six, "add", "done");
  run(six, "commit", "-qm", "Other change");
  agentIn(six);
  app.layout = { id: "stage", active: "board" };
  const { role, cx } = await board(t, found.repo);
  for (let i = 0; i < 4; i++) {
    role.tick(cx);
    await cx.settle();
  }
  const drawn = role.render();
  assert.match(textOf(byId(drawn, "board-card-" + found.tree)), /Conflicts with #6/);
  assert.match(textOf(byId(drawn, "board-card-" + six)), /Conflicts with #5/);
  assert.equal(app.ran.filter(line => line.includes("merge-tree")).length, 3);
});

test("queued cards include unlisted issues, can move and leave, and wait for Resume after restart", async (t) => {
  const { repo } = await setup(t);
  const { role, press } = await board(t, repo);
  const queue = await import(mod + "queue.js");
  queue.enqueue(repo, sourceFor(repo), [issue(7), issue(6)]);
  assert.deepEqual(column(role, "todo").map(c => c.key), ["#7", "#6"]);
  assert.match(textOf(role.render()), /Queued, 2nd/);
  press("queue-up-6");
  assert.equal(column(role, "todo")[0].key, "#6");
  press("queue-out-6");
  press("queue-pause");
  assert.match(textOf(role.render()), /Resume/);
  press("queue-resume");
  const restarted = await import(mod + "queue.js?restart");
  assert.ok(restarted.queueFor(repo).paused);
  restarted.followQueue(context());
  assert.equal(app.started.length, 0);
  press("queue-out-7");
});

test("map starts once in the background, skips closed and branched issues, pauses on failure", async (t) => {
  const { repo, dir, root } = await setup(t);
  const { saveSource } = await import(mod + "trackers/index.js");
  const { enqueue, followQueue, queueFor } = await import(mod + "queue.js");
  setShared("command-chair.agent-limit", 1);
  const source = sourceFor(repo);
  saveSource(repo, source);
  run(root, "remote", "remove", "origin");
  writeFileSync(join(dir, "settings.json"), JSON.stringify({ worktrees: { directory: join(dir, "trees") } }));
  let reads = 0;
  t.mock.method(github, "client", () => ({ read: async id => {
    reads++;
    if (id === 9) throw new Error("Offline");
    return { ...issue(id), open: id !== 7 };
  } }));
  const cx = context();
  const tick = async () => { followQueue(cx); followQueue(cx); await cx.settle(); };
  enqueue(repo, source, [6, 7, 8, 9].map(issue));
  await tick();
  assert.equal(app.started.length, 1);
  assert.equal(app.started[0][1].focus, false);
  assert.equal(run(app.started[0][1].folder, "branch", "--show-current"), "issue/6/issue-6");
  await tick();
  assert.equal(reads, 1);
  setShared("command-chair.started", {});
  await tick();
  assert.match(shared("command-chair.log")[0].note, /closed/);
  run(root, "branch", "issue/8/another-title");
  await tick();
  assert.match(shared("command-chair.log")[0].note, /branch/);
  await tick();
  assert.ok(queueFor(repo).paused);
  assert.match(app.notices.at(-1).body, /Offline/);
  await tick();
  assert.equal(reads, 4);
  assert.equal(app.started.length, 1);
});

test("Issues queues only on the labelled press and a map tick waits for the batch", async t => {
  const found = await setup(t);
  const { repo } = found;
  treeForSix(found);
  const wait = slow();
  const { followQueue, queueFor } = await import(mod + "queue.js");
  setShared("command-chair.agent-limit", 1);
  const { cx } = await board(t, repo, { list: async () => [6, 7, 8, 9].map(issue), read: wait.read });
  const panel = new IssuesPanel();
  panel.init(cx);
  panel.show(repo);
  panel.tick(cx);
  await cx.settle();
  const button = id => byId(panel.list({}), id);
  for (const id of [6, 7, 8]) button("issue-tick-" + id).press(cx);
  assert.match(textOf(button("issues-start")), /Start 1, queue 2/);
  assert.equal(queueFor(repo).items.length, 0);
  button("issues-start").press(cx);
  await wait.reached();
  assert.deepEqual(queueFor(repo).items.map(i => i.id), [7, 8]);
  app.ran = [];
  followQueue(cx);
  assert.deepEqual(app.ran, []);
  wait.release();
  await cx.settle();
  assert.equal(app.started.length, 1);
  assert.equal(app.started[0][1].focus, false);
  assert.match(textOf(button("issue-row-7")), /Queued/);
  button("issue-tick-9").press(cx);
  assert.equal(textOf(button("issues-start")), "Queue 1");
  button("issues-start").press(cx);
  await cx.settle();
  assert.deepEqual(queueFor(repo).items.map(i => i.id), [7, 8, 9]);
  assert.equal(app.started.length, 1);
});

test("pause during the tracker read stops the launch before making a worktree", async t => {
  const { repo } = await setup(t);
  const { enqueue, followQueue, pauseQueue, queueFor } = await import(mod + "queue.js");
  const wait = slow();
  const { cx } = await board(t, repo, { read: wait.read });
  enqueue(repo, sourceFor(repo), [issue(6)]);
  followQueue(cx);
  await wait.reached();
  pauseQueue(repo, true);
  wait.release();
  await cx.settle();
  assert.equal(app.started.length, 0);
  assert.equal(queueFor(repo).items.length, 1);
  assert.ok(!app.ran.some(line => line.includes("worktree add")));
});

test("the simulation queues two cards and moves the first without touching Git or agents", async t => {
  await setup(t);
  const { toggleDemo } = await import(mod + "state.js");
  const { demoRoot } = await import(mod + "demorepo.js");
  const { followQueue, queueFor } = await import(mod + "queue.js");
  await toggleDemo();
  const repo = { main: demoRoot(), on: null };
  app.ran = [];
  const cx = context();
  followQueue(cx);
  assert.equal(queueFor(repo).items.length, 2);
  setShared("command-chair.demo", 8);
  followQueue(cx);
  await cx.settle();
  assert.deepEqual(queueFor(repo).sample, ["#119"]);
  assert.equal(queueFor(repo).items.length, 1);
  assert.deepEqual([app.ran, app.started, app.sent], [[], [], []]);
  await toggleDemo();
});

test("a working agent arriving during setup uses the last place before launch", async t => {
  const { repo, dir, root, tree } = await setup(t);
  const { saveSource } = await import(mod + "trackers/index.js");
  const { enqueue, followQueue } = await import(mod + "queue.js");
  setShared("command-chair.agent-limit", 1);
  const source = sourceFor(repo);
  saveSource(repo, source);
  run(root, "remote", "remove", "origin");
  writeFileSync(join(dir, "settings.json"), JSON.stringify({ worktrees: { directory: join(dir, "trees") } }));
  t.mock.method(github, "client", () => ({ read: async id => issue(id) }));
  const { saveSetting } = await import(mod + "reposettings.js");
  saveSetting("command-chair.setup", repo, { command: "prepare", copy: [] });
  app.before = line => {
    if (!line.includes("worktree add")) return;
    app.agents = [{ address: "t1", status: "working" }];
    app.panes = [{ terminal: "t1", branch: "issue/5/fix-it", cwd: tree }];
  };
  t.after(() => { app.before = null; });
  const cx = context();
  enqueue(repo, source, [issue(6)]);
  followQueue(cx);
  await cx.settle();
  assert.equal(app.agents.length, 1);
  assert.equal(app.started.length, 0);
  app.agents = [];
  followQueue(cx);
  await cx.settle();
  assert.equal(app.started.length, 1);
  assert.ok(app.started[0][1].argv.includes("prepare"));
});

test("a tracker change pauses before reading the wrong issue", async t => {
  const { repo } = await setup(t);
  const { saveSource } = await import(mod + "trackers/index.js");
  const { enqueue, followQueue, queueFor } = await import(mod + "queue.js");
  enqueue(repo, sourceFor(repo), [issue(6)]);
  saveSource(repo, { tracker: github, config: { project: "other/project" } });
  const cx = context();
  followQueue(cx);
  await cx.settle();
  assert.ok(queueFor(repo).paused);
  assert.match(app.notices.at(-1).body, /tracker changed/);
  assert.ok(!app.ran.some(line => line.startsWith("gh ")));
});

test("a batch and the queue can start behind a worktree directory symlink", async t => {
  const { repo, dir, root } = await setup(t);
  const { saveSource } = await import(mod + "trackers/index.js");
  const { enqueue, followQueue } = await import(mod + "queue.js");
  const { StartSeveral } = await import(mod + "startseveral.js");
  const source = sourceFor(repo);
  saveSource(repo, source);
  run(root, "remote", "remove", "origin");
  mkdirSync(join(dir, "trees"));
  symlinkSync(join(dir, "trees"), join(dir, "link"));
  writeFileSync(join(dir, "settings.json"), JSON.stringify({ worktrees: { directory: join(dir, "link") } }));
  t.mock.method(github, "client", () => ({ read: async id => issue(id) }));
  const cx = context();
  const batch = new StartSeveral(repo, () => {});
  batch.start(cx, source, { now: [issue(6)], later: [] });
  await cx.settle();
  enqueue(repo, source, [issue(7)]);
  followQueue(cx);
  await cx.settle();
  assert.equal(app.started.length, 2);
});

test("a queued issue keeps its waiting agent, worktree, action and Out", async t => {
  const { repo, tree } = await setup(t);
  const { enqueue, queueFor } = await import(mod + "queue.js");
  const { role, press } = await board(t, repo);
  enqueue(repo, sourceFor(repo), [issue(5)]);
  app.agents = [{ address: "t1", status: "blocked", program: { name: "Claude" }, space: "s" }];
  app.panes = [{ terminal: "t1", cwd: tree, branch: "issue/5/fix-it" }];
  assert.equal(column(role, "needs")[0]?.tree.path, tree);
  assert.match(textOf(byId(role.render(), "board-go-" + tree)), /Reply/);
  press("queue-pause");
  assert.ok(queueFor(repo).paused);
  press("queue-out-5");
  assert.equal(queueFor(repo).items.length, 0);
  assert.equal(column(role, "needs").length, 1);
});

test("closing Issues or the map releases a cancelled start without a finally", async t => {
  const { repo } = await setup(t);
  const { PanelFrame } = await import(mod + "panelframe.js");
  const queue = await import(mod + "queue.js");
  const panel = new IssuesPanel();
  const frame = new PanelFrame("issues", "Issues", panel);
  const cx = { spawn() {}, notify() {} };
  app.checking = true;
  frame.init(cx);
  panel.show(repo);
  panel.several.start(cx, sourceFor(repo), { now: [issue(6)], later: [issue(7)] });
  assert.equal(queue.reserve(repo), null);
  frame.close();
  const owner = {};
  queue.followQueue(cx, owner);
  assert.equal(queue.reserve(repo), null);
  queue.releaseOwned(owner);
  const release = queue.reserve(repo);
  assert.ok(release);
  release();
});

test("a full repository avoids repeated Git reads but reacts when the agent finishes", async t => {
  const { repo, tree } = await setup(t);
  const { enqueue, followQueue } = await import(mod + "queue.js");
  const { cx } = await board(t, repo, { read: async id => ({ ...issue(id), open: false }) });
  setShared("command-chair.agent-limit", 1);
  app.agents = [{ address: "t1", status: "working" }];
  app.panes = [{ terminal: "t1", cwd: tree, branch: "issue/5/fix-it" }];
  enqueue(repo, sourceFor(repo), [issue(6)]);
  const tick = async () => { followQueue(cx); await cx.settle(); };
  await tick();
  app.ran = [];
  await tick();
  await tick();
  assert.equal(app.ran.length, 0);
  app.agents[0].status = "done";
  await tick();
  assert.match(shared("command-chair.log")[0].note, /closed/);
});

for (const mode of ["pause", "copy failure", "new work"]) {
  test("retry after " + mode + " during a queued checkout respects the worktree", async t => {
    const { repo, dir, root } = await setup(t);
    const { saveSource } = await import(mod + "trackers/index.js");
    const { enqueue, followQueue, queueFor, pauseQueue } = await import(mod + "queue.js");
    const { saveSetting } = await import(mod + "reposettings.js");
    const source = sourceFor(repo);
    saveSource(repo, source);
    saveSetting("command-chair.setup", repo, { command: "prepare", copy: [] });
    run(root, "remote", "remove", "origin");
    writeFileSync(join(dir, "settings.json"), JSON.stringify({ worktrees: { directory: join(dir, "trees") } }));
    t.mock.method(github, "client", () => ({ read: async id => issue(id) }));
    app.before = line => {
      if (mode === "copy failure") {
        if (line.startsWith("sh -c") && line.includes("cp -R")) throw new Error("Copy failed");
      } else if (line.includes("worktree add")) pauseQueue(repo, true);
    };
    t.after(() => { app.before = null; });
    const cx = context();
    enqueue(repo, source, [issue(6)]);
    followQueue(cx);
    await cx.settle();
    assert.equal(queueFor(repo).paused, true);
    assert.equal(app.started.length, 0);
    app.before = null;
    if (mode === "new work") writeFileSync(join(dir, "trees/a/issue-6-issue-6/first"), "keep");
    pauseQueue(repo, false);
    followQueue(cx);
    await cx.settle();
    assert.equal(queueFor(repo).items.length, 0);
    if (mode === "new work") {
      assert.equal(app.started.length, 0);
      assert.match(shared("command-chair.log")[0].note, /worktree/);
    } else {
      assert.equal(app.started.length, 1);
      assert.ok(app.started[0][1].argv.includes("prepare"));
    }
  });
}

test("narrowing reads nothing and the Needs you warning clears just the words", async t => {
  const { repo, tree } = await setup(t);
  let lists = 0;
  const { role, press, cx } = await board(t, repo, { list: async () => { lists++; return [issue(5), issue(6)]; } });
  app.agents = [{ address: "t1", status: "blocked", space: "s" }];
  app.panes = [{ terminal: "t1", cwd: tree, branch: "issue/5/fix-it" }];
  app.ran = [];
  role.find.type("#6", cx);
  assert.match(textOf(role.render()), /1 more needs you/);
  assert.equal(byId(role.render(), "board-card-" + tree), undefined);
  press("board-active");
  t.after(() => setShared("command-chair.board-active", null));
  press("board-show-needs");
  assert.equal(role.find.value(), "");
  assert.ok(byId(role.render(), "board-card-" + tree));
  assert.equal(byId(role.render(), "board-card-#6"), undefined);
  assert.equal(shared("command-chair.board-active"), true);
  await cx.settle();
  assert.equal(lists, 1);
  assert.deepEqual(app.ran, []);
});

test("the simulation finds queued cards and warns about a hidden waiting agent", async t => {
  await setup(t);
  const { toggleDemo } = await import(mod + "state.js");
  const { demoRoot } = await import(mod + "demorepo.js");
  await toggleDemo();
  t.after(() => toggleDemo());
  setShared("command-chair.demo", 3);
  const cx = context();
  const role = new BoardRole();
  app.checking = true;
  role.init(cx);
  role.finder.repo = { main: demoRoot(), root: demoRoot(), name: "storefront", on: null };
  role.show(role.finder.repo);
  role.trees = [];
  role.listed.issues = [issue(131)];
  app.ran = [];
  role.find.type("#112", cx);
  const drawn = role.render();
  assert.match(textOf(byId(drawn, "board-card-#112")), /Queued, 2nd/);
  assert.match(textOf(drawn), /1 more needs you/);
  role.find.type("webhooks", cx);
  assert.match(textOf(byId(role.render(), "board-column-needs")), /Refund webhooks/);
  assert.deepEqual([app.ran, app.started, app.sent], [[], [], []]);
});

test("a helper without a pane, started in an issue's worktree, is that card's agent", async (t) => {
  const { repo, tree } = await setup(t);
  app.agents = [{ address: "t1", status: "working", program: { name: "Claude" }, space: "s" }];
  app.panes = [{ terminal: "t1", branch: "main", cwd: "/elsewhere" }];
  app.terminals = [{ address: "t9", parent: "t1", name: "builder", state: "live", status: "working", cwd: tree }];
  t.after(() => { app.terminals = []; });
  const { role } = await board(t, repo);
  const columns = Object.fromEntries(role.columns().map((c) => [c.id, c.cards.map((card) => [card.key, card.agent?.id])]));
  assert.deepEqual(columns.working, [["#5", "t9"]]);
  app.terminals[0].state = "finished";
  assert.deepEqual(role.agents(), []);
});
