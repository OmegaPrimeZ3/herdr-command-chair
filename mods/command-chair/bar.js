// The title bar: the shown space's tabs, the alert, the counts, and what's about the whole window.

import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { checking, openOverlay, run, spaces, theme, window as win } from "herdr";
import { TAB_PX, barShows, moreMark, tabFit, tallies } from "./barfit.js";
import { countByStatus, waiting } from "./fleet.js";
import { art, iconButton, own, stateMark, toggleButton } from "./kit.js";
import { CLEAR } from "./looks.js";
import { restoreLook } from "./looksmenu.js";
import { measured } from "./measured.js";
import { place } from "./repo.js";
import { wakeMap } from "./stage.js";
import { currentFleet, panelShows, openFind, openLaunch, openMenu, openReply, togglePanel } from "./state.js";

const SHORT_NAME = 5; // Characters a tab is never cut below.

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
    const shows = barShows(this.width);
    const macButtons = w.platform === "macos" && w.titlebar === "none" && !w.fullscreen;
    return measured(h_flex().id("command-chair-bar").size_full(), (size) => { this.width = size.w; })
      .pl(macButtons ? 84 : 14)
      .pr(10)
      .gap(12)
      .items_center()
      .child(
        h_flex().flex_none().gap(8).items_center()
          .child(svg(art("logo")).size(18).text_color(t.accent))
          .children(shows.roomy ? [div().text_size(14).font_semibold().text_color(t.foreground).child("Command Chair")] : []),
      )
      .child(this.tabs(t))
      .children(this.alert(t, fleet, shows))
      .children(shows.counts ? this.counts(t, fleet, shows) : [])
      .child(h_flex().flex_none().gap(4).items_center()
        .child(iconButton("command-chair-find", "mods/workspace-chrome/search.svg", "Find anything", false, openFind))
        .child(toggleButton(t, "command-chair-launch", {
          icon: art("launch"), label: shows.roomy ? "Start an agent" : null, framed: true,
          hint: shows.roomy ? "Start an agent on a task" : "Start an agent",
        }, openLaunch)))
      .child(div().flex_none().w(1).h(18).bg(t.input))
      .child(h_flex().flex_none().gap(4).items_center()
        .child(this.panelSwitch(t, "git", "Git", "branch", shows))
        .child(this.panelSwitch(t, "issues", "Issues", "issue", shows)))
      .child(iconButton("command-chair-more", art("more"), "Settings and keys", false,
        () => openMenu("app", 220, { where: place() })))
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

  panelSwitch(t, id, label, icon, { roomy }) {
    const on = panelShows(id);
    return toggleButton(t, `command-chair-${id}`, { icon: art(icon), label: roomy ? label : null, hint: `${on ? "Hide" : "Show"} ${label}`, on },
      () => togglePanel(id));
  }

  /** The shown space's tabs, those there's room for, then "more" and +, which are never clipped. */
  tabs(t) {
    const space = spaces().find((s) => s.active);
    const tabs = space?.tabs ?? [];
    const { shown, more } = tabFit(this.room, tabs.length, tabs.findIndex((tab) => tab.active));
    return measured(h_flex().id("command-chair-tabs-room").flex_1().min_w(more.length ? 112 : 28).gap(4).items_center(), (size) => { this.room = size.w; })
      .child(h_flex().id("command-chair-tabs").min_w(0).overflow_hidden().gap(4).items_center()
        .children(shown.map((i) => this.tab(t, tabs[i], space))))
      .children(more.length ? [this.more(t, more.map((i) => tabs[i]))] : [])
      .child(iconButton("command-chair-new", "mods/workspace-chrome/plus.svg", "New tab", false,
        () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 })));
  }

  more(t, tabs) {
    const mark = moreMark(tabs.map((tab) => tab.status));
    return own(h_flex()).id("command-chair-more-tabs").flex_none().h(28).px(9).gap(6).items_center().rounded(6).cursor_pointer()
      .text_size(12).text_color(t.muted)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip("Show the other tabs")
      .on_click(() => openMenu("tabs", 240, { ids: tabs.map((tab) => tab.id) }))
      .children(mark ? [stateMark(t, mark)] : [])
      .child(`${tabs.length} more`);
  }

  tab(t, tab, space) {
    const button = own(h_flex())
      .id(`command-chair-tab-${tab.id}`)
      .h(28)
      .max_w(200)
      .px(12)
      .gap(7)
      .items_center()
      .justify_center()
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
      .child(div().min_w(0).truncate().child(tab.name));
    // A short name is all there is to read: cut, it's "a…". Only very wide letters are.
    return [...tab.name].length <= SHORT_NAME ? button.flex_none().min_w(44).max_w(TAB_PX) : button.min_w(TAB_PX);
  }

  /** Opens the agent that has waited longest, to answer it. Filled: nothing else in the bar is. */
  alert(t, fleet, { roomy }) {
    const asking = waiting(fleet);
    const n = asking.length;
    if (n === 0) return [];
    const need = n === 1 ? "needs you" : "need you";
    const button = own(h_flex())
      .id("command-chair-alert")
      .flex_none()
      .h(28)
      .px(12)
      .gap(7)
      .items_center()
      .rounded(6)
      .cursor_pointer()
      .text_size(13)
      .font_semibold()
      .bg(t.blocked)
      .text_color(t.background)
      .hover((s) => s.opacity(0.88))
      .tooltip(`Answer ${asking[0].name}${n > 1 ? ", waiting longest" : ""}`)
      .on_click(() => openReply(asking[0]))
      .child(stateMark(t, "blocked", { color: t.background }))
      .child(roomy ? `${n} ${n === 1 ? "agent" : "agents"} ${need}` : `${n} ${need}`);
    return [button];
  }

  /** Where the words don't fit, the hint says them. */
  counts(t, fleet, { words }) {
    const list = tallies(countByStatus(fleet));
    if (!list.length) return [];
    const counts = h_flex().id("command-chair-counts").flex_none().gap(12).items_center().children(
      list.map(({ status, count, text }) =>
        h_flex().gap(6).items_center().text_size(12).text_color(t.muted)
          .child(stateMark(t, status))
          .child(words ? text : String(count))),
    );
    return [words ? counts : counts.tooltip(list.map(({ text }) => text).join(", "))];
  }
}
