import test from "node:test";
import assert from "node:assert/strict";
import { appendInstruction, instruction, matches, slug } from "../mods/command-chair/instructionsmodel.js";

import { register } from "node:module";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("an instruction needs a heading and body and fits in 20 KB of UTF-8", () => {
  assert.deepEqual(instruction("# One\r\n\r\nDo this.\r\n"), { name: "One", body: "Do this." });
  for (const raw of ["One\nBody", "# \nBody", "# One\n ", "# A\n\0", "# A\n" + "é".repeat(10239)]) {
    assert.equal(instruction(raw), null);
  }
  assert.equal(instruction("# A\n" + "é".repeat(10238)).name, "A");
  assert.equal(slug("../Run the tests!"), "run-the-tests");
  assert.equal(slug("測試"), "測試");
});

test("search includes bodies, repository first, then by name", () => {
  const items = [{ name: "Test", body: "a" }, { name: "Z", body: "test", repo: "Sample" }, { name: "A", body: "tests" }];
  assert.deepEqual(matches(items, " TEST ").map(i => i.name), ["Z", "A", "Test"]);
  assert.deepEqual(matches(items, "absent"), []);
});

test("append keeps every typed character and leaves a blank line", () => {
  assert.equal(appendInstruction("", "Go"), "Go");
  for (const end of ["", "\n", "\n\n"]) assert.equal(appendInstruction("Task " + end, "Go"), "Task \n\nGo");
});

const stub = new URL("./app-stub.js", import.meta.url).href;
register(`data:text/javascript,export const resolve = (name, at, next) => name === "herdr" ? { url: "${stub}", shortCircuit: true } : next(name, at);`);
const { changeInstruction, loadInstructions } = await import("../mods/command-chair/instructions.js");

function folders(t) {
  const root = mkdtempSync(join(tmpdir(), "instructions-"));
  const home = process.env.HERDR_APP_HOME;
  process.env.HERDR_APP_HOME = root;
  t.after(() => {
    if (home === undefined) delete process.env.HERDR_APP_HOME;
    else process.env.HERDR_APP_HOME = home;
    rmSync(root, { recursive: true });
  });
  const own = join(root, "data/command-chair/instructions");
  mkdirSync(own, { recursive: true });
  return { root, own };
}

test("starters stay deleted, renamed files keep formatting and stale changes are refused", async t => {
  const { own } = folders(t);
  let items = await loadInstructions();
  assert.equal(items.length, 6);
  await changeInstruction(items, items[0], null, null, false);
  items = await loadInstructions();
  assert.equal(items.length, 5);
  await changeInstruction(items, null, "My name", "My words", false);
  const file = join(own, "my-name.md");
  writeFileSync(file, "# My name\r\n  indented\r\n");
  items = await loadInstructions();
  const old = items.find(i => i.name === "My name");
  await changeInstruction(items, old, "New name", old.body, false);
  for (const name of [null, "Edited"]) await assert.rejects(changeInstruction(items, old, name, "oops", false), /changed/);
  assert.equal(readFileSync(file, "utf8"), "# New name\r\n  indented\r\n");
});

test("skip links, large files and non-Markdown, cap each folder and refuse repository writes", async t => {
  const { root, own } = folders(t);
  const repo = { root, name: "Example" };
  const dir = join(root, ".command-chair/instructions");
  mkdirSync(dir, { recursive: true });
  const target = join(root, "outside.md");
  writeFileSync(target, "# Outside\nWrong");
  symlinkSync(target, join(dir, "0.md"));
  symlinkSync(target, join(own, "link.md"));
  writeFileSync(join(dir, "1.md"), "# Large\n" + "a".repeat(20481));
  writeFileSync(join(dir, "2.txt"), "# Other\nWrong");
  for (let i = 0; i < 101; i++) writeFileSync(join(dir, "a" + i + ".md"), "# Local\nRight");
  const items = await loadInstructions(repo);
  assert.equal(items.filter(i => i.repo).length, 100);
  assert.ok(items.every(i => i.body !== "Wrong"));
  await assert.rejects(changeInstruction(items, items[0], null, null, false));
  rmSync(join(root, ".command-chair"), { recursive: true });
  symlinkSync(join(root, "data/command-chair"), join(root, ".command-chair"));
  assert.equal((await loadInstructions(repo)).length, 6);
});

test("a linked personal folder leaves repository instructions available", async t => {
  const { root, own } = folders(t);
  const dir = join(root, ".command-chair/instructions");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "local.md"), "# Here\nRead me");
  rmSync(own, { recursive: true });
  symlinkSync(dir, own);
  const warnings = [];
  const items = await loadInstructions({ root, name: "Example" }, warning => warnings.push(warning));
  assert.deepEqual(items.map(i => i.repo), ["Example"]);
  assert.match(warnings[0], /link/);
  await assert.rejects(changeInstruction(items, null, "New", "Text", false), /link/);
});

test("renamed and skipped files leave names free without replacing files", async t => {
  const { own } = folders(t);
  let items = await loadInstructions();
  const old = items.find(i => i.name === "Keep the change small");
  items = await changeInstruction(items, old, "Small", old.body, false);
  items = await changeInstruction(items, null, old.name, "Again", false);
  assert.equal(items.at(-1).file, "keep-the-change-small-2.md");
  writeFileSync(join(own, "foo.md"), "unrelated");
  items = await changeInstruction(items, null, "Foo", "New", false);
  assert.equal(items.at(-1).file, "foo-2.md");
  assert.equal(readFileSync(join(own, "foo.md"), "utf8"), "unrelated");
  await assert.rejects(changeInstruction(items, null, "foo", "Other", false), /another name/);
});

test("interrupted starter creation retries only missing files", async t => {
  const { own } = folders(t);
  const { app } = await import("./app-stub.js");
  app.before = line => {
    if (line.endsWith("explain-before-changing-anything.md")) throw new Error("Interrupted");
  };
  try { await loadInstructions().catch(() => {}); }
  finally { app.before = null; }
  writeFileSync(join(own, "write-failing-tests-first.md"), "# Mine\nKeep");
  const items = await loadInstructions();
  assert.equal(items.length, 6);
  assert.ok(items.some(i => i.name === "Mine"));
});

test("an empty instruction asks for text", async () => {
  await assert.rejects(changeInstruction([], null, "Name", "  ", false), /Type the instruction first/);
});
