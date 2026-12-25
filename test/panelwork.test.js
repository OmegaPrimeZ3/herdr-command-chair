import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

const at = (file) => new URL(file, import.meta.url).href;
const stubs = JSON.stringify({ herdr: at("./app-stub.js"), "gpui-kit": at("./gpui-stub.js"), "gpui-base": at("./gpui-stub.js") });
register(`data:text/javascript,const stubs = ${encodeURIComponent(stubs)}; export const resolve = (name, at, next) => stubs[name] ? { url: stubs[name], shortCircuit: true } : next(name, at);`);
const { post, runOutbox } = await import("../mods/command-chair/outbox.js");
const { app, setShared, shared } = await import("./app-stub.js");
const { byId, textOf } = await import("./gpui-stub.js");
const mod = "../mods/command-chair/";
const { GitPanel } = await import(`${mod}gitpanel.js`);
const { IssuesPanel } = await import(`${mod}issuespanel.js`);
const { PanelFrame } = await import(`${mod}panelframe.js`);
const { MessageRole } = await import(`${mod}message.js`);
const { TrackerSetup } = await import(`${mod}trackersetup.js`);
const { collisions, readCollisions } = await import(`${mod}collisions.js`);
const { findRepo, place } = await import(`${mod}repo.js`);
const { github } = await import(`${mod}trackers/github.js`);
const { saveSource } = await import(`${mod}trackers/index.js`);
const { toggleDemo } = await import(`${mod}state.js`);
const { isDemo } = await import(`${mod}demoswitch.js`);

/** A `cx` whose timers run by hand. `settle()` waits for everything started. */
function context() {
  let tasks = [];
  const cx = {
    draws: 0, timers: [],
    notify() { cx.draws += 1; },
    spawn(work) { tasks.push(work(cx)); },
    timer: { every: (_ms, work) => cx.timers.push(work) },
    async settle() {
      runOutbox(cx);
      while (tasks.length) await Promise.all(tasks.splice(0));
    },
  };
  return cx;
}
function gate() {
  let open;
  const opened = new Promise((resolve) => { open = resolve; });
  return { opened, open };
}
async function until(what) {
  for (let i = 0; !what(); i += 1) {
    assert.ok(i < 1000, `Never happened: ${what}`);
    await new Promise(setImmediate);
  }
}

function folder(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "command-chair-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  Object.assign(app, { agents: [], panes: [], spaces: [], focused: null, before: null, active: true, ran: [], saved: [], notices: [] });
  return dir;
}
const run = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();

/** A repository with one commit. With `remote` it's pushed to one, which isn't on any known host. */
function makeRepo(dir, name, { remote = false } = {}) {
  const root = join(dir, name);
  run(dir, "init", "-q", "-b", "main", name);
  for (const [key, value] of [["user.name", "t"], ["user.email", "t@example.com"], ["commit.gpgsign", "false"]]) run(root, "config", key, value);
  writeFileSync(join(root, "a.txt"), "one\n");
  run(root, "add", ".");
  run(root, "commit", "-qm", "First");
  if (remote) {
    run(dir, "init", "-q", "--bare", "-b", "main", `${name}.git`);
    run(root, "remote", "add", "origin", join(dir, `${name}.git`));
    run(root, "push", "-qu", "origin", "main");
  }
  return { root, git: (...args) => run(root, ...args), found: () => findRepo({ tries: [root], on: null }) };
}
async function gitPanel(repo) {
  const cx = context();
  const panel = new GitPanel();
  panel.init(cx);
  const show = async (repo) => {
    panel.show(repo);
    if (repo) panel.tick(cx);
    await cx.settle();
  };
  await show(repo);
  return { cx, panel, show };
}

test("commit and push finishes after the person has left, and only what was sent is dropped", async (t) => {
  const dir = folder(t);
  const [a, b] = [makeRepo(dir, "a", { remote: true }), makeRepo(dir, "b")];
  writeFileSync(join(a.root, "a.txt"), "two\n");
  a.git("add", ".");
  const { cx, panel, show } = await gitPanel(await a.found());
  panel.changes.message.set_value("Second");
  const wait = gate();
  app.before = (line) => (line.includes("commit -m") ? wait.opened : null);
  panel.changes.commit(cx, { thenPush: true });
  panel.show(await b.found());
  assert.equal(panel.busy, null, "another repository isn't held up");
  panel.changes.message.set_value("For b");
  wait.open();
  await cx.settle();
  assert.equal(a.git("log", "-1", "--format=%s", "origin/main"), "Second");
  assert.equal(panel.changes.message.value(), "For b");
  await show(await a.found());
  assert.equal(panel.changes.message.value(), "");
  assert.deepEqual(app.notices, []);
});

test("a failure elsewhere is reported by name, and its message is kept", async (t) => {
  const dir = folder(t);
  const [a, b] = [makeRepo(dir, "a"), makeRepo(dir, "b")];
  const { cx, panel, show } = await gitPanel(await a.found());
  panel.changes.message.set_value("Second");
  const wait = gate();
  panel.act(cx, "Committing", async () => {
    await wait.opened;
    throw new Error("The hook said no");
  });
  panel.show(await b.found());
  wait.open();
  await cx.settle();
  assert.deepEqual(app.notices.map((n) => [n.title, n.body]), [["a: Committing didn't work", "The hook said no"]]);
  assert.equal(panel.error, null);
  await show(await a.found());
  assert.equal(panel.changes.message.value(), "Second");
});

test("coming back to a repository finds its action still running", async (t) => {
  const dir = folder(t);
  const [a, b] = [makeRepo(dir, "a"), makeRepo(dir, "b")];
  const { cx, panel } = await gitPanel(await a.found());
  const wait = gate();
  let second = false;
  panel.act(cx, "Pushing", async () => {
    await wait.opened;
    throw new Error("Refused");
  });
  panel.show(await b.found());
  panel.show(await a.found());
  assert.equal(panel.busy, "Pushing");
  panel.act(cx, "Pulling", async () => { second = true; });
  panel.tick(cx); // Nothing has been read yet, so this isn't held up.
  await until(() => panel.status);
  wait.open();
  await cx.settle();
  assert.deepEqual([second, panel.busy, panel.error, app.notices], [false, null, "Refused", []]);
});

test("a kept pull request message is brought up to date with the commits", async (t) => {
  const dir = folder(t);
  const [a, b] = [makeRepo(dir, "a"), makeRepo(dir, "b")];
  a.git("remote", "add", "origin", "https://github.com/some/thing.git");
  a.git("switch", "-qc", "feat/x");
  a.git("commit", "-q", "--allow-empty", "-m", "Add x");
  const { cx, panel, show } = await gitPanel(await a.found());
  const open = async () => {
    panel.open(cx, "pr");
    await cx.settle();
  };
  await open();
  const { title, body } = panel.prForm.fields;
  assert.deepEqual([title.value(), body.value()], ["Add x", "- Add x"]);
  title.set_value("My words");
  body.set_value("Why\n\n- Add x\n\nThanks");
  await show(await b.found());
  a.git("commit", "-q", "--allow-empty", "-m", "Fix x");
  await show(await a.found());
  await open();
  assert.deepEqual([title.value(), body.value()], ["My words", "Why\n\n- Add x\n- Fix x\n\nThanks"]);
  panel.prForm.fields.drop();
  panel.close();
  await open();
  assert.deepEqual([title.value(), body.value()], ["X", "- Add x\n- Fix x"]);
});

