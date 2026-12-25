// Settings kept for each repository, under a shared key of their own.

import { setShared, shared } from "herdr";
import { repoKey } from "./repo.js";

/** Worktrees of a bare repository each used to have their own. The one on screen goes first. */
const oldKeys = (repo) => (repo.bare ? [repo.root, ...repo.checkouts].map((main) => repoKey({ ...repo, main })) : []);

export function readSetting(name, repo) {
  const all = shared(name) ?? {};
  return all[[repoKey(repo), ...oldKeys(repo)].find((key) => all[key])];
}

/** `null` forgets it. */
export function saveSetting(name, repo, value) {
  const all = { ...shared(name) };
  for (const key of [repoKey(repo), ...oldKeys(repo)]) delete all[key];
  if (value) all[repoKey(repo)] = value;
  setShared(name, all);
}
