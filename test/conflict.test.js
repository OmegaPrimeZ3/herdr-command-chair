import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { around, parseConflicts, settle, sideName, whatHappened } from "../mods/command-chair/conflicttext.js";

const stub = new URL("./herdr-stub.js", import.meta.url).href;
register(`data:text/javascript,export const resolve = (name, at, next) => name === "herdr" ? { url: "${stub}", shortCircuit: true } : next(name, at);`);
const { readConflict, saveChoices, settleWhole } = await import("../mods/command-chair/conflictfile.js");
const { readStashes, restoreStash, stash } = await import("../mods/command-chair/stash.js");
const { stage } = await import("../mods/command-chair/repo.js");

const all = (file, choice) => new Map(file.conflicts.map((c) => [c, choice]));
const conflict = (ours, theirs, end = "\n") => ["<<<<<<< HEAD", ...ours, "=======", ...theirs, ">>>>>>> feat/x", ""].join(end);

test("a text is split into conflicts and put back exactly, whatever its line ends", () => {
  for (const end of ["\n", "\r\n"]) {
    const text = `\uFEFFone\tx${end}${conflict(["a", "b"], ["c"], end)}two${end}${conflict([], ["d"], end)}last`;
    const file = parseConflicts(text);
    assert.equal(file.conflicts.length, 2);
    assert.deepEqual(file.stray, []);
    assert.deepEqual(file.conflicts.map((c) => c.labels), [{ ours: "HEAD", theirs: "feat/x" }, { ours: "HEAD", theirs: "feat/x" }]);
    assert.deepEqual(file.conflicts.map((c) => [c.at, c.base]), [[1, null], [8, null]]);
    assert.equal(settle(file.parts, new Map()), text);
    assert.equal(settle(file.parts, all(file, "ours")), ["\uFEFFone\tx", "a", "b", "two", "last"].join(end));
    assert.equal(settle(file.parts, all(file, "both")), ["\uFEFFone\tx", "a", "b", "c", "two", "d", "last"].join(end));
    assert.equal(settle(file.parts, new Map([[file.conflicts[1], "theirs"]])), text.replace(conflict([], ["d"], end), `d${end}`));
  }
  assert.deepEqual(parseConflicts("").parts, []);
});

test("the base is read from diff3 markers, with a conflict of its own inside", () => {
  const text = "<<<<<<< HEAD\na\n||||||| 123abc\n<<<<<<<<< Temporary merge branch 1\nx\n=========\ny\n>>>>>>>>> Temporary merge branch 2\n=======\nb\n>>>>>>> x\n";
  const [found] = parseConflicts(text).conflicts;
  assert.deepEqual([found.ours, found.theirs, found.base.length], [["a\n"], ["b\n"], 5]);
  assert.deepEqual(parseConflicts("<<<<<<< a\n||||||| b\n=======\nb\n>>>>>>> x\n").conflicts[0].base, []);
});

test("text that only looks like markers is left alone", () => {
  const plain = [
    "Title\n=======\ntext\n", " <<<<<<< HEAD\n a\n =======\n b\n >>>>>>> x\n", "<<<<<<<HEAD\na\n=======\nb\n>>>>>>>x\n",
    "<<<<<< six\n=======\n>>>>>> six\n", "a <<<<<<< b\n",
  ];
  for (const text of plain) {
    const file = parseConflicts(text);
    assert.deepEqual([file.conflicts, file.stray, settle(file.parts, new Map())], [[], [], text]);
  }
  // Cut short, or out of order: nothing to choose, and it isn't called resolved.
  for (const [text, stray] of [["<<<<<<< HEAD\na\n=======\nb\n", [1]], ["<<<<<<< HEAD\na\n>>>>>>> x\n", [1, 3]], [`<<<<<<< HEAD\nlost\n${conflict(["a"], ["b"])}`, [1]]]) {
    assert.deepEqual(parseConflicts(text).stray, stray);
  }
});

test("a document about conflicts can itself have one", () => {
  const example = "<<<<<<< yours\nx\n=======\ny\n>>>>>>> theirs\n";
  const lone = "<<<<<<< begins it\n";
  const sides = { ours: `${example}${lone}a\n`, theirs: `${example}${lone}b\n` };
  const file = parseConflicts(`${example}${lone}${conflict(["a"], ["b"])}`, sides);
  assert.deepEqual([file.conflicts.length, file.stray], [1, []]);
  assert.equal(settle(file.parts, all(file, "theirs")), sides.theirs);
});