test("a kept merge message is only for the same branch", async (t) => {
  const dir = folder(t);
  const [a, b] = [makeRepo(dir, "a"), makeRepo(dir, "b")];
  for (const name of ["x", "y"]) {
    a.git("switch", "-qc", name, "main");
    a.git("commit", "-q", "--allow-empty", "-m", `Add ${name}`);
  }
  a.git("switch", "-q", "main");
  const { cx, panel, show } = await gitPanel(await a.found());
  const open = async (name) => {
    panel.open(cx, "merge", name);
    await cx.settle();
  };
  const { title } = panel.mergeForm.fields;
  await open("x");
  title.set_value("Bring in x");
  await show(await b.found());
  await show(await a.found());
  await open("y");
  assert.equal(title.value(), "Merge y into main");
  await open("x");
  assert.equal(title.value(), "Bring in x");
});

test("the Git panel reads only the status while nothing changes", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1e12 });
  const a = makeRepo(folder(t), "a");
  const { cx, panel } = await gitPanel(await a.found());
  const tick = async (ms = 4000) => {
    app.ran = [];
    t.mock.timers.tick(ms);
    panel.tick(cx);
    await cx.settle();
    return app.ran.length;
  };
  assert.equal(await tick(), 1);
  let count = 0;
  for (let i = 0; i < 15; i += 1) count += await tick();
  assert.ok(count <= 23, `${count} in a minute`);

  a.git("commit", "-q", "--allow-empty", "-m", "Second");
  await tick();
  assert.equal(panel.status.log[0].subject, "Second");
  a.git("switch", "-qc", "x");
  writeFileSync(join(a.root, "a.txt"), "x\n");
  a.git("commit", "-qam", "x");
  a.git("switch", "-q", "main");
  writeFileSync(join(a.root, "a.txt"), "main\n");
  a.git("commit", "-qam", "main");
  assert.throws(() => a.git("merge", "x"));
  await tick();
  assert.match(panel.merging.message, /^Merge branch 'x'/);
  a.git("merge", "--abort");
  await tick();
  assert.equal(panel.merging, null);

  writeFileSync(join(a.root, "a.txt"), "aside\n");
  panel.act(cx, "Stashing", async () => a.git("stash"));
  await cx.settle();
  assert.equal(panel.stashes.length, 1, "everything is read after an action");
});

/** The Issues panel on a repository whose tracker answers with `client`. */
async function issuesPanel(t, repo, client = {}) {
  t.mock.method(github, "client", () => ({ list: async () => [], read: async (id) => issue(id), ...client }));
  const cx = context();
  const panel = new IssuesPanel();
  panel.init(cx);
  panel.show(repo);
  panel.tick(cx);
  await cx.settle();
  return { cx, panel };
}
const issue = (id) => ({ id, key: `#${id}`, title: `Issue ${id}`, labels: [], people: [], updated: "2026-01-01", open: true, author: "a", body: "", comments: [] });
function onGithub(dir, name) {
  const repo = makeRepo(dir, name);
  repo.git("remote", "add", "origin", `https://github.com/some/${name}.git`);
  return repo.found();
}

test("a new issue and a comment are kept per repository and issue", async (t) => {
  const dir = folder(t);
  const [a, b] = [await onGithub(dir, "a"), await onGithub(dir, "b")];
  const { cx, panel } = await issuesPanel(t, a);
  panel.open(cx, { view: "new" });
  panel.title.set_value("Title");
  panel.body.set_value("Body");
  panel.open(cx, { view: "issue", id: 1 });
  panel.reply.set_value("On 1");
  panel.open(cx, { view: "issue", id: 2 });
  assert.equal(panel.reply.value(), "");
  panel.show(b);
  assert.deepEqual([panel.title.value(), panel.body.value()], ["", ""]);
  panel.open(cx, { view: "issue", id: 1 });
  assert.equal(panel.reply.value(), "");
  panel.show(a);
  assert.deepEqual([panel.title.value(), panel.body.value()], ["Title", "Body"]);
  panel.open(cx, { view: "issue", id: 1 });
  assert.equal(panel.reply.value(), "On 1");
  await cx.settle();
});

test("an issue action that ends late leaves other drafts and views alone", async (t) => {
  const dir = folder(t);
  const wait = gate();
  const { cx, panel } = await issuesPanel(t, await onGithub(dir, "a"), { comment: () => wait.opened, create: () => wait.opened });
  const press = (id) => byId(panel.render(), id).press(cx);
  panel.open(cx, { view: "issue", id: 1 });
  await cx.settle();
  panel.reply.set_value("On 1");
  press("issue-comment");
  panel.open(cx, { view: "issue", id: 2 });
  panel.reply.set_value("On 2");
  await until(() => panel.issue?.id === 2); // Read while the comment is still being sent.
  assert.equal(panel.busy, "Commenting");
  wait.open();
  await cx.settle();
  assert.equal(panel.reply.value(), "On 2");
  panel.open(cx, { view: "issue", id: 1 });
  assert.equal(panel.reply.value(), "", "the one sent is gone");
  await cx.settle();

  panel.open(cx, { view: "new" });
  panel.title.set_value("New");
  press("issue-create");
  panel.open(cx, { view: "issue", id: 2 });
  await cx.settle();
  assert.deepEqual([panel.at, panel.title.value()], [{ view: "issue", id: 2 }, ""]);
  panel.open(cx, { view: "new" });
  panel.title.set_value("Another");
  press("issue-create");
  await cx.settle();
  assert.equal(panel.at.view, "list");
});

test("with no tracker the panel offers to set one up, and takes it up once saved", async (t) => {
  const repo = await makeRepo(folder(t), "a").found();
  const opened = [];
  app.launch = { openOverlay: (spec) => opened.push(spec) };
  t.after(() => { app.launch = null; });
  const { cx, panel } = await issuesPanel(t, repo);
  assert.equal(panel.at.view, "none");
  byId(panel.render(), "issues-set-up").press(cx);
  assert.deepEqual([opened[0].props.section, opened[0].props.repo.root], ["tracker", repo.root]);
  saveSource(repo, { tracker: github, config: { project: "some/a" } });
  panel.tick(cx);
  await cx.settle();
  assert.deepEqual([panel.at.view, panel.issues], ["list", []]);
  byId(panel.render(), "issues-setup").press(cx);
  assert.equal(opened[1].props.section, "tracker");
  saveSource(repo, null);
  panel.tick(cx);
  await cx.settle();
  assert.deepEqual([panel.at.view, panel.readError], ["none", null]);
});

test("another tracker or project is never sent the words searched for in the old one", async (t) => {
  const repo = await makeRepo(folder(t), "a").found();
  const asked = [];
  saveSource(repo, { tracker: github, config: { project: "some/a" } });
  const { cx, panel } = await issuesPanel(t, repo, { list: async (_mine, words) => { asked.push(words); return []; } });
  panel.find.set_value("secret");
  panel.search(cx);
  await cx.settle();
  saveSource(repo, { tracker: github, config: { project: "some/a" } });
  panel.tick(cx);
  await cx.settle();
  assert.equal(panel.find.value(), "secret", "saved again as it was, the search stays");
  asked.length = 0;
  saveSource(repo, { tracker: github, config: { project: "some/other" } });
  panel.tick(cx);
  await cx.settle();
  assert.deepEqual([asked, panel.words, panel.find.value()], [[""], "", ""]);
});

test("a terminal in a dialog doesn't move the panels", async (t) => {
  const dir = folder(t);
  const [a, b] = [makeRepo(dir, "a"), makeRepo(dir, "b")];
  const shown = [];
  const cx = context();
  app.panes = [{ pane: "p1", terminal: "t1", cwd: a.root }];
  app.focused = { pane: "p1", terminal: "t1", cwd: a.root };
  new PanelFrame("git", "Git", { init() {}, show: (repo) => shown.push(repo?.name), tick() {} }).init(cx);
  await cx.settle();
  app.focused = { pane: null, terminal: "t2", cwd: b.root };
  assert.equal(place(), null);
  cx.timers[0](cx);
  await cx.settle();
  assert.deepEqual(shown, ["a"]);
  app.focused = { pane: null, terminal: null, cwd: b.root }; // A space without terminals.
  cx.timers[0](cx);
  await cx.settle();
  assert.deepEqual(shown, ["a", "b"]);
});

