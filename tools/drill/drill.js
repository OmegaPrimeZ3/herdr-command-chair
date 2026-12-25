// Added to the installed mod by `tools/drill.mjs on`, never part of the mod.
// It takes orders from a file: press a control by its id, or type into a field by
// its placeholder. Handlers run as for a real click.

import { div, uniform_list } from "gpui-kit";
import { h_flex, v_flex, InputState, TextareaState } from "gpui-base";
import { appHome, exec, props, readTextFile, setShared } from "herdr";
import { isDemo } from "./demoswitch.js";

const ORDERS = () => `${appHome()}/data/command-chair/drill`;
let pressed = new Map(); // By id: the latest handler drawn.
const fields = new Map(); // By placeholder.
const EVENT = { stop_propagation() {} };

let hooked = false;
export function hook() {
  if (hooked) return;
  hooked = true;
  for (const kind of [InputState, TextareaState]) {
    const make = kind.new;
    kind.new = (options) => {
      const state = make.call(kind, options);
      fields.set(options?.placeholder, state);
      return state;
    };
  }
  hookLists();
  for (const make of [div, h_flex, v_flex]) {
    const proto = Object.getPrototypeOf(make());
    if (!proto) continue;
    if (proto.drillPresses) {
      pressed = proto.drillPresses; // Hooked before this module was reloaded.
      continue;
    }
    const { id, on_click } = proto;
    const ids = new WeakMap();
    Object.defineProperty(proto, "drillPresses", { value: pressed });
    proto.id = function (name) {
      const made = id.call(this, name);
      ids.set(made, name);
      return made;
    };
    proto.on_click = function (handler) {
      if (ids.has(this)) pressed.set(ids.get(this), handler);
      return on_click.call(this, handler);
    };
  }
  for (const make of [div, h_flex, v_flex]) hookKeys(Object.getPrototypeOf(make()));
}

/** "key <name>" goes to whatever last drew itself as taking keys. */
function hookKeys(proto) {
  if (proto.drillKeys) return;
  const { on_key_down } = proto;
  Object.defineProperty(proto, "drillKeys", { value: true });
  proto.on_key_down = function (handler) {
    // Kept on the prototype, since this outlives the module it was written in.
    proto.drillPresses.set("key", handler);
    return on_key_down.call(this, handler);
  };
}

/** A row of a virtual list is "row <key>", or "file <key>" for a list that doesn't track its scrolling. */
function hookLists() {
  const proto = Object.getPrototypeOf(uniform_list("drill", 0, String, () => []));
  if (proto.drillRows) return;
  const { track_scroll, on_item_click } = proto;
  const tracked = new WeakSet();
  Object.defineProperty(proto, "drillRows", { value: true });
  proto.track_scroll = function (handle) {
    const made = track_scroll.call(this, handle);
    tracked.add(made);
    return made;
  };
  proto.on_item_click = function (handler) {
    pressed.set(tracked.has(this) ? "row" : "file", handler);
    return on_item_click.call(this, handler);
  };
}

/** The handler an id stands for, as a click's. */
function find(id) {
  if (pressed.has(id)) return pressed.get(id);
  const chord = /^key (\S+)$/.exec(id ?? "")?.[1];
  if (chord) return pressed.has("key") ? (_e, cx) => pressed.get("key")({ ...EVENT, key: chord, keystroke: chord, modifiers: {} }, cx) : undefined;
  const [, list, key] = /^(row|file) (\S+)$/.exec(id ?? "") ?? [];
  const handler = pressed.get(list);
  return handler && ((_e, cx) => handler(key, cx));
}

export function listen(cx) {
  if (props()?.overlay) return; // A dialog that listened would press what opened it, again and again.
  let drawn = false; // Whether this pane has drawn its controls since then.
  cx.timer.every(150, (cx) => {
    // The panels take a moment to move to the sample repository. Until then their
    // controls, and any remembered from before, are for the person's own.
    if (!isDemo()) pressed.since = null;
    else if (!pressed.since) pressed.since = Date.now();
    const settled = isDemo() && Date.now() - pressed.since > 2500;
    if (!settled) for (const id of [...pressed.keys()]) pressed.delete(id);
    if (settled && !drawn) cx.notify();
    drawn = settled;
    cx.spawn(async (cx) => {
      const text = await readTextFile(`${ORDERS()}/order.json`).catch(() => null);
      const { press, type, value, at } = text ? JSON.parse(text) : { at: 0 };
      // What it asks for may only be drawn after the last press, so keep looking.
      if (at <= (pressed.done ?? 0) || Date.now() - at > 2500) return;
      let said = null;
      if (!isDemo()) said = "refused";
      else if (press === "?") said = [...pressed.keys()].join("\n");
      else if (find(press)) said = "pressed";
      else if (fields.has(type)) said = "typed";
      if (said === null) return; // Not here yet, or another copy has it.
      pressed.done = at; // Every pane shares these, and only one of them may press.
      // Outside the simulation these are the person's own repository and agents.
      if (press !== "?" && !settled) said = "refused";
      await exec("sh", ["-c", 'printf %s "$1" > "$2"', "drill", said, `${ORDERS()}/answer-${at}`]);
      if (said === "pressed") find(press)(EVENT, cx);
      if (said === "typed") fields.get(type).set_value(value);
      setShared("command-chair.drill", at); // Redraws every pane: the pressed one may not be this one.
    });
  });
}