test("a line of ======= in a side is told apart by what the sides have, or not at all", () => {
  const sides = { ours: "Title\n=======\nours\n", theirs: "Other\n=======\ntheirs\n" };
  const text = conflict(["Title", "=======", "ours"], ["Other", "=======", "theirs"]);
  for (const s of [sides, { ours: sides.ours.replaceAll("\n", "\r\n"), theirs: sides.theirs }]) {
    const file = parseConflicts(text, s);
    assert.equal(settle(file.parts, all(file, "ours")), sides.ours);
    assert.equal(settle(file.parts, all(file, "theirs")), sides.theirs);
  }
  assert.deepEqual([parseConflicts(text).conflicts.length, parseConflicts(text).stray], [0, [1, 9]]);
});

test("lines between two conflicts are shown once", () => {
  const between = (n) => Array.from({ length: n }, (_, i) => `${i}\n`);
  const shown = (n) => {
    const { parts, conflicts } = parseConflicts(`x\n${conflict(["a"], ["b"])}${between(n).join("")}${conflict(["c"], ["d"])}`);
    return [around(parts, conflicts[0], 3), around(parts, conflicts[1], 3)];
  };
  assert.deepEqual(shown(0), [{ before: ["x\n"], after: [] }, { before: [], after: [] }]);
  assert.deepEqual(shown(4).map((s) => s.before.length + s.after.length), [4, 1]);
  assert.deepEqual(shown(10)[1].before, ["7\n", "8\n", "9\n"]);
});

test("sides are called by their branch", () => {
  assert.equal(sideName("HEAD", "main"), "main");
  assert.equal(sideName("HEAD", null), "HEAD");
  assert.equal(sideName("HEAD:src/a.js", "main"), "main:src/a.js");
  assert.equal(sideName("HEADER", "main"), "HEADER");
  assert.equal(sideName("refs/heads/feat/x", "main"), "feat/x");
  assert.equal(sideName("refs/remotes/origin/x", "main"), "origin/x");
  assert.equal(sideName("Updated upstream", "main"), "main");
  assert.equal(sideName("Stashed changes", "main"), "the stash");
});

/** `main` and `feat/x` split from a commit with `base`; each then gets its own files. A null is a deletion. */
function setup(t, base, ours, theirs) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "command-chair-")));
  t.after(() => rmSync(cwd, { recursive: true }));
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" });
  git("init", "-q", "-b", "main");
  for (const [key, value] of [["user.name", "me"], ["user.email", "me@example.com"], ["commit.gpgsign", "false"], ["core.autocrlf", "false"], ["merge.conflictStyle", "merge"]]) git("config", key, value);
  const write = (name, content) => writeFileSync(join(cwd, name), content);
  const read = (name) => readFileSync(join(cwd, name), "utf8");
  const save = (files) => {
    for (const [name, content] of Object.entries(files)) {
      rmSync(join(cwd, name), { force: true });
      if (content?.linkTo) symlinkSync(content.linkTo, join(cwd, name));
      else if (content !== null) write(name, content);
    }
    git("add", "-A");
    git("commit", "-qm", "Save");
  };
  save({ "keep.txt": "keep\n", ...base });
  git("switch", "-qc", "feat/x");
  save(theirs);
  git("switch", "-q", "main");
  save(ours);
  const merge = (...config) => assert.throws(() => git(...config, "merge", "refs/heads/feat/x"));
  const unmerged = () => git("ls-files", "-u");
  return { cwd, git, write, read, merge, unmerged, repo: { root: cwd, main: cwd, on: null } };
}

const lines = (edits, end = "\n") => Array.from({ length: 30 }, (_, i) => `${edits[i + 1] ?? `line ${i + 1}`}${end}`).join("");

test("conflicts are saved one at a time, then the file is marked resolved", async (t) => {
  const { git, read, merge, unmerged, repo } = setup(t, { "a b.txt": lines({}, "\r\n") },
    { "a b.txt": lines({ 3: "ours 3", 25: "ours 25" }, "\r\n") }, { "a b.txt": lines({ 3: "theirs 3", 12: "theirs 12", 25: "theirs 25" }, "\r\n") });
  merge();
  let file = await readConflict(repo, "a b.txt");
  assert.deepEqual(file.conflicts.map((c) => [sideName(c.labels.ours, file.names.branch), sideName(c.labels.theirs, file.names.branch)]), [["main", "feat/x"], ["main", "feat/x"]]);
  await assert.rejects(saveChoices(repo, file, new Map([[file.conflicts[0], "both"]]), true), /left/);
  await saveChoices(repo, file, new Map([[file.conflicts[0], "both"]]), false);
  assert.match(unmerged(), /a b\.txt/);
  file = await readConflict(repo, "a b.txt");
  assert.equal(file.conflicts.length, 1);
  await saveChoices(repo, file, all(file, "theirs"), true);
  assert.equal(read("a b.txt"), lines({ 3: "ours 3\r\ntheirs 3", 12: "theirs 12", 25: "theirs 25" }, "\r\n"));
  assert.equal(unmerged(), "");
  assert.equal(git("show", ":a b.txt"), read("a b.txt"));
});

