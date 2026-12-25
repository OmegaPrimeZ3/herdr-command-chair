// The Git panel's History tab.

import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { avatarFor } from "./avatars.js";
import { elapsed } from "./fleet.js";
import { MONO, art, emptyNote } from "./kit.js";

function face(t, email) {
  const path = avatarFor(email);
  if (path) return image(path).flex_none().size(16).rounded_full();
  return div().flex_none().size(16).flex().items_center().justify_center().rounded_full().bg(t.raised)
    .child(svg(art("person")).size(11).text_color(t.muted));
}

/** `diff(title, what)` shows a commit. */
export function historyTab(t, log, diff) {
  if (!log.length) return emptyNote("No commits yet.");
  return v_flex().id("git-history").flex_1().min_h(0).overflow_y_scrollbar().pb(8).children(log.map((c) =>
    v_flex().id(`git-commit-${c.hash}`).flex_none().px(12).py(5).gap(2).cursor_pointer()
      .hover((el) => el.bg(t.hover)).on_click(() => diff(`${c.hash} ${c.subject}`, { hash: c.hash }))
      .child(div().truncate().text_size(12).text_color(t.foreground).child(c.subject))
      .child(h_flex().gap(8).items_center().text_size(11).text_color(t.dim)
        .child(div().flex_none().font_family(MONO).text_color(t.accent).child(c.hash))
        .child(face(t, c.email))
        .child(div().flex_1().min_w(0).truncate().child(c.author))
        .child(div().flex_none().child(elapsed(c.at, Date.now()))))));
}
