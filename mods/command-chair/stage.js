// The place above the terminals, which shows the map or the board. The layout's
// stack is the record of which, and Herdr keeps it over restarts.

import { layout, run } from "herdr";
import { findNode } from "./layouttree.js";

const WAKE_MS = 200;

export const boardShown = () => findNode(layout(), "stage")?.active === "board";
const show = (child) => run("layout.select", { stack: "stage", child });
export const toggleBoard = () => show(boardShown() ? "map" : "board");

/**
 * Herdr starts a copy the first time it shows, and the map's writes the log. So
 * when the board is what was left showing, the map is shown for a moment first.
 */
export function wakeMap(cx) {
  if (!boardShown()) return;
  show("map");
  cx.timer.after(WAKE_MS, () => show("board"));
}

let asked = []; // Commands only the map can run, asked of it from the board.

export const askMap = (name) => { asked.push(name); };
export const takeAsked = () => asked.splice(0);
