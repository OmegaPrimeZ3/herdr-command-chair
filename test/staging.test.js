import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const stub = new URL("./herdr-stub.js", import.meta.url).href;
register(`data:text/javascript,export const resolve = (name, at, next) => name === "herdr" ? { url: "${stub}", shortCircuit: true } : next(name, at);`);
const { commitsSince, readBranches, readDiff, readRepo } = await import("../mods/command-chair/repo.js");
const { finishMerge, merge, previewMerge, readMerge } = await import("../mods/command-chair/merge.js");
const { heldAmong, stage, stageShown, unstage } = await import("../mods/command-chair/staging.js");
const { readSides } = await import("../mods/command-chair/operation.js");
const { readConflict } = await import("../mods/command-chair/conflictfile.js");
const { linesOf, movable, moveHunk } = await import("../mods/command-chair/stagehunk.js");
const { parseDiff } = await import("../mods/command-chair/difftext.js");
const { readStashes, restoreStash, stash } = await import("../mods/command-chair/stash.js");
const { readWorktrees } = await import("../mods/command-chair/worktreestate.js");

/** `main` and `x` both change a.txt, so they conflict. `x` also adds new.txt and deletes gone.txt. */
function setup(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "command-chair-")));
  t.after(() => rmSync(dir, { recursive: true }));
  const cwd = join(dir, "me");
  execFileSync("git", ["init", "-q", "-b", "main", cwd]);
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
  for (const [key, value] of [["user.name", "me"], ["user.email", "me@example.com"], ["commit.gpgsign", "false"], ["core.autocrlf", "false"], ["core.editor", "true"]]) git("config", key, value);
  const write = (name, text) => writeFileSync(join(cwd, name), text);
  const save = (name, text, subject) => {
    write(name, text);
    git("add", "-A");
    git("commit", "-qm", subject);
  };
  write("gone.txt", "gone\n");
  save("a.txt", "one\n", "First");
  git("switch", "-qc", "x");
  rmSync(join(cwd, "gone.txt"));
  write("new.txt", "new\n");
  save("a.txt", "theirs\n", "Theirs");
  git("switch", "-q", "main");
  save("a.txt", "ours\n", "Ours");
  const repo = { root: cwd, main: cwd, on: null };
  const stops = (...args) => assert.notEqual(spawnSync("git", args, { cwd }).status, 0);
  const staged = async () => (await readRepo(repo)).staged.map((f) => f.path);
  const start = async (name, message = `Merge ${name} into main`) => merge(repo, await previewMerge(repo, (await readBranches(repo)).find((b) => b.name === name), "main"), message);
  const hook = (name, script) => writeFileSync(join(cwd, ".git/hooks", name), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  return { dir, cwd, git, write, save, repo, stops, staged, start, hook };
}

test("unstaging during a merge leaves what it brought in and its conflicts alone", async (t) => {
  const { git, write, repo, staged, start } = setup(t);
  await start("x");
  assert.deepEqual(await staged(), ["gone.txt", "new.txt"]);
  const before = git("ls-files", "-s");
  await assert.rejects(unstage(repo, ["."]), /There are conflicts in: a\.txt/);
  await assert.rejects(unstage(repo, ["a.txt"]), /There are conflicts in: a\.txt/);
  await assert.rejects(unstage(repo, await staged()), /came with what Git is in the middle of[^]*gone\.txt, new\.txt/);
  assert.equal(git("ls-files", "-s"), before);

  // The person's own file can go, and a settled conflict can't.
  write("mine.txt", "mine\n");
  write("a.txt", "both\n");
  await stage(repo, ["a.txt", "mine.txt"]);
  assert.deepEqual(await heldAmong(repo, await staged()), ["a.txt", "gone.txt", "new.txt"]);
  await unstage(repo, ["mine.txt"]);
  await assert.rejects(unstage(repo, ["a.txt"]), /a\.txt/);
  await finishMerge(repo, await readMerge(repo));
  assert.equal(git("show", "HEAD:new.txt"), "new");
  assert.equal(git("status", "--porcelain"), "?? mine.txt");
});

test("a conflict settled by deleting the file stays settled", async (t) => {
  const { git, repo, stops } = setup(t);
  git("switch", "-qc", "y", "main~1");
  git("rm", "-q", "a.txt");
  git("commit", "-qm", "Delete");
  git("switch", "-q", "main");
  stops("merge", "y");
  git("rm", "-qf", "a.txt");
  assert.deepEqual(await heldAmong(repo, ["a.txt"]), ["a.txt"]);
});