test("a repository made after looking is found, while the window is active", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1e12 });
  const dir = folder(t);
  mkdirSync(join(dir, "later"));
  const cx = context();
  app.panes = [{ pane: "p1", terminal: "t1", cwd: join(dir, "later") }];
  app.focused = { pane: "p1", terminal: "t1", cwd: join(dir, "later") };
  const frame = new PanelFrame("git", "Git", { init() {}, show() {}, tick() {} });
  frame.init(cx);
  await cx.settle();
  const later = async (ms) => {
    app.ran = [];
    t.mock.timers.tick(ms);
    cx.timers[0](cx);
    await cx.settle();
    return app.ran.length;
  };
  const { draws } = cx;
  assert.equal(await later(9000), 0);
  assert.ok(await later(1000) > 0);
  assert.equal(cx.draws, draws, "nothing new, nothing drawn");
  makeRepo(dir, "later");
  app.active = false;
  assert.equal(await later(10000), 0);
  app.active = true;
  await later(0);
  assert.equal(frame.repo.name, "later");
});

test("starting the simulation twice keeps the person's log", async (t) => {
  const dir = folder(t);
  const before = process.env.HERDR_APP_HOME;
  process.env.HERDR_APP_HOME = dir;
  t.after(() => {
    if (before === undefined) delete process.env.HERDR_APP_HOME;
    else process.env.HERDR_APP_HOME = before;
  });
  const log = [{ id: "a", at: 1 }];
  setShared("command-chair.log", log);
  await Promise.all([toggleDemo(), toggleDemo()]);
  assert.ok(isDemo());
  await toggleDemo();
  assert.deepEqual([isDemo(), shared("command-chair.log")], [false, log]);
});

test("the Keychain is asked every few seconds, never twice at once", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1e12 });
  folder(t);
  const cx = context();
  const setup = new TrackerSetup();
  setup.show({ root: "/r", main: "/r", on: null, remote: { host: "gitlab.com", path: "some/a" } });
  setup.choose([...setup.inputs.keys()].find((tracker) => tracker.id === "gitlab"));
  const wait = gate();
  app.before = () => wait.opened;
  const asked = () => app.ran.filter((line) => line.startsWith("security")).length;
  for (let i = 0; i < 10; i += 1) {
    setup.tick(cx);
    t.mock.timers.tick(1000);
  }
  assert.equal(asked(), 1);
  wait.open();
  await cx.settle();
  for (let i = 0; i < 12; i += 1) {
    setup.tick(cx);
    await cx.settle();
    t.mock.timers.tick(1000);
  }
  assert.equal(asked(), 4);
});

test("a message is saved now and then, and when the box closes", (t) => {
  folder(t);
  setShared("command-chair.draft", null);
  app.saved = [];
  app.props = { terminal: null, overlay: "o" };
  const cx = context();
  const box = new MessageRole();
  box.init(cx);
  for (const text of ["H", "He", "Hel"]) box.text.type(text, cx);
  assert.deepEqual([app.saved.length, cx.draws], [0, 1]);
  cx.timers[0](cx);
  cx.timers[0](cx);
  assert.deepEqual([app.saved.length, shared("command-chair.draft")], [1, "Hel"]);
  box.text.type("Hello", cx);
  box.close();
  assert.equal(shared("command-chair.draft"), "Hello");
});

test("comparing worktrees takes few processes, however many there are", async (t) => {
  const dir = folder(t);
  const main = makeRepo(dir, "a");
  const trees = Array.from({ length: 10 }, (_, i) => join(dir, `w${i}`));
  trees.forEach((path, i) => main.git("worktree", "add", "-q", "-b", `w${i}`, path));
  const work = (count) => {
    app.agents = trees.slice(0, count).map((_, i) => ({ address: `t${i}`, status: "working" }));
    app.panes = trees.slice(0, count).map((cwd, i) => ({ pane: `p${i}`, terminal: `t${i}`, cwd }));
  };
  const minute = async () => {
    app.ran = [];
    for (let i = 0; i < 6; i += 1) await readCollisions();
    return app.ran.length;
  };
  work(2);
  writeFileSync(join(trees[0], "new.txt"), "0");
  run(trees[1], "commit", "-q", "--allow-empty", "-m", "Empty");
  writeFileSync(join(trees[1], "new.txt"), "1");
  run(trees[1], "add", ".");
  run(trees[1], "commit", "-qm", "Add it");
  await readCollisions();
  assert.deepEqual(collisions(), [{ a: "t0", b: "t1", files: ["new.txt"] }]);
  assert.equal(await minute(), 18);
  main.git("merge", "-q", "w1"); // The trunk has it now, so only the other one changes it.
  await readCollisions();
  assert.deepEqual(collisions(), []);

  work(10);
  writeFileSync(join(trees[9], "new.txt"), "9");
  await minute();
  assert.deepEqual(collisions(), [{ a: "t0", b: "t9", files: ["new.txt"] }]);
  assert.equal(await minute(), 30);
});

test("a rebase that stopped is named, until it's over", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1e12 });
  const a = makeRepo(folder(t), "a");
  a.git("switch", "-qc", "x");
  writeFileSync(join(a.root, "a.txt"), "x\n");
  a.git("commit", "-qam", "x");
  a.git("switch", "-q", "main");
  writeFileSync(join(a.root, "a.txt"), "main\n");
  a.git("commit", "-qam", "main");
  a.git("switch", "-q", "x");
  const { cx, panel } = await gitPanel(await a.found());
  const tick = async () => {
    t.mock.timers.tick(4000);
    panel.tick(cx);
    await cx.settle();
  };
  assert.throws(() => a.git("rebase", "main"));
  await tick();
  assert.equal(panel.operation.doing, "Rebasing x onto main");
  assert.equal(panel.merging, null);
  a.git("rebase", "--abort");
  await tick();
  assert.equal(panel.operation, null);
});

test("a remote added to the repository on screen is noticed", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1e12 });
  const a = makeRepo(folder(t), "a");
  app.focused = { pane: "p1", cwd: a.root };
  app.panes = [{ pane: "p1", cwd: a.root }];
  const cx = context();
  const shown = [];
  const frame = new PanelFrame("git", "Git", { init() {}, show: (repo) => shown.push(repo?.remote ?? null), tick() {} });
  frame.init(cx);
  await cx.settle();
  a.git("remote", "add", "origin", "git@github.com:o/r.git");
  t.mock.timers.tick(31000);
  frame.watch(cx);
  await cx.settle();
  assert.deepEqual(shown, [null, { host: "github.com", path: "o/r" }]);
});

test("turns in subfolders respect the checkpoint switch and restore asks twice", async (t) => {
  const { watchStarts } = await import(`${mod}checkpoints.js`);
  const { CheckpointList } = await import(`${mod}checkpointlist.js`);
  const { CheckpointSetup } = await import(`${mod}checkpointsetup.js`);
  const { root, found, git } = makeRepo(folder(t), "turn");
  const repo = await found();
  const cwd = join(root, "src");
  mkdirSync(cwd);
  app.panes = [{ terminal: "t1", cwd }];
  const cx = context();
  const event = { kind: "start", body: { id: "t1", status: "working", name: "Test", hasPane: true } };
  const turn = async () => { watchStarts(cx, [event]); await cx.settle(); };
  const setup = new CheckpointSetup();
  setup.show(repo);
  await turn();
  assert.equal(git("for-each-ref", "refs/command-chair"), "");
  byId(setup.render({}), "setup-checkpoints").press(cx);
  await turn();
  byId(setup.render({}), "setup-checkpoints").press(cx);
  writeFileSync(join(root, "a.txt"), "later");
  await turn();
  const dialog = new CheckpointList();
  app.props = { repo };
  dialog.init(cx);
  await cx.settle();
  assert.equal(dialog.view.rows.length, 1);
  byId(dialog.render(), "checkpoint-restore-0").press(cx);
  assert.match(git("diff"), /later/);
  byId(dialog.render(), "checkpoint-confirm").press(cx);
  await cx.settle();
  assert.equal(git("diff"), "");
  assert.equal(dialog.view.rows.length, 2);
});

