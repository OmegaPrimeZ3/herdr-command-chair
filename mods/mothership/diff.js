// One diff in a dialog: a file's changes or a whole commit.

import { div, uniform_list } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, props, settings, theme } from "herdr";
import { emptyNote, iconButton, notice } from "./kit.js";
import { readDiff } from "./repo.js";

const MAX_LINES = 5000;
const MAX_CHARS = 400;

export class DiffRole {
  init(cx) {
    const { repo, what } = props();
    cx.spawn(async (cx) => {
      try {
        const lines = (await readDiff(repo, what)).replace(/\n$/, "").split("\n");
        this.lines = lines.slice(0, MAX_LINES).map((l) => l.slice(0, MAX_CHARS).replaceAll("\t", "    "));
        if (lines.length > MAX_LINES) this.lines.push(`… ${lines.length - MAX_LINES} more lines not shown`);
      } catch (e) {
        this.error = String(e?.message ?? e);
      }
      cx.notify();
    });
  }

  render() {
    const t = theme();
    const { title, overlay } = props();
    return v_flex().size_full().bg(t.popover)
      .child(
        h_flex().flex_none().h(40).pl(14).pr(8).gap(8).items_center().border_b(1).border_color(t.border)
          .child(div().flex_1().min_w(0).truncate().text_size(13).font_semibold().text_color(t.foreground).child(title))
          .child(iconButton("diff-close", "mods/workspace-chrome/x.svg", "Close", false, () => closeOverlay(overlay))),
      )
      .child(this.content(t));
  }

  content(t) {
    if (this.error) return notice(t, this.error, "blocked");
    if (!this.lines) return emptyNote("Reading…");
    if (this.lines.length === 1 && !this.lines[0]) return emptyNote("No text changes.");
    return div().flex_1().min_h(0).py(6).child(
      uniform_list("diff-lines", this.lines.length, String, ({ start, end }) =>
        this.lines.slice(start, end).map((line) => this.line(t, line))).size_full());
  }

  line(t, line) {
    const look = { "+": [t.done, "#5ff0b014"], "-": [t.blocked, "#ff547014"], "@": [t.accent, "#00000000"] }[line[0]] ?? [t.muted, "#00000000"];
    return div().h(19).px(14).whitespace_nowrap().font_family(settings().font_family).text_size(12).text_color(look[0]).bg(look[1]).child(line || " ");
  }
}
