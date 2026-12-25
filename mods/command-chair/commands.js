// The mod's commands that need nothing from the copy that hears them. A command
// reaches shown copies only, so the map and the board both listen.

import { notify } from "herdr";
import { waiting } from "./fleet.js";
import { toggleBoard } from "./stage.js";
import { currentFleet, focusedId, openKeys, openLaunch, openLooks, openMessage, openReply, splitEvenly, toggleDemo, toggleExpanded, toggleMotion, togglePanel } from "./state.js";

export function runCommand(name) {
  if (name === "expand") toggleExpanded();
  if (name === "board") toggleBoard();
  if (name === "reply") {
    const [first] = waiting(currentFleet());
    if (first) openReply(first);
  }
  if (name === "launch") openLaunch();
  if (name === "help") openKeys();
  if (name === "looks") openLooks();
  if (name === "message") openMessage(focusedId(currentFleet()));
  if (name === "half") splitEvenly();
  if (name === "motion") toggleMotion();
  if (name === "git" || name === "issues") togglePanel(name);
  if (name === "demo") toggleDemo().catch((e) => notify({ title: "The simulation didn't start", body: String(e?.message ?? e) }));
}
