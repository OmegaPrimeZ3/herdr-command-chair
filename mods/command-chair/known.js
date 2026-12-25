// What the panels last read, kept so Find anything can answer at once: which
// repository each place is in; issues for each repository; changed files,
// worktrees and branches for each checkout.

import { checkoutKey, repoKey } from "./repo.js";

const issues = new Map();
const checkouts = new Map();
const places = new Map();
let instructions = { items: [], of: null, demo: false };

// A place is what repo.js's place() looks in: these folders on this machine.
const placeKey = ({ on, tries }) => JSON.stringify([on, tries]);

export const noteRepo = (repo, at) => { places.set(placeKey(at), repo); };
export const repoAt = (at) => (at ? places.get(placeKey(at)) ?? null : null);

export function noteIssues(repo, source, list) {
  issues.set(repoKey(repo), { source, list, at: Date.now() });
}

function note(repo, facts) {
  checkouts.set(checkoutKey(repo), { ...checkouts.get(checkoutKey(repo)), ...facts });
}

/** `status` as readStatus() gives it, and which staged files `held` can't be unstaged. */
export const noteGit = (repo, { status, held, worktrees }) => note(repo, { status, held, worktrees });
export const noteBranches = (repo, branches) => note(repo, { branches });

/** `repo` is where those with a `repo` of their own were read, and `demo` whether it was the simulation. */
export function noteInstructions(items, repo, demo) {
  instructions = { items, of: repo && repoKey(repo), demo };
}

/** Those to offer in `repo`, which can be null. */
export function knownInstructions(repo, demo) {
  if (demo !== instructions.demo) return [];
  return instructions.items.filter((item) => !item.repo || (repo && repoKey(repo) === instructions.of));
}

/** { issues: { source, list, at } | undefined, status?, held?, worktrees?, branches? } */
export const knownAbout = (repo) => ({ issues: issues.get(repoKey(repo)), ...checkouts.get(checkoutKey(repo)) });
