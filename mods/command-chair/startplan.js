// Starting agents on several issues: which can be picked, how many fit, and what
// to say about it. Pure functions with no Herdr imports, so `npm test` can run them.

import { plural } from "./words.js";

const USUAL = 3;
const MOST = 10;
// An agent takes a moment to report itself. Until then, having started it is all there is to go by.
const GRACE_MS = 60000;
const ACTIVE = new Set(["working", "blocked"]);

export const asLimit = (n) => Math.min(MOST, Math.max(1, Math.round(n ?? USUAL)));

export const recentStarts = (started, now) => [...started].filter(([, at]) => now - at < GRACE_MS);

/**
 * What the agents in a repository's issue worktrees, [{ key, status }], leave open.
 * `reserved` holds issue keys with a place even if no agent is working yet.
 * `taken` has the keys that have an agent, `running` is how many are working or waiting.
 */
export function standing(agents, reserved) {
  const active = agents.filter((a) => ACTIVE.has(a.status));
  const recent = [...reserved];
  return {
    taken: new Set([...agents.map((a) => a.key), ...recent]),
    running: active.length + recent.filter((key) => !active.some((a) => a.key === key)).length,
  };
}

/** The picked `issues` split into those to start now and those for later, with the button's label. */
export function planFor(issues, limit, running) {
  const room = Math.max(0, limit - running);
  const now = issues.slice(0, room);
  const later = issues.slice(room);
  let label = `Start ${plural(now.length, "agent")}`;
  if (later.length) label = now.length ? `Start ${now.length}, queue ${later.length}` : `Queue ${later.length}`;
  return { now, later, label };
}

const keys = (issues) => issues.map((i) => i.key).join(", ");

/** Names the issues, since a filter can hide some that are ticked. */
export function planText({ now, later }) {
  if (!later.length) return keys(now);
  return [now.length ? `Now: ${keys(now)}.` : "", `Later: ${keys(later)}.`].filter(Boolean).join(" ");
}

export const progressText = (at, count, issue) => `Starting ${at} of ${count}: ${issue.key}`;

export function resultText({ issue, error }) {
  return error === null ? `${issue.key} started` : `${issue.key} didn't start: ${error}`;
}

/**
 * Runs `start(issue)` for one after another: Git locks the repository meanwhile.
 * `onStep(at, results)` runs before each. Resolves with [{ issue, error }], where
 * null means it started. One failing doesn't stop the rest.
 */
export async function startEach(issues, start, onStep) {
  const results = [];
  for (const [i, issue] of issues.entries()) {
    onStep(i + 1, [...results]);
    try {
      await start(issue);
      results.push({ issue, error: null });
    } catch (e) {
      results.push({ issue, error: String(e?.message ?? e).slice(0, 300) });
    }
  }
  return results;
}

/** `make()`, run at most once, however often it's asked for. */
export function once(make) {
  let made;
  return () => (made ??= make());
}
