import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const at = (file) => new URL(file, import.meta.url).href;
const stubs = JSON.stringify({ herdr: at("./app-stub.js"), "gpui-kit": at("./gpui-stub.js"), "gpui-base": at("./gpui-stub.js") });
register(`data:text/javascript,const stubs = ${encodeURIComponent(stubs)}; export const resolve = (name, at, next) => stubs[name] ? { url: stubs[name], shortCircuit: true } : next(name, at);`);
const { app, setShared, shared } = await import("./app-stub.js");
const { byId, textOf } = await import("./gpui-stub.js");
const { DiffRole } = await import("../mods/command-chair/diff.js");
const { setDemoStep } = await import("../mods/command-chair/demoswitch.js");

const KEPT = "command-chair.diffnotes";

function context() {
  const tasks = [];
  const cx = {
    notify() {},
    stop_propagation() {},
    spawn(work) { tasks.push(work(cx)); },
    async settle() {
      while (tasks.length) await Promise.all(tasks.splice(0));
    },
  };
  return cx;
}

/** A repository with a changed file, an agent on its branch, and a way to open diffs of it. */
function setup(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "command-chair-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe" });
  const write = (text) => writeFileSync(join(root, "a.txt"), text);
  git("init", "-q", "-b", "main");
  for (const [key, value] of [["user.name", "t"], ["user.email", "t@example.com"], ["commit.gpgsign", "false"]]) git("config", key, value);
  write("one\ntwo\nthree\n");
  git("add", ".");
  git("commit", "-qm", "First");
  write("one\nTWO\nthree\n");
  setShared(KEPT, []);
  setShared("command-chair.diffnotes.typing", null);
  setDemoStep(null);
  Object.assign(app, {
    agents: [{ address: "t1", status: "idle" }], panes: [{ terminal: "t1", cwd: root, branch: "main" }], focused: null, sent: [], sendFails: null,
  });
  const repo = { root, main: root, on: null, name: "r" };
  const open = async (what = { file: { path: "a.txt", mark: "M" }, staged: false }) => {
    app.props = { title: "a.txt", repo, what, overlay: 1 };
    const cx = context();
    const role = new DiffRole();
    role.init(cx);
    await cx.settle();
    const draw = () => role.render(cx);
    const lines = () => role.lines;
    const clickLine = (text) => byId(draw(), "diff-lines").clickRow(lines().indexOf(text), cx);
    const press = async (id) => {
      byId(draw(), id).press({ ...cx, stop_propagation() {} });
      await cx.settle();
    };
    const type = (text) => role.notes.input.type(text, cx);
    const enter = () => { role.notes.keep(cx); };
    const comment = (line, text) => {
      clickLine(line);
      type(text);
      enter();
    };
    return { role, cx, draw, clickLine, press, type, enter, comment };
  };
  return { root, git, write, open };
}

const notes = () => shared(KEPT);

test("a comment is written on a clicked line, marked, and listed", async (t) => {
  const { open } = setup(t);
  const d = await open();
  d.comment("+TWO", "Lower case, please.");
  assert.deepEqual(notes().map((n) => [n.path, n.side, n.line, n.text, n.comment]), [["a.txt", "new", 2, "TWO", "Lower case, please."]]);
  assert.deepEqual([...d.role.notes.marks], [d.role.lines.indexOf("+TWO")]);
  assert.match(textOf(d.draw()), /a\.txt:2[^]*Lower case, please\.[^]*Send 1 comment to its agent/);

  d.clickLine("+TWO"); // Edits the same one.
  d.type("Capitals are wrong.");
  d.enter();
  assert.deepEqual(notes().map((n) => n.comment), ["Capitals are wrong."]);
  await d.press(`diffnote-remove-${notes()[0].id}`);
  assert.deepEqual(notes(), []);
});

