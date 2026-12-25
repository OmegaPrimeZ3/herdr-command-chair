// One mod, several blocks: the layout's `props.role` picks which one this is.

import { View } from "gpui-kit";
import { props } from "herdr";
import { BarRole } from "./bar.js";
import { DiffRole } from "./diff.js";
import { DockRole } from "./dock.js";
import { LogRole } from "./log.js";
import { MapRole } from "./map.js";
import { RosterRole } from "./roster.js";
import { VitalsRole } from "./vitals.js";

const ROLES = { bar: BarRole, diff: DiffRole, dock: DockRole, log: LogRole, map: MapRole, roster: RosterRole, vitals: VitalsRole };

export default class Mothership extends View {
  init(_props, cx) {
    const Role = ROLES[props()?.role] ?? MapRole;
    this.role = new Role();
    this.role.init?.(cx);
  }

  render(cx) {
    return this.role.render(cx);
  }
}
