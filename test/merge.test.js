import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mergeMessage, switchable } from "../mods/command-chair/gitmodel.js";

const stub = new URL("./herdr-stub.js", import.meta.url).href;
register(`data:text/javascript,export const resolve = (name, at, next) => name === "herdr" ? { url: "${stub}", shortCircuit: true } : next(name, at);`);
const repoGit = await import("../mods/command-chair/repo.js");
const { abortMerge, finishMerge, merge, previewMerge, readMerge } = await import("../mods/command-chair/merge.js");
const { github } = await import("../mods/command-chair/forges/github.js");
const { stage } = await import("../mods/command-chair/staging.js");
const { dropStash, readStashes, restoreStash, stash } = await import("../mods/command-chair/stash.js");

/** A repository on `main` with a remote, and a second clone standing in for a colleague. */
function setup(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "command-chair-")));
  t.after(() => rmSync(dir, { recursive: true }));
  const run = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
  const own = (name) => {
    const cwd = join(dir, name);
    for (const [key, value] of [["user.name", name], ["user.email", `${name}@example.com`], ["commit.gpgsign", "false"]]) run(cwd, "config", key, value);
    const git = (...args) => run(cwd, ...args);
    const save = (file, text, subject) => {
      writeFileSync(join(cwd, file), text);
      git("add", ".");
      git("commit", "-qm", subject);
    };
    return { cwd, git, save };
  };
  run(dir, "init", "-q", "--bare", "-b", "main", "origin.git");
  run(dir, "init", "-q", "-b", "main", "me");
  const me = own("me");
  me.git("remote", "add", "origin", join(dir, "origin.git"));
  me.save("a.txt", "one\n", "First");
  me.git("push", "-qu", "origin", "main");
  run(dir, "clone", "-q", "origin.git", "mate");
  return { me, mate: own("mate"), repo: { root: me.cwd, main: me.cwd, on: null } };
}
const find = async (repo, name) => (await repoGit.readBranches(repo)).find((b) => b.name === name);
const written = (preview, into) => {
  const { title, body } = mergeMessage(preview.branch.name, into, preview.commits);
  return `${title}\n\n${body}`;
};

test("a merge lists the commits since the split, then only those since the last merge", async (t) => {
  const { me, repo } = setup(t);
  me.git("switch", "-qc", "feat/x");
  me.save("x.txt", "1", "Add x");
  me.save("x.txt", "2", "#7 Change x");
  me.git("switch", "-q", "main");
  let preview = await previewMerge(repo, await find(repo, "feat/x"), "main");
  await merge(repo, preview, written(preview, "main"));
  const [first, second] = preview.commits.map((c) => c.hash);
  assert.equal(me.git("log", "-1", "--format=%B"), `Merge feat/x into main\n\n- Add x (${first})\n- #7 Change x (${second})`);
  assert.equal(me.git("log", "-1", "--format=%P").split(" ").length, 2, "a merge commit even if it could fast-forward");
  assert.equal(preview.commits[0].author, "me");

  me.git("switch", "-q", "feat/x");
  me.save("x.txt", "3", "Finish x");
  me.git("switch", "-q", "main");
  preview = await previewMerge(repo, await find(repo, "feat/x"), "main");
  assert.deepEqual(preview.commits.map((c) => c.subject), ["Finish x"]);
  await merge(repo, preview, "");
  assert.equal(me.git("log", "-1", "--format=%s"), "Merge feat/x");
  assert.deepEqual((await previewMerge(repo, await find(repo, "feat/x"), "main")).commits, []);
});

test("a merge refuses when there is work to lose or something moved", async (t) => {
  const { me, repo } = setup(t);
  me.git("switch", "-qc", "x");
  me.save("x.txt", "1", "Add x");
  me.git("switch", "-q", "main");
  const preview = await previewMerge(repo, await find(repo, "x"), "main");
  appendFileSync(join(me.cwd, "a.txt"), "edit\n");
  await assert.rejects(merge(repo, preview, "m"), /Commit or stash your changes first/);
  me.git("commit", "-qam", "Edit");
  await assert.rejects(merge(repo, preview, "m"), /new commits since/);
  const again = await previewMerge(repo, await find(repo, "x"), "main");
  me.git("switch", "-qc", "elsewhere");
  await assert.rejects(merge(repo, again, "m"), /new commits since/);
});

