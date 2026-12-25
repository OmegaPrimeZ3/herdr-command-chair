import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { register } from "node:module";
import { period, markdown } from "../mods/command-chair/summarymodel.js";

const at = (file) => new URL(file, import.meta.url).href;
const stubs = JSON.stringify({ herdr: at("./app-stub.js"), "gpui-kit": at("./gpui-stub.js"), "gpui-base": at("./gpui-stub.js") });
register(`data:text/javascript,const stubs = ${encodeURIComponent(stubs)}; export const resolve = (name, at, next) => stubs[name] ? { url: stubs[name], shortCircuit: true } : next(name, at);`);
const { branchLog } = await import("../mods/command-chair/summarygit.js");
const { sample, SummaryRole } = await import("../mods/command-chair/summary.js");
const { app } = await import("./app-stub.js");

test("local calendar days include today in the week", () => {
  const now = +new Date(2026, 2, 10, 12);
  assert.equal(period("week", now).from, +new Date(2026, 2, 4));
  assert.equal(period("yesterday", now).to, period("today", now).from);
});

test("current work and dated merges, escaped titles and one warning line", () => {
  const range = period("yesterday");
  const branch = "issue/7/fix";
  const data = { range, issues: [{ key: "#7", title: "[click](x)\n## *bad*", url: "https://example.org/7" }],
    requests: [{ branch, merged: range.from }, { branch: "old", merged: range.to }],
    agents: [{ branch, name: "Worker", status: "blocked" }], missing: ["Git", "timeline"] };
  const text = markdown(data);
  assert.match(text, /Merged/);
  assert.match(text, /Waiting for you[\s\S]*Worker/);
  assert.ok(text.includes("[#7](https://example.org/7)"));
  assert.ok(text.includes("\\[click\\]"));
  assert.doesNotMatch(text, /old|\n## \*|In review/);
  assert.match(text, /Git, timeline/);
});

test("simulation has all sections and detail adds commit subjects", () => {
  const data = sample(period("today"));
  for (const section of ["Merged", "In review", "Being worked on", "Waiting for you", "Other commits"]) {
    assert.ok(markdown(data).includes(section));
  }
  assert.ok(markdown(data, true).length > markdown(data).length);
});

test("worktrees share history once, include other local branches and count by commit date", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "summary-"));
  t.after(() => rmSync(root, { recursive: true }));
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe" }).trim();
  git("init", "-b", "main");
  git("config", "user.name", "One");
  git("config", "user.email", "one@example.org");
  const save = (title) => git("commit", "--allow-empty", "--no-gpg-sign", "--date=2001-01-01T00:00:00Z", "-m", title);
  save("Base");
  git("switch", "-c", "unused");
  save("Hidden");
  git("switch", "main");
  git("worktree", "add", "-b", "topic", "other");
  git("-C", "other", "-c", "user.name=Two", "commit", "--allow-empty", "--no-gpg-sign", "-m", "Change");
  const range = period("today");
  const repo = { root, main: root };
  const { listWorktrees } = await import("../mods/command-chair/worktrees.js");
  const trees = await listWorktrees(repo);
  const commits = await branchLog(repo, trees, range);
  const text = markdown({ range, commits }, true);
  assert.match(text, /topic/);
  assert.match(text, /Two/);
  assert.match(text, /One/);
  assert.equal(text.split("Base").length, 2);
  assert.match(text, /Hidden/);
  assert.doesNotMatch(markdown({ range, commits, requests: [{ branch: "topic", title: "Review", head: trees.find((tree) => tree.branch === "topic").head }] }, true), /Change/);
  assert.doesNotMatch(markdown({ range: period("yesterday"), commits }), /Other commits/);
});

test("dialog copies the preview and simulation runs no commands", async () => {
  const { byId } = await import("./gpui-stub.js");
  const { setDemoStep } = await import("../mods/command-chair/demoswitch.js");
  app.props = { demo: true };
  setDemoStep(0);
  app.ran = [];
  let copied, task;
  const cx = { spawn(work) { task = work(cx); }, notify() {}, write_to_clipboard(text) { copied = text; } };
  const dialog = new SummaryRole();
  dialog.init(cx);
  await task;
  const press = (id) => byId(dialog.render(), "summary-" + id).press(cx);
  press("yesterday");
  await task;
  press("detailed");
  press("copy");
  assert.match(copied, /Yesterday/);
  assert.match(copied, /receipt numbers/);
  assert.equal(copied, byId(dialog.render(), "summary-text").kids.map((line) => line.kids[0].trimEnd()).join("\n"));
  assert.deepEqual(app.ran, []);
  setDemoStep(null);
});

test("a pull request merged on trunk covers all its side commits", () => {
  const range = period("today");
  const requests = [{ branch: "topic", merged: range.from, mergeHash: "merge", head: "second" }];
  const commits = [
    { hash: "merge", parents: ["base", "second"] }, { hash: "second", parents: ["first"] },
    { hash: "first", parents: ["base"] }, { hash: "base", parents: [] },
  ].map((c) => ({ ...c, subject: c.hash, branch: "main", author: "One" }));
  const text = markdown({ range, requests, commits }, true);
  assert.match(text, /base/);
  assert.doesNotMatch(text, /first|second/);
});

test("tracker keys stay inside the selected project", async () => {
  const { jira } = await import("../mods/command-chair/trackers/jira.js");
  const { shortcut } = await import("../mods/command-chair/trackers/shortcut.js");
  assert.equal(jira.idForKey({ project: "ABC" }, "ABC-7"), "ABC-7");
  assert.equal(jira.idForKey({ project: "ABC" }, "ABC-OTHER-7"), null);
  assert.equal(shortcut.idForKey({}, "sc-7"), "7");
  assert.equal(shortcut.idForKey({}, "#7"), null);
});