test("a hunk that came with a merge can't be unstaged", async (t) => {
  const { git, repo, save, stops } = setup(t);
  git("switch", "-q", "x");
  save("gone.txt", "back\n", "Change it instead");
  git("switch", "-q", "main");
  stops("merge", "x");
  const what = { file: { path: "gone.txt" }, staged: true };
  const files = parseDiff(linesOf(await readDiff(repo, what)));
  await assert.rejects(moveHunk(repo, what, files[0].hunks[0]), /came with what Git is in the middle of/);
  assert.equal(movable({ ...what, held: true }, files), null);
  assert.equal(git("show", ":gone.txt"), "back");
});

test("a merge isn't finished without what was unstaged in a terminal, nor are its markers staged", async (t) => {
  const { git, write, repo, start } = setup(t);
  await start("x");
  const merging = await readMerge(repo);
  git("reset", "-q", "--", ".");
  assert.deepEqual((await readRepo(repo)).unstaged.map((f) => [f.path, f.mark]), [["a.txt", "M"], ["gone.txt", "D"], ["new.txt", "A"]]);
  await assert.rejects(finishMerge(repo, merging), /leave them out\. Stage them first: a\.txt, gone\.txt, new\.txt/);
  for (const paths of [["."], ["a.txt"]]) await assert.rejects(stage(repo, paths), /conflict markers: a\.txt/);
  assert.equal(git("diff", "--cached", "--name-only"), "");
  write("a.txt", "both\n");
  await stage(repo, ["."]);
  await finishMerge(repo, merging);
  assert.equal(git("ls-tree", "--name-only", "HEAD"), "a.txt\nnew.txt");
});

test("choosing our side of everything is still a merge that can be finished", async (t) => {
  const { git, repo, start } = setup(t);
  await start("x");
  git("checkout", "HEAD", "--", ".");
  git("rm", "-qf", "new.txt");
  await finishMerge(repo, await readMerge(repo));
  assert.equal(git("diff", "HEAD~1", "HEAD"), "");
  assert.equal(git("log", "-1", "--format=%P").split(" ").length, 2);
});

test("markers are looked for in every file while something is unsettled, and only then", async (t) => {
  const { git, write, save, repo, stops } = setup(t);
  const marked = "<<<<<<< HEAD\na\n=======\nb\n>>>>>>> x\n";
  write("doc.md", marked);
  await stage(repo, ["."]);
  git("commit", "-qm", "A text about conflicts");
  write("a.txt", "stashed\n");
  await stash(repo, "");
  write("a.txt", "since\n");
  git("commit", "-qam", "Since");
  await assert.rejects(restoreStash(repo, (await readStashes(repo))[0].hash), /Restored with conflicts/);
  await assert.rejects(unstage(repo, ["a.txt"]), /There are conflicts/);
  git("reset", "-q", "--", ".");
  await assert.rejects(stage(repo, ["."]), /conflict markers: a\.txt/);
  git("reset", "-q", "--hard");

  git("switch", "-q", "x");
  save("a.txt", "later\n", "Later");
  for (const [command, onto] of [["rebase", "main"], ["cherry-pick", "main"], ["revert", "x~1"]]) {
    stops(command, onto);
    write("other.txt", marked);
    await assert.rejects(stage(repo, ["."]), /conflict markers: a\.txt, other\.txt/, command);
    rmSync(join(repo.root, "other.txt"));
    git(command, "--abort");
  }
});

test("while a rebase stops for the person to change a commit, their files can be unstaged", async (t) => {
  const { cwd, git, repo, staged } = setup(t);
  git("switch", "-qc", "y", "main~1");
  for (const name of ["b.txt", "c.txt"]) {
    writeFileSync(join(cwd, name), "1\n");
    git("add", ".");
    git("commit", "-qm", name);
  }
  execFileSync("git", ["-c", "sequence.editor=perl -pi -e s/^pick/edit/", "rebase", "-q", "-i", "main"], { cwd, stdio: "pipe" });
  assert.equal((await readSides(repo)).kind, "rebase");
  git("reset", "-q", "HEAD~1");
  await stage(repo, ["."]);
  await unstage(repo, await staged());
  assert.deepEqual(await staged(), []);
});

