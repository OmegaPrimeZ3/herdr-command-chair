// The first row of every view: the switcher between them, the view's own tools
// and expand. All of it acts on the view under it.

import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { headerSize } from "./barfit.js";
import { isDemo } from "./demoswitch.js";
import { HEADER_PX, MONO, art, own, toggleButton } from "./kit.js";
import { measured } from "./measured.js";
import { showView } from "./stage.js";
import { isExpanded, openMenu, toggleExpanded } from "./state.js";

/** [id, label, hint]. Each id is also the name of its icon. */
export const VIEWS = [
  ["map", "Map", "Map: agents and their helpers"],
  ["board", "Board", "Board: issues by stage"],
  ["timeline", "Timeline", "Timeline: who worked when"],
  ["wall", "Wall", "Wall: every agent's screen"],
];

/** `tools` are the view's own. `onWidth(width)` is told how wide the header is drawn. */
export function viewHeader(t, { view, width, tools = [], onWidth }) {
  const size = headerSize(width);
  const roomy = size === "full" && !isExpanded();
  return measured(h_flex().id("command-chair-view-header").flex_none().w_full().h(HEADER_PX).pl(6).pr(8).gap(8).items_center(), ({ w }) => onWidth?.(w))
    .child(switcher(t, view, size))
    .child(h_flex().flex_1().min_w(0).h_full().overflow_hidden().gap(6).items_center().children(tools))
    .children(isDemo() ? [div().flex_none().px(8).py(3).rounded(5).bg(t.solid ?? t.accent).text_size(11).font_family(MONO)
      .text_color(t.solid_foreground ?? t.background).child(roomy ? "Simulation" : "Sim")] : [])
    .child(expand(t, size));
}

function switcher(t, shown, size) {
  const frame = h_flex().flex_none().h(30).px(1).gap(2).items_center().rounded(8).border(1).border_color(t.input);
  if (size === "menu") {
    const [, label] = VIEWS.find(([id]) => id === shown);
    return frame.child(own(h_flex()).id("command-chair-view-menu").h(26).px(7).gap(4).items_center().rounded(6).cursor_pointer()
      .bg(t.selected).tooltip(`${label}. Press to show another view`)
      .on_click(() => openMenu("views", 180))
      .child(svg(art(shown)).size(16).flex_none().text_color(t.accent))
      .child(svg("mods/workspace-chrome/chevron-down.svg").size(12).flex_none().text_color(t.dim)));
  }
  return frame.children(VIEWS.map(([view, label, hint]) => toggleButton(t, `command-chair-view-${view}`,
    { icon: art(view), label: size === "full" || view === shown ? label : null, hint, on: view === shown, height: 26 },
    () => showView(view))));
}

/** Expanded, it names the way back. */
function expand(t, size) {
  const expanded = isExpanded();
  return toggleButton(t, "command-chair-expand", {
    icon: art(expanded ? "shrink" : "expand"),
    label: expanded && size !== "menu" ? "Show terminals" : null,
    hint: expanded ? "Show terminals" : "Fill the window with this view",
    height: 26,
  }, toggleExpanded);
}