test("going back past ignore rules asks again with the names, and Cancel forgets the answer", async (t) => {
  const { checkpoint } = await import(`${mod}checkpoint.js`);
  const { CheckpointList } = await import(`${mod}checkpointlist.js`);
  const { root, found } = makeRepo(folder(t), "uncover");
  const repo = await found();
  await checkpoint(repo, "Test");
  writeFileSync(join(root, ".gitignore"), "secret\n");
  writeFileSync(join(root, "secret"), "mine");
  app.panes = [];
  app.props = { repo };
  const cx = context();
  const dialog = new CheckpointList();
  dialog.init(cx);
  await cx.settle();
  const press = async (id) => { byId(dialog.render(), id).press(cx); await cx.settle(); };
  const asks = () => /Git ignores secret now/.test(textOf(dialog.render()));
  await press("checkpoint-restore-0");
  assert.ok(!asks());
  await press("checkpoint-confirm");
  assert.ok(asks());
  await press("checkpoint-cancel");
  await press("checkpoint-restore-0");
  await press("checkpoint-confirm");
  assert.ok(asks());
  assert.ok(existsSync(join(root, ".gitignore")));
  await press("checkpoint-confirm");
  assert.match(textOf(dialog.render()), /Restored/);
  assert.ok(!existsSync(join(root, ".gitignore")));
  assert.ok(existsSync(join(root, "secret")));
});

test("a timeout is logged once, and simulated turns and restores start no program", async (t) => {
  const { watchStarts } = await import(`${mod}checkpoints.js`);
  const { CheckpointList } = await import(`${mod}checkpointlist.js`);
  const { setDemoStep } = await import(`${mod}demoswitch.js`);
  const { logEntries } = await import(`${mod}state.js`);
  const { root, found } = makeRepo(folder(t), "timeout");
  app.props = { repo: await found() };
  app.panes = [{ terminal: "t2", cwd: root }];
  const { enabled, toggle } = await import(`${mod}checkpoints.js`);
  const on = await (await import(`${mod}repo.js`)).findRepo({ tries: [root], on: null });
  if (!enabled(on)) toggle(on);
  const cx = context();
  const event = { kind: "start", body: { id: "t2", status: "working", name: "Test", hasPane: true } };
  app.before = (line) => { if (line.startsWith("bash ")) throw new Error("timed out"); };
  for (let i = 0; i < 2; i++) {
    watchStarts(cx, [event]);
    await cx.settle();
  }
  assert.equal(logEntries().filter((e) => e.id === "t2" && e.message?.includes("20 seconds")).length, 1);
  app.ran = [];
  setDemoStep(0);
  t.after(() => setDemoStep(null));
  watchStarts(cx, [event]);
  const dialog = new CheckpointList();
  dialog.init(cx);
  await cx.settle();
  byId(dialog.render(), "checkpoint-restore-0").press(cx);
  byId(dialog.render(), "checkpoint-confirm").press(cx);
  await cx.settle();
  assert.equal(dialog.view.rows[0].count, 0);
  assert.deepEqual(app.ran, []);
});

test("a live helper starts a checkpoint and blocks restore even without a known folder", async (t) => {
  const { watchStarts } = await import(`${mod}checkpoints.js`);
  const { CheckpointList } = await import(`${mod}checkpointlist.js`);
  const { buildFleet, diffFleet } = await import(`${mod}fleet.js`);
  const { root, found } = makeRepo(folder(t), "helper");
  app.props = { repo: await found() };
  app.agents = [{ address: "lead", status: "idle" }];
  app.panes = [{ terminal: "lead", cwd: root }];
  const helper = { address: "child", parent: "lead", status: "working", state: "live", cwd: root };
  app.terminals = [helper];
  t.after(() => { app.terminals = []; });
  const { enabled, toggle } = await import(`${mod}checkpoints.js`);
  const on = await (await import(`${mod}repo.js`)).findRepo({ tries: [root], on: null });
  if (!enabled(on)) toggle(on);
  const cx = context();
  const fleet = buildFleet(app.agents, app.terminals, app.panes);
  watchStarts(cx, diffFleet([], fleet));
  await cx.settle();
  const dialog = new CheckpointList();
  dialog.init(cx);
  await cx.settle();
  assert.equal(dialog.view.rows.length, 1);
  assert.ok(!byId(dialog.render(), "checkpoint-restore-0"));
  delete helper.cwd;
  assert.ok(!byId(dialog.render(), "checkpoint-restore-0"));
  helper.status = "blocked";
  assert.ok(!byId(dialog.render(), "checkpoint-restore-0"));
  helper.status = "error";
  assert.ok(byId(dialog.render(), "checkpoint-restore-0"));
  // Herdr gives the folder as it was typed, Git the real one.
  symlinkSync(root, root + "-link");
  Object.assign(helper, { status: "working", cwd: root + "-link" });
  byId(dialog.render(), "checkpoint-refresh").press(cx);
  await cx.settle();
  assert.ok(!byId(dialog.render(), "checkpoint-restore-0"));
  // Or in another case, on a disk that takes it.
  const typed = join(root, "..", basename(root).toUpperCase());
  if (existsSync(typed)) {
    helper.cwd = typed;
    byId(dialog.render(), "checkpoint-refresh").press(cx);
    await cx.settle();
    assert.ok(!byId(dialog.render(), "checkpoint-restore-0"));
  }
});

test("answering a question stays within the original turn", async (t) => {
  const { watchStarts } = await import(`${mod}checkpoints.js`);
  const { diffFleet } = await import(`${mod}fleet.js`);
  const { root, git } = makeRepo(folder(t), "answers");
  app.panes = [{ terminal: "t1", cwd: root }];
  const { enabled, toggle } = await import(`${mod}checkpoints.js`);
  const on = await (await import(`${mod}repo.js`)).findRepo({ tries: [root], on: null });
  if (!enabled(on)) toggle(on);
  const cx = context();
  const body = { id: "t1", status: "working", name: "Test", hasPane: true };
  watchStarts(cx, diffFleet([], [body]));
  await cx.settle();
  writeFileSync(join(root, "a.txt"), "changed");
  watchStarts(cx, diffFleet([{ ...body, status: "blocked" }], [body]));
  await cx.settle();
  assert.equal(git("for-each-ref", "--format=%(refname)", "refs/command-chair").split("\n").length, 1);
});

