// What the Git panel shows, read with as few processes as it takes. Every read
// asks for the status. The rest is read again when the status says it can have
// changed, or once in a while.

import { readMerge } from "./merge.js";
import { readLog, readStatus, trunkOf } from "./repo.js";
import { readStashes } from "./stash.js";
import { listWorktrees } from "./worktrees.js";

const RARELY_MS = 30000;

export class GitReader {
  constructor() {
    this.last = null; // What was read, and what decides whether it still holds.
  }

  /** `watching` is for a person looking at the list of worktrees. */
  async read(repo, watching) {
    const now = Date.now();
    const status = await readStatus(repo);
    const last = this.last && now - this.last.at < RARELY_MS ? this.last : null;
    const seen = JSON.stringify(status);
    // A merge stopped on conflicts shows in the status just before Git notes the merge.
    const mergeHolds = last?.seen === seen && !last.merging && !status.unstaged.some((f) => f.mark === "U");
    const read = {
      at: last?.at ?? now,
      seen,
      head: status.head,
      log: this.last?.head === status.head ? this.last.log : await readLog(repo, status),
      merging: mergeHolds ? null : await readMerge(repo),
      trunk: last ? last.trunk : await trunkOf(repo),
      stashes: last?.stashes ?? await readStashes(repo),
      worktrees: last && !watching ? last.worktrees : await listWorktrees(repo),
    };
    this.last = read;
    const { log, merging, trunk, stashes, worktrees } = read;
    return { status: { ...status, log, trunk }, merging, stashes, worktrees };
  }
}
