// The small menus of the title bar and the view header, drawn like Herdr's own.
// props are { kind: "app" | "views" | "tabs" | "ranges" } and what that kind needs.

import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, props, run, setShared, shared, spaces, theme } from "herdr";
import { art, stateMark } from "./kit.js";
import { CLEAR } from "./looks.js";
import { shownView, showView } from "./stage.js";
import { openKeys, openSettings } from "./state.js";
import { RANGES, RANGE_KEY, rangeOf } from "./timelinemodel.js";
import { VIEWS } from "./viewheader.js";

const findTab = (id) => spaces().flatMap((s) => s.tabs ?? []).find((tab) => tab.id === id);

/** Each row is { id, label, go } with an `icon` or a tab's `status`, and a `note` at the right. */
const KINDS = {
  app: ({ where }) => [
    { id: "settings", icon: art("gear"), label: "Settings", go: () => openSettings(undefined, undefined, where) },
    { id: "keys", icon: art("help"), label: "Commands and keys", go: openKeys },
  ],
  views: () => VIEWS.map(([view, label]) => {
    const shown = view === shownView();
    return { id: view, icon: art(view), lit: shown, label, note: shown ? "Shown" : null, go: () => showView(view) };
  }),
  ranges: () => RANGES.map((range) => {
    const shown = range === rangeOf(shared(RANGE_KEY));
    return { id: range.id, label: range.label, note: shown ? "Shown" : null, go: () => setShared(RANGE_KEY, range.id) };
  }),
  tabs: ({ ids }) => ids.map(findTab).filter(Boolean).map((tab) => ({
    id: tab.id,
    status: tab.status,
    label: tab.name,
    // It can have gone since the menu was drawn.
    go: () => findTab(tab.id) && run("tab.select", { id: tab.id }),
  })),
};

export class MenuRole {
  init(cx) {
    // Kept: props() is about whoever asks, and a press can be asked from elsewhere.
    this.props = props();
    this.at = this.rows()[0]?.id; // The highlighted row, by id: rows can go.
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  rows() {
    return KINDS[this.props.kind](this.props);
  }

  /** Closed first: what a row opens would otherwise be under it. */
  choose(row) {
    closeOverlay(this.props.overlay);
    row.go();
  }

  key(e, cx) {
    const rows = this.rows();
    const i = rows.findIndex((row) => row.id === this.at);
    if (e.key === "down") this.at = rows[(i + 1) % rows.length]?.id;
    else if (e.key === "up") this.at = rows[(Math.max(i, 0) + rows.length - 1) % rows.length]?.id;
    else if (e.key === "enter" && rows[i]) this.choose(rows[i]);
    else if (e.key === "escape") closeOverlay(this.props.overlay);
    else return;
    cx.notify();
  }

  render() {
    const t = theme();
    return v_flex().id("command-chair-menu").track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx))
      .w_full().min_h(0).p(5).bg(t.popover).text_size(12.8)
      .children(this.rows().map((row) => this.row(t, row, row.id === this.at)));
  }

  row(t, row, at) {
    return h_flex().id(`command-chair-menu-${row.id}`).flex_none().h(31).px(8).gap(9).rounded(7).items_center().cursor_pointer()
      .text_color(t.foreground)
      .bg(at ? t.selected : CLEAR)
      .hover((s) => s.bg(t.hover))
      .on_click(() => this.choose(row))
      .child(div().flex_none().w(14).flex().justify_center().children(
        row.icon ? [svg(row.icon).size(14).text_color(row.lit ? t.accent : t.muted)] : row.status ? [stateMark(t, row.status)] : []))
      .child(div().flex_1().min_w(0).truncate().child(row.label))
      .children(row.note ? [div().flex_none().text_size(11).text_color(t.dim).child(row.note)] : []);
  }
}
