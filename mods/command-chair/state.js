// What every role reads (the fleet, spaces, switches) and the actions they
// share.

import { agents, focused, layout, openOverlay, panes, run, setShared, shared, spaces, terminals } from "herdr";
import { place } from "./repo.js";
import { buildFleet } from "./fleet.js";
import { demoFleet, demoSpaces } from "./demo.js";
import { makeDemoRepo } from "./demorepo.js";
import { demoStep, isDemo, setDemoStep } from "./demoswitch.js";
import { DEMO_NOTES } from "./diffnotes.js";
import { fillFor, isFolded, unfold } from "./folding.js";
import { findNode, hidden } from "./layouttree.js";
import { askForIssue } from "./issuefocus.js";
import { addEntries } from "./logbook.js";
import { resetSampleQueue } from "./queue.js";
import { DEMO_RUN } from "./pipelineruns.js";
import { newSpace, spaceAt } from "./worktrees.js";

const EVEN = { weight: 1 }; // Half each: the terminals weigh the same.

export const motionOn = () => shared("command-chair.motion") !== false;
export const toggleMotion = () => setShared("command-chair.motion", !motionOn());

export function currentFleet() {
  return isDemo() ? demoFleet(demoStep(), Date.now()) : buildFleet(agents(), terminals(), panes());
}

export function currentSpaces() {
  return isDemo() ? demoSpaces() : spaces();
}

/** The body the person is on: its pane has the keyboard. */
export function focusedId(fleet) {
  if (isDemo()) return fleet[0]?.id ?? null;
  const at = focused();
  return at?.terminal ?? at?.agent ?? null;
}

// ---- log

export const logEntries = () => shared("command-chair.log") ?? [];

export function record(events, fleet) {
  const names = new Map(fleet.map((b) => [b.id, b.name]));
  const at = Date.now();
  const fresh = events.map(({ kind, body, message }) => ({
    ...(message ? { message } : {}),
    at,
    kind,
    id: body.id,
    name: body.name,
    parent: names.get(body.parent) ?? null,
    status: body.status,
    issue: body.issue,
    inside: body.inside,
    note: body.note,
  }));
  setShared("command-chair.log", addEntries(logEntries(), fresh.reverse()));
}

const KEPT = "command-chair.log.kept"; // The person's own log, while the simulation writes over it.

let starting = false; // Whether the simulation's repository is being made.

export async function toggleDemo() {
  if (isDemo()) {
    setDemoStep(null);
    setShared("command-chair.log", shared(KEPT) ?? []);
    setShared(KEPT, null);
    return;
  }
  if (starting) return;
  starting = true;
  try {
    await makeDemoRepo();
    await resetSampleQueue();
  } finally {
    starting = false;
  }
  setShared(KEPT, logEntries());
  setShared("command-chair.log", []);
  setShared("command-chair.demo-checks", []);
  setShared("command-chair.demo-reviews", []);
  for (const key of Object.values(DEMO_NOTES)) setShared(key, null);
  setShared(DEMO_RUN, null);
  setDemoStep(0);
}

// ---- the map's size

const BEFORE = "command-chair.before"; // The map's size from before it was expanded.
const stripPx = () => findNode(layout(), "strip")?.size?.px;

/** Expanded means the terminals are hidden; the layout itself is the record. */
export function isExpanded() {
  return hidden("main");
}

export function toggleExpanded() {
  if (isExpanded()) {
    run("layout.show", { id: "main" });
    run("layout.resize", { id: "strip", ...(shared(BEFORE) ?? EVEN) });
    return;
  }
  const px = stripPx();
  setShared(BEFORE, px ? { px } : EVEN);
  run("layout.hide", { id: "main" });
  run("layout.resize", { id: "strip", weight: 1 });
}

/** The map's height as it was last fitted to its agents. null: it isn't being fitted. */
const FITTED = "command-chair.fitted";

/** Gives the map this height while it's being fitted. Dragging it ends that. */
export function fitMap(px) {
  const last = shared(FITTED) ?? null;
  if (last === null || last === px || isExpanded()) return;
  if (Math.abs((stripPx() ?? 0) - last) > 1) return;
  sizeMap(px);
}

function sizeMap(px) {
  setShared(FITTED, px);
  run("layout.resize", { id: "strip", px });
}

/** Has the map take only the height its agents need, starting with `px`. */
export function startFitting(px) {
  if (isExpanded()) toggleExpanded();
  sizeMap(px);
}

/** Gives the map and the terminals half the height each. */
export function splitEvenly() {
  if (isExpanded()) toggleExpanded();
  setShared(FITTED, null);
  for (const id of ["strip", "main"]) run("layout.resize", { id, ...EVEN });
}

// ---- the Git and Issues panels

