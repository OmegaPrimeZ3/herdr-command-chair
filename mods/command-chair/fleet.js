// The fleet: which agents exist, who launched whom, and what changed.
// Pure functions with no Herdr imports, so `npm test` can run them in Node.

import { issueKeyOf } from "./issuebranch.js";

const STATUSES = new Set(["working", "blocked", "error", "done", "idle"]);
const RUNNING = new Set(["working", "blocked"]);

/** A status word the UI can color. Programs that report nothing are "unknown". */
function statusOf(word) {
  return STATUSES.has(word) ? word : "unknown";
}

/** An agent's status. Herdr's agents() calls an error "blocked"; only terminals() has the agent's own word. */
function agentStatus(a, terminal) {
  return statusOf(terminal?.status === "error" ? "error" : a.status);
}

function fromAgent(a, terminal, pane) {
  return {
    id: a.address,
    terminal: a.address,
    name: a.pane_name || a.title || a.program?.name || a.address,
    status: agentStatus(a, terminal),
    since: a.since,
    activity: terminal?.report?.msg ?? "",
    program: a.program ?? null,
    space: a.space,
    issue: issueKeyOf(pane?.branch),
    parent: terminal?.parent ?? null,
    hasPane: true,
  };
}

function fromHelper(t, parent) {
  return {
    id: t.address,
    terminal: t.address,
    name: t.name || t.template || t.title || t.address,
    status: statusOf(t.status),
    since: t.status_ms ?? t.created_ms ?? null,
    activity: t.report?.msg ?? "",
    program: t.program ?? null,
    space: parent.space,
    issue: null,
    parent: parent.id,
    hasPane: false,
  };
}

/** One an agent runs inside itself: it reports on it, and has it in its own terminal. */
function fromRecord(key, record, parent) {
  return {
    id: `${parent.id}#${key}`,
    terminal: parent.terminal,
    name: record.title || record.app || key,
    status: statusOf(record.state),
    since: null,
    activity: record.msg ?? "",
    program: parent.program,
    space: parent.space,
    issue: null,
    parent: parent.id,
    hasPane: false,
    inside: true,
  };
}

/**
 * Every agent as a body, parents before their helpers. A body's `root` is the
 * lead at the top of its chain and `depth` its distance from it. `terminal` is
 * where it can be seen: its own, or for one `inside` another, that one's.
 */
export function buildFleet(agents, terminals, panes = []) {
  const byAddress = new Map(terminals.map((t) => [t.address, t]));
  const found = new Map(agents.map((a) => [a.address, fromAgent(a, byAddress.get(a.address), panes.find((p) => p.terminal === a.address))]));

  // Helpers have no pane, so only terminals() lists them. Repeat until no
  // terminal is adopted, since a helper can come before its parent.
  let adopted = true;
  while (adopted) {
    adopted = false;
    for (const t of terminals) {
      if (found.has(t.address) || !found.has(t.parent) || (t.state && t.state !== "live")) continue;
      found.set(t.address, fromHelper(t, found.get(t.parent)));
      adopted = true;
    }
  }

  for (const body of [...found.values()]) {
    for (const [key, record] of Object.entries(byAddress.get(body.id)?.records ?? {})) {
      const inner = fromRecord(key, record, body);
      found.set(inner.id, inner);
    }
  }

  const childrenOf = new Map();
  const roots = [];
  for (const body of found.values()) {
    if (!found.has(body.parent)) {
      body.parent = null;
      roots.push(body);
      continue;
    }
    if (!childrenOf.has(body.parent)) childrenOf.set(body.parent, []);
    childrenOf.get(body.parent).push(body);
  }

  const ordered = [];
  const visit = (body, root, depth) => {
    ordered.push({ ...body, root, depth });
    for (const child of childrenOf.get(body.id) ?? []) visit(child, root, depth + 1);
  };
  for (const root of roots) visit(root, root.id, 0);
  return ordered;
}

export const URGENCY = ["blocked", "error", "done", "working", "idle", "unknown"];