test("conflicts: can't resolve with markers left, then finish or abort", async (t) => {
  const { me, repo } = setup(t);
  me.git("switch", "-qc", "x");
  me.save("a.txt", "theirs\n", "Theirs");
  me.git("switch", "-q", "main");
  me.save("a.txt", "ours\n", "Ours");
  const before = me.git("rev-parse", "HEAD");
  const start = async () => {
    const preview = await previewMerge(repo, await find(repo, "x"), "main");
    await merge(repo, preview, `${written(preview, "main")}\n# kept`);
    return readMerge(repo);
  };
  assert.equal(await readMerge(repo), null);
  assert.equal((await start()).message.split("\n")[0], "Merge x into main");
  await abortMerge(repo);
  assert.equal(await readMerge(repo), null);
  assert.equal(me.git("rev-parse", "HEAD"), before);
  assert.equal(me.git("status", "--porcelain"), "");

  const merging = await start();
  const { unstaged } = await repoGit.readRepo(repo);
  assert.deepEqual(unstaged, [{ path: "a.txt", mark: "U" }]);
  await assert.rejects(stage(repo, ["a.txt"]), /conflict markers: a\.txt/);
  await assert.rejects(stage(repo, ["."]), /conflict markers/);
  writeFileSync(join(me.cwd, "a.txt"), "both\n");
  await stage(repo, ["a.txt"]);
  await finishMerge(repo, merging);
  const message = me.git("log", "-1", "--format=%B");
  assert.match(message, /^Merge x into main\n\n- Theirs \(\w+\)\n# kept$/);
  assert.equal(await readMerge(repo), null);
});

test("a merge started in a terminal is finished without Git's conflict notes", async (t) => {
  const { me, repo } = setup(t);
  me.git("switch", "-qc", "x");
  me.save("a.txt", "theirs\n", "Theirs");
  me.git("switch", "-q", "main");
  me.save("a.txt", "ours\n", "Ours");
  assert.throws(() => me.git("merge", "x"));
  const merging = await readMerge(repo);
  writeFileSync(join(me.cwd, "a.txt"), "both\n");
  await stage(repo, ["a.txt"]);
  await finishMerge(repo, merging);
  assert.equal(me.git("log", "-1", "--format=%B"), "Merge branch 'x'");
});

test("pull fast-forwards; with commits on both sides it says to merge", async (t) => {
  const { me, mate, repo } = setup(t);
  mate.save("b.txt", "1", "From mate");
  mate.git("push", "-q");
  await repoGit.pull(repo);
  assert.equal(me.git("log", "-1", "--format=%an %s"), "mate From mate");
  mate.save("b.txt", "2", "More from mate");
  mate.git("push", "-q");
  me.save("c.txt", "1", "Mine");
  await assert.rejects(repoGit.pull(repo), /Press Pull again to merge/);
  const { ahead, behind, upstream } = await repoGit.readRepo(repo);
  assert.deepEqual([ahead, behind, upstream], [1, 1, "origin/main"]);
  // Merging a remote's branch fetches first, so this later commit is in it.
  mate.save("b.txt", "3", "Latest from mate");
  mate.git("push", "-q");
  const preview = await previewMerge(repo, await find(repo, upstream), "main");
  assert.deepEqual(preview.commits.map((c) => c.subject), ["More from mate", "Latest from mate"]);
  await merge(repo, preview, "Merge origin/main into main");
  await repoGit.push(repo, "main");
  assert.equal((await repoGit.readRepo(repo)).ahead, 0);
});

test("a remote's branch is checked out as a local one that follows it", async (t) => {
  const { me, mate, repo } = setup(t);
  mate.git("switch", "-qc", "feat/theirs");
  mate.save("t.txt", "1", "Theirs");
  mate.git("push", "-qu", "origin", "feat/theirs");
  await repoGit.fetchRemote(repo);
  const list = switchable(await repoGit.readBranches(repo));
  assert.deepEqual(list.map((b) => b.name).sort(), ["main", "origin/feat/theirs"]);
  await repoGit.switchBranch(repo, list.find((b) => b.remote));
  assert.equal(me.git("rev-parse", "--abbrev-ref", "HEAD", "@{upstream}"), "feat/theirs\norigin/feat/theirs");
  await repoGit.switchBranch(repo, { name: "main", remote: false });
  assert.deepEqual(switchable(await repoGit.readBranches(repo)).map((b) => b.name).sort(), ["feat/theirs", "main"]);
});

test("stash takes new files too, and is found by hash when its number changes", async (t) => {
  const { me, repo } = setup(t);
  appendFileSync(join(me.cwd, "a.txt"), "edit\n");
  writeFileSync(join(me.cwd, "new.txt"), "new\n");
  await stash(repo, "Half done: tax");
  assert.equal(me.git("status", "--porcelain"), "");
  const [first] = await readStashes(repo);
  assert.deepEqual([first.name, first.branch], ["Half done: tax", "main"]);
  const diff = await repoGit.readDiff(repo, { stash: first.hash });
  assert.match(diff, /\+edit/);
  assert.match(diff, /\+new/);

  writeFileSync(join(me.cwd, "later.txt"), "later\n");
  await stash(repo, "");
  const [later] = await readStashes(repo);
  assert.equal(later.name, null);
  await restoreStash(repo, first.hash);
  assert.equal(me.git("status", "--porcelain"), "M a.txt\n?? new.txt");
  assert.deepEqual((await readStashes(repo)).map((s) => s.hash), [later.hash]);
  await dropStash(repo, later.hash);
  await assert.rejects(dropStash(repo, later.hash), /gone/);
});

test("a stash that conflicts stays in the list; one that can't apply changes nothing", async (t) => {
  const { me, repo } = setup(t);
  writeFileSync(join(me.cwd, "a.txt"), "stashed\n");
  await stash(repo, "x");
  const [entry] = await readStashes(repo);
  writeFileSync(join(me.cwd, "a.txt"), "dirty\n");
  await assert.rejects(restoreStash(repo, entry.hash), (e) => !/Restored with conflicts/.test(e.message));
  me.git("commit", "-qam", "Other");
  await assert.rejects(restoreStash(repo, entry.hash), /Restored with conflicts/);
  assert.deepEqual((await repoGit.readRepo(repo)).unstaged, [{ path: "a.txt", mark: "U" }]);
  assert.equal((await readStashes(repo)).length, 1);
});

test("a branch is reviewed and proposed against the remote's trunk, without its newer commits", async (t) => {
  const { me, mate, repo } = setup(t);
  me.git("switch", "-qc", "issue/12/fix-login");
  me.save("x.txt", "mine\n", "Fix it");
  mate.save("b.txt", "theirs\n", "Unrelated");
  mate.git("push", "-q");
  me.git("fetch", "-q");
  const { trunk } = await repoGit.readRepo(repo);
  assert.deepEqual(trunk, { ref: "refs/remotes/origin/main", name: "main" });
  assert.deepEqual((await repoGit.commitsSince(repo, trunk.ref)).map((c) => c.subject), ["Fix it"]);
  const diff = await repoGit.readDiff(repo, { since: trunk.ref });
  assert.match(diff, /\+mine/);
  assert.doesNotMatch(diff, /theirs/);
});

test("a pull request is made with exactly the message written", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "command-chair-"));
  const path = process.env.PATH;
  t.after(() => {
    process.env.PATH = path;
    rmSync(dir, { recursive: true });
  });
  writeFileSync(join(dir, "gh"), `#!/bin/sh\nprintf '%s\\0' "$@" > "${dir}/args"\n`);
  chmodSync(join(dir, "gh"), 0o755);
  process.env.PATH = `${dir}:${path}`;
  await github.createPr({ remote: { path: "o/r" } }, { branch: "issue/12/x", base: "main", title: "--draft; $(x)", body: "- One\n\nCloses #12" });
  assert.deepEqual(readFileSync(join(dir, "args"), "utf8").split("\0").slice(0, -1),
    ["pr", "create", "--repo", "o/r", "--head", "issue/12/x", "--base", "main", "--title=--draft; $(x)", "--body=- One\n\nCloses #12"]);
});