test("the base is shown when Git is set to write it", async (t) => {
  const { merge, repo } = setup(t, { a: "base\n" }, { a: "ours\n" }, { a: "theirs\n" });
  merge("-c", "merge.conflictStyle=zdiff3");
  assert.deepEqual((await readConflict(repo, "a")).conflicts[0].base, ["base\n"]);
});

test("nothing is written once the file or the index has changed", async (t) => {
  const { git, read, write, merge, repo } = setup(t, { a: "base\n", gone: "base\n" }, { a: "ours\n", gone: "ours\n" }, { a: "theirs\n", gone: null });
  merge();
  const [file, gone] = [await readConflict(repo, "a"), await readConflict(repo, "gone")];
  const marked = read("a");
  write("a", `${marked}more\n`);
  write("gone", "edited\n");
  await assert.rejects(saveChoices(repo, file, all(file, "ours"), true), /changed since this was read/);
  await assert.rejects(settleWhole(repo, gone, "delete"), /changed since this was read/);
  assert.deepEqual([read("a"), read("gone")], [`${marked}more\n`, "edited\n"]);
  write("a", marked);
  git("add", "a"); // Marked resolved by someone else.
  await assert.rejects(saveChoices(repo, file, all(file, "ours"), true), /changed since this was read/);
  assert.equal(read("a"), marked);
  assert.deepEqual((await readConflict(repo, "a")).ways, []);
});

test("deleted on one side: keep it or delete it", async (t) => {
  const files = { keep1: "base\n", keep2: "base\n", drop1: "base\n", drop2: "base\n" };
  const { cwd, read, merge, unmerged, repo } = setup(t, files,
    { keep1: "ours\n", keep2: null, drop1: "ours\n", drop2: null }, { keep1: null, keep2: "theirs\n", drop1: null, drop2: "theirs\n" });
  merge();
  const said = async (path) => {
    const { versions, names, ways } = await readConflict(repo, path);
    return [whatHappened(versions, names), ways];
  };
  assert.deepEqual(await said("keep1"), ["Deleted on feat/x, changed on main.", ["ours", "delete"]]);
  assert.deepEqual(await said("keep2"), ["Deleted on main, changed on feat/x.", ["theirs", "delete"]]);
  await settleWhole(repo, await readConflict(repo, "keep1"), "ours");
  await settleWhole(repo, await readConflict(repo, "keep2"), "theirs");
  await settleWhole(repo, await readConflict(repo, "drop1"), "delete");
  await settleWhole(repo, await readConflict(repo, "drop2"), "delete");
  assert.deepEqual([read("keep1"), read("keep2"), existsSync(join(cwd, "drop1")), existsSync(join(cwd, "drop2"))], ["ours\n", "theirs\n", false, false]);
  assert.equal(unmerged(), "");
});

test("what isn't UTF-8 text goes as a whole, byte for byte", async (t) => {
  const latin = (word) => Buffer.from(`caf\xe9 ${word}\n`, "latin1");
  const binary = (n) => Buffer.from([0, 255, n, 0]);
  const { cwd, write, merge, unmerged, repo } = setup(t, { latin: latin("base") }, { latin: latin("ours"), "x.bin": binary(1) }, { latin: latin("theirs"), "x.bin": binary(2) });
  merge();
  const [text, bin] = [await readConflict(repo, "latin"), await readConflict(repo, "x.bin")];
  assert.deepEqual([text.unreadable, text.ways, bin.unreadable, bin.ways], [true, ["ours", "theirs", "delete"], true, ["ours", "theirs", "delete"]]);
  assert.equal(whatHappened(bin.versions, bin.names), "Added on both main and feat/x.");
  await settleWhole(repo, bin, "theirs");
  assert.deepEqual(readFileSync(join(cwd, "x.bin")), binary(2));
  write("latin", latin("both"));
  const edited = await readConflict(repo, "latin");
  assert.deepEqual(edited.ways, ["asis", "ours", "theirs", "delete"]);
  await settleWhole(repo, edited, "asis");
  assert.deepEqual(readFileSync(join(cwd, "latin")), latin("both"));
  assert.equal(unmerged(), "");
});

