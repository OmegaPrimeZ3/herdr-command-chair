// The one quiet read that opening Find anything starts: what Git has on this
// computer, and the saved instructions. Nothing goes over the network.

import { isDemoRoot } from "./demorepo.js";
import { isDemo } from "./demoswitch.js";
import { GitReader } from "./gitreader.js";
import { loadInstructions } from "./instructions.js";
import { noteBranches, noteInstructions, noteIssues, noteRepo } from "./known.js";
import { findRepo, readBranches } from "./repo.js";
import { clientFor, sourceFor } from "./trackers/index.js";

/** `where` is as place() gives it. `found(repo)` once it's known; `news()` after each thing read. */
export async function refresh(where, found, news) {
  const demo = isDemo(); // As it is when the reading starts.
  // On another machine even Git goes over the network.
  const local = Boolean(where) && !where.on;
  const repo = local ? await findRepo(where).catch(() => null) : null;
  if (local) {
    noteRepo(repo, where);
    found(repo);
  }
  if (repo) {
    await new GitReader().read(repo, true).catch(() => {}); // It notes what it reads.
    await readBranches(repo).then((all) => noteBranches(repo, all), () => {});
    news();
    // The simulation's issues are in memory, so reading them reaches nothing.
    if (isDemoRoot(repo.main)) {
      const source = sourceFor(repo);
      noteIssues(repo, source, await (await clientFor(source)).list(false, ""));
      news();
    }
  }
  noteInstructions(await loadInstructions(repo), repo, demo);
  news();
}