test("comments are there again in another dialog, only for the same thing compared", async (t) => {
  const { git, open } = setup(t);
  (await open()).comment("-two", "Why go?");
  assert.match(textOf((await open()).draw()), /Why go\?/);
  git("add", "a.txt");
  assert.doesNotMatch(textOf((await open({ file: { path: "a.txt" }, staged: true })).draw()), /Why go\?/);
});

test("what's typed for one line isn't lost by clicking another, or closing", async (t) => {
  const { open } = setup(t);
  const d = await open();
  d.clickLine("+TWO");
  d.type("Half a thought");
  d.clickLine(" one");
  assert.equal(d.role.notes.input.value(), "Half a thought");
  assert.match(textOf(d.draw()), /keep this comment, or Escape/);
  d.role.close();
  assert.equal((await open()).role.notes.input.value(), "Half a thought");
});

test("Escape drops what's typed", async (t) => {
  const { open } = setup(t);
  const d = await open();
  d.clickLine("+TWO");
  d.type("never mind");
  const box = (el) => ("pressKey" in el ? el : (el.kids ?? []).filter((k) => typeof k === "object").map(box).find(Boolean));
  box(d.draw()).pressKey("escape", d.cx);
  assert.equal(d.role.notes.draft, null);
  assert.deepEqual(notes(), []);
});

test("a comment whose line has changed says so", async (t) => {
  const { write, open } = setup(t);
  (await open()).comment("+TWO", "Lower case.");
  write("one\n2\nthree\n");
  const d = await open();
  assert.match(textOf(d.draw()), /This line has changed/);
  assert.equal(d.role.notes.marks.size, 0);
  write("one\ntwo\nthree\n");
  assert.match(textOf((await open()).draw()), /This line has changed/, "also when nothing is left to read");
});

test("sending tells the agent and clears them; a refusal keeps them", async (t) => {
  const { open } = setup(t);
  const d = await open();
  d.comment("+TWO", "Lower case.");
  app.sendFails = "it is waiting for an answer";
  await d.press("diffnotes-send");
  assert.equal(notes().length, 1);
  assert.match(textOf(d.draw()), /waiting/);

  app.sendFails = null;
  await d.press("diffnotes-send");
  assert.deepEqual(notes(), []);
  const [[address, task]] = app.sent;
  assert.equal(address, "t1");
  assert.match(task, /uncommitted changes[^]*a\.txt:2\n {3}Line: TWO\n {3}Comment: Lower case\./);
  assert.match(textOf(d.draw()), /Sent\./);
});

test("nothing is sent once the lines or the branch aren't as shown", async (t) => {
  const { git, write, open } = setup(t);
  const d = await open();
  d.comment("+TWO", "Lower case.");
  write("zero\none\nTWO\nthree\n");
  await d.press("diffnotes-send");
  assert.match(textOf(d.draw()), /nothing was sent/);
  assert.deepEqual([app.sent.length, notes().length], [0, 1]);
  assert.match(textOf(d.draw()), /a\.txt:3/, "the new diff is shown");

  git("switch", "-qc", "other");
  await d.press("diffnotes-send");
  assert.match(textOf(d.draw()), /Another branch/);
  assert.equal(app.sent.length, 0);
});

test("the simulation sends nothing and keeps the comments", async (t) => {
  const { open } = setup(t);
  setDemoStep(0);
  t.after(() => setDemoStep(null));
  app.agents = [];
  const d = await open();
  d.comment("+TWO", "Lower case.");
  assert.match(textOf(d.draw()), /to a new agent/);
  await d.press("diffnotes-send");
  assert.match(textOf(d.draw()), /simulation doesn't/);
  assert.equal(notes().length, 1);
});

test("a hunk is still staged by its @@ line", async (t) => {
  const { git, open } = setup(t);
  const d = await open();
  d.role.readAt = 0;
  d.clickLine(d.role.lines.find((l) => l.startsWith("@@")));
  await d.cx.settle();
  assert.match(git("diff", "--cached"), /\+TWO/);
});
