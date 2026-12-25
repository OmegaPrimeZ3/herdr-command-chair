// Small pieces every role draws with.

import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, theme } from "herdr";
import { CLEAR } from "./looks.js";

export const art = (name) => `mods/command-chair/art/${name}.svg`;
export const MONO = "JetBrains Mono";
export const HEADER_PX = 34;
export const FOLDED_PX = HEADER_PX + 2; // Its border too.

export const STATUS_LABEL = {
  working: "Working",
  blocked: "Needs you",
  error: "Hit an error",
  done: "Finished",
  idle: "Idle",
  unknown: "Running",
};

/** Themes have no color for an error: it's red like one that needs you. */
export function statusColor(t, status) {
  return t[status === "error" ? "blocked" : status] ?? t.unknown;
}

export function programIcon(program, size, fallback) {
  if (!program?.icon) return div().w(size).h(size).rounded_full().bg(fallback);
  if (program.tint) return svg(program.icon).size(size).flex_none().text_color(program.color ?? theme().foreground);
  return image(program.icon).w(size).h(size).flex_none();
}

export function dot(color, size = 7) {
  return div().flex_none().w(size).h(size).rounded_full().bg(color);
}

/** An agent's state where a list would show a dot: a shape for each, so color isn't all that says it. */
export function stateMark(t, status, { size = 7, color = statusColor(t, status) } = {}) {
  return svg(art(`state-${status in STATUS_LABEL ? status : "unknown"}`)).size(size).flex_none().text_color(color);
}

/** A titled panel: the frame around every status pane. `fold` is { folded, toggle } for one that folds. */
export function panel(title, aside, body, fold) {
  const t = theme();
  return v_flex()
    .size_full()
    .overflow_hidden()
    .child(panelHeader(t, title, fold, [div().text_size(11).font_family(MONO).text_color(t.dim).child(aside)]))
    .children(fold?.folded ? [] : [body]);
}

/** A panel's title row. Clicking it folds or unfolds the panel. */
export function panelHeader(t, title, fold, aside) {
  const header = h_flex().id(`header-${title}`).flex_none().h(HEADER_PX).px(12).gap(6).items_center().border_b(1).border_color(t.border)
    .children(fold ? [svg(`mods/workspace-chrome/chevron-${fold.folded ? "right" : "down"}.svg`).size(12).flex_none().text_color(t.dim)] : [])
    .child(div().flex_1().min_w(0).truncate().text_size(12).font_semibold().text_color(t.muted).child(title))
    .children(aside);
  return fold ? header.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(fold.toggle) : header;
}

export function emptyNote(text) {
  return div().p(12).text_size(12).text_color(theme().dim).child(text);
}

/** Stops a press in the title bar from dragging the window. */
export function own(el) {
  const stop = (_e, cx) => cx.stop_propagation();
  return el.on_mouse_down("left", stop).on_mouse_down("right", stop);
}

/**
 * A button with an icon, and a label where there's room. `on` is the shown view or an open panel:
 * it's filled, so color isn't all that says it. `framed` stands out without being filled.
 */
export function toggleButton(t, id, { icon, label, hint, on, framed, height = 28 }, onClick) {
  const picture = svg(icon).size(16).flex_none();
  return own(h_flex())
    .id(id)
    .flex_none()
    .h(height)
    .min_w(height)
    .px(label ? 9 : 5)
    .gap(6)
    .items_center()
    .justify_center()
    .rounded(6)
    .border(1)
    .border_color(framed ? t.input : CLEAR)
    .cursor_pointer()
    .text_size(12)
    .bg(on ? t.selected : CLEAR)
    .text_color(on || framed ? t.foreground : t.dim)
    .hover((s) => s.bg(on ? t.selected : t.hover).text_color(t.foreground))
    .tooltip(hint)
    .on_click(onClick)
    .child(on || framed ? picture.text_color(t.accent) : picture)
    .children(label ? [label] : []);
}

/** What went wrong, or what to do next. */
export function notice(t, text, color = "muted") {
  return div().flex_none().mx(8).my(6).px(8).py(6).max_h(120).overflow_hidden().rounded(6).bg(t.raised).text_size(12).text_color(t[color]).child(text);
}

/** A label with how many there are in a badge, so the number doesn't read as part of the name. */
export function counted(t, label, count) {
  if (!count) return label;
  return h_flex().gap(6).items_center().child(label)
    .child(div().flex_none().min_w(18).h(16).px(5).flex().items_center().justify_center().rounded_full().bg(t.input)
      .text_size(10).font_semibold().text_color(t.foreground).child(String(count)));
}

