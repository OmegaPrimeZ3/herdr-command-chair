// When the person was away, and what to tell them about it. Pure.

import { byAgent } from "./logbook.js";

export const AWAY_MS = 3 * 60000;
const MOST_LINES = 5;

/** Nobody has left, and there's nothing to tell. `left` is when the window stopped being active. */
export const HERE = { left: null, open: null };

/**
 * The state after a look at the window. `open` is the absence to tell about,
 * { from, to }. One that's still open when the next begins becomes part of it.
 */
export function look(state, active, now) {
  const { left, open } = state;
  if (!active) return left === null ? { left: now, open } : state;
  if (left === null) return state;
  return { left: null, open: now - left >= AWAY_MS ? { from: open?.from ?? left, to: now } : open };
}

// By the status it had last. One that was idle had nothing left to do.
const EXITED = { working: "exited while working", blocked: "exited unanswered", unknown: "exited" };
const RUNNING = new Set(["working", "blocked"]);
const ORDER = ["blocked", "error", "finish", "leave", "exit"];

/** What to say about one agent, or null when nothing worth it happened or it's no longer true. */
function told({ latest: e, earlier }, body) {
  if (body) {
    // One can already be waiting when the log first sees it, so its kind isn't enough.
    if (e.status === "blocked" && body.status === "blocked") return { rank: "blocked", text: "needs you" };
    if (e.status === "error" && body.status === "error") return { rank: "error", text: "hit an error" };
    return e.kind === "finish" && !RUNNING.has(body.status) ? { rank: "finish", text: "finished" } : null;
  }
  if (e.status === "error") return { rank: "error", text: "hit an error, exited" };
  if (e.kind === "finish" || (e.kind === "leave" && earlier[0]?.kind === "finish")) return { rank: "finish", text: "finished, exited" };
  if (e.kind !== "leave") return null;
  // A sub-agent inside another just goes when it's done: its last status says nothing.
  const text = EXITED[e.inside ? "unknown" : e.status];
  return text ? { rank: text === EXITED.unknown ? "exit" : "leave", text } : null;
}

/**
 * One line per agent, from the log's entries of that absence and the fleet as it
 * is now: [{ id, name, issue, kind, text, body }]. Whoever waits comes first,
 * the longest wait on top, then errors; the rest is latest first. `body` is null for one that's gone.
 */
export function linesFor(entries, { from, to }, fleet) {
  const bodies = new Map(fleet.map((b) => [b.id, b]));
  const lines = byAgent(entries.filter((e) => e.at >= from && e.at <= to)).flatMap((group) => {
    const e = group.latest;
    const body = bodies.get(e.id) ?? null;
    const said = told(group, body);
    if (!said) return [];
    return [{
      id: e.id, at: e.at, name: body?.name ?? e.name, issue: body?.issue ?? e.issue ?? null,
      kind: said.rank === "exit" ? "leave" : said.rank, rank: ORDER.indexOf(said.rank), text: said.text, body,
    }];
  });
  return lines.sort((a, b) => a.rank - b.rank || (a.kind === "blocked" ? a.at - b.at : b.at - a.at));
}

/** The lines there's room for, and what goes under them. */
export function cut(lines, working) {
  const shown = lines.length > MOST_LINES ? lines.slice(0, MOST_LINES - 1) : lines;
  const more = lines.length - shown.length;
  return { shown, rest: [...(more ? [`and ${more} more`] : []), ...(working ? [`${working} still working`] : [])].join(", ") };
}

export const canOpen = (lines) => lines.some((l) => l.body);

/** Whether it can close by itself. `couldOpen`: it had a line to open before. */
export function isOver(lines, fleet, couldOpen) {
  // Right after the app starts, the agents may not be known yet.
  if (fleet.length === 0) return false;
  return lines.length === 0 || (couldOpen && !canOpen(lines));
}