test("the simulation's repository has something to show in every tab, and a remote that works", async (t) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "command-chair-")));
  process.env.HERDR_APP_HOME = home;
  t.after(() => rmSync(home, { recursive: true }));
  const { demoRoot, makeDemoRepo } = await import("../mods/command-chair/demorepo.js");
  const { forgeFor } = await import("../mods/command-chair/forges/index.js");
  const { listWorktrees } = await import("../mods/command-chair/worktrees.js");
  const { readWorktrees } = await import("../mods/command-chair/worktreestate.js");
  await makeDemoRepo();
  await makeDemoRepo(); // Again, over the last one.
  const repo = await repoGit.findRepo({ tries: [demoRoot()], on: null });
  assert.equal(repo.remote.host, "demo.invalid");
  const { probe } = await import("../mods/command-chair/forecast.js");
  const status = await repoGit.readRepo(repo);
  assert.deepEqual(await probe(repo, status.head, (await repoGit.trunkOf(repo, true)).head), ["src/pay.js"]);
  assert.deepEqual([status.branch, status.staged.length, status.unstaged.length, status.trunk.name], ["feat/checkout", 1, 2, "main"]);
  assert.equal((await readStashes(repo)).length, 1);
  assert.equal((await forgeFor(repo).branchPr(repo, "feat/checkout")).number, 140);
  const trees = await readWorktrees(repo, await listWorktrees(repo));
  assert.deepEqual(trees.map((w) => [w.branch, w.main, w.progress]), [["feat/checkout", true, "open"], ["issue/117/refund-to-the-cent", false, "merged"], ["issue/126/show-tax-before-the-last-step", false, "open"]]);
  await repoGit.commit(repo, "feat/checkout", "More");
  await repoGit.push(repo, status.branch);
  assert.equal((await repoGit.readRepo(repo)).ahead, 0);
});

