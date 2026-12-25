// One conflicted file: reading what each side has, and settling it. Nothing is
// written if the file or Git's index has changed since it was read.

import { exec, readTextFile, writeTextFile } from "herdr";
import { parseConflicts, settle } from "./conflicttext.js";
import { readSides } from "./operation.js";
import { READ, git } from "./repo.js";
import { add, withMarkers } from "./staging.js";

const LINK = "120000";
const SUBMODULE = "160000";
const STAGES = { 1: "base", 2: "ours", 3: "theirs" };

const changed = () => new Error("This file has changed since this was read, so nothing was written. This is how it is now.");
const pathOf = (repo, path) => `${repo.root}/${path}`;

/** The versions Git's index has of a conflicted file, and what's in the folder: null when that's gone. */
async function readVersions(repo, path) {
  const listed = await git(repo, [...READ, "ls-files", "--unmerged", "-z", "--", path]);
  const versions = {};
  for (const entry of listed.split("\0").filter(Boolean)) {
    const [mode, hash, number] = entry.slice(0, entry.indexOf("\t")).split(" ");
    // Asking for a file also lists what's in a folder by that name.
    if (entry.slice(entry.indexOf("\t") + 1) === path) versions[STAGES[number]] = { mode, hash };
  }
  const here = await exec("git", ["hash-object", "--", path], { cwd: repo.root, on: repo.on });
  return { versions, hash: here.code === 0 ? here.stdout.trim() : null };
}

/** The text in the folder, or null if it can't be shown and written back exactly. */
async function readText(repo, path) {
  const text = await readTextFile(pathOf(repo, path), { on: repo.on }).catch(() => null);
  return text?.includes("\uFFFD") ? null : text;
}

const blob = (repo, { hash }) => git(repo, [...READ, "cat-file", "blob", hash]);

/**
 * A conflicted file: { path, versions, hash, names, text, parts, conflicts, stray, unreadable, ways }.
 * `text` and what's found in it are only for a file that could have markers, and `unreadable` says
 * it could but can't be shown. `names` are readSides()'. `ways` are what can be done with it as a
 * whole: "asis", "ours", "theirs" or "delete".
 */
export async function readConflict(repo, path) {
  const [{ versions, hash }, names] = await Promise.all([readVersions(repo, path), readSides(repo)]);
  const { base, ours, theirs } = versions;
  const file = { path, versions, hash, names, text: null, parts: [], conflicts: [], stray: [], unreadable: false, ways: [] };
  const modes = Object.values(versions).map((v) => v.mode);
  if (!modes.length || modes.includes(SUBMODULE)) return file;
  const link = modes.includes(LINK);
  // Git leaves no markers when one side deleted it, nor in links.
  if (hash && !link && !(base && !(ours && theirs))) {
    file.text = await readText(repo, path);
    file.unreadable = file.text === null;
    const sides = ours && theirs && !file.unreadable ? { ours: await blob(repo, ours), theirs: await blob(repo, theirs) } : null;
    if (!file.unreadable) Object.assign(file, parseConflicts(file.text, sides));
  }
  // Someone may have fixed it by hand already. That's lost if a side's version replaces it.
  const edited = hash && !link && !Object.values(versions).some((v) => v.hash === hash);
  const marked = file.unreadable ? (await withMarkers(repo, [path])).length > 0 : file.conflicts.length + file.stray.length > 0;
  if (edited && !marked) file.ways.push("asis");
  for (const side of ["ours", "theirs"]) if (versions[side] && await isWhole(repo, versions, side)) file.ways.push(side);
  file.ways.push("delete");
  return file;
}

/** A file both sides renamed, each its own way, is in the index with the markers in it. */
async function isWhole(repo, { base, ours, theirs }, side) {
  if (base || (ours && theirs)) return true;
  return !parseConflicts(await blob(repo, (ours ?? theirs))).conflicts.length;
}

async function mustBeAsRead(repo, { path, versions, hash }) {
  if (JSON.stringify(await readVersions(repo, path)) !== JSON.stringify({ versions, hash })) throw changed();
}

/** Writes the conflicts settled in `choices`, and with `resolve` marks the file resolved. */
export async function saveChoices(repo, file, choices, resolve) {
  if (resolve && (file.stray.length || choices.size < file.conflicts.length)) throw new Error("Some conflicts are left.");
  await mustBeAsRead(repo, file);
  try {
    await writeTextFile(pathOf(repo, file.path), settle(file.parts, choices), file.text);
  } catch (e) {
    throw (await readText(repo, file.path)) === file.text ? e : changed();
  }
  if (resolve) await add(repo, [file.path]);
}

/** Settles the whole file one of its `ways`, and marks it resolved. */
export async function settleWhole(repo, file, way) {
  await mustBeAsRead(repo, file);
  if (way === "delete") return git(repo, ["rm", "-q", "--", file.path]);
  if (way !== "asis") await git(repo, ["checkout", `--${way}`, "--", file.path]);
  return add(repo, [file.path]);
}
