import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { register } from "node:module";

const at = (file) => new URL(file, import.meta.url).href;
const stubs = JSON.stringify({ herdr: at("./app-stub.js"), "gpui-kit": at("./gpui-stub.js"), "gpui-base": at("./gpui-stub.js") });
register(`data:text/javascript,const stubs = ${encodeURIComponent(stubs)}; export const resolve = (name, at, next) => stubs[name] ? { url: stubs[name], shortCircuit: true } : next(name, at);`);
const { app, setShared, shared } = await import("./app-stub.js");
const { byId, textOf } = await import("./gpui-stub.js");
const mod = "../mods/command-chair/";
const { SettingsRole } = await import(`${mod}settings.js`);
const { openSettings } = await import(`${mod}state.js`);
const { DEMO_REMOTE } = await import(`${mod}demorepo.js`);
const { sourceFor } = await import(`${mod}trackers/index.js`);

const repo = (name, more) => ({ name, root: `/${name}`, main: `/${name}`, on: null, remote: null, checkouts: [], ...more });

function context() {
  const cx = { notify() {}, spawn: (work) => work(cx), timer: { every() {} } };
  return cx;
}
function open(props) {
  const closed = [];
  Object.assign(app, { props: { overlay: "o1", ...props }, checking: false, ran: [], launch: { closeOverlay: (id) => closed.push(id) } });
  const cx = context();
  const role = new SettingsRole();
  role.init(cx);
  const press = (id) => byId(role.render(cx), id).press(cx);
  const drawn = () => textOf(role.render(cx));
  return { role, cx, press, drawn, closed, find: (id) => byId(role.render(cx), id) };
}
const section = (s, id) => s.role.sections.find((x) => x.id === id).view;

test("it opens at the section asked for, about the repository it was given, and says whose each one is", () => {
  const s = open({ section: "checks", repo: repo("storefront") });
  assert.ok(s.find("settings-body-checks"));
  assert.match(s.drawn(), /storefront/);
  assert.match(textOf(s.find("settings-body-checks")), /For storefront/);
  s.press("settings-section-look");
  assert.match(textOf(s.find("settings-body-look")), /For everything/);
});

test("without a repository the sections for one say so, and the others work", () => {
  const s = open({ where: null });
  assert.match(textOf(s.find("settings-body-tracker")), /No Git repository/);
  s.press("settings-section-look");
  assert.ok(s.find("limit-more"));
  assert.ok(s.find("settings-motion"));
});

test("what's typed stays while going between sections, and closing asks first", () => {
  const s = open({ section: "worktrees", repo: repo("a") });
  section(s, "worktrees").command.type("npm install", s.cx);
  s.press("settings-section-checks");
  s.press("settings-section-worktrees");
  assert.equal(section(s, "worktrees").command.value(), "npm install");
  assert.match(textOf(s.find("settings-body-worktrees")), /Not saved yet/);
  s.press("settings-close");
  assert.deepEqual(s.closed, []);
  assert.match(s.drawn(), /Not saved: New worktrees/);
  s.press("settings-keep");
  assert.equal(s.find("settings-discard"), undefined);
  s.press("settings-close");
  s.press("settings-discard");
  s.role.close();
  assert.deepEqual(s.closed, ["o1"]);
  assert.equal(section(open({ section: "worktrees", repo: repo("a") }), "worktrees").command.value(), "");
});

test("closed by Escape, what was typed is there the next time, for that repository only", () => {
  const first = open({ section: "checks", repo: repo("b") });
  section(first, "checks").input.type("make test", first.cx);
  first.role.close();
  assert.equal(section(open({ section: "checks", repo: repo("c") }), "checks").input.value(), "");
  const again = open({ section: "checks", repo: repo("b") });
  assert.equal(section(again, "checks").input.value(), "make test");
  again.press("checks-save");
  again.press("settings-close");
  assert.deepEqual(again.closed, ["o1"]);
});

test("a saved tracker is said to be saved, and closes without asking", () => {
  const where = repo("d");
  const s = open({ section: "tracker", repo: where });
  s.press("tracker-jira");
  s.press("tracker-github");
  assert.doesNotMatch(s.drawn(), /Not saved/);
  section(s, "tracker").inputs.values().next().value[0].input.type("some/d", s.cx);
  assert.match(s.drawn(), /Not saved yet/);
  s.press("tracker-save");
  assert.equal(sourceFor(where).config.project, "some/d");
  assert.match(textOf(s.find("settings-body-tracker")), /Saved\./);
  s.press("settings-close");
  assert.deepEqual(s.closed, ["o1"]);
});