test("launch keeps a draft and place, refuses a changed checkout and clears a started task", async (t) => {
  const { LaunchRole } = await import(`${mod}launch.js`);
  const { runPending } = await import(`${mod}launcher.js`);
  const dir = folder(t);
  const { root, git } = makeRepo(dir, "sample");
  const cx = context();
  const started = [];
  app.props = { where: { tries: [root], on: null }, space: "s1" };
  app.launch = {
    knownAgents: async () => [{ name: "Pilot", key: "pilot", run: ["pilot"], installed: true }],
    hc: async () => ({ code: 0, stdout: JSON.stringify({ templates: [{ name: "review", description: "Check code", command: "pilot -r" }] }) }),
    run: (...args) => started.push(args),
    home: dir,
  };
  t.after(() => { delete app.launch; app.props = {}; });
  const open = async () => {
    const box = new LaunchRole();
    box.init(cx);
    await cx.settle();
    return box;
  };
  let box = await open();
  const press = id => byId(box.render(), "launch-" + id).press(cx);
  box.search.type("check code", cx);
  assert.equal(byId(box.render(), "launch-agent-pilot"), undefined);
  press("template-review");
  press("tree");
  box.text.type("Inspect", cx);
  assert.equal(app.saved.length, 0);
  cx.timers[0]();
  cx.timers[0]();
  assert.equal(app.saved.length, 1);
  box.text.type("Inspect tests", cx);
  box.close();
  box = await open();
  assert.deepEqual([box.id, box.tree, box.text.value()], ["template-review", true, "Inspect tests"]);
  press("here");
  press("start");
  runPending(cx);
  await cx.settle();
  assert.match(box.error, /instructions/);
  const templates = join(dir, ".config/herdr-core/templates");
  mkdirSync(templates, { recursive: true });
  writeFileSync(join(templates, "review.md"), "---\nname: review\n---\nRead only.");
  git("switch", "-qc", "other");
  press("start");
  runPending(cx);
  await cx.settle();
  assert.match(box.error, /checkout changed/);
  assert.equal(started.length, 0);
  git("switch", "-q", "main");
  press("start");
  runPending(cx);
  await cx.settle();
  assert.deepEqual(started, [["tab.new", { space: "s1", folder: root, name: "review", argv: ["pilot", "-r"], task: "Read only.\n\n## Your task\n\nInspect tests" }]]);
  assert.equal(shared("command-chair.launch").task, "");
  const previous = process.env.HERDR_APP_HOME;
  t.after(() => {
    if (previous === undefined) delete process.env.HERDR_APP_HOME;
    else process.env.HERDR_APP_HOME = previous;
  });
  process.env.HERDR_APP_HOME = dir;
  writeFileSync(join(dir, "settings.json"), JSON.stringify({ worktrees: { directory: join(dir, "trees") } }));
  setShared("command-chair.setup", { [JSON.stringify([null, root])]: { command: "npm install", copy: [] } });
  box = await open();
  press("agent-pilot");
  press("tree");
  box.text.type("Fix login", cx);
  press("start");
  runPending(cx);
  await cx.settle();
  const [action, args] = started[1];
  assert.equal(action, "space.new");
  assert.equal(run(args.folder, "branch", "--show-current"), "task/fix-login");
  assert.deepEqual(args.argv.slice(-2), ["npm install", "pilot"]);
  assert.equal(args.task, "Fix login");
  setShared("command-chair.demo", 0);
  t.after(() => setShared("command-chair.demo", null));
  app.ran = [];
  delete app.launch;
  box = await open();
  assert.equal(box.menu.demo, true);
  assert.deepEqual(app.ran, []);
});

async function launchBox(t, command) {
  const { LaunchRole } = await import(`${mod}launch.js`);
  const dir = folder(t);
  const { root } = makeRepo(dir, "sample");
  const cx = context();
  app.props = { where: { tries: [root], on: null }, space: "s1" };
  const started = [];
  app.launch = {
    knownAgents: async () => [{ name: "Pilot", key: "pilot", run: ["pilot"], installed: true }],
    hc: async () => ({ code: 0, stdout: JSON.stringify({ templates: command ? [{ name: "review", command }] : [] }) }),
    run: (...args) => started.push(args), home: dir,
  };
  setShared("command-chair.launch", null);
  t.after(() => { delete app.launch; app.props = {}; });
  const box = new LaunchRole();
  box.init(cx);
  await cx.settle();
  box.text.type("Check tests", cx);
  return { box, cx, started, press: id => byId(box.render(), "launch-" + id).press(cx) };
}

test("the map finishes a launch after close and reports a late failure", async (t) => {
  const launcher = await import(`${mod}launcher.js`);
  for (const fail of [false, true]) {
    const { box, cx, started, press } = await launchBox(t);
    const map = context();
    if (fail) app.launch.run = () => { throw new Error("No terminal"); };
    cx.spawn = () => {}; // The closed dialog's tasks never resume.
    press("start");
    const wait = gate();
    app.before = () => wait.opened;
    launcher.runPending(map);
    box.close();
    wait.open();
    await map.settle();
    assert.equal(started.length, fail ? 0 : 1);
    assert.equal(shared("command-chair.launch").task, fail ? "Check tests" : "");
    if (fail) assert.match(app.notices.at(-1).body, /No terminal/);
  }
});

test("starting replaces the editor with a locked task and ignores another Start", async (t) => {
  const { box, press, started, cx } = await launchBox(t);
  press("start");
  assert.equal(byId(box.render(), "launch-task"), undefined);
  press("start");
  const launcher = await import(`${mod}launcher.js`);
  launcher.runPending(cx);
  await cx.settle();
  assert.equal(started.length, 1);
});

test("an unknown missing template program is blocked before opening a tab", async (t) => {
  const { box, press, started } = await launchBox(t, "definitely-not-installed-40 -x");
  press("template-review");
  assert.match(box.menu.list.at(-1).error, /definitely-not-installed-40.*installed/);
  press("start");
  const { pendingLaunch } = await import(`${mod}launcher.js`);
  assert.ok(!pendingLaunch());
  assert.equal(started.length, 0);
});

test("a floating terminal uses the active space folder and machine for launch", async (t) => {
  const { openLaunch } = await import(`${mod}state.js`);
  folder(t);
  app.focused = { terminal: "t9" };
  app.spaces = [{ active: true, id: "s2", folder: "/sample", machine: "remote" }];
  app.launch = { openOverlay: ({ props }) => { app.props = props; } };
  t.after(() => { delete app.launch; app.props = {}; });
  openLaunch();
  assert.deepEqual(app.props.where, { tries: ["/sample"], on: "remote" });
});

test("Saved in Start an agent appends a repository instruction without starting", async t => {
  const { box, cx, started } = await launchBox(t);
  const home = process.env.HERDR_APP_HOME;
  process.env.HERDR_APP_HOME = folder(t);
  t.after(() => {
    if (home === undefined) delete process.env.HERDR_APP_HOME;
    else process.env.HERDR_APP_HOME = home;
  });
  const dir = join(box.menu.repo.root, ".command-chair/instructions");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "check.md"), "# Local\nCheck locally.");
  const press = id => byId(box.render(), "instructions-" + id).press(cx);
  press("open");
  await cx.settle();
  assert.equal(byId(box.render(), "instructions-delete-0"), undefined);
  press("insert-0");
  assert.equal(box.text.value(), "Check tests\n\nCheck locally.");
  assert.deepEqual(started, []);
});

test("Saved in a simulated message can save, edit, rename and delete without running anything", async t => {
  folder(t);
  setShared("command-chair.demo", 0);
  t.after(() => setShared("command-chair.demo", null));
  const box = new MessageRole();
  const cx = context();
  box.init(cx);
  const press = async id => {
    byId(box.render(), "instructions-" + id).press(cx);
    await cx.settle();
  };
  box.text.type("Keep me", cx);
  await press("open");
  await press("new");
  box.picker.name.type("Personal", cx);
  await press("save");
  await press("open");
  await press("manage");
  box.picker.search.type("Personal", cx);
  await press("edit-0");
  assert.equal(box.text.value(), "Keep me");
  box.text.type("", cx);
  await press("edit-0");
  assert.equal(box.text.value(), "Keep me");
  box.text.type("Updated", cx);
  await press("update");
  assert.equal(box.text.value(), "");
  await press("open");
  await press("manage");
  box.picker.search.type("Updated", cx);
  await press("edit-0");
  await press("cancel");
  assert.equal(box.text.value(), "");
  await press("open");
  await press("manage");
  box.picker.search.type("Updated", cx);
  await press("edit-0");
  box.text.type("Keep my changes", cx);
  await press("cancel");
  assert.equal(box.text.value(), "Keep my changes");
  await press("open");
  await press("manage");
  box.picker.search.type("Updated", cx);
  await press("rename-0");
  box.picker.name.type("Changed", cx);
  await press("save");
  await press("open");
  await press("manage");
  box.picker.search.type("Changed", cx);
  await press("delete-0");
  await press("confirm");
  assert.equal(box.picker.items.some(i => i.name === "Changed"), false);
  assert.deepEqual(app.ran, []);
});