/**
 * [{ space, crew }], who needs the person first: blocked, hit an error, finished, working, idle.
 * A lead counts as urgently as its most urgent helper, and keeps its helpers under it.
 */
export function byUrgency(spaces, fleet) {
  const rank = (bodies) => Math.min(...bodies.map((b) => URGENCY.indexOf(b.status)));
  const sorted = (groups) => groups.sort((a, b) => rank(a.crew) - rank(b.crew));
  return sorted(spaces.map((space) => {
    const inSpace = fleet.filter((b) => b.space === space.id);
    const teams = inSpace.filter((b) => b.depth === 0).map((lead) => ({ crew: inSpace.filter((b) => b.root === lead.id) }));
    return { space, crew: sorted(teams).flatMap((team) => team.crew) };
  }));
}

/** What happened between two fleets, in Herdr's facts only. */
export function diffFleet(before, after) {
  const old = new Map(before.map((b) => [b.id, b]));
  const now = new Set(after.map((b) => b.id));
  const events = [];
  for (const b of after) {
    const was = old.get(b.id);
    if (!was) events.push({ kind: "launch", body: b });
    else if (was.status === b.status) continue;
    else if (b.status === "blocked") events.push({ kind: "blocked", body: b });
    else if (b.status === "error") events.push({ kind: "error", body: b });
    else if (b.status === "working") events.push({ kind: "start", body: b, previous: was.status });
    // done -> idle only means someone looked at it.
    else if (RUNNING.has(was.status)) events.push({ kind: "finish", body: b });
  }
  for (const b of before) if (!now.has(b.id)) events.push({ kind: "leave", body: b });
  return events;
}

/**
 * The trip an event makes between a lead and its helper, or null for none.
 * Many helpers report nothing and simply exit, so leaving before a finish was
 * seen is a return trip too.
 */
export function tripFor({ kind, body }) {
  if (!body.parent) return null;
  if (kind === "launch") return { from: body.parent, to: body.id };
  const returned = kind === "finish" || kind === "error" || (kind === "leave" && (RUNNING.has(body.status) || body.status === "unknown"));
  return returned ? { from: body.id, to: body.parent } : null;
}

/**
 * The pairs that could undo each other's work, from [{ id, live, project, root, files }].
 * `files` is what both change, or null for two at work in one checkout.
 */
export function collide(checkouts) {
  return checkouts.flatMap((a, i) => checkouts.slice(i + 1).flatMap((b) => {
    if (a.project !== b.project) return [];
    if (a.root === b.root) return a.live && b.live ? [{ a: a.id, b: b.id, files: null }] : [];
    const theirs = new Set(b.files);
    const files = a.files.filter((f) => theirs.has(f));
    return files.length ? [{ a: a.id, b: b.id, files }] : [];
  }));
}

/** "Same folder", "cart.js" or "3 files". */
export function collisionLabel({ files }) {
  if (!files) return "Same folder";
  return files.length === 1 ? files[0].split("/").pop() : `${files.length} files`;
}

/** Agents that need an answer, the longest wait first. */
export function waiting(fleet) {
  return fleet.filter((b) => b.status === "blocked").sort((a, b) => (a.since ?? 0) - (b.since ?? 0));
}

/** The others waiting: the next after `id` first, in the order of waiting(), going round. */
export function waitingAfter(fleet, id) {
  const all = waiting(fleet);
  const at = all.findIndex((b) => b.id === id);
  return [...all.slice(at + 1), ...all.slice(0, Math.max(at, 0))];
}

/** How many have each status. One that hit an error has stopped too, so it counts as done. */
export function countByStatus(fleet) {
  const counts = { working: 0, blocked: 0, done: 0, idle: 0, unknown: 0 };
  for (const b of fleet) counts[b.status === "error" ? "done" : b.status] += 1;
  return counts;
}

/** "now", "4m", "2h", "3d". Empty when the start is unknown. */
export function elapsed(since, now) {
  if (since == null) return "";
  const minutes = Math.floor(Math.max(0, now - since) / 60000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h`;
  return `${Math.floor(minutes / 1440)}d`;
}
