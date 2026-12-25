// Added to the installed mod by `tools/drill.mjs on`, never part of the mod.
// It takes orders from a file: press a control by its id, or type into a field by
// its placeholder. Handlers run as for a real click.

import { div } from "gpui-kit";
import { h_flex, v_flex, InputState, TextareaState } from "gpui-base";
import { appHome, exec, props, readTextFile } from "herdr";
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
}

export function listen(cx) {
  if (props()?.overlay) return; // A dialog that listened would press what opened it, again and again.
  cx.timer.every(150, (cx) => {
    cx.spawn(async (cx) => {
      const text = await readTextFile(`${ORDERS()}/order.json`).catch(() => null);
      const { press, type, value, at } = text ? JSON.parse(text) : { at: 0 };
      // What it asks for may only be drawn after the last press, so keep looking.
      if (at <= (pressed.done ?? 0) || Date.now() - at > 2500) return;
      let said = null;
      if (press === "?") said = [...pressed.keys()].join("\n");
      else if (pressed.has(press)) said = "pressed";
      else if (fields.has(type)) said = "typed";
      if (said === null) return; // Not here yet, or another copy has it.
      pressed.done = at; // Every pane shares these, and only one of them may press.
      // Outside the simulation these are the person's own repository and agents.
      if (press !== "?" && !isDemo()) said = "refused";
      await exec("sh", ["-c", 'printf %s "$1" > "$2"', "drill", said, `${ORDERS()}/answer-${at}`]);
      if (said === "pressed") pressed.get(press)(EVENT, cx);
      if (said === "typed") fields.get(type).set_value(value);
      cx.notify();
    });
  });
}
