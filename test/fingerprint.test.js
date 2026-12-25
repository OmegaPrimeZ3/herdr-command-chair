// The fingerprint of a checkout's uncommitted work, on real repositories.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, symlinkSync, truncateSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const stubs = JSON.stringify({ herdr: new URL("./herdr-stub.js", import.meta.url).href });
register(`data:text/javascript,const stubs = ${encodeURIComponent(stubs)}; export const resolve = (name, at, next) => stubs[name] ? { url: stubs[name], shortCircuit: true } : next(name, at);`);
const { snapshot } = await import("../mods/command-chair/fingerprint.js");

function repository(t) {
  const root = mkdtempSync(join(tmpdir(), "command-chair-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe" }).trim();
  git("init", "-q", "-b", "main");
  const write = (file, text) => writeFileSync(join(root, file), text);
  write("a.txt", "one\n");
  git("add", ".");
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "commit", "-qm", "a");
  return { root, git, write, at: { root, on: null }, link: (to, name) => symlinkSync(to, join(root, name)) };
}

/** Each step must give a fingerprint not seen before. */
async function moves(r, ...steps) {
  const seen = [(await snapshot(r.at)).dirty];
  for (const step of steps) {
    step();
    seen.push((await snapshot(r.at)).dirty);
  }
  assert.equal(new Set(seen).size, seen.length, seen.join(" "));
}

test("it names the commit and branch, and stays the same until something changes", async (t) => {
  const r = repository(t);
  const first = await snapshot(r.at);
  assert.deepEqual([first.tip, first.branch], [r.git("rev-parse", "HEAD"), "main"]);
  assert.deepEqual(await snapshot(r.at), first);
});

test("a link that leads nowhere hides nothing, and pointing it elsewhere counts", async (t) => {
  const r = repository(t);
  r.link("nowhere", "0-link");
  r.write("z.txt", "one\n");
  await moves(r,
    () => r.write("z.txt", "two\n"),
    () => r.write("a.txt", "two\n"),
    () => { unlinkSync(join(r.root, "0-link")); r.link("elsewhere", "0-link"); });
});

test("every changed file counts, however many or large", async (t) => {
  const r = repository(t);
  for (let i = 0; i < 101; i++) r.write(`f${String(i).padStart(3, "0")}`, "one\n");
  r.write("large", "a".repeat(2 ** 20));
  await moves(r, () => r.write("f100", "two\n"), () => r.write("large", "b".repeat(2 ** 20)));
  const huge = join(r.root, "huge");
  writeFileSync(huge, "");
  truncateSync(huge, 100 * 2 ** 20); // Told by its time from this size on, to less than a second.
  await moves(r, () => utimesSync(huge, 1700000000.1, 1700000000.1), () => utimesSync(huge, 1700000000.9, 1700000000.9));
});

test("becoming a program counts", async (t) => {
  const r = repository(t);
  r.write("a.txt", "two\n");
  await moves(r, () => chmodSync(join(r.root, "a.txt"), 0o755));
});

test("a file that can't be read is an error, not left out", async (t) => {
  const r = repository(t);
  r.write("secret", "x\n");
  chmodSync(join(r.root, "secret"), 0);
  await assert.rejects(snapshot(r.at));
});
