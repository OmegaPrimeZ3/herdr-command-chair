// Added to the installed mod by `tools/drill.mjs on`, never part of the mod.
// It takes orders from a file: press a control by its id, or type into a field by
// its placeholder. Handlers run as for a real click.

import { div } from "gpui-kit";
import { h_flex, v_flex, InputState, TextareaState } from "gpui-base";
import { appHome, exec, readTextFile } from "herdr";
import { isDemo } from "./demoswitch.js";

const ORDERS = () => `${appHome()}/data/command-chair/drill`;
const pressed = new Map(); // By id: the latest handler drawn.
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
    if (!proto || proto.drilled) continue;
    const { id, on_click } = proto;
    const ids = new WeakMap();
    Object.defineProperty(proto, "drilled", { value: true });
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
  let last = null;
  cx.timer.every(150, (cx) => {
    cx.spawn(async (cx) => {
      const text = await readTextFile(`${ORDERS()}/order.json`).catch(() => null);
      if (!text || text === last) return;
      const first = last === null;
      last = text;
      const { press, type, value, at } = JSON.parse(text);
      if (first && Date.now() - at > 3000) return; // Left from before.
      let said = null;
      if (press && pressed.has(press)) said = "pressed";
      if (type && fields.has(type)) said = "typed";
      if (press === "?") said = [...pressed.keys()].join("\n");
      if (said === null) return; // Another copy may have it.
      // Outside the simulation these are the person's own repository and agents.
      if (press !== "?" && !isDemo()) said = "refused";
      await exec("sh", ["-c", 'printf %s "$1" > "$2"', "drill", said, `${ORDERS()}/answer-${at}`]);
      if (said === "pressed") pressed.get(press)(EVENT, cx);
      if (said === "typed") fields.get(type).set_value(value);
      cx.notify();
    });
  });
}