test("a file fixed by hand can be kept as it is", async (t) => {
  const { git, write, merge, repo } = setup(t, { a: "base\n" }, { a: "ours\n" }, { a: "theirs\n" });
  merge();
  write("a", "by hand\n");
  const file = await readConflict(repo, "a");
  assert.deepEqual([file.conflicts.length, file.ways[0]], [0, "asis"]);
  await settleWhole(repo, file, "asis");
  assert.equal(git("show", ":a"), "by hand\n");
});

test("a link takes one side's target", async (t) => {
  const { cwd, merge, unmerged, repo } = setup(t, { l: { linkTo: "keep.txt" } }, { l: { linkTo: "ours" } }, { l: { linkTo: "theirs" } });
  merge();
  const file = await readConflict(repo, "l");
  assert.deepEqual([file.unreadable, file.ways], [false, ["ours", "theirs", "delete"]]);
  await settleWhole(repo, file, "theirs");
  assert.equal(readlinkSync(join(cwd, "l")), "theirs");
  assert.equal(unmerged(), "");
});

test("a file renamed on both sides keeps the names chosen, never the markers", async (t) => {
  const { cwd, read, merge, unmerged, repo } = setup(t, { old: lines({}) }, { old: null, mine: lines({ 9: "ours" }) }, { old: null, yours: lines({ 9: "theirs" }) });
  merge();
  const old = await readConflict(repo, "old");
  assert.match(whatHappened(old.versions, old.names), /^Renamed or deleted on both sides/);
  assert.deepEqual(old.ways, ["delete"]);
  await settleWhole(repo, old, "delete");
  const [mine, yours] = [await readConflict(repo, "mine"), await readConflict(repo, "yours")];
  assert.deepEqual([mine.conflicts.length, mine.ways, yours.ways], [1, ["delete"], ["delete"]]);
  await assert.rejects(stage(repo, ["mine"], ["mine"]), /conflict markers: mine/);
  await saveChoices(repo, mine, all(mine, "theirs"), true);
  await settleWhole(repo, yours, "delete");
  assert.equal(read("mine"), lines({ 9: "theirs" }));
  assert.equal(existsSync(join(cwd, "yours")), false);
  assert.equal(unmerged(), "");
});

test("a stash that conflicts is settled the same way, without a merge under way", async (t) => {
  const { git, read, write, unmerged, repo } = setup(t, { a: "base\n", b: "base\n" }, { "main.txt": "" }, { "x.txt": "" });
  write("a", "stashed\n");
  write("b", "stashed\n");
  await stash(repo, "idea");
  write("a", "since\n");
  git("rm", "-q", "b");
  git("commit", "-qam", "Since");
  await assert.rejects(restoreStash(repo, (await readStashes(repo))[0].hash), /Restored with conflicts/);
  const [a, b] = [await readConflict(repo, "a"), await readConflict(repo, "b")];
  assert.deepEqual(["ours", "theirs"].map((side) => sideName(a.conflicts[0].labels[side], a.names.branch)), ["main", "the stash"]);
  assert.equal(whatHappened(b.versions, b.names), "Deleted on main, changed on the incoming side.");
  await saveChoices(repo, a, all(a, "both"), true);
  await settleWhole(repo, b, "theirs");
  assert.deepEqual([read("a"), read("b"), unmerged()], ["since\nstashed\n", "stashed\n", ""]);
});

test("the simulation has a conflict to try: feat/tax into feat/checkout", async (t) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "command-chair-")));
  process.env.HERDR_APP_HOME = home;
  t.after(() => rmSync(home, { recursive: true }));
  const { demoRoot, makeDemoRepo } = await import("../mods/command-chair/demorepo.js");
  await makeDemoRepo();
  const repo = { root: demoRoot(), main: demoRoot(), on: null };
  await stash(repo, "");
  assert.throws(() => execFileSync("git", ["merge", "feat/tax"], { cwd: repo.root, stdio: "pipe" }));
  const file = await readConflict(repo, "src/tax.js");
  assert.deepEqual([file.conflicts.length, file.names.ours, file.names.theirs], [1, "feat/checkout", "feat/tax"]);
});
