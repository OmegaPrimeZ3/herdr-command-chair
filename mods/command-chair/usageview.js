// How an agent's context is drawn: a line under the selected agent, a mark in the list.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { MONO } from "./kit.js";
import { nearlyFull, usageLine } from "./usagemodel.js";

/** The line, with a thin bar when how full it is is known. */
export function usageRow(t, usage) {
  if (!usage) return [];
  const full = nearlyFull(usage);
  const line = usageLine(usage);
  const bar = usage.percent == null ? [] : [
    div().h(3).rounded(2).bg(t.input)
      .child(div().h(3).w(`${usage.percent}%`).rounded(2).bg(full ? t.blocked : t.accent)),
  ];
  return [v_flex().id("command-chair-usage").gap(4).tooltip(line)
    .child(h_flex().gap(8).text_size(12)
      .child(div().flex_none().w(52).text_color(t.dim).child("Tokens"))
      .child(div().flex_1().min_w(0).truncate().text_color(full ? t.blocked : t.muted).child(line)))
    .children(bar)];
}

export function usageMark(t, id, usage) {
  if (!nearlyFull(usage)) return [];
  return [div().id(`command-chair-full-${id}`).flex_none().text_size(10).font_family(MONO).text_color(t.blocked)
    .tooltip(`Context is ${usage.percent}% full`).child(`${usage.percent}%`)];
}
