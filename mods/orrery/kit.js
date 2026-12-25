// Small pieces every role draws with.

import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme } from "herdr";

export const art = (name) => `mods/orrery/art/${name}.svg`;
export const MONO = "JetBrains Mono";

export const STATUS_LABEL = {
  working: "Working",
  blocked: "Needs you",
  done: "Finished",
  idle: "Idle",
  unknown: "Running",
};

export function statusColor(t, status) {
  return t[status] ?? t.unknown;
}

export function programIcon(program, size, fallback) {
  if (!program?.icon) return div().w(size).h(size).rounded_full().bg(fallback);
  if (program.tint) return svg(program.icon).size(size).flex_none().text_color(program.color ?? theme().foreground);
  return image(program.icon).w(size).h(size).flex_none();
}

export function dot(color, size = 7) {
  return div().flex_none().w(size).h(size).rounded_full().bg(color);
}

/** A titled panel: the frame around every status pane. */
export function panel(title, aside, body) {
  const t = theme();
  return v_flex()
    .size_full()
    .overflow_hidden()
    .child(
      h_flex()
        .flex_none()
        .h(30)
        .px(12)
        .items_center()
        .justify_between()
        .border_b(1)
        .border_color(t.border)
        .child(div().text_size(12).font_semibold().text_color(t.muted).child(title))
        .child(div().text_size(11).font_family(MONO).text_color(t.dim).child(aside)),
    )
    .child(body);
}

export function emptyNote(text) {
  return div().p(12).text_size(12).text_color(theme().dim).child(text);
}

/** Stops a press in the title bar from dragging the window. */
export function own(el) {
  const stop = (_e, cx) => cx.stop_propagation();
  return el.on_mouse_down("left", stop).on_mouse_down("right", stop);
}

export function iconButton(id, name, hint, active, onClick) {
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
    .child(svg(name).size(16));
}