const SIDE = "side"; // The column that holds both.
const PANELS = ["git", "issues"];

/** Whether more than its header is on screen. */
export const panelShows = (id) => !hidden(SIDE) && !hidden(id) && !isFolded(id);

/** Shows or hides one panel. The column goes with the last one, or it would leave a gap. */
export function togglePanel(id) {
  if (panelShows(id)) {
    const last = PANELS.every((other) => other === id || hidden(other));
    run("layout.hide", { id });
    fillFor(id);
    if (last) run("layout.hide", { id: SIDE });
    return;
  }
  run("layout.show", { id });
  run("layout.show", { id: SIDE });
  unfold(id);
}

// ---- going places

/** Shows an agent's terminal: its pane, or a peek for a helper without one. */
export function openBody(body) {
  if (isDemo()) return;
  if (isExpanded()) toggleExpanded();
  // A peek is for one with no pane anywhere, not even its agent's.
  if (body.hasPane || panes().some((p) => p.terminal === body.terminal)) run("agent.focus", { terminal: body.terminal });
  else run("terminal.peek", { terminal: body.terminal });
}

/** A waiting agent's live terminal over whatever is showing, to answer it there. */
export function openReply(body) {
  if (isDemo()) return;
  openOverlay({
    kind: "dialog", width: 720, height: 400,
    layout: {
      type: "column",
      children: [
        { type: "block", size: { px: 40 }, content: { mod: "command-chair", props: { role: "reply", body: body.id } } },
        { type: "block", content: { terminal: body.terminal } },
      ],
    },
  });
}

/** Shows the issue in Issues. */
export function showIssue(repo, id) {
  askForIssue(repo, id);
  if (!panelShows("issues")) togglePanel("issues");
}

export function openWorktree(path, on) {
  const space = spaceAt(path, on);
  if (space) goToSpace(space);
  else newSpace(path, on);
}

export function openDiff(repo, title, what) {
  openOverlay({ mod: "command-chair", kind: "dialog", width: 0.7, height: 0.8, props: { role: "diff", title, repo, what } });
}

export function openConflict(repo, path) {
  openOverlay({ mod: "command-chair", kind: "dialog", width: 0.8, height: 0.8, props: { role: "conflict", repo, path } });
}

/** The list of commands and their keys. */
export function openKeys() {
  openOverlay({ mod: "command-chair", kind: "dialog", width: 620, height: 520, props: { role: "keys" } });
}

/** One of the small menus, at the pointer. */
export function openMenu(kind, width, data) {
  openOverlay({ mod: "command-chair", kind: "popup", width, props: { role: "menu", kind, ...data } });
}

/** Settings at a section, about `repo`, else the repository Git and Issues show, `where` that is. */
export function openSettings(section, repo, where = repo ? null : place()) {
  openOverlay({
    // Modal, so a stray click doesn't close it over something typed.
    mod: "command-chair", kind: "dialog", modal: true, width: 720, height: 560,
    props: { role: "settings", section, repo, where },
  });
}

function dialogPlace(space) {
  return place() ?? { tries: space?.folder ? [space.folder] : [], on: space?.machine ?? null };
}

export function openLaunch() {
  const space = spaces().find(s => s.active);
  const where = dialogPlace(space);
  openOverlay({
    mod: "command-chair", kind: "dialog", modal: true, width: 620, height: 520,
    props: { role: "launch", where, space: space?.id },
  });
}

function messagePlace(id) {
  if (isDemo()) return null;
  const cwd = id && panes().find(p => p.terminal === id)?.cwd;
  if (cwd) {
    const agent = agents().find(a => a.address === id);
    const space = spaces().find(s => s.id === agent?.space);
    if (space) return { tries: [cwd], on: space.machine ?? null };
  }
  return dialogPlace(spaces().find(s => s.active));
}

/** The box that finds anything. Where the person is can only be told before it opens. */
export function openFind() {
  openOverlay({
    mod: "command-chair", kind: "dialog", width: 620, height: 420,
    props: { role: "find", where: dialogPlace(spaces().find((s) => s.active)), here: focusedId(currentFleet()) },
  });
}

/** The message box, with this agent ticked if it can be sent one. `add` goes after the draft. */
export function openMessage(id, add) {
  openOverlay({
    // Modal, so a stray click doesn't close it before it says who got the message.
    mod: "command-chair", kind: "dialog", modal: true, width: 520, height: 360,
    props: { role: "message", terminal: id, where: messagePlace(id), add },
  });
}

export function openSpace(space) {
  if (!isDemo()) run("space.select", { id: space.id });
}

/** Shows a space's terminals, even from the expanded map. */
export function goToSpace(space) {
  if (isExpanded()) toggleExpanded();
  openSpace(space);
}