test("the simulation's tracker section asks no one and offers nothing to save", () => {
  setShared("command-chair.demo", 0);
  const s = open({ section: "tracker", repo: repo("storefront", { remote: DEMO_REMOTE }) });
  section(s, "tracker").tick(s.cx);
  assert.equal(s.find("tracker-save"), undefined);
  assert.equal(s.find("tracker-gitlab"), undefined);
  assert.match(s.drawn(), /simulation/i);
  assert.deepEqual(app.ran, []);
  setShared("command-chair.demo", null);
});

test("motion is turned off and on from here", () => {
  const s = open({ section: "look" });
  s.press("settings-motion");
  assert.equal(shared("command-chair.motion"), false);
  s.press("settings-motion");
  assert.equal(shared("command-chair.motion"), true);
});

test("opening it asks for that section, about where the person is", () => {
  const opened = [];
  Object.assign(app, { launch: { openOverlay: (spec) => opened.push(spec) }, spaces: [], panes: [], focused: null });
  openSettings("checks");
  openSettings("tracker", repo("e"));
  assert.deepEqual([opened[0].props.role, opened[0].props.section, opened[0].kind, opened[0].width, opened[0].height, opened[0].modal], ["settings", "checks", "dialog", 720, 560, true]);
  assert.ok(opened[0].props.where);
  assert.equal(opened[1].props.repo.name, "e");
});

/** The New worktrees section of a real repository, with `.env` ignored. Git's answer about it waits for `release()`. */
function slowSave(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "command-chair-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", "-b", "main", root]);
  writeFileSync(join(root, ".gitignore"), ".env\n");
  let release;
  const held = new Promise((done) => { release = done; });
  app.before = (line) => (line.includes("check-ignore") ? held : null);
  t.after(() => { app.before = null; });
  const s = open({ section: "worktrees", repo: repo("slow", { root, main: root }) });
  const tasks = [];
  s.cx.spawn = (work) => tasks.push(work(s.cx));
  return { ...s, view: section(s, "worktrees"), release: async () => { release(); await Promise.all(tasks); } };
}

test("of two saves in a row the latest wins, however long the first takes", async (t) => {
  const s = slowSave(t);
  s.view.copy.type(".env", s.cx);
  s.view.command.type("old", s.cx);
  s.press("setup-save");
  s.view.copy.type("", s.cx);
  s.view.command.type("new", s.cx);
  s.press("setup-save");
  await s.release();
  assert.deepEqual(Object.values(shared("command-chair.setup")).at(-1), { command: "new", copy: [] });
  assert.match(s.drawn(), /Saved\./);
  assert.doesNotMatch(s.drawn(), /Not saved/);
});

test("Saved never stands beside text that isn't", async (t) => {
  const s = slowSave(t);
  s.view.copy.type(".env", s.cx);
  s.press("setup-save");
  s.view.command.type("typed meanwhile", s.cx);
  await s.release();
  assert.match(s.drawn(), /Not saved yet/);
  assert.doesNotMatch(s.drawn(), /Saved\./);
});

test("saving one tracker keeps what's typed for the others", () => {
  const s = open({ section: "tracker", repo: repo("f") });
  const fields = (id) => [...section(s, "tracker").inputs].find(([tracker]) => tracker.id === id)[1];
  fields("gitlab")[1].input.type("some/half-typed", s.cx);
  fields("github")[0].input.type("some/f", s.cx);
  s.press("tracker-save");
  assert.equal(fields("gitlab")[1].input.value(), "some/half-typed");
  assert.match(s.drawn(), /Not saved yet/);
  s.press("tracker-reset");
  assert.equal(fields("gitlab")[1].input.value(), "some/half-typed");
});

test("the pipeline has a section, which says what isn't saved", () => {
  const where = repo("g");
  const s = open({ section: "pipeline", repo: where });
  assert.match(textOf(s.find("settings-body-pipeline")), /For g/);
  s.press("pipeline-on");
  assert.match(s.drawn(), /Not saved yet/);
  s.role.close();
  const again = open({ section: "pipeline", repo: where });
  assert.match(again.drawn(), /Not saved yet/);
  again.press("pipeline-on");
  assert.doesNotMatch(again.drawn(), /Not saved/, "back as it was");
  again.press("settings-close");
  assert.deepEqual(again.closed, ["o1"]);
});
