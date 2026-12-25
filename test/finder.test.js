import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const at = (file) => new URL(file, import.meta.url).href;
const stubs = JSON.stringify({ herdr: at("./app-stub.js"), "gpui-kit": at("./gpui-stub.js"), "gpui-base": at("./gpui-stub.js") });
register(`data:text/javascript,const stubs = ${encodeURIComponent(stubs)}; export const resolve = (name, at, next) => stubs[name] ? { url: stubs[name], shortCircuit: true } : next(name, at);`);
const { app, setShared, shared } = await import("./app-stub.js");
const { byId, textOf } = await import("./gpui-stub.js");
const mod = "../mods/command-chair/";
const { FindRole } = await import(`${mod}finder.js`);
const known = await import(`${mod}known.js`);
const { takeIssue } = await import(`${mod}issuefocus.js`);
const { openFind, toggleDemo } = await import(`${mod}state.js`);
const { isDemo } = await import(`${mod}demoswitch.js`);
const { findRepo } = await import(`${mod}repo.js`);
const { saveSource } = await import(`${mod}trackers/index.js`);
const { github } = await import(`${mod}trackers/github.js`);

function context() {
  let tasks = [];
  const cx = {
    copied: null, bound: [],
    notify() {},
    spawn(work) { tasks.push(work(cx)); },
    timer: { every() {} },
    bind_keys: (keys) => cx.bound.push(...keys),
    write_to_clipboard: (text) => { cx.copied = text; },
    async settle() {
      while (tasks.length) await Promise.all(tasks.splice(0));
    },
  };
  return cx;
}

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();

/** A repository on main with a second branch, "feat/refunds", and `a.txt` changed. */
function setUp(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "command-chair-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  process.env.HERDR_APP_HOME = dir;
  const root = join(dir, "shop");
  git(dir, "init", "-q", "-b", "main", "shop");
  for (const [key, value] of [["user.name", "t"], ["user.email", "t@example.com"], ["commit.gpgsign", "false"]]) git(root, "config", key, value);
  writeFileSync(join(root, "a.txt"), "one\n");
  git(root, "add", ".");
  git(root, "commit", "-qm", "First");
  git(root, "branch", "feat/refunds");
  writeFileSync(join(root, "a.txt"), "two\n");
  const opened = [];
  Object.assign(app, {
    agents: [{ address: "t1", title: "Refund webhooks", status: "working", space: "s1" }],
    panes: [], spaces: [{ id: "s1", name: "storefront", active: true, folder: root }],
    focused: null, ran: [], started: [], closed: [], keys: [], terminals: [],
    launch: { openOverlay: (spec) => opened.push(spec) },
  });
  setShared("command-chair.found", undefined);
  return { dir, root, opened, repo: () => findRepo({ tries: [root], on: null }) };
}

async function box(where) {
  const cx = context();
  app.props = { overlay: "o1", where, here: "t1" };
  const role = new FindRole();
  role.init(cx);
  const draw = () => role.render(cx);
  const type = (text) => {
    role.field.type(text, cx);
    return draw();
  };
  return { cx, role, draw, type, rows: () => (draw(), role.rows.map((r) => r.title)) };
}
const here = (root) => ({ tries: [root], on: null });

test("what's on the computer is read on opening, and Enter goes to an agent", async (t) => {
  const { root } = setUp(t);
  const { cx, role, type, rows } = await box(here(root));
  await cx.settle();
  type("rfw");
  assert.equal(rows()[0], "Refund webhooks");
  role.field.submit(cx);
  assert.deepEqual(app.started, [["agent.focus", { terminal: "t1" }]]);
  assert.deepEqual(app.closed, ["o1"]);
  assert.deepEqual(shared("command-chair.found"), ["agent:t1"]);
  type("");
  assert.deepEqual(rows(), ["Refund webhooks"], "the last gone to");
});

