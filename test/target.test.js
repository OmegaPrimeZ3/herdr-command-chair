// That pushes, pull requests and settings land on the branch, remote and repository meant.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { branchFor } from "../mods/command-chair/issuebranch.js";
import { byId, textOf } from "./gpui-stub.js";

const [herdr, gpui] = ["./herdr-stub.js", "./gpui-stub.js"].map((file) => new URL(file, import.meta.url).href);
register(`data:text/javascript,const stubs = { herdr: "${herdr}", "gpui-kit": "${gpui}", "gpui-base": "${gpui}" };
export const resolve = (name, at, next) => stubs[name] ? { url: stubs[name], shortCircuit: true } : next(name, at);`);
const { setShared, shared } = await import(herdr);
const { findRepo, pull, push, readRepo, repoKey } = await import("../mods/command-chair/repo.js");
const { createPr, previewPr } = await import("../mods/command-chair/propose.js");
const { readSetting, saveSetting } = await import("../mods/command-chair/reposettings.js");
const { filesFolder, listWorktrees, worktreeFor } = await import("../mods/command-chair/worktrees.js");
const { PrForm } = await import("../mods/command-chair/prform.js");
const { PullRequest } = await import("../mods/command-chair/pullrequest.js");

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();

/** A repository on `main`, pushed to its remote. `gh` is a stand-in that notes its arguments. */
function setup(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "command-chair-")));
  const { PATH, HERDR_APP_HOME } = process.env;
  t.after(() => {
    process.env.PATH = PATH;
    if (HERDR_APP_HOME === undefined) delete process.env.HERDR_APP_HOME;
    else process.env.HERDR_APP_HOME = HERDR_APP_HOME;
    rmSync(dir, { recursive: true });
  });
  mkdirSync(join(dir, "bin"));
  writeFileSync(join(dir, "bin/gh"), `#!/bin/sh\necho "$*" >> "${dir}/gh-calls"\n`);
  chmodSync(join(dir, "bin/gh"), 0o755);
  writeFileSync(join(dir, "settings.json"), JSON.stringify({ worktrees: { directory: join(dir, "trees") } }));
  Object.assign(process.env, { PATH: `${dir}/bin:${PATH}`, HERDR_APP_HOME: dir });
  const root = join(dir, "me");
  git(dir, "init", "-q", "--bare", "-b", "main", "origin.git");
  git(dir, "init", "-q", "-b", "main", root);
  const own = (cwd) => { for (const [key, value] of [["user.name", "me"], ["user.email", "me@example.com"], ["commit.gpgsign", "false"]]) git(cwd, "config", key, value); };
  own(root);
  const save = (file, cwd = root) => {
    writeFileSync(join(cwd, file), file);
    git(cwd, "add", ".");
    git(cwd, "commit", "-qm", `Add ${file}`);
  };
  save("first");
  git(root, "remote", "add", "origin", join(dir, "origin.git"));
  git(root, "push", "-qu", "origin", "main");
  return {
    dir, own, save, me: (...args) => git(root, ...args), on: (remote, branch) => git(join(dir, remote), "log", "-1", "--format=%s", branch),
    repo: { root, main: root, on: null, name: "me", remote: { host: "github.com", path: "o/r" } },
    ghCalls: () => (existsSync(join(dir, "gh-calls")) ? readFileSync(join(dir, "gh-calls"), "utf8") : ""),
  };
}

test("a branch made from the trunk is pushed to its own name, and still pulls from the trunk", async (t) => {
  const { me, save, on, repo } = setup(t);
  me("config", "push.default", "upstream");
  me("switch", "-qc", "feat", "origin/main");
  let status = await readRepo(repo);
  assert.deepEqual([status.upstream, status.toPush], ["origin/main", null]);
  save("mine");
  await push(repo, "feat");
  assert.deepEqual([on("origin.git", "feat"), on("origin.git", "main")], ["Add mine", "Add first"]);
  status = await readRepo(repo);
  assert.deepEqual([status.upstream, status.ahead, status.toPush], ["origin/main", 1, 0]);
  save("more");
  assert.equal((await readRepo(repo)).toPush, 1);
  me("push", "-q", "origin", "feat:main");
  me("reset", "-q", "--hard", "HEAD~1");
  await pull(repo);
  assert.equal(me("log", "-1", "--format=%s"), "Add more");
});

