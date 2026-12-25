// What Git is in the middle of in a checkout, and what to call each side of its conflicts.

import { exec, readTextFile } from "herdr";
import { BRANCH_FORMAT, parseBranches } from "./gitmodel.js";
import { READ, git } from "./repo.js";

// Git keeps one of these while it's stopped. A rebase can have another one too, so it's first.
const KINDS = { REBASE_HEAD: "rebase", MERGE_HEAD: "merge", CHERRY_PICK_HEAD: "cherry-pick", REVERT_HEAD: "revert" };
const EXISTING = `for ref; do git rev-parse --quiet --verify "$ref" >/dev/null && echo "$ref"; done; true`;

/** The branch being rebased and the commit it goes onto, or null: REBASE_HEAD can outlive its rebase. */
async function readRebase(repo) {
  const folders = await git(repo, ["rev-parse", "--path-format=absolute", "--git-path", "rebase-merge", "--git-path", "rebase-apply"]);
  for (const folder of folders.trim().split("\n")) {
    const read = async (name) => (await readTextFile(`${folder}/${name}`, { on: repo.on }))?.trim();
    const head = await read("head-name");
    if (head) return { branch: head.startsWith("refs/heads/") ? head.slice("refs/heads/".length) : null, onto: await read("onto") };
  }
  return null;
}

/** { kind, head } of the merge, rebase, cherry-pick or revert under way, for a rebase also { branch, onto }. Or null. */
export async function readOperation(repo) {
  const found = await exec("sh", ["-c", EXISTING, "sh", ...Object.keys(KINDS)], { cwd: repo.root, on: repo.on });
  for (const head of found.stdout.split("\n").filter(Boolean)) {
    const kind = KINDS[head];
    if (kind !== "rebase") return { kind, head };
    const rebase = await readRebase(repo);
    if (rebase) return { kind, head, ...rebase };
  }
  return null;
}

const shortHash = async (repo, commit) => (await git(repo, ["rev-parse", "--short", commit])).trim();

/** A branch that's at this commit, or else its hash. */
async function nameOf(repo, commit) {
  const [first] = parseBranches(await git(repo, [...READ, "for-each-ref", "--points-at", commit, `--format=${BRANCH_FORMAT}`, "refs/heads", "refs/remotes"]));
  return first?.name ?? shortHash(repo, commit);
}

/**
 * What to call the sides Git calls "ours" and "theirs", with the `kind` of operation and what
 * it's `doing`. Those are null when nothing is under way, as after a stash that conflicted.
 */
export async function readSides(repo) {
  const operation = await readOperation(repo);
  const here = (await git(repo, ["branch", "--show-current"])).trim() || "HEAD";
  if (!operation) return { kind: null, doing: null, ours: here, theirs: "the incoming side" };
  const { kind, head } = operation;
  if (kind === "merge") {
    const theirs = await nameOf(repo, head);
    return { kind, doing: `Merging ${theirs} into ${here}`, ours: here, theirs };
  }
  const commit = await shortHash(repo, head);
  if (kind === "rebase") {
    // The branch's commits are put on top of the other one, so that one is "ours".
    const ours = await nameOf(repo, operation.onto);
    const theirs = operation.branch ?? commit;
    return { kind, doing: `Rebasing ${theirs} onto ${ours}`, ours, theirs };
  }
  if (kind === "revert") return { kind, doing: `Reverting ${commit} on ${here}`, ours: here, theirs: `the parent of ${commit}` };
  return { kind, doing: `Cherry-picking ${commit} onto ${here}`, ours: here, theirs: commit };
}
