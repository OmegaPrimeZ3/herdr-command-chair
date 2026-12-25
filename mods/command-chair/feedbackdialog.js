// One review comment, or the end of one failed check's log, in full. What other
// people wrote is only ever drawn as plain text.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, props, settings, theme } from "herdr";
import { forgeFor } from "./forges/index.js";
import { pagesOf } from "./feedbackmodel.js";
import { emptyNote, iconButton, notice, textButton } from "./kit.js";

export class FeedbackRole {
  init(cx) {
    this.asked = props(); // { title, repo, kind: "comment" | "check", item, overlay }
    const { repo, kind, item } = this.asked;
    this.text = kind === "comment" ? item.text : null;
    this.error = null;
    this.page = 0;
    if (kind === "comment") return;
    cx.spawn(async (cx) => {
      try {
        this.text = await forgeFor(repo).checkLog(repo, item);
      } catch (e) {
        this.error = String(e?.message ?? e).slice(0, 600);
      }
      cx.notify();
    });
  }

  render() {
    const t = theme();
    const { title, item, overlay } = this.asked;
    return v_flex().size_full().bg(t.popover)
      .child(
        h_flex().flex_none().h(40).pl(14).pr(8).gap(8).items_center().border_b(1).border_color(t.border)
          .child(div().flex_1().min_w(0).truncate().text_size(13).font_semibold().text_color(t.foreground).child(title))
          .children(item.url ? [textButton(t, "feedback-page", "Open its page", (_e, cx) => cx.open_url(item.url), { quiet: true })] : [])
          .child(iconButton("feedback-close", "mods/workspace-chrome/x.svg", "Close", false, () => closeOverlay(overlay))),
      )
      .child(this.content(t));
  }

  content(t) {
    if (this.error) return notice(t, this.error, "blocked");
    if (this.text === null) return emptyNote("Reading…");
    if (!this.text.trim()) return emptyNote("Nothing in it.");
    const pages = pagesOf(this.text);
    const font = this.asked.kind === "check" ? settings().font_family : null;
    const line = (text) => {
      const row = div().flex_none().whitespace_normal().text_size(12).text_color(t.foreground).child(text.replaceAll("\t", "    ") || " ");
      return font ? row.font_family(font) : row;
    };
    // Each page its own id, so it starts at its top.
    const text = v_flex().id(`feedback-text-${this.page}`).flex_1().min_h(0).overflow_y_scrollbar().px(14).py(8).children(pages[this.page].map(line));
    if (pages.length === 1) return text;
    const turn = (id, label, by) => textButton(t, id, label, (_e, cx) => {
      this.page += by;
      cx.notify();
    }, { disabled: !pages[this.page + by] });
    return v_flex().flex_1().min_h(0).child(text)
      .child(h_flex().flex_none().px(14).py(8).gap(8).justify_end().items_center().border_t(1).border_color(t.border)
        .child(div().text_size(12).text_color(t.dim).child(`Page ${this.page + 1} of ${pages.length}`))
        .child(turn("feedback-prev", "Previous", -1))
        .child(turn("feedback-next", "Next", 1)));
  }
}
