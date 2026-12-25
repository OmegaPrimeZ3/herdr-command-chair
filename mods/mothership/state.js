// What every role reads (the fleet, spaces, switches) and the actions they
// share. The only module that knows whether the simulation is running.

import { agents, focused, layout, openOverlay, panes, run, setShared, shared, spaces, terminals } from "herdr";
import { buildFleet } from "./fleet.js";
import { demoFleet, demoSpaces } from "./demo.js";

const STRIP_PX = 320;
const LOG_LIMIT = 40;

export const demoStep = () => shared("mothership.demo") ?? null;
export const isDemo = () => demoStep() !== null;
export const setDemoStep = (step) => setShared("mothership.demo", step);

export const motionOn = () => shared("mothership.motion") !== false;
export const toggleMotion = () => setShared("mothership.motion", !motionOn());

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

export const logEntries = () => shared("mothership.log") ?? [];

export function record(events, fleet) {
  const names = new Map(fleet.map((b) => [b.id, b.name]));
  const at = Date.now();
  const fresh = events.map(({ kind, body }) => ({
    at,
    kind,
    id: body.id,
    name: body.name,
    parent: names.get(body.parent) ?? null,
  }));
  setShared("mothership.log", [...fresh.reverse(), ...logEntries()].slice(0, LOG_LIMIT));
}

export const clearLog = () => setShared("mothership.log", []);

// ---- the map's size

export function findNode(node, id) {
  if (!node) return null;
  if (node.id === id) return node;
  for (const child of node.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

/** Expanded means the terminals are hidden; the layout itself is the record. */
export function isExpanded() {
  return findNode(layout(), "main")?.hidden === true;
}

export function toggleExpanded() {
  if (isExpanded()) {
    run("layout.show", { id: "main" });
    run("layout.resize", { id: "strip", px: shared("mothership.strip") ?? STRIP_PX });
    return;
  }
  setShared("mothership.strip", findNode(layout(), "strip")?.size?.px ?? STRIP_PX);
  run("layout.hide", { id: "main" });
  run("layout.resize", { id: "strip", weight: 1 });
}

// ---- the Git and Issues panels

const SIDE = "side"; // The column that holds both.
const PANELS = ["git", "issues"];
const hidden = (id) => findNode(layout(), id)?.hidden === true;

export const panelShows = (id) => !hidden(SIDE) && !hidden(id);

/** Shows or hides one panel. The column goes with the last one, or it would leave a gap. */
export function togglePanel(id) {
  if (panelShows(id)) {
    const last = PANELS.every((other) => other === id || hidden(other));
    run("layout.hide", { id });
    if (last) run("layout.hide", { id: SIDE });
    return;
  }
  run("layout.show", { id });
  run("layout.show", { id: SIDE });
}

// ---- going places

/** Shows an agent's terminal: its pane, or a peek for a helper without one. */
export function openBody(body) {
  if (isDemo()) return;
  if (isExpanded()) toggleExpanded();
  if (body.hasPane) run("agent.focus", { terminal: body.id });
  else run("terminal.peek", { terminal: body.id });
}

/** A waiting agent's live terminal over whatever is showing, to answer it there. */
export function openReply(body) {
  if (isDemo()) return;
  openOverlay({
    kind: "dialog", width: 720, height: 400,
    layout: {
      type: "column",
      children: [
        { type: "block", size: { px: 40 }, content: { mod: "mothership", props: { role: "reply", terminal: body.id } } },
        { type: "block", content: { terminal: body.id } },
      ],
    },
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
