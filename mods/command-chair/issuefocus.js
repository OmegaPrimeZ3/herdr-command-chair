// The issue the board asks the Issues panel to show. Both are copies of this mod,
// which share its modules.

import { repoKey } from "./repo.js";

let asked = null;

export function askForIssue(repo, id) {
  asked = { repo: repoKey(repo), id };
}

/** The id asked for in this repository, once, else null. */
export function takeIssue(repo) {
  if (!asked || !repo || asked.repo !== repoKey(repo)) return null;
  const { id } = asked;
  asked = null;
  return id;
}
