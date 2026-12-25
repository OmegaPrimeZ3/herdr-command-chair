// How many started agents may be at work at once, for every repository.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { setShared, shared } from "herdr";
import { art, iconButton } from "./kit.js";
import { asLimit } from "./startplan.js";

const SAVED = "command-chair.agent-limit";

export const agentLimit = () => asLimit(shared(SAVED));

export function limitSetting(t) {
  const step = (id, icon, hint, by) => iconButton(id, art(icon), hint, false, (_e, cx) => {
    setShared(SAVED, asLimit(agentLimit() + by));
    cx.notify();
  });
  return v_flex().px(12).pb(12).gap(8)
    .child(v_flex().gap(4)
      .child(div().text_size(14).font_semibold().text_color(t.foreground).child("Agents at once"))
      .child(div().text_size(12).text_color(t.dim).child("The most agents working or waiting in a repository's issue worktrees when you start several. For every repository.")))
    .child(h_flex().gap(6).items_center()
      .child(step("limit-less", "minus", "Fewer", -1))
      .child(div().w(20).text_center().text_size(13).text_color(t.foreground).child(String(agentLimit())))
      .child(step("limit-more", "plus", "More", 1)));
}