test("only the branch asked for is pushed, even with another checked out", async (t) => {
  const { me, save, on, repo } = setup(t);
  me("config", "push.default", "matching");
  save("on main");
  me("switch", "-qc", "feat");
  save("on feat");
  me("switch", "-qc", "other");
  await push(repo, "feat");
  assert.deepEqual([on("origin.git", "feat"), on("origin.git", "main")], ["Add on feat", "Add first"]);
  assert.throws(() => on("origin.git", "other"));
  assert.equal(me("rev-parse", "--abbrev-ref", "feat@{upstream}"), "origin/feat");
});

test("the remote is the one set for pushing, else the one the branch follows, else origin, and has to exist", async (t) => {
  const { dir, me, save, on, repo } = setup(t);
  for (const name of ["mine", "theirs"]) {
    git(dir, "init", "-q", "--bare", "-b", "main", `${name}.git`);
    me("remote", "add", name, join(dir, `${name}.git`));
  }
  me("switch", "-qc", "a");
  me("push", "-qu", "theirs", "a");
  save("more a");
  await push(repo, "a");
  assert.equal(on("theirs.git", "a"), "Add more a");
  me("config", "remote.pushDefault", "mine");
  await push(repo, "a");
  assert.equal(on("mine.git", "a"), "Add more a");
  me("switch", "-qc", "b", "origin/main");
  await push(repo, "b");
  assert.equal(on("mine.git", "b"), "Add first");
  assert.equal((await readRepo(repo)).toPush, 0);
  me("config", "--unset", "remote.pushDefault");
  me("remote", "remove", "origin");
  me("switch", "-qc", "c");
  await assert.rejects(push(repo, "c"), /no remote named origin/);
});

test("a branch whose remote copy was deleted can be published again", async (t) => {
  const { me, on, repo } = setup(t);
  me("switch", "-qc", "feat");
  await push(repo, "feat");
  assert.equal((await readRepo(repo)).toPush, 0);
  me("push", "-q", "origin", ":feat");
  const { upstream, toPush } = await readRepo(repo);
  assert.deepEqual([upstream, toPush], [null, null]);
  await push(repo, "feat");
  assert.equal(on("origin.git", "feat"), "Add first");
  assert.equal((await readRepo(repo)).upstream, "origin/feat");
});

test("a pull request is only made of the branch and commit its form showed", async (t) => {
  const { dir, me, save, on, repo, ghCalls } = setup(t);
  me("switch", "-qc", "feat", "origin/main");
  save("one");
  const { status: shown, commits } = await previewPr(repo);
  assert.deepEqual([shown.branch, commits.map((c) => c.subject)], ["feat", ["Add one"]]);
  me("switch", "-qc", "other");
  await assert.rejects(createPr(repo, shown, { title: "T", body: "" }), /other is checked out now, not feat/);
  me("switch", "-q", "feat");
  save("two");
  await assert.rejects(createPr(repo, shown, { title: "T", body: "" }), /feat has changed/);
  assert.equal(ghCalls(), "");
  assert.throws(() => on("origin.git", "feat"));
  await createPr(repo, (await previewPr(repo)).status, { title: "T", body: "B" });
  assert.equal(ghCalls().trim(), "pr create --repo o/r --head feat --base main --title=T --body=B");
  assert.equal(on("origin.git", "feat"), "Add two");

  // Another remote's branch can't be named to GitHub: origin's of that name would be taken.
  git(dir, "init", "-q", "--bare", "fork.git");
  me("remote", "add", "fork", join(dir, "fork.git"));
  me("config", "remote.pushDefault", "fork");
  me("switch", "-qc", "forked");
  save("three");
  await assert.rejects(createPr(repo, (await previewPr(repo)).status, { title: "T", body: "" }), /pushed to fork/);
});

/** Runs what's spawned, and waits for it. */
function fakeCx() {
  const jobs = [];
  const cx = { notify() {}, spawn: (job) => jobs.push(job(cx)) };
  return { cx, settled: () => Promise.all(jobs) };
}