test("Tab messages the agent, and a changed file opens its diff", async (t) => {
  const { root, opened } = setUp(t);
  const { cx, role, draw, type } = await box(here(root));
  await cx.settle();
  type("@refund");
  byId(draw(), "find-box").pressKey("tab", cx);
  assert.equal(opened[0].props.role, "message");
  assert.equal(opened[0].props.terminal, "t1");
  type("/a.txt");
  role.field.submit(cx);
  await cx.settle();
  assert.equal(opened[1].props.role, "diff");
  assert.deepEqual(opened[1].props.what.file, { path: "a.txt", mark: "M" });
});

test("Enter switches to a branch, Tab copies its name", async (t) => {
  const { root } = setUp(t);
  git(root, "checkout", "-q", "a.txt");
  const { cx, draw, type } = await box(here(root));
  await cx.settle();
  type("refunds");
  byId(draw(), "find-second").press(cx);
  assert.equal(cx.copied, "feat/refunds");
  byId(draw(), "find-enter").press(cx);
  await cx.settle();
  assert.equal(git(root, "branch", "--show-current"), "feat/refunds");
  assert.equal(app.closed.length, 1);
});

test("nothing is switched when another branch is checked out than the one shown", async (t) => {
  const { root } = setUp(t);
  const { cx, role, draw, type } = await box(here(root));
  await cx.settle();
  type("refunds");
  git(root, "switch", "-qc", "other");
  role.field.submit(cx);
  await cx.settle();
  assert.equal(git(root, "branch", "--show-current"), "other");
  assert.match(textOf(draw()), /Nothing was switched/);
  assert.deepEqual(app.closed, []);
});

test("what's known shows at once, and late results don't move the selected row", async (t) => {
  const { root, repo } = setUp(t);
  const found = await repo();
  known.noteRepo(found, here(root));
  const source = { tracker: github, config: { repo: "a/shop" } };
  saveSource(found, source);
  known.noteIssues(found, source, [{ id: 7, key: "#7", title: "Refunds arrive twice", labels: ["bug"], people: [] }]);
  const { cx, draw, type, rows } = await box(here(root));
  type("refund");
  assert.deepEqual(rows(), ["Refund webhooks", "#7 Refunds arrive twice"]);
  byId(draw(), "find-box").pressKey("down", cx);
  await cx.settle();
  assert.deepEqual(rows(), ["Refund webhooks", "#7 Refunds arrive twice", "feat/refunds"]);
  byId(draw(), "find-enter").press(cx);
  await cx.settle();
  assert.equal(takeIssue(found), 7);
});

test("a repository on another machine is left alone", async (t) => {
  const { root } = setUp(t);
  const { cx } = await box({ tries: [root], on: "far" });
  await cx.settle();
  assert.deepEqual(app.ran.filter((line) => line.startsWith("git")), []);
});

/** Notes what the panels would have read of the repository at `root`. */
async function panelsRead(root, repo) {
  const found = await repo();
  known.noteRepo(found, here(root));
  known.noteBranches(found, [{ name: "feat/refunds", ref: "refs/heads/feat/refunds", remote: false }]);
  known.noteGit(found, { status: { branch: "main", staged: [], unstaged: [] }, held: [], worktrees: [] });
  return found;
}
const branchRows = ({ role, rows }) => (rows(), role.rows.filter((r) => r.kind === "branch").map((r) => r.title));

test("what's known of one place isn't shown in another folder or machine", async (t) => {
  const { dir, root, repo } = setUp(t);
  await panelsRead(root, repo);
  for (const where of [here(dir), { tries: [root], on: "far" }]) {
    const opened = await box(where);
    opened.type("refunds");
    assert.deepEqual(branchRows(opened), []);
    await opened.cx.settle();
    assert.deepEqual(branchRows(opened), []);
  }
  const back = await box(here(root));
  back.type("refunds");
  assert.deepEqual(branchRows(back), ["feat/refunds"], "at once, where it was read");
});

