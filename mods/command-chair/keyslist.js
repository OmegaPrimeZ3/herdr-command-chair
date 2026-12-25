// The "Commands and keys" dialog. It reads keys.json and never writes it: a
// line to add is only copied.

import { div } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { appHome, closeOverlay, home, keys, props, theme, window as win } from "herdr";
import { isDemo } from "./demoswitch.js";
import { MONO, emptyNote, field, iconButton, textButton } from "./kit.js";
import { keyText, listed, snippet } from "./keysmodel.js";
import { currentFleet, openSettings } from "./state.js";
import { setWelcomeDone, welcomeDone } from "./welcome.js";

const REREAD_MS = 2000; // So a saved keys.json shows up.

export class KeysRole {
  init(cx) {
    this.overlay = props().overlay;
    this.copied = null; // The snippet last copied, and its command.
    this.search = InputState.new({ placeholder: "Search commands" });
    this.search.on("change", (_e, cx) => cx.notify());
    this.search.focus();
    cx.timer.every(REREAD_MS, (cx) => cx.notify());
  }

  render() {
    const t = theme();
    const mac = (win()?.platform ?? "macos") === "macos";
    const bindings = keys();
    const groups = listed(bindings, this.search.value(), mac);
    const file = `${appHome()}/keys.json`.replace(`${home()}/`, "~/");
    return v_flex().size_full().bg(t.popover)
      .child(
        h_flex().flex_none().h(40).pl(14).pr(8).gap(8).items_center().border_b(1).border_color(t.border)
          .child(div().flex_1().text_size(13).font_semibold().text_color(t.foreground).child("Commands and keys"))
          .child(iconButton("keys-close", "mods/workspace-chrome/x.svg", "Close", false, () => closeOverlay(this.overlay))),
      )
      .child(h_flex().flex_none().p(12).child(field(t, "keys-search", Input.new(this.search))))
      .child(v_flex().id("keys-list").flex_1().min_h(0).overflow_y_scrollbar().px(14).pb(8)
        .children(groups.length ? groups.map((g) => this.group(t, g, bindings, mac)) : [emptyNote("Nothing matches. Try another word.")]))
      .child(
        h_flex().flex_none().p(12).gap(8).items_center().border_t(1).border_color(t.border)
          .child(div().flex_1().min_w(0).text_size(11).text_color(t.muted).child(this.copied
            ? `Copied. Open ${file}. ${this.copied.where}, then save.`
            : `Copy a line, then paste it into ${file}. Herdr reads it when you save.`))
          .child(textButton(t, "keys-looks", "Looks", () => {
            closeOverlay(this.overlay);
            openSettings("look");
          }, { quiet: true }))
          // The map only shows the welcome while no agent is running.
          .children(welcomeDone() && !isDemo() && currentFleet().length === 0
            ? [textButton(t, "keys-welcome", "Show the welcome again", () => {
              setWelcomeDone(false);
              closeOverlay(this.overlay);
            }, { quiet: true })]
            : []),
      );
  }

  group(t, { name, rows }, bindings, mac) {
    return v_flex().flex_none()
      .child(div().pt(10).pb(4).text_size(11).font_semibold().text_color(t.dim).child(name))
      .children(rows.map((row) => h_flex().flex_none().min_h(30).gap(8).items_center()
        .child(div().flex_1().min_w(0).text_size(12).text_color(t.foreground).child(row.does))
        .children(row.keys.length
          ? [div().flex_none().text_size(12).font_family(MONO).text_color(t.accent).child(row.keys.join("   "))]
          : this.offer(t, row, bindings, mac))));
  }

  offer(t, { command, offer }, bindings, mac) {
    if (!offer) {
      return [div().flex_none().max_w(320).text_size(11).text_color(t.dim)
        .child(`No key. Pick one and add "your-key": "${command}" under "layout:command-chair".`)];
    }
    const copied = this.copied?.command === command;
    return [
      div().flex_none().text_size(11).text_color(t.dim).child(`No key. Suggested: ${keyText(offer, mac)}`),
      textButton(t, `keys-copy-${command}`, copied ? "Copied" : "Copy", (_e, cx) => {
        const { text, where } = snippet(bindings, offer, command);
        cx.write_to_clipboard(text);
        this.copied = { command, where };
        cx.notify();
      }),
    ];
  }
}