test("the form names its branch, and after a refusal reads again without losing what was written", async (t) => {
  const { me, save, repo } = setup(t);
  me("switch", "-qc", "feat");
  save("one");
  const sent = [];
  const form = new PrForm({ onCreate: (shown, message) => sent.push([shown, message]), onCancel() {} });
  const { cx, settled } = fakeCx();
  form.show(cx, repo, await readRepo(repo));
  await settled();
  const drawn = form.render({}, null);
  assert.match(textOf(drawn), /New pull request: feat into main/);
  byId(drawn, "pr-create").press(cx);
  assert.deepEqual([sent[0][0].branch, sent[0][0].head, sent[0][1].title], ["feat", me("rev-parse", "HEAD"), "Add one"]);
  form.fields.title.set_value("My words");
  save("two");
  form.readAgain(cx);
  await settled();
  assert.match(textOf(form.render({}, null)), /2 commits/);
  assert.equal(form.fields.value().title, "My words");
  me("switch", "-qc", "next-thing");
  form.readAgain(cx);
  await settled();
  assert.match(textOf(form.render({}, null)), /next-thing into main/);
  assert.equal(form.fields.value().title, "Next thing");
});

test("the card says why it can't read a pull request, until it can", async (t) => {
  const { dir, repo } = setup(t);
  const gh = (script) => writeFileSync(join(dir, "bin/gh"), `#!/bin/sh\n${script}\n`);
  const status = await readRepo(repo);
  const card = new PullRequest({ repo });
  const read = async (at) => {
    const { cx, settled } = fakeCx();
    card.at = 0;
    card.tick(cx, at, status);
    await settled();
    return textOf(card.render({}, at, status));
  };
  gh('echo "please run:  gh auth login" >&2; exit 4');
  assert.equal(await read(repo), "Can't read this branch's pull request. You aren't logged in to GitHub. Run `gh auth login` in a terminal.");
  assert.equal(await read({ ...repo, remote: null }), "", "not on a forge");
  gh("echo '[]'");
  assert.equal(await read(repo), "");
  assert.equal(card.pr, null);
});

test("under the pointer, the card's toggles get a fill and their text stays solid", () => {
  const card = new PullRequest({});
  Object.assign(card, { pr: { number: 1, title: "A title", state: "OPEN", url: "u" } });
  const drawn = card.header({ hover: "fill" }, { remote: { host: "github.com" } });
  for (const id of ["git-pr-toggle", "git-pr-state"]) {
    const styled = [];
    const style = new Proxy({}, { get: (_, name) => (value) => (styled.push([name, value]), style) });
    byId(drawn, id).hovered(style);
    assert.deepEqual(styled, [["bg", "fill"]], id);
  }
});

for (const place of ["proj/.bare", "proj.git", "proj/.git"]) {
  test(`every worktree of a bare repository at ${place} is one repository`, async (t) => {
    const { dir, own } = setup(t);
    const bare = join(dir, place);
    git(dir, "clone", "-q", "--bare", "origin.git", bare);
    own(bare);
    const [main, side] = ["main", "side"].map((name) => join(dir, "checkouts", name));
    git(bare, "worktree", "add", "-q", main, "main");
    git(bare, "worktree", "add", "-q", "-b", "side", side);
    writeFileSync(join(main, ".env"), "secret");
    const at = (cwd) => findRepo({ tries: [cwd], on: null });
    const [first, second] = [await at(main), await at(side)];
    assert.deepEqual([first.root, second.root, first.name], [main, side, "proj"]);
    assert.equal(repoKey(first), repoKey(second));

    // Saved when each worktree counted as one of its own.
    setShared("test.kept", { [JSON.stringify([null, side])]: "old" });
    assert.deepEqual([readSetting("test.kept", first), readSetting("test.kept", second)], ["old", "old"]);
    saveSetting("test.kept", first, "new");
    assert.deepEqual([readSetting("test.kept", second), Object.keys(shared("test.kept"))], ["new", [repoKey(first)]]);
    saveSetting("test.kept", second, null);
    assert.equal(readSetting("test.kept", first), undefined);

    assert.equal(await filesFolder(second), main);
    git(side, "worktree", "remove", "--force", side); // The one on screen goes: the rest still works.
    const { path } = await worktreeFor(second, { key: "#3", title: "New" }, [".env"]);
    assert.equal(readFileSync(join(path, ".env"), "utf8"), "secret");
    assert.deepEqual((await listWorktrees(second)).map((w) => w.main), [false, false]);
  });
}

test("an ordinary repository keeps the key its settings were saved under, from any worktree", async (t) => {
  const { dir, me, repo } = setup(t);
  me("worktree", "add", "-q", join(dir, "side"));
  for (const cwd of [repo.root, join(dir, "side")]) {
    const found = await findRepo({ tries: [cwd], on: null });
    assert.deepEqual([repoKey(found), found.name, await filesFolder(found)], [JSON.stringify([null, repo.root]), "me", repo.root]);
  }
});

