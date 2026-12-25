// Order and eligibility for the issue queue. Pure.
import { standing } from "./startplan.js";

export function append(items, additions) {
  const next = new Map(items.map(item => [item.key, item]));
  for (const item of additions) if (!next.has(item.key)) next.set(item.key, item);
  if (next.size > 50) throw new Error("The queue holds 50 issues. Untick some or take some out on the board.");
  return [...next.values()];
}

/** One place up or down, or out for zero. */
export function move(items, key, by) {
  const at = items.findIndex(item => item.key === key);
  if (at < 0 || at + by < 0 || at + by >= items.length) return items;
  const next = [...items];
  const [item] = next.splice(at, 1);
  if (by) next.splice(at + by, 0, item);
  return next;
}

export function ordinal(n) {
  const suffix = n >= 11 && n <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th";
  return n + suffix;
}

/** Reserve a place between pipeline steps just as for an agent still starting. */
export function occupancy(agents, recent, runs) {
  const reserved = new Set(recent);
  for (const run of runs) if (run.state === "going") reserved.add(run.issue);
  return standing(agents, reserved);
}

export function skipReason(issue, taken, branch) {
  if (!issue.open) return "It has been closed.";
  if (taken.has(issue.key)) return "It already has an agent.";
  if (branch) return "It already has a branch.";
  return null;
}
