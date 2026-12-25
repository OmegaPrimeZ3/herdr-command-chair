// Driving the map from the keyboard. It only has the keys while the map itself
// was given the keyboard, so nothing typed in a terminal ends up here.

import { focused, run } from "herdr";
import { neighbour } from "./chart.js";
import { waiting } from "./fleet.js";
import { focusedId, isExpanded, openBody, openMessage, openReply, toggleExpanded } from "./state.js";

const DIRECTIONS = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

export class MapKeys {
  constructor(cx) {
    this.handle = cx.focus_handle();
    this.at = null; // The selected body's id.
    this.back = null; // The terminal that had the keyboard before.
  }

  /** Takes the keyboard, starting from whoever waits longest, else the agent the person was on. */
  start(fleet) {
    if (!this.handle.is_focused()) this.back = focused()?.terminal ?? null;
    this.at = waiting(fleet)[0]?.id ?? focusedId(fleet) ?? fleet[0]?.id ?? null;
    this.handle.focus();
  }

  /** The selected body's id while the map has the keyboard, else null. */
  selected() {
    return this.handle.is_focused() ? this.at : null;
  }

  leave() {
    if (isExpanded()) toggleExpanded();
    this.giveBack();
  }

  /** Returns the keyboard to the terminal, if the map still has it. */
  giveBack() {
    if (this.handle.is_focused()) run("pane.focus", this.back ? { terminal: this.back } : {});
  }

  /** `places` is chart()'s. Keys it has no use for go on to Herdr's own bindings. */
  press(e, cx, fleet, places) {
    const { platform, control, alt } = e.modifiers;
    if (platform || control || alt) return;
    if (!this.act(e.key, fleet, places)) return;
    cx.stop_propagation();
    cx.notify();
  }

  act(key, fleet, places) {
    const body = fleet.find((b) => b.id === this.at);
    if (DIRECTIONS[key]) this.at = neighbour(places, body?.id, DIRECTIONS[key]);
    else if (key === "escape") this.leave();
    else if (!body) return false;
    else if (key === "enter") openBody(body);
    else if (key === "r" && body.status === "blocked") openReply(body);
    else if (key === "m") openMessage(body.terminal);
    else return false;
    return true;
  }
}