test("nothing is done when the folder is another repository by then", async (t) => {
  const { root, opened } = setUp(t);
  git(root, "checkout", "-q", "a.txt");
  writeFileSync(join(root, "a.txt"), "two\n");
  const sub = join(root, "sub");
  mkdirSync(sub);
  const { cx, role, draw, type } = await box(here(sub));
  await cx.settle();
  git(sub, "init", "-q", "-b", "main");
  for (const typed of ["refunds", "/a.txt"]) {
    type(typed);
    role.field.submit(cx);
    await cx.settle();
    assert.match(textOf(draw()), /Nothing was done/);
  }
  assert.equal(git(root, "branch", "--show-current"), "main");
  assert.deepEqual([opened, app.closed], [[], []]);
});

test("instructions read before the simulation started aren't shown in it", async (t) => {
  const { root } = setUp(t);
  known.noteInstructions([{ name: "My own words", body: "Mine." }], null, false);
  await toggleDemo();
  t.after(async () => { if (isDemo()) await toggleDemo(); });
  const { cx, type, rows } = await box(here(root));
  type("own words");
  assert.deepEqual(rows(), []);
  await cx.settle();
});

test("a repository's instructions aren't offered in another", async (t) => {
  const { dir, root, repo } = setUp(t);
  known.noteInstructions([{ name: "Only theirs", body: "x", repo: "shop" }], await repo(), false);
  const other = await box(here(dir));
  other.type("theirs");
  other.draw();
  assert.deepEqual(other.role.rows.filter((r) => r.kind === "instruction"), []);
  await other.cx.settle();
});

test("issues read from another tracker or other settings aren't shown", async (t) => {
  const { root, repo } = setUp(t);
  const found = await panelsRead(root, repo);
  const source = { tracker: github, config: { repo: "a/shop" } };
  saveSource(found, source);
  known.noteIssues(found, source, [{ id: 7, key: "#7", title: "Old tracker's", labels: [], people: [] }]);
  const { cx, type, rows } = await box(here(root));
  type("#7");
  assert.equal(rows().length, 1);
  saveSource(found, { tracker: github, config: { repo: "a/other" } });
  assert.deepEqual(rows(), []);
  await cx.settle();
});

test("a sub-agent inside another can't be messaged from here", async (t) => {
  const { root, opened } = setUp(t);
  app.terminals = [{ address: "t1", records: { a: { title: "inner helper", state: "working" } } }];
  const { cx, role, draw, type } = await box(here(root));
  type("@inner");
  assert.equal(role.rows[0].title, "inner helper");
  assert.equal(byId(draw(), "find-second"), undefined);
  byId(draw(), "find-box").pressKey("tab", cx);
  assert.deepEqual(opened, []);
  await cx.settle();
});

test("an agent that has exited is said so, not gone to", async (t) => {
  const { root } = setUp(t);
  const { cx, role, draw, type } = await box(here(root));
  type("refund web");
  app.agents = [];
  role.field.submit(cx);
  assert.match(textOf(draw()), /exited/);
  assert.deepEqual([app.started, app.closed], [[], []]);
});

test("the simulation finds its own, and reaches nothing real", async (t) => {
  const { opened } = setUp(t);
  await toggleDemo();
  t.after(async () => { if (isDemo()) await toggleDemo(); });
  openFind();
  const { cx, role, draw, type, rows } = await box(opened.at(-1).props.where);
  await cx.settle();
  app.ran = [];
  app.started = [];
  type("#refund");
  assert.match(rows()[0], /^#131 Refund webhooks/);
  type("/cart");
  assert.equal(rows()[0], "cart.js");
  type("feat/tax");
  assert.equal(rows()[0], "feat/tax");
  type("@checkout");
  role.field.submit(cx);
  assert.match(textOf(draw()), /The simulation doesn't open terminals/);
  assert.deepEqual([app.started, app.ran], [[], []]);
});
