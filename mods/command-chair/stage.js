// The place above the terminals, which shows the map, the board, the timeline or the wall.
// The layout's stack is the record of which, and Herdr keeps it over restarts.

import { layout, run } from "herdr";
import { findNode } from "./layouttree.js";

const WAKE_MS = 200;

export const shownView = () => findNode(layout(), "stage")?.active ?? "map";
export const boardShown = () => shownView() === "board";
export const showView = (child) => run("layout.select", { stack: "stage", child });
/** Shows the board, the timeline or the wall, or the map again. */
export const toggleView = (view) => showView(shownView() === view ? "map" : view);

/**
 * Herdr starts a copy the first time it shows, and the map's writes the log. So
 * when another view is what was left showing, the map is shown for a moment first.
 */
export function wakeMap(cx) {
  const view = shownView();
  if (view === "map") return;
  showView("map");
  cx.timer.after(WAKE_MS, () => showView(view));
}

let asked = []; // Commands only the map can run, asked of it from the views in its place.

export const askMap = (name) => { asked.push(name); };
export const takeAsked = () => asked.splice(0);