test("a renamed issue goes on with the branch it has, here or on the remote", async (t) => {
  const { dir, me, save, repo } = setup(t);
  const issue = { key: "#12", title: "The new title" };
  const branch = (name, date) => {
    me("switch", "-qc", name, "main");
    process.env.GIT_COMMITTER_DATE = date;
    save(name.replaceAll("/", "-"));
    delete process.env.GIT_COMMITTER_DATE;
    me("switch", "-q", "main");
  };
  branch("issue/12/newer", "2026-01-02T00:00:00Z");
  branch("issue/12/older", "2026-01-01T00:00:00Z");
  branch("issue/120/another", "2026-01-03T00:00:00Z");
  const made = await worktreeFor(repo, issue);
  assert.deepEqual([made.branch, made.fresh, made.path], ["issue/12/newer", true, join(dir, "trees/me/issue-12-newer")]);
  assert.equal((await worktreeFor(repo, issue)).fresh, undefined, "and to its worktree after that");

  // Pushed from another computer, so not fetched here yet.
  me("push", "-q", "origin", "issue/120/another:refs/heads/issue/7/elsewhere");
  const theirs = await worktreeFor(repo, { key: "#7", title: "Renamed" });
  assert.equal(theirs.branch, "issue/7/elsewhere");
  assert.equal(git(theirs.path, "rev-parse", "--abbrev-ref", "HEAD@{upstream}"), "origin/issue/7/elsewhere");

  // One deleted there doesn't come back from what was fetched before.
  me("push", "-q", "origin", "issue/120/another:refs/heads/issue/8/merged");
  me("fetch", "-q");
  git(join(dir, "origin.git"), "branch", "-qD", "issue/8/merged");
  const fresh = await worktreeFor(repo, { key: "#8", title: "Again" });
  assert.equal(fresh.branch, branchFor({ key: "#8", title: "Again" }));
  assert.equal(git(fresh.path, "log", "-1", "--format=%s"), "Add first");

  // Merged work under this number may be about another issue, from before a change of trackers.
  me("switch", "-q", "main");
  me("branch", "issue/9/long-done");
  me("commit", "-q", "--allow-empty", "-m", "Later");
  me("push", "-q");
  assert.match((await worktreeFor(repo, { key: "#9", title: "Something new" })).branch, /^issue\/9\/something-new$/);

  // Merged on the remote, which this clone hasn't heard of.
  me("switch", "-qc", "issue/10/theirs");
  save("ten");
  me("push", "-q", "origin", "issue/10/theirs:main");
  me("switch", "-q", "main");
  me("update-ref", "refs/remotes/origin/main", "main");
  assert.equal((await worktreeFor(repo, { key: "#10", title: "Other" })).branch, "issue/10/other");
});

test("task worktrees use fresh trunk, copy setup files and never reuse a branch", async (t) => {
  const { taskWorktree } = await import("../mods/command-chair/worktrees.js");
  const { repo, save } = setup(t);
  save("local");
  writeFileSync(join(repo.root, ".env"), "sample");
  const tree = await taskWorktree(repo, "task/check", [".env"]);
  assert.equal(git(tree.path, "branch", "--show-current"), "task/check");
  assert.equal(existsSync(join(tree.path, "local")), false);
  assert.equal(readFileSync(join(tree.path, ".env"), "utf8"), "sample");
  await assert.rejects(taskWorktree(repo, "task/check", []));
});

test("a failed task copy releases the branch for retry unless it advanced", async (t) => {
  const { taskWorktree } = await import("../mods/command-chair/worktrees.js");
  const { dir, repo, me } = setup(t);
  const cp = join(dir, "bin/cp");
  writeFileSync(join(repo.root, "local-only"), "copy me");
  writeFileSync(cp, "#!/bin/sh\nexit 1\n");
  chmodSync(cp, 0o755);
  await assert.rejects(taskWorktree(repo, "task/retry", ["first", "local-only"]));
  assert.equal(me("branch", "--list", "task/retry"), "");
  await taskWorktree(repo, "task/retry", []);
  writeFileSync(cp, '#!/bin/sh\ngit -C "$(dirname "$3")" commit --allow-empty -qm saved\nexit 1\n');
  await assert.rejects(taskWorktree(repo, "task/keep", ["local-only"]));
  assert.equal(me("log", "-1", "--format=%s", "task/keep"), "saved");
});
