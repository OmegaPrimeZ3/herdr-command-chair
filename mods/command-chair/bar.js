// The title bar: the shown space's tabs, the alert, and the map's switches.

import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { checking, openOverlay, run, spaces, theme, window as win } from "herdr";
import { countByStatus, waiting } from "./fleet.js";
import { art, iconButton, own, stateMark } from "./kit.js";
import { CLEAR } from "./looks.js";
import { restoreLook } from "./looksmenu.js";
import { shownView, showView, wakeMap } from "./stage.js";
import { currentFleet, panelShows, isExpanded, openFind, openKeys, openLaunch, openReply, openSettings, togglePanel, toggleExpanded } from "./state.js";

const VIEWS = [["map", "map", "Map"], ["board", "board", "Board"], ["timeline", "timeline", "Timeline"], ["wall", "wall", "Wall"]];

export class BarRole {
  init(cx) {
    if (checking()) return;
    restoreLook();
    wakeMap(cx);
  }

  render() {
    const t = theme();
    const w = win() ?? {};
    const fleet = currentFleet();
    const space = spaces().find((s) => s.active);
    const macButtons = w.platform === "macos" && w.titlebar === "none" && !w.fullscreen;
    return h_flex()
      .size_full()
      .pl(macButtons ? 84 : 14)
      .pr(10)
      .gap(12)
      .items_center()
      .child(
        h_flex().flex_none().gap(8).items_center()
          .child(svg(art("logo")).size(18).text_color(t.accent))
          .child(div().text_size(14).font_semibold().text_color(t.foreground).child("Command Chair")),
      )
      .child(
        h_flex().flex_1().min_w(0).gap(4).items_center()
          .children((space?.tabs ?? []).map((tab) => this.tab(t, tab, space)))
          .child(iconButton("command-chair-new", "mods/workspace-chrome/plus.svg", "New tab", false,
            () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 }))),
      )
      .children(this.alert(t, fleet))
      .child(this.counts(t, fleet))
      .child(this.views())
      .child(iconButton("command-chair-find", "mods/workspace-chrome/search.svg", "Find anything", false, openFind))
      .child(iconButton("command-chair-launch", art("launch"), "Start an agent", false, openLaunch))
      .child(iconButton("command-chair-git", art("branch"), "Git", panelShows("git"), () => togglePanel("git")))
      .child(iconButton("command-chair-issues", art("issue"), "Issues", panelShows("issues"), () => togglePanel("issues")))
      .child(iconButton("command-chair-expand", art(isExpanded() ? "shrink" : "expand"),
        isExpanded() ? "Show terminals" : "Expand the map", isExpanded(), toggleExpanded))
      .child(iconButton("command-chair-settings", art("gear"), "Settings", false, () => openSettings()))
      .child(iconButton("command-chair-help", art("help"), "Commands and keys", false, openKeys))
      .children(w.buttons ? [this.windowButtons(w)] : []);
  }

  /** Where the system draws none, as on Linux and Windows. The pictures are Herdr's own. */
  windowButtons({ maximized }) {
    const button = (id, picture, hint) => iconButton(`command-chair-window-${id}`, `mods/tabs/win-${picture}.svg`, hint, false, () => run(`window.${id}`), 16);
    return h_flex().flex_none().gap(4).items_center()
      .child(button("minimize", "min", "Minimize"))
      .child(button("maximize", maximized ? "restore" : "max", maximized ? "Restore" : "Maximize"))
      .child(button("close", "close", "Close"));
  }

  /** What's above the terminals: one of four, the shown one lit. */
  views() {
    const shown = shownView();
    return h_flex().flex_none().gap(2).items_center().children(
      VIEWS.map(([view, icon, hint]) => iconButton(`command-chair-view-${view}`, art(icon), hint, shown === view, () => showView(view))),
    );
  }

  tab(t, tab, space) {
    return own(h_flex())
      .id(`command-chair-tab-${tab.id}`)
      .h(28)
      .max_w(200)
      .px(12)
      .gap(7)
      .items_center()
      .rounded(6)
      .cursor_pointer()
      .text_size(13)
      .bg(tab.active ? t.selected : CLEAR)
      .text_color(tab.active ? t.foreground : t.muted)
      .hover((s) => s.bg(t.hover))
      .on_click(() => run("tab.select", { id: tab.id }))
      .on_mouse_down("right", () =>
        openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: tab.id, space: space.id } } }))
      .children(tab.status ? [stateMark(t, tab.status)] : [])
      .child(div().truncate().child(tab.name));
  }

  /** Opens the agent that has waited longest, to answer it. */
  alert(t, fleet) {
    const asking = waiting(fleet);
    if (asking.length === 0) return [];
    const button = own(h_flex())
      .id("command-chair-alert")
      .flex_none()
      .h(28)
      .px(12)
      .gap(7)
      .items_center()
      .rounded(6)
      .border(1)
      .border_color(t.blocked)
      .cursor_pointer()
      .text_size(13)
      .font_semibold()
      .text_color(t.blocked)
      .hover((s) => s.bg(t.hover))
      .on_click(() => openReply(asking[0]))
      .child(stateMark(t, "blocked"))
      .child(asking.length === 1 ? "1 agent needs you" : `${asking.length} agents need you`);
    return [button];
  }

  counts(t, fleet) {
    const counts = countByStatus(fleet);
    return h_flex().flex_none().gap(12).items_center().children(
      ["working", "done", "idle"].map((status) =>
        h_flex().gap(6).items_center().text_size(12).text_color(t.muted)
          .child(stateMark(t, status))
          .child(`${counts[status]} ${status}`)),
    );
  }
}