test("a second stash isn't restored over conflicts, and says so", async (t) => {
  const { git, write, repo } = setup(t);
  write("b.txt", "second\n");
  await stash(repo, "second");
  write("a.txt", "stashed\n");
  await stash(repo, "first");
  write("a.txt", "since\n");
  git("commit", "-qam", "Since");
  const [first, second] = await readStashes(repo);
  await assert.rejects(restoreStash(repo, first.hash), /Restored with conflicts/);
  await assert.rejects(restoreStash(repo, second.hash), /^Error: Nothing was restored/);
  assert.equal((await readStashes(repo)).length, 2);
});

test("a hook that refuses a merge is shown, and finishing asks it again", async (t) => {
  const { cwd, git, save, repo, start, hook } = setup(t);
  git("switch", "-qc", "y");
  save("y.txt", "y\n", "Add y");
  git("switch", "-q", "main");
  const message = "Merge y into main\n\n# About\n#12";
  for (const name of ["pre-merge-commit", "commit-msg"]) {
    const before = git("rev-parse", "HEAD");
    hook(name, "test -e allowed || { echo Tests failed.; exit 1; }");
    await assert.rejects(start("y", message), /^Error: The merge isn't finished\. Fix this and press Finish merge, or Abort\. Tests failed\./, name);
    const merging = await readMerge(repo);
    assert.equal(merging.message, message);
    await assert.rejects(finishMerge(repo, merging), /Tests failed/, name);
    assert.equal(git("rev-parse", "HEAD"), before);
    writeFileSync(join(cwd, "allowed"), "");
    await finishMerge(repo, merging);
    assert.equal(git("log", "-1", "--format=%B"), message);
    git("reset", "-q", "--hard", before);
    rmSync(join(cwd, "allowed"));
    rmSync(join(cwd, ".git/hooks", name));
  }
});

test("a merge that stopped on conflicts isn't an error, and is finished as Git would", async (t) => {
  const { cwd, write, repo, start, hook } = setup(t);
  for (const name of ["pre-merge-commit", "pre-commit"]) hook(name, `echo ${name} >> ran`);
  await start("x");
  write("a.txt", "both\n");
  await stage(repo, ["a.txt"]);
  await finishMerge(repo, await readMerge(repo));
  assert.equal(readFileSync(join(cwd, "ran"), "utf8"), "pre-commit\n");
});

test("checked signatures don't end up among the commits", async (t) => {
  const { dir, git, save, repo } = setup(t);
  const key = join(dir, "key");
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", key]);
  writeFileSync(join(dir, "signers"), `me@example.com ${readFileSync(`${key}.pub`, "utf8")}`);
  for (const [name, value] of [["gpg.format", "ssh"], ["user.signingkey", key], ["gpg.ssh.allowedSignersFile", join(dir, "signers")], ["commit.gpgsign", "true"], ["log.showSignature", "true"]]) git("config", name, value);
  git("switch", "-qc", "y");
  save("y.txt", "y\n", "Signed");
  assert.match(git("log", "-1", "--format=%s"), /Good "git" signature/);
  const [branch] = (await readBranches(repo)).filter((b) => b.name === "y");
  assert.deepEqual((await readRepo(repo)).log.map((c) => c.subject), ["Signed", "Ours", "First"]);
  assert.deepEqual((await commitsSince(repo, "main")).map((c) => c.subject), ["Signed"]);
  assert.doesNotMatch(await readDiff(repo, { hash: "HEAD" }), /signature/);
  const [tree] = await readWorktrees(repo, [{ path: repo.root, branch: "y", head: git("rev-parse", "HEAD") }]);
  assert.deepEqual([tree.at > 0, tree.progress], [true, "open"]);
  git("switch", "-q", "main");
  assert.deepEqual((await previewMerge(repo, branch, "main")).commits.map((c) => c.subject), ["Signed"]);
  writeFileSync(join(repo.root, "y.txt"), "later\n");
  await stash(repo, "later");
  assert.deepEqual((await readStashes(repo)).map((s) => s.name), ["later"]);
});

test("each side is called by what it is, whatever Git is doing", async (t) => {
  const { git, repo, stops } = setup(t);
  const short = (ref) => git("rev-parse", "--short", ref);
  const names = async () => {
    const { kind, doing, ours, theirs } = await readSides(repo);
    return [kind, doing, ours, theirs];
  };
  stops("merge", "x");
  assert.deepEqual(await names(), ["merge", "Merging x into main", "main", "x"]);
  git("merge", "--abort");
  stops("cherry-pick", "x");
  assert.deepEqual(await names(), ["cherry-pick", `Cherry-picking ${short("x")} onto main`, "main", short("x")]);
  git("cherry-pick", "--abort");
  stops("revert", "main~1");
  assert.deepEqual(await names(), ["revert", `Reverting ${short("main~1")} on main`, "main", `the parent of ${short("main~1")}`]);
  git("revert", "--abort");

  git("switch", "-q", "x");
  for (const backend of ["--merge", "--apply"]) {
    stops("rebase", backend, "main");
    assert.deepEqual(await names(), ["rebase", "Rebasing x onto main", "main", "x"], backend);
    const file = await readConflict(repo, "a.txt");
    assert.deepEqual([file.names.ours, file.conflicts[0].ours, file.names.theirs, file.conflicts[0].theirs], ["main", ["ours\n"], "x", ["theirs\n"]]);
    git("rebase", "--abort");
  }
  git("switch", "-q", "--detach");
  stops("rebase", "main");
  assert.deepEqual(await names(), ["rebase", `Rebasing ${short("x")} onto main`, "main", short("x")]);
  // Git leaves REBASE_HEAD behind here.
  git("rebase", "--quit");
  git("reset", "-q", "--hard");
  git("switch", "-q", "main");
  assert.ok(existsSync(join(repo.root, ".git/REBASE_HEAD")));
  assert.deepEqual(await names(), [null, null, "main", "the incoming side"]);
});

test("Git's notes stay out of the message, whatever they start with", async (t) => {
  const { git, repo, start, stops } = setup(t);
  for (const [key, mark] of [["core.commentChar", ";"], ["core.commentChar", "auto"], ["core.commentString", "//"]]) {
    git("config", key, mark);
    await start("x", "Merge x\n\n# kept\n; kept");
    assert.equal((await readMerge(repo)).message, "Merge x\n\n# kept\n; kept", mark);
    git("merge", "--abort");
    for (const cleanup of ["strip", "scissors"]) {
      stops("merge", "--cleanup", cleanup, "-m", "Merge x\n\n#12", "x");
      assert.equal((await readMerge(repo)).message, "Merge x\n\n#12", `${mark} ${cleanup}`);
      git("merge", "--abort");
    }
    git("config", "--unset", key);
  }
});

test("staging the listed files leaves conflicts without markers alone", async (t) => {
  const { git, write, repo, start } = setup(t);
  for (const [branch, byte] of [["y", 1], ["main", 2]]) {
    git("switch", "-q", ...(branch === "y" ? ["-c"] : []), branch);
    write("pic.bin", Buffer.from([0, byte, 0]));
    git("add", ".");
    git("commit", "-qm", branch);
  }
  await start("y");
  write("other.txt", "mine\n");
  const listed = (await readRepo(repo)).unstaged.filter((f) => f.mark !== "U").map((f) => f.path);
  assert.deepEqual(listed, ["other.txt"]);
  await stageShown(repo, listed);
  assert.deepEqual((await readRepo(repo)).unstaged.map((f) => f.path), ["pic.bin"]);
  // It was listed as an ordinary change before the merge.
  await assert.rejects(stageShown(repo, ["pic.bin"]), /Nothing was staged\. There are conflicts now in: pic\.bin/);
  assert.equal((await readRepo(repo)).unstaged[0].mark, "U");
});

test("after a stash came back cleanly, a file about conflict markers can be staged", async (t) => {
  const { git, write, repo, staged } = setup(t);
  write("a.txt", "edit\n");
  await stash(repo, "");
  await restoreStash(repo, (await readStashes(repo))[0].hash);
  write("docs.md", "Git writes\n<<<<<<< HEAD\n");
  await stage(repo, ["docs.md"]);
  assert.deepEqual(await staged(), ["docs.md"]);
  git("prune", "--expire=now"); // Takes away what AUTO_MERGE points at.
  await stage(repo, ["a.txt"]);
  assert.deepEqual((await staged()).sort(), ["a.txt", "docs.md"]);
});
