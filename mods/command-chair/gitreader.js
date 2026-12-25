// What the Git panel shows, read with as few processes as it takes. Every read
// asks for the status. The rest is read again when the status says it can have
// changed, or once in a while.

import { readMerge } from "./merge.js";
import { readOperation, readSides } from "./operation.js";
import { countToPush, readLog, readStatus, trunkOf } from "./repo.js";
import { noteGit } from "./known.js";
import { heldAmong } from "./staging.js";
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
    const { branch, head, upstream, ahead, staged, unstaged } = status;
    const tips = JSON.stringify([branch, head, upstream, ahead]);
    const seen = JSON.stringify(status);
    const log = this.last?.head === head ? this.last.log : await readLog(repo, status);
    const last = this.last && now - this.last.at < RARELY_MS ? this.last : null;
    // Conflicts show in the status just before Git notes the merge they're from.
    const quiet = last?.seen === seen && !last.merging && !last.operation && !last.held.length && !unstaged.some((f) => f.mark === "U");
    const underWay = quiet ? null : (await readOperation(repo))?.kind;
    const read = {
      at: last?.at ?? now,
      seen,
      tips,
      head,
      log,
      toPush: last?.tips === tips ? last.toPush : await countToPush(repo, status),
      held: quiet ? last.held : await heldAmong(repo, staged.map((f) => f.path)),
      merging: underWay === "merge" ? await readMerge(repo) : null,
      operation: underWay && underWay !== "merge" ? await readSides(repo) : null,
      trunk: last && last.head === head ? last.trunk : await trunkOf(repo, true),
      stashes: last?.stashes ?? await readStashes(repo),
      worktrees: last && !watching ? last.worktrees : await listWorktrees(repo),
    };
    this.last = read;
    noteGit(repo, { status, held: read.held, worktrees: read.worktrees });
    const { toPush, held, merging, operation, trunk, stashes, worktrees } = read;
    return { status: { ...status, toPush, log, trunk }, held, merging, operation, stashes, worktrees };
  }
}