test("Message uses the recipient's checkout and machine, falling back to the active space", async t => {
  folder(t);
  const { openMessage } = await import(mod + "state.js");
  app.launch = { openOverlay: ({ props }) => { app.props = props; } };
  t.after(() => { delete app.launch; app.props = {}; });
  app.spaces = [{ id: "a", active: true, folder: "/A" }, { id: "b", machine: "remote" }];
  app.focused = { pane: "p1", cwd: "/A" };
  app.agents = [{ address: "t2", space: "b" }];
  app.panes = [{ terminal: "t2", cwd: "/B" }];
  openMessage("t2");
  assert.deepEqual(app.props.where, { tries: ["/B"], on: "remote" });
  app.focused = { terminal: "floating", pane: null };
  openMessage(null);
  assert.deepEqual(app.props.where, { tries: ["/A"], on: null });
});

test("Git predicts once per commit pair and asks only on click, after checking both tips", async t => {
  const { root, git, found } = makeRepo(folder(t), "forecast");
  git("branch", "feature");
  for (const branch of ["main", "feature"]) {
    git("switch", branch);
    writeFileSync(join(root, "a.txt"), branch);
    git("commit", "-qam", branch);
  }
  app.sent = [];
  app.agents = [{ address: "t1", status: "idle", title: "Writer" }];
  app.panes = [{ terminal: "t1", cwd: root, branch: "feature" }];
  const { panel, cx } = await gitPanel(await found());
  const tick = async () => { panel.tick(cx); await cx.settle(); };
  const probes = () => app.ran.filter(line => line.includes("merge-tree")).length;
  app.active = false;
  await tick();
  assert.equal(probes(), 0);
  app.active = true;
  await tick();
  await tick();
  assert.equal(probes(), 1);
  assert.deepEqual(app.sent, []);
  panel.open(cx, "worktrees");
  await cx.settle();
  await tick();
  assert.match(textOf(byId(panel.render(), "git-worktree-" + root)), /Conflicts with main/);
  assert.equal(probes(), 1, "the list reuses the panel's result");
  panel.close();
  const ask = () => byId(panel.render(), "git-forecast-ask").press(cx);
  ask();
  await cx.settle();
  assert.equal(app.sent[0][0], "t1");
  assert.match(app.sent[0][1], /Merge "refs\/heads\/main" into "feature".*a.txt.*tests.*commit.*push/i);
  git("branch", "-f", "main", "HEAD");
  ask();
  await cx.settle();
  assert.match(panel.error, /Nothing was sent/);
  assert.equal(app.sent.length, 1);
  await tick();
  assert.equal(byId(panel.render(), "git-forecast-ask"), undefined);
});

const { Forecast, probe, changedFiles } = await import(mod + "forecast.js");
const { forecastTrees } = await import(mod + "forecastview.js");

async function forecastFixture(t) {
  const { git, root, found } = makeRepo(folder(t), "forecast");
  const commit = branch => {
    writeFileSync(join(root, "a.txt"), branch);
    git("commit", "-qam", branch);
    return { branch, head: git("rev-parse", "HEAD"), current: true, changed: 1, progress: "open", path: root };
  };
  git("branch", "issue/12/other");
  git("branch", "topic");
  const trunk = { name: "main", ...commit("main") };
  git("switch", "issue/12/other");
  const other = commit("issue/12/other");
  git("switch", "topic");
  const topic = commit("topic");
  const repo = await found();
  const cx = context();
  const tick = async (forecast, trees = [topic]) => {
    forecast.tick(cx, repo, trunk, trees, () => true);
    await cx.settle();
  };
  return { git, repo, cx, trunk, topic, other, tick };
}

