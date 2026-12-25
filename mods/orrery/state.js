// What every role reads (the fleet, spaces, switches) and the actions they
// share. The only module that knows whether the simulation is running.

import { agents, focused, layout, run, setShared, shared, spaces, terminals } from "herdr";
import { buildFleet } from "./fleet.js";
import { demoFleet, demoSpaces } from "./demo.js";

const STRIP_PX = 320;
const LOG_LIMIT = 40;

export const demoStep = () => shared("orrery.demo") ?? null;
export const isDemo = () => demoStep() !== null;
export const setDemoStep = (step) => setShared("orrery.demo", step);

export const motionOn = () => shared("orrery.motion") !== false;
export const toggleMotion = () => setShared("orrery.motion", !motionOn());

export function currentFleet() {
  return isDemo() ? demoFleet(demoStep(), Date.now()) : buildFleet(agents(), terminals());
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

export const logEntries = () => shared("orrery.log") ?? [];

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
  setShared("orrery.log", [...fresh.reverse(), ...logEntries()].slice(0, LOG_LIMIT));
}

export const clearLog = () => setShared("orrery.log", []);

// ---- the map's size

function findNode(node, id) {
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
    run("layout.resize", { id: "strip", px: shared("orrery.strip") ?? STRIP_PX });
    return;
  }
  setShared("orrery.strip", findNode(layout(), "strip")?.size?.px ?? STRIP_PX);
  run("layout.hide", { id: "main" });
  run("layout.resize", { id: "strip", weight: 1 });
}

// ---- going places

/** Shows an agent's terminal: its pane, or a peek for a helper without one. */
export function openBody(body) {
  if (isDemo()) return;
  if (isExpanded()) toggleExpanded();
  if (body.hasPane) run("agent.focus", { terminal: body.id });
  else run("terminal.peek", { terminal: body.id });
}

export function openSpace(space) {
  if (!isDemo()) run("space.select", { id: space.id });
}
