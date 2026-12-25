// The Find anything dialog: a field, the rows findmodel.js picks for it, and
// what the selected one does at the right. It works by keyboard alone.

import { div } from "gpui-kit";
import { Input, InputState, ScrollHandle, h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, props, setShared, shared, theme } from "herdr";
import { isDemo } from "./demoswitch.js";
import { find, remember, segments, settle } from "./findmodel.js";
import { refresh } from "./findrefresh.js";
import { entries } from "./findsources.js";
import { emptyNote, field, textButton } from "./kit.js";
import { repoAt } from "./known.js";
import { checkoutKey, findRepo } from "./repo.js";

const REDRAW_MS = 1000; // Agents change while it's open.
const ROW_PX = 30;
const HINT = "> commands    # issues    @ agents    / files";
const CONTEXT = "CommandChairFind";
const SECOND = "command_chair_find_second";

const recentKey = () => (isDemo() ? "command-chair.found.demo" : "command-chair.found");

export class FindRole {
  init(cx) {
    const { overlay, where, here } = props();
    this.overlay = overlay;
    this.here = here;
    this.where = where;
    this.repo = repoAt(where);
    this.rows = [];
    this.selected = null; // The id of the selected row; null for the first.
    this.scroll = ScrollHandle.new();
    this.field = InputState.new({ placeholder: "Find anything" });
    this.field.on("change", (_e, cx) => {
      this.rows = [];
      this.selected = this.message = null;
      cx.notify();
    });
    this.field.on("submit", (_e, cx) => this.act(this.current(), "enter", cx));
    this.field.focus();
    // Else Tab moves the keyboard off the field.
    cx.bind_keys([{ keystroke: "tab", action: SECOND, context: CONTEXT }]);
    cx.timer.every(REDRAW_MS, (cx) => cx.notify());
    if (checking()) return;
    cx.spawn((cx) => refresh(where, (repo) => { this.repo = repo; }, () => cx.notify()));
  }

  list() {
    const recent = shared(recentKey()) ?? [];
    this.rows = settle(this.rows, find(entries(this.repo, this.here), this.field.value(), recent), this.selected);
    this.selected = (this.rows.find((r) => r.id === this.selected) ?? this.rows[0])?.id ?? null;
  }

  /** The selected row as it was drawn: what it does is checked again when it does it. */
  current() {
    if (!this.rows.length) this.list();
    return this.rows.find((r) => r.id === this.selected);
  }

  move(by, cx) {
    this.list();
    if (!this.rows.length) return;
    const at = (this.rows.findIndex((r) => r.id === this.selected) + by + this.rows.length) % this.rows.length;
    this.selected = this.rows[at].id;
    this.scroll.scroll_to_item(at);
    cx.notify();
  }

  /** `which` is "enter" or "second". */
  act(row, which, cx) {
    const action = row?.[which];
    if (!action || this.busy) return;
    this.message = null;
    this.going = which === "enter" ? row.id : null;
    action.go(cx, this);
    cx.notify();
  }

  // ---- what a row's action may do with the box

  say(text) {
    this.message = text;
  }

  copy(cx, text) {
    cx.write_to_clipboard(text);
    this.say("Copied.");
  }

  leave(go) {
    closeOverlay(this.overlay);
    if (this.going) setShared(recentKey(), remember(shared(recentKey()) ?? [], this.going));
    go?.();
  }

  /** Throws unless the place the box was opened in is still `repo`'s checkout. */
  async check(repo) {
    const now = this.where && await findRepo(this.where).catch(() => null);
    if (!now || checkoutKey(now) !== checkoutKey(repo)) throw new Error("This isn't the repository that was listed. Nothing was done.");
  }

  work(cx, task) {
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        this.leave(await task());
      } catch (e) {
        this.say(String(e?.message ?? e).slice(0, 300));
      }
      this.busy = false;
      cx.notify();
    });
  }

  press(e, cx) {
    const by = { up: -1, down: 1 }[e.key];
    if (by) this.move(by, cx);
    else if (e.key === "tab") this.act(this.current(), "second", cx);
    else if (e.key === "escape") closeOverlay(this.overlay);
    else return;
    cx.stop_propagation?.();
  }

  // ---- drawing

  render() {
    const t = theme();
    this.list();
    const typed = this.field.value().trim();
    return v_flex().id("find-box").size_full().bg(t.popover)
      .key_context(CONTEXT)
      .on_action(SECOND, (_e, cx) => this.act(this.current(), "second", cx))
      .on_key_down((e, cx) => this.press(e, cx))
      .child(h_flex().flex_none().p(12).child(field(t, "find-field", Input.new(this.field), 32)))
      .child(v_flex().id("find-rows").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll).px(8)
        .children(this.rows.map((row, i) => this.row(t, row, i))))
      .children(this.rows.length || !typed ? [] : [emptyNote("Nothing matches. Try fewer letters.")])
      .child(div().flex_none().px(14).py(8).border_t(1).border_color(t.border).truncate().text_size(11)
        .text_color(this.message ? t.foreground : t.dim).child(this.message ?? HINT));
  }

  row(t, row, i) {
    const on = row.id === this.selected;
    const press = (which) => (_e, cx) => {
      cx.stop_propagation?.();
      this.selected = row.id;
      this.act(row, which, cx);
    };
    const button = (which, key) => textButton(t, `find-${which}`, `${key} ${row[which].label}`, press(which), { quiet: true }).h(22).px(6).text_size(11);
    return h_flex().id(`find-row-${i}`).flex_none().h(ROW_PX).px(8).gap(10).items_center().rounded(6).cursor_pointer()
      .bg(on ? t.selected : t.popover)
      .hover((s) => s.bg(on ? t.selected : t.hover))
      .on_click(press("enter"))
      .on_mouse_down("right", press("second"))
      .child(h_flex().flex_shrink_1().min_w(0).overflow_hidden().text_size(12)
        .children(segments(row.title, row.lit).map(({ text, on: lit }) => div().flex_none().whitespace_nowrap()
          .text_color(lit ? t.accent : t.foreground).child(text))))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(row.detail))
      .children(on ? [button("enter", "↵"), ...(row.second ? [button("second", "⇥")] : [])] : []);
  }
}
