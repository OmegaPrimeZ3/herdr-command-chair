// Staging or unstaging a single hunk of one file's diff.

import { exec } from "herdr";
import { hunkPatch, parseDiff } from "./difftext.js";
import { readDiff } from "./repo.js";
import { checkHeld, checkMarkers } from "./staging.js";

const MAX_PATCH = 200000;
// Leaves whitespace exactly as it is, whatever the person's settings for `git apply` are.
const APPLY = `printf %s "$@" | git apply --cached --whitespace=nowarn --no-ignore-whitespace`;

/** A diff's text as lines, without the empty one at its end. */
export const linesOf = (text) => (text ? text.replace(/\n$/, "").split("\n") : []);

/** The file whose hunks can be moved one by one, or null. `files` are what parseDiff() found for `what`. */
export function movable(what, files) {
  // An untracked file isn't in the index yet, and one that came with a merge stays in it.
  // Two files here are one that became a link, say.
  if (!what.file || what.file.fresh || what.held || files.length !== 1 || files[0].combined) return null;
  return files[0];
}

/** Stages `hunk`, or unstages it from a staged diff. Throws, changing nothing, if the diff no longer has it. */
export async function moveHunk(repo, what, hunk) {
  const changed = new Error(`This file has changed since this was read, so nothing was ${what.staged ? "unstaged" : "staged"}. This is how it is now.`);
  // Git would also apply it somewhere else that looks alike, or after the edit is gone from the file.
  const file = movable(what, parseDiff(linesOf(await readDiff(repo, what))));
  const wanted = hunk.lines.join("\n");
  const found = file?.hunks.find((h) => h.lines.join("\n") === wanted);
  if (!found) throw changed;
  await (what.staged ? checkHeld : checkMarkers)(repo, [what.file.path]);
  const patch = hunkPatch(file, found);
  const whole = `${what.staged ? "Unstage" : "Stage"} the whole file instead.`;
  if (patch.includes("\uFFFD")) throw new Error(`This hunk may have text that isn't UTF-8. ${whole}`);
  if (patch.length > MAX_PATCH) throw new Error(`This hunk is too long to move by itself. ${whole}`);
  // Linux limits each argument to 128 KB. Whole characters, so none is cut in two.
  const parts = patch.match(/[^]{1,30000}/gu);
  const r = await exec("sh", ["-c", `${APPLY}${what.staged ? " --reverse" : ""}`, "sh", ...parts], { cwd: repo.root, on: repo.on });
  if (r.code === 0) return;
  if (/patch does not apply|(already exists|does not exist) in index/.test(r.stderr)) throw changed;
  throw new Error(r.stderr.trim());
}
