// The Settings section for every repository: the look, motion and how many
// agents at once. Each applies as soon as it's pressed.

import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { limitSetting } from "./agentlimit.js";
import { checkbox } from "./kit.js";
import { lookCards } from "./looksmenu.js";
import { motionOn, toggleMotion } from "./state.js";

export class LookSettings {
  render(t) {
    return v_flex().flex_none().pb(12).gap(12)
      .child(div().px(12).text_size(12).text_color(t.dim).child("Changes here apply at once."))
      .child(lookCards(t))
      .child(v_flex().px(12).gap(4)
        .child(checkbox(t, "settings-motion", "Motion", motionOn(), (_e, cx) => {
          toggleMotion();
          cx.notify();
        }))
        .child(div().text_size(12).text_color(t.dim).child("Turning and pulsing on the map. Off uses less of the computer.")))
      .child(limitSetting(t));
  }
}