test("forecast ignores checkout, info and global attributes and configured programs", async t => {
  const { git, repo, topic, trunk } = await forecastFixture(t);
  const marker = join(repo.root, "SIDE_EFFECT");
  const command = `echo ran >> '${marker}'`;
  const attrs = "a.txt merge=custom filter=custom diff=custom\n";
  git("config", "merge.custom.driver", command);
  git("config", "diff.custom.textconv", command);
  git("config", "filter.custom.clean", command);
  git("config", "core.fsmonitor", command);
  const hooks = join(repo.root, ".git/hooks");
  mkdirSync(hooks, { recursive: true });
  writeFileSync(join(hooks, "reference-transaction"), "#!/bin/sh\n" + command + "\n", { mode: 0o755 });
  writeFileSync(join(repo.root, ".gitattributes"), attrs);
  writeFileSync(join(repo.root, ".git/info/attributes"), attrs);
  const global = join(repo.root, "global");
  writeFileSync(global, `[core]\n attributesFile = ${repo.root}/.gitattributes\n[merge "custom"]\n driver = ${command}\n`);
  const prior = process.env.GIT_CONFIG_GLOBAL;
  t.after(() => {
    if (prior === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = prior;
  });
  process.env.GIT_CONFIG_GLOBAL = global;
  const files = await probe(repo, topic.head, trunk.head);
  assert.equal((await changedFiles(repo, trunk.head, topic.head)).get("a.txt"), "M");
  assert.equal(existsSync(marker), false);
  assert.deepEqual(files, ["a.txt"]);
});

test("forecast retries a rejected merge and file read after a delay", async t => {
  const { topic, other, trunk, tick } = await forecastFixture(t);
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const failed = new Set();
  app.ran = [];
  app.before = line => {
    const kind = line.includes("merge-tree") ? "merge" : "paths";
    if (!failed.has(kind)) {
      failed.add(kind);
      throw new Error("offline");
    }
  };
  t.after(() => { app.before = null; });
  const forecast = new Forecast();
  const run = () => tick(forecast, [topic, other]);
  await run();
  await run();
  assert.equal(app.ran.length, 4);
  now += 60000;
  for (let i = 0; i < 4; i++) await run();
  assert.deepEqual(forecast.forTree(topic, trunk).map(r => r.text), ["Conflicts with main", "Conflicts with #12"]);
});

test("forecast hides a squash merge in both the worktree view and Git", async t => {
  const { repo, topic, trunk, cx } = await forecastFixture(t);
  const { panel, cx: gitCx } = await gitPanel(repo);
  panel.opened = "worktrees";
  const view = { panel, repo, trees: [topic], trunk, prs: { get: () => ({ merged: true }) }, forecast: new Forecast() };
  forecastTrees(cx, view);
  await cx.settle();
  panel.close();
  Object.assign(panel.pullRequest, { branch: topic.branch, pr: { state: "MERGED", headRefOid: topic.head } });
  panel.pullRequest.checkLanded(gitCx, repo, panel.status);
  await gitCx.settle();
  panel.tick(gitCx);
  await gitCx.settle();
  assert.equal(panel.pullRequest.landed.all, true);
  assert.equal(view.forecast.forTree(topic, trunk).length, 0);
  assert.doesNotMatch(textOf(panel.render()), /Conflicts with main/);
});

test("forecast tries a folder rename against a new file left there", async t => {
  const { root, git, found } = makeRepo(folder(t), "rename");
  mkdirSync(join(root, "old"));
  git("mv", "a.txt", "old/a");
  git("commit", "-qm", "folder");
  const trunk = { name: "main", head: git("rev-parse", "HEAD") };
  const branch = name => ({ branch: name, head: git("rev-parse", "HEAD"), progress: "open", current: true });
  git("switch", "-c", "rename");
  git("mv", "old", "new");
  git("commit", "-qm", "move");
  const a = branch("rename");
  git("switch", "-c", "add", "main");
  writeFileSync(join(root, "old/b"), "new");
  git("add", ".");
  git("commit", "-qm", "add");
  const b = branch("add");
  const cx = context(), forecast = new Forecast(), repo = await found();
  for (let i = 0; i < 4; i++) {
    forecast.tick(cx, repo, trunk, [a, b], () => true);
    await cx.settle();
  }
  assert.deepEqual(forecast.forTree(a, trunk)[0]?.files, ["new/b"]);
});

test("forecast shows cached peer conflicts in Git without offering a peer merge", async t => {
  const { repo, topic, other, tick } = await forecastFixture(t);
  const forecast = new Forecast();
  for (let i = 0; i < 4; i++) await tick(forecast, [topic, other]);
  const { panel, cx } = await gitPanel(repo);
  panel.worktrees.push({ branch: other.branch, head: other.head });
  panel.tick(cx);
  await cx.settle();
  assert.match(textOf(panel.render()), /Conflicts with #12/);
  assert.doesNotMatch(textOf(panel.render()), /bring #12/);
});

test("forecast recovers when a pane drops its task without running finally", async t => {
  const { repo, topic, trunk, tick } = await forecastFixture(t);
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  new Forecast().tick({ notify() {}, spawn() {} }, repo, trunk, [topic], () => true);
  const next = new Forecast();
  await tick(next);
  assert.equal(next.forTree(topic, trunk).length, 0);
  now += 60000;
  await tick(next);
  assert.equal(next.forTree(topic, trunk).length, 1);
});

test("closing Message immediately leaves delivery, draft cleanup and notices to the map", async t => {
  folder(t);
  app.agents = [{ address: "t1", status: "idle" }];
  app.props = { terminal: "t1", overlay: "o" };
  app.sent = [];
  const press = text => {
    const box = new MessageRole();
    const cx = context();
    box.init(cx);
    box.text.type(text, cx);
    byId(box.render(), "message-send").press({ ...cx, spawn() {} });
    box.close();
  };
  const map = context();
  press("First");
  await map.settle();
  assert.deepEqual(app.sent, [["t1", "First"]]);
  assert.equal(shared("command-chair.draft"), null);
  press("Second");
  setShared("command-chair.draft", "Newer");
  await map.settle();
  assert.equal(shared("command-chair.draft"), "Newer");
  press("Third");
  app.sendFails = "Needs an answer";
  await map.settle();
  app.sendFails = null;
  assert.equal(shared("command-chair.draft"), "Third");
  assert.deepEqual(app.notices.map(n => n.body), ["Needs an answer"]);
});

test("the map sends once in order per agent, while other agents can receive immediately", async () => {
  const map = context();
  const wait = gate();
  const seen = [];
  const submit = (to, key) => post({ to, key, owner: {}, work: async () => {
    seen.push(key);
    if (key === "first") await wait.opened;
  } });
  const first = submit("t1", "first");
  const second = submit("t1", "second");
  const other = submit("t2", "other");
  runOutbox(map);
  runOutbox(map);
  await other;
  assert.deepEqual(seen, ["first", "other"]);
  const duplicate = submit("t1", "first");
  wait.open();
  await first;
  runOutbox(map);
  await second;
  runOutbox(map);
  assert.match(await duplicate, /already/i);
  assert.deepEqual(seen, ["first", "other", "second"]);
});

test("a send queued on either side of a simulation switch does no work on the other", async t => {
  t.after(() => setShared("command-chair.demo", null));
  const map = context();
  let calls = 0;
  for (const demo of [true, false]) {
    setShared("command-chair.demo", demo ? 0 : null);
    const done = post({ to: "t1", owner: {}, work: () => calls++ });
    setShared("command-chair.demo", demo ? null : 0);
    runOutbox(map);
    assert.match(await done, /simulation/);
    assert.equal(calls, 0);
  }
});

test("a message retry goes only to the agent that missed it, even if closed during the retry", async t => {
  folder(t);
  app.agents = ["t1", "t2"].map(address => ({ address, status: "idle" }));
  app.props = { terminal: "t1", overlay: "o" };
  const box = new MessageRole();
  const cx = context();
  box.init(cx);
  box.toggle("t2", cx);
  box.text.type("Check", cx);
  const wait = gate();
  const attempts = [];
  app.launch = { hc: async args => {
    attempts.push(args[2]);
    if (attempts.length === 2) return { code: 1, stderr: "Busy" };
    if (attempts.length === 3) await wait.opened;
    return { code: 0 };
  } };
  t.after(() => { app.launch = null; });
  byId(box.render(), "message-send").press(cx);
  await cx.settle();
  assert.deepEqual([...box.ticked], ["t2"]);
  assert.equal(shared("command-chair.draft"), "Check");
  assert.deepEqual(app.notices, []);
  const map = context();
  byId(box.render(), "message-send").press({ ...cx, spawn() {} });
  runOutbox(map);
  assert.deepEqual(attempts, ["t1", "t2", "t2"]);
  box.close();
  wait.open();
  await map.settle();
  assert.equal(shared("command-chair.draft"), null);
});

test("outbox recovery after a dropped map task gives one unknown notice and releases the agent", async t => {
  folder(t);
  const sent = [];
  const done = [];
  post({ to: "lost", work: () => sent.push("first"), onDone: error => done.push(error) });
  let dropped;
  runOutbox({ spawn: work => { dropped = work; } }, 1000);
  post({ to: "lost", work: () => sent.push("second") });
  const map = context();
  runOutbox(map, 90999);
  assert.deepEqual(sent, []);
  runOutbox(map, 91000);
  assert.deepEqual(sent, ["second"]);
  await dropped();
  await map.settle();
  assert.deepEqual(sent, ["second"]);
  assert.equal(app.notices.length, 1);
  assert.match(app.notices[0].body, /don't know|unknown|couldn't tell/i);
  assert.deepEqual(done, [app.notices[0].body]);
});

function askLater(t) {
  const { root } = makeRepo(folder(t), "queued");
  app.sent = [];
  app.agents = ["a", "b"].map(address => ({ address, status: "idle" }));
  app.panes = app.agents.map(a => ({ terminal: a.address, cwd: root, branch: "main" }));
  app.focused = { terminal: "b" };
  return () => {
    const panel = new GitPanel();
    panel.repo = { root, main: root, on: null };
    panel.askButton({}, "git-ask-conflicts", { branch: "main" }, "Conflicts", () => "Fix")
      .press({ notify() {}, spawn() {} });
    new PanelFrame("git", "Git", panel).close();
  };
}

test("outbox keeps the focused agent at press even after focus changes", async t => {
  askLater(t)();
  app.focused = { terminal: "a" };
  await context().settle();
  assert.deepEqual(app.sent, [["b", "Fix"]]);
});

test("outbox refuses when the chosen agent disappears", async t => {
  askLater(t)();
  app.agents.pop();
  await context().settle();
  assert.deepEqual(app.sent, []);
  assert.match(app.notices[0].body, /Nothing was sent/);
});

test("outbox refuses the same request from a reopened Git panel", async t => {
  const press = askLater(t);
  press();
  press();
  const map = context();
  await map.settle();
  await map.settle();
  assert.deepEqual(app.sent, [["b", "Fix"]]);
});

test("outbox locks a reopened message until its send finishes", async t => {
  folder(t);
  app.sent = [];
  app.agents = [{ address: "m", status: "idle" }];
  app.props = { terminal: "m", overlay: "o" };
  const cx = context();
  const box = new MessageRole();
  box.init(cx);
  box.text.type("Deploy", cx);
  byId(box.render(), "message-send").press({ ...cx, spawn() {} });
  box.close();
  const reopened = new MessageRole();
  reopened.init(cx);
  const drawn = reopened.render();
  await cx.settle();
  assert.match(textOf(drawn), /Sending/);
  assert.equal(byId(drawn, "message-text"), undefined);
  assert.equal(reopened.text.value(), "");
  assert.deepEqual(app.sent, [["m", "Deploy"]]);
  reopened.close();
  assert.equal(shared("command-chair.draft"), null);
});

test("an unknown message keeps its draft and never says the agent didn't get it", async t => {
  folder(t);
  app.agents = [{ address: "t7", status: "idle" }];
  app.props = { terminal: "t7", overlay: "o" };
  const box = new MessageRole();
  const cx = context();
  box.init(cx);
  box.text.type("Check again", cx);
  byId(box.render(), "message-send").press(cx);
  const gone = { spawn() {} };
  runOutbox(gone, 1000);
  runOutbox(gone, 91000);
  await cx.settle();
  assert.equal(shared("command-chair.draft"), "Check again");
  assert.equal(app.notices.length, 1);
  assert.doesNotMatch(textOf(box.render()), /Didn't get it|0 of 1 got it/);
  assert.match(textOf(box.render()), /Check the agent/);
});

test("outbox refuses when Git cannot verify the chosen agent's checkout", async t => {
  askLater(t)();
  app.before = line => {
    if (!line.includes("--show-toplevel")) return;
    app.before = null;
    throw new Error("Cannot read this checkout");
  };
  await context().settle();
  assert.deepEqual(app.sent, []);
  assert.match(app.notices[0].body, /Nothing was sent/);
});

test("a queued message refuses an agent that exited before delivery", async t => {
  folder(t);
  app.sent = [];
  app.agents = [{ address: "t9", status: "idle" }];
  app.props = { terminal: "t9", overlay: "o" };
  const box = new MessageRole();
  const cx = context();
  box.init(cx);
  box.text.type("Check this", cx);
  byId(box.render(), "message-send").press(cx);
  app.agents = [];
  await cx.settle();
  assert.deepEqual(app.sent, []);
  assert.match(textOf(box.render()), /no longer|exited/);
  assert.equal(shared("command-chair.draft"), "Check this");
});

function continueMessage(t) {
  folder(t);
  setShared("command-chair.draft", "");
  app.agents = ["t1", "t2"].map(address => ({ address, status: "idle" }));
  app.sent = [];
  app.closed = [];
  t.after(() => { delete app.closed; app.launch = null; });
  const cx = context();
  const open = terminal => {
    app.props = { terminal, overlay: terminal };
    const box = new MessageRole();
    box.init(cx);
    return box;
  };
  const first = open("t1");
  first.text.type("Continue", cx);
  byId(first.render(), "message-send").press({ ...cx, spawn() {} });
  first.text.type("", cx);
  first.close();
  const second = open("t2");
  second.text.type("Continue", cx);
  return { cx, second };
}

test("the same text in a reopened message goes to the newly chosen recipient", async t => {
  const { cx, second } = continueMessage(t);
  byId(second.render(), "message-send").press(cx);
  const targets = [...second.sendingTo];
  await cx.settle();
  assert.deepEqual(targets, ["t2"]);
  assert.deepEqual(app.sent, [["t1", "Continue"], ["t2", "Continue"]]);
  assert.equal(shared("command-chair.draft"), null);
});

test("whoever it's already on its way to is left out, and nobody gets it twice", async t => {
  const { cx, second } = continueMessage(t);
  second.toggle("t1", cx);
  byId(second.render(), "message-send").press(cx);
  await cx.settle();
  assert.deepEqual(app.sent, [["t1", "Continue"], ["t2", "Continue"]]);
  assert.equal(shared("command-chair.draft"), null);
});

test("a box reopened for one of several shows that it's being sent", async t => {
  folder(t);
  app.sent = [];
  app.agents = ["t1", "t2"].map((address) => ({ address, status: "idle" }));
  app.props = { terminal: "t1", overlay: "o" };
  const cx = context();
  const box = new MessageRole();
  box.init(cx);
  box.text.type("Continue", cx);
  box.toggle("t2", cx);
  byId(box.render(), "message-send").press({ ...cx, spawn() {} });
  box.close();
  const reopened = new MessageRole();
  reopened.init(cx);
  assert.equal(byId(reopened.render(), "message-text"), undefined);
  assert.match(textOf(reopened.render()), /Sending/);
  await cx.settle();
  assert.deepEqual(app.sent, [["t1", "Continue"], ["t2", "Continue"]]);
});

/** `hc send` that refuses t1 and takes the rest. */
const refuseFirst = () => {
  app.launch = { hc: async (args) => {
    const [to, text] = args.slice(2);
    if (to === "t1") return { code: 1, stdout: "", stderr: "Busy" };
    app.sent.push([to, text]);
    return { code: 0, stdout: "", stderr: "" };
  } };
};

test("the draft stays if one of two messages with the same words didn't arrive", async t => {
  const { cx, second } = continueMessage(t);
  refuseFirst();
  byId(second.render(), "message-send").press(cx);
  await cx.settle();
  assert.deepEqual(app.sent, [["t2", "Continue"]]);
  assert.equal(shared("command-chair.draft"), "Continue");
});

test("who didn't get a message to several is told once its box is closed", async t => {
  const { cx, second } = continueMessage(t);
  await cx.settle();
  refuseFirst();
  app.notices = [];
  second.text.type("Stop", cx);
  second.toggle("t1", cx);
  byId(second.render(), "message-send").press({ ...cx, spawn() {} });
  second.close();
  await cx.settle();
  assert.equal(app.notices.length, 1);
  assert.match(app.notices[0].title, /^Couldn't send to /);
});

test("helpers without a pane count too, one for each checkout and never for sharing it", async (t) => {
  const dir = folder(t);
  const main = makeRepo(dir, "b");
  const trees = ["x", "y"].map((name) => join(dir, name));
  trees.forEach((path, i) => main.git("worktree", "add", "-q", "-b", `h${i}`, path));
  for (const path of trees) writeFileSync(join(path, "new.txt"), path);
  app.agents = [{ address: "t1", status: "working" }];
  app.panes = [{ pane: "p1", terminal: "t1", cwd: dir }]; // The lead isn't in the repository.
  const helper = (address, cwd, more) => ({ address, parent: "t1", status: "working", state: "live", cwd, ...more });
  app.terminals = [helper("h1", trees[0]), helper("h2", trees[0]), helper("h3", trees[1]), helper("h4", trees[1], { state: "finished" })];
  t.after(() => { app.terminals = []; });
  await readCollisions();
  assert.deepEqual(collisions(), [{ a: "h1", b: "h3", files: ["new.txt"] }]);

  // A reviewer beside the first isn't warned of as well.
  setShared("command-chair.reviewers", [{ name: "review: x", tab: "r", terminal: "t2" }]);
  app.agents.push({ address: "t2", tab: "r", tab_name: "review: x", status: "working" });
  app.panes.push({ pane: "p2", terminal: "t2", cwd: trees[0] });
  await readCollisions();
  assert.deepEqual(collisions(), [{ a: "h1", b: "h3", files: ["new.txt"] }]);

  // The simulation reads none of it, and folders outside a repository are looked up once a round.
  setShared("command-chair.demo", 0);
  app.ran = [];
  await readCollisions();
  assert.deepEqual(app.ran, []);
  for (const key of ["command-chair.demo", "command-chair.reviewers"]) setShared(key, null);
  app.terminals = Array.from({ length: 10 }, (_, i) => helper(`o${i}`, dir));
  app.ran = [];
  await readCollisions();
  assert.ok(app.ran.length <= 3, `${app.ran.length} programs`);
  assert.deepEqual(collisions(), []);
  app.terminals = [];
});
