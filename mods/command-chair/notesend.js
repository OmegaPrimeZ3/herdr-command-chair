// Sending a diff's comments to the agent on the branch, after checking that the
// lines and the branch are still the ones shown.

import { parseDiff } from "./difftext.js";
import { readRows, writeTask } from "./diffnotes.js";
import { assign } from "./handoff.js";
import { readDiff, readStatus } from "./repo.js";
import { linesOf } from "./stagehunk.js";

/** `items` are [{ note, line }] as shown. Throws, sending nothing, if that's no longer so. */
export async function sendNotes(repo, what, branch, items, candidates, last) {
  const rows = readRows(parseDiff(linesOf(await readDiff(repo, what))));
  const moved = items.some(({ note, line }) => {
    const row = rows.find(note);
    return (row === null ? null : rows.at.get(row).line) !== line;
  });
  if (moved) throw new Error("The diff has changed since this was read, so nothing was sent. Check your comments, then send again.");
  if ((await readStatus(repo)).branch !== branch) throw new Error(`Another branch is checked out now, so nothing was sent. Your comments are kept with ${branch ?? "the detached commit"}.`);
  await assign(repo, branch, "diff comments", writeTask(what, items), { candidates, last });
}