test("work committed after a pull request head stays in the summary", () => {
  const range = period("today");
  const requests = [{ branch: "fix", head: "sent", title: "Review" }];
  const commits = [
    { hash: "new", subject: "Local edit", parents: ["sent"] },
    { hash: "sent", subject: "Published", parents: ["old"] },
    { hash: "old", subject: "Earlier edit", parents: [] },
  ].map((c) => ({ ...c, branch: "fix", author: "One" }));
  const text = markdown({ range, requests, commits }, true);
  assert.match(text, /Local edit/);
  assert.doesNotMatch(text, /Published|Earlier edit/);
});

const { github } = await import("../mods/command-chair/forges/github.js");
const { timelineLog } = await import("../mods/command-chair/timelinelog.js");

function repository(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "summary-")));
  const requests = github.requests;
  const listed = [];
  github.requests = async (_, since) => ({ items: listed.filter((p) => Boolean(p.merged) === Boolean(since)) });
  timelineLog.spans = [];
  app.props = { where: { tries: [root], on: null } };
  t.after(() => {
    github.requests = requests;
    timelineLog.spans = null;
    Object.assign(app, { agents: [], panes: [], coreTerminals: [], before: null });
    rmSync(root, { recursive: true });
  });
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe",
    env: { ...process.env, GIT_COMMITTER_DATE: new Date(time).toISOString(), GIT_CONFIG_GLOBAL: "/dev/null" } }).trim();
  let time = period("week").from;
  git("init", "-b", "main");
  git("config", "user.name", "One");
  git("config", "user.email", "one@example.org");
  git("remote", "add", "origin", "https://github.com/example/test.git");
  const save = (title, when = Date.now()) => {
    time = when;
    git("commit", "--allow-empty", "-m", title);
    return git("rev-parse", "HEAD");
  };
  save("Base", time);
  const show = async (id = "today") => {
    const dialog = new SummaryRole();
    dialog.detailed = true;
    let task;
    const cx = { notify() {}, spawn(work) { task = work(cx); } };
    dialog.init(cx);
    await task;
    if (id !== "today") {
      dialog.load(id, cx);
      await task;
    }
    return dialog.text;
  };
  return { root, git, save, listed, show };
}

test("a nested repository with the same branch has no agents in this summary", async (t) => {
  const { root, git, show } = repository(t);
  git("init", "-b", "main", "nested");
  app.agents = [{ address: "t1", status: "working", title: "Private task" }];
  app.panes = [{ terminal: "t1", cwd: join(root, "nested"), branch: "main" }];
  assert.doesNotMatch(await show(), /Private task/);
});

test("an older request head leaves today's local commits visible, an unknown head warns", async (t) => {
  const { git, save, listed, show } = repository(t);
  git("switch", "-c", "topic");
  listed.push({ branch: "topic", title: "Review", head: save("Sent", period("yesterday").from) });
  save("Local");
  assert.match(await show(), /Local/);
  const week = await show("week");
  assert.match(week, /Local/);
  assert.doesNotMatch(week, /Sent/);
  listed[0].head = "f".repeat(40);
  assert.match(await show(), /request heads/);
});

test("today's merge covers yesterday's work without appearing yesterday", async (t) => {
  const { git, save, listed, show } = repository(t);
  git("switch", "-c", "topic");
  save("First", period("yesterday").from);
  const head = save("Second", period("yesterday").from + 1000);
  git("switch", "main");
  save("Today");
  git("merge", "--no-ff", "topic", "-m", "Merge");
  listed.push({ branch: "topic", title: "Finished", head, merged: Date.now(), mergeHash: git("rev-parse", "HEAD") });
  assert.doesNotMatch(await show("yesterday"), /First|Second|Finished/);
});

test("rebased commits make no claim about having no request", () => {
  const text = markdown(sample(period("today")));
  assert.match(text, /### Other commits/);
  assert.doesNotMatch(text, /without a pull request/);
});

test("detached work is labelled", async (t) => {
  const { git, save, show } = repository(t);
  git("switch", "--detach");
  save("Floating");
  assert.match(await show(), /Detached checkout[\s\S]*Floating/);
});

test("waiting helpers belong to their lead unless their folder is another repository", async (t) => {
  const { root, git, show } = repository(t);
  git("init", "-b", "main", "nested");
  app.agents = [{ address: "t1", status: "working", title: "Lead" }];
  app.panes = [{ terminal: "t1", cwd: root, branch: "main" }];
  app.coreTerminals = [
    { address: "t2", parent: "t1", status: "blocked", name: "Helper", cwd: root },
    { address: "t3", parent: "t1", status: "blocked", name: "Private", cwd: join(root, "nested") },
  ];
  const text = await show();
  assert.match(text, /Waiting for you[\s\S]*Helper/);
  assert.doesNotMatch(text, /Private/);
});

test("history works without Git 2.37", async (t) => {
  const { save, show } = repository(t);
  save("Visible");
  app.before = (line) => { if (line.includes("--since-as-filter")) throw Error("unrecognized argument"); };
  assert.match(await show(), /Visible/);
});

test("only an active agent without a matching span needs a timeline warning", async (t) => {
  const { root, show } = repository(t);
  assert.doesNotMatch(await show(), /timeline/);
  timelineLog.spans = [{ id: "other", status: "working", from: Date.now(), to: null }];
  app.agents = [{ address: "t1", status: "working", title: "Lead" }];
  app.panes = [{ terminal: "t1", cwd: root, branch: "main" }];
  assert.match(await show(), /timeline/);
});
