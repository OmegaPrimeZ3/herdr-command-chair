// One worktree per issue, in the folder Herdr's own New worktree uses.

import { appHome, openOverlay, readTextFile, run, spaces } from "herdr";
import { parseWorktrees } from "./gitmodel.js";
import { branchFor, issueKeyOf } from "./issuebranch.js";
import { NETWORK_MS, git, must } from "./repo.js";

const CHECKOUT_MS = 600000;

// The checkout on screen can be a worktree that gets removed; the main one stays.
const inMain = (repo, args, timeout) => git({ ...repo, root: repo.main }, args, timeout);

/** The repository's issue worktrees: [{ path, branch, key }]. */
export async function issueWorktrees(repo) {
  return parseWorktrees(await inMain(repo, ["worktree", "list", "--porcelain"]))
    .map((w) => ({ ...w, key: issueKeyOf(w.branch) }))
    .filter((w) => w.key);
}

/** This issue's worktree as { path, branch }, made if there is none. */
export async function worktreeFor(repo, issue) {
  const there = (await issueWorktrees(repo)).find((w) => w.key === issue.key);
  if (there) return there;
  const branch = branchFor(issue);
  const path = `${await worktreeRoot(repo)}/${repo.name}/${branch.replaceAll("/", "-")}`;
  // The branch outlives a removed worktree, and the work on it goes on.
  const kept = await inMain(repo, ["branch", "--list", branch]);
  const how = kept.trim() ? [path, branch] : ["--no-track", "-b", branch, path, await freshBase(repo)];
  await inMain(repo, ["worktree", "add", ...how], CHECKOUT_MS);
  return { path, branch };
}

/** The remote's default branch as it is now. Without a remote, the main checkout's commit. */
async function freshBase(repo) {
  const remotes = (await inMain(repo, ["remote"])).split("\n");
  if (!remotes.includes("origin")) return "HEAD";
  const head = await inMain(repo, ["ls-remote", "--symref", "origin", "HEAD"], NETWORK_MS);
  const trunk = /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(head)?.[1];
  if (!trunk) return "HEAD";
  await inMain(repo, ["fetch", "origin", `+refs/heads/${trunk}:refs/remotes/origin/${trunk}`], NETWORK_MS);
  return `origin/${trunk}`;
}

async function worktreeRoot(repo) {
  const settings = JSON.parse((await readTextFile(`${appHome()}/settings.json`)) ?? "{}");
  const folder = (settings.worktrees?.directory ?? "~/.herdr/worktrees").replace(/\/+$/, "");
  if (!folder.startsWith("~/")) return folder;
  const home = await must("sh", ["-c", 'printf %s "$HOME"'], { on: repo.on });
  return home + folder.slice(1);
}

// ---- their spaces

export const spaceAt = (path, on) => spaces().find((s) => s.folder === path && (s.machine ?? null) === (on ?? null));

export function newSpace(path, on, first) {
  run("space.new", { folder: path, machine: on ?? "", ...first });
}

/** Herdr's own dialog: it warns about uncommitted work and asks first. */
export function removeWorktree(path, on) {
  openOverlay({
    mod: "worktree", kind: "dialog", width: 440, height: 260,
    props: { action: "remove", folder: path, machine: on, space: spaceAt(path, on)?.id },
  });
}
