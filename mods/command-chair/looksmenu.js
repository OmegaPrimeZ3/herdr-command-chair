// The "Looks" dialog: a small live map in each look, and putting the chosen one
// on this layout. Only this layout's file is changed, by Herdr.

import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, layout, notify, props, run, setShared, shared, theme } from "herdr";
import { art, iconButton, stateMark, statusColor } from "./kit.js";
import { LOOKS, currentLook, hasMap, restyled } from "./looks.js";
import { motionOn } from "./state.js";

const STATES = ["working", "blocked", "error", "done", "idle"];
const BODY = 26;
const CHOSEN = "command-chair.look";

function choose(look) {
  const tree = layout();
  if (!hasMap(tree)) {
    notify({ title: "The look wasn't changed", body: "Switch to the Command Chair layout, then choose again." });
    return;
  }
  setShared(CHOSEN, look.id);
  run("layout.set", { layout: restyled(tree, look) });
}

/** Installing a newer version brings the layout's own look back. This puts the chosen one on again. */
export function restoreLook() {
  const look = LOOKS.find(({ id }) => id === shared(CHOSEN));
  const tree = layout();
  if (look && hasMap(tree) && currentLook(tree.colors ?? {}) !== look) run("layout.set", { layout: restyled(tree, look) });
}

/** One body in each state, drawn in the look's own colors. */
function miniMap({ colors, map, border }) {
  const body = (status) => {
    const color = statusColor(colors, status);
    const orb = div().size(BODY).rounded_full().bg(map.orb).border(2).border_color(color).flex().items_center().justify_center()
      .child(stateMark(colors, status, { size: 10, color }));
    if (status !== "working") return orb;
    const ring = svg(art("ring")).absolute().left(-6).top(-6).size(BODY + 12).text_color(color);
    return div().relative().size(BODY).child(motionOn() ? ring.spin(6000) : ring).child(orb);
  };
  return h_flex().h(64).rounded(6).bg(colors.canvas).border(border).border_color(colors.border)
    .items_center().justify_center().gap(14).children(STATES.map(body));
}

export class LooksRole {
  init() {
    this.overlay = props().overlay;
  }

  render() {
    const t = theme();
    const shown = currentLook(t);
    return v_flex().size_full().bg(t.popover)
      .child(
        h_flex().flex_none().h(40).pl(14).pr(8).gap(8).items_center().border_b(1).border_color(t.border)
          .child(div().flex_1().text_size(13).font_semibold().text_color(t.foreground).child("Looks"))
          .child(iconButton("looks-close", "mods/workspace-chrome/x.svg", "Close", false, () => closeOverlay(this.overlay))),
      )
      .child(h_flex().flex_wrap().p(12).gap(12).children(LOOKS.map((look) => this.card(t, look, look === shown))));
  }

  card(t, look, shown) {
    return v_flex().id(`look-${look.id}`).w(260).p(8).gap(6).rounded(8).cursor_pointer()
      .border(shown ? 2 : 1).border_color(shown ? t.accent : t.border)
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => {
        choose(look);
        cx.notify();
      })
      .child(miniMap(look))
      .child(
        h_flex().gap(8).items_center().justify_between().text_size(12)
          .child(div().font_semibold().text_color(t.foreground).child(look.name))
          .children(shown ? [div().text_color(t.accent).child("Shown now")] : []),
      );
  }
}
