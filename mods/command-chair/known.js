// What the panels last read, kept so Find anything can answer at once: issues
// for each repository; changed files, worktrees and branches for each checkout.

import { checkoutKey, repoKey } from "./repo.js";

const issues = new Map();
const checkouts = new Map();
let shown = null; // The repository the panels are about.
let instructions = [];

export const noteRepo = (repo) => { shown = repo; };
export const shownRepo = () => shown;

export function noteIssues(repo, source, list) {
  issues.set(repoKey(repo), { source, list, at: Date.now() });
}

function note(repo, facts) {
  checkouts.set(checkoutKey(repo), { ...checkouts.get(checkoutKey(repo)), ...facts });
}

/** `status` as readStatus() gives it, and which staged files `held` can't be unstaged. */
export const noteGit = (repo, { status, held, worktrees }) => note(repo, { status, held, worktrees });
export const noteBranches = (repo, branches) => note(repo, { branches });

export const noteInstructions = (items) => { instructions = items; };
export const knownInstructions = () => instructions;

/** { issues: { source, list, at } | undefined, status?, held?, worktrees?, branches? } */
export const knownAbout = (repo) => ({ issues: issues.get(repoKey(repo)), ...checkouts.get(checkoutKey(repo)) });
