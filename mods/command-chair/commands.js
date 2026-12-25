// The mod's commands that need nothing from the copy that hears them. A command
// reaches shown copies only, so the map and the views in its place all listen.

import { notify } from "herdr";
import { openSummary } from "./summary.js";
import { waiting } from "./fleet.js";
import { askMap, showView, toggleView } from "./stage.js";
import { currentFleet, focusedId, openFind, openKeys, openLaunch, openMessage, openReply, openSettings, splitEvenly, toggleDemo, toggleExpanded, toggleMotion, togglePanel } from "./state.js";

export function runCommand(name) {
  if (name === "expand") toggleExpanded();
  if (["board", "timeline", "wall"].includes(name)) toggleView(name);
  if (name === "reply") {
    const [first] = waiting(currentFleet());
    if (first) openReply(first);
  }
  if (name === "launch") openLaunch();
  if (name === "find") openFind();
  if (name === "summary") openSummary();
  if (name === "help") openKeys();
  if (name === "looks") openSettings("look");
  if (name === "settings") openSettings();
  if (name === "message") openMessage(focusedId(currentFleet()));
  if (name === "half") splitEvenly();
  if (name === "motion") toggleMotion();
  if (name === "git" || name === "issues") togglePanel(name);
  if (name === "demo") toggleDemo().catch((e) => notify({ title: "The simulation didn't start", body: String(e?.message ?? e) }));
}

/** A command heard by `view`, in the map's place. What only the map can do is asked of it. */
export function runAwayFromMap(name, view) {
  if (name === "fit") askMap(name);
  else if (name === "keys") {
    toggleView(view); // Back to the map.
    askMap(name);
  } else runCommand(name);
}