test("a merge is only for the branch the form named, and so is a commit", async (t) => {
  const { me, repo } = setup(t);
  me.git("branch", "x");
  me.git("switch", "-qc", "other");
  await assert.rejects(previewMerge(repo, await find(repo, "x"), "main"), /main isn't checked out any more/);
  writeFileSync(join(me.cwd, "n.txt"), "n");
  me.git("add", ".");
  await assert.rejects(repoGit.commit(repo, "main", "N"), /other is checked out now, not main\. Nothing was committed/);
  me.git("switch", "-q", "--detach");
  await repoGit.commit(repo, null, "N");
  assert.equal(me.git("log", "-1", "--format=%s"), "N");
});

test("a branch is pushed where Git is set to push it, not where it's pulled from", async (t) => {
  const { me, repo } = setup(t);
  const fork = join(me.cwd, "..", "fork.git");
  execFileSync("git", ["clone", "-q", "--bare", join(me.cwd, "..", "origin.git"), fork]);
  me.git("remote", "add", "fork", fork);
  const at = (where) => me.git("ls-remote", where, "refs/heads/main").slice(0, 40);
  const before = at("origin");
  me.git("config", "remote.pushDefault", "fork");
  me.save("p.txt", "1", "One");
  await repoGit.push(repo, "main");
  assert.deepEqual([at("origin"), at("fork")], [before, me.git("rev-parse", "HEAD")]);
  me.git("config", "branch.main.pushRemote", "origin");
  me.save("p.txt", "2", "Two");
  await repoGit.push(repo, "main");
  assert.equal(at("origin"), me.git("rev-parse", "HEAD"));
  assert.equal(me.git("rev-parse", "--abbrev-ref", "main@{upstream}"), "origin/main");
});

test("a branch checked out while the other one is fetched isn't merged into", async (t) => {
  const { me, repo } = setup(t);
  me.git("push", "-q", "origin", "main:topic");
  me.git("fetch", "-q");
  const branch = await find(repo, "origin/topic");
  me.git("branch", "other");
  // Git runs this in place of its own side of the fetch.
  me.git("config", "remote.origin.uploadpack", `git -C '${me.cwd}' switch -q other; git-upload-pack`);
  await assert.rejects(previewMerge(repo, branch, "main"), /main isn't checked out any more/);
  assert.equal(me.git("branch", "--show-current"), "other");
});

test("forecast reads committed conflicts without leaving objects, refs, index or file changes", async (t) => {
  const { probe, changedFiles, checkTips } = await import("../mods/command-chair/forecast.js");
  const { me: { git, cwd }, repo } = setup(t);
  const write = (file, text) => writeFileSync(join(cwd, file), text);
  const base = git("rev-parse", "HEAD");
  write("old", "rename");
  write("bin", "\0base");
  const link = hash => git("update-index", "--add", "--cacheinfo", "160000," + hash + ",module");
  git("add", ".");
  link(base);
  git("commit", "-qm", "base");
  git("branch", "topic");
  const side = name => {
    git("mv", "old", name);
    write("bin", "\0" + name);
    if (name === "left") git("rm", "a.txt");
    else write("a.txt", "changed");
    git("add", ".");
    link(git("rev-parse", "HEAD"));
    git("commit", "-qm", name);
    return git("rev-parse", "HEAD");
  };
  const main = side("left");
  git("remote", "remove", "origin");
  git("switch", "-q", "topic");
  // Different gitlinks, with no submodule checkout.
  git("commit", "--allow-empty", "-qm", "extra");
  const topic = side("right");
  write("dirty", "staged");
  git("add", "dirty");
  write("dirty", "unstaged");
  const snapshot = () => [git("show-ref"), git("count-objects", "-v"), readFileSync(join(cwd, ".git/index")),
    git("--no-optional-locks", "status", "--porcelain"), readFileSync(join(cwd, "dirty")), git("diff"), git("diff", "--cached")];
  const before = snapshot();
  assert.deepEqual(await probe(repo, base, topic), []);
  assert.deepEqual((await probe(repo, main, topic)).sort(), ["a.txt", "bin", "left", "module", "old", "right"]);
  assert.ok((await changedFiles(repo, main, topic)).has("old"));
  const status = { head: topic, branch: "topic", trunk: { ref: "refs/heads/main", head: main } };
  await checkTips(repo, status);
  assert.deepEqual(snapshot(), before);
  git("branch", "-f", "main", base);
  await assert.rejects(checkTips(repo, status), /Nothing was sent/);
  git("switch", "--orphan", "other", "--discard-changes");
  git("commit", "--allow-empty", "-qm", "unrelated");
  assert.equal(await probe(repo, topic, git("rev-parse", "HEAD")), null);
});