export function heading(t, text, ...aside) {
  return h_flex().flex_none().h(30).pl(12).pr(6).items_center().justify_between()
    .child(div().flex_1().min_w(0).truncate().text_size(12).font_semibold().text_color(t.muted).child(text))
    .children(aside);
}

const MARK_COLOR = { A: "done", D: "blocked", U: "blocked" };

/** A changed file in a row: its mark, its name up to `nameWidth`, then its folder. */
export function fileLabel(t, { path, mark }, nameWidth) {
  const cut = path.lastIndexOf("/") + 1;
  return [
    div().flex_none().w(10).text_size(11).font_family(MONO).text_color(t[MARK_COLOR[mark] ?? "working"]).child(mark),
    div().flex_none().max_w(nameWidth).truncate().text_size(12).text_color(t.foreground).child(path.slice(cut)),
    div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(path.slice(0, cut)),
  ];
}

/** The frame around a text input. */
export function field(t, id, input, height = 28) {
  return div().id(id).flex_1().min_w(0).flex_shrink_0().h(height).min_h(height).px(8).py(height > 28 ? 6 : 0).flex().items_center().rounded(6)
    .border(1).border_color(t.input).bg(t.background)
    .child(input.size_full().text_size(12).text_color(t.foreground));
}

/** `quiet` has no frame, for rows and filters; `primary` is the one to press. */
export function textButton(t, id, label, onClick, { primary, quiet, active, disabled } = {}) {
  const button = div().id(id).flex_none().h(28).px(10).flex().items_center().rounded(6).text_size(12).truncate()
    .border(1).border_color(quiet || primary ? CLEAR : t.input)
    .bg(primary && !disabled ? t.solid ?? t.accent : active ? t.selected : CLEAR)
    .text_color(disabled ? t.dim : primary ? t.solid_foreground ?? t.background : quiet && !active ? t.muted : t.foreground)
    .child(label);
  return disabled ? button : button.cursor_pointer().hover((s) => (primary ? s.opacity(0.88) : s.bg(t.hover))).on_click(onClick);
}

/** A quiet button for the end of a statusLine(). */
export const lineButton = (t, id, label, onClick, options) =>
  textButton(t, id, label, onClick, { quiet: true, ...options }).h(24).px(7).text_size(11);

/** One line under the branch in Git: how something stands, and what can be done about it. */
export function statusLine(color, text, { dotColor = color, tooltip, buttons = [] } = {}) {
  const words = div().flex_1().min_w(0).truncate().pl(6).text_color(color).text_size(12).child(text);
  return h_flex().flex_none().h(26).pl(16).pr(8).mb(4).items_center().gap(2)
    .child(dot(dotColor, 6))
    .child(tooltip ? words.tooltip(tooltip) : words)
    .children(buttons);
}

export function checkbox(t, id, label, on, onClick, { disabled } = {}) {
  const box = h_flex().id(id).flex_none().px(4).gap(8).items_center().text_size(12).text_color(disabled ? t.dim : t.muted)
    .child(div().flex_none().size(14).flex().items_center().justify_center().rounded(4).border(1).border_color(on ? t.accent : t.input)
      .children(on ? [div().size(8).rounded(2).bg(t.accent)] : []))
    .child(label);
  return disabled ? box : box.cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click(onClick);
}

/** One of several to pick from, with what it is under its name. */
export function choiceRow(t, id, label, detail, on, onClick, options) {
  const body = v_flex().flex_1().min_w(0).child(div().truncate().child(label));
  if (detail) body.child(div().text_size(11).text_color(t.muted).whitespace_normal().max_h(32).overflow_hidden().tooltip(detail).child(detail));
  return checkbox(t, id, body, on, onClick, options).py(5);
}

/** An icon with a number beside it, when there is one. */
export function countButton(t, id, name, count, hint, onClick, disabled) {
  const color = disabled ? t.input : count ? t.accent : t.muted;
  const button = h_flex().id(id).flex_none().h(28).px(6).gap(4).items_center().rounded(6).tooltip(hint)
    .child(svg(art(name)).size(14).flex_none().text_color(color))
    .children(count ? [div().text_size(11).font_family(MONO).text_color(color).child(String(count))] : []);
  return disabled ? button : button.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(onClick);
}

/** The button that closes a dialog. */
export const closeButton = (id, overlay) =>
  iconButton(id, "mods/workspace-chrome/x.svg", "Close", false, () => closeOverlay(overlay));

export function iconButton(id, name, hint, active, onClick, size = 16) {
  const t = theme();
  return own(div())
    .id(id)
    .flex_none()
    .p(6)
    .rounded(6)
    .cursor_pointer()
    .text_color(active ? t.accent : t.dim)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .tooltip(hint)
    .on_click(onClick)
    .child(svg(name).size(size));
}
