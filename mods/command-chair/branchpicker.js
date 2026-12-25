// A filtered list of branches to pick one from, and maybe to name a new one.

import { div } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { emptyNote, field, textButton } from "./kit.js";

const MAX_ROWS = 100;

export class BranchPicker {
  /** `onPick(branch, cx)` takes one from the list; `onCreate(name, cx)`, if given, a new name. */
  constructor(id, { onPick, onCreate }) {
    Object.assign(this, { id, onPick, onCreate, branches: [], current: null });
    this.input = InputState.new({ placeholder: onCreate ? "Find or create a branch" : "Find a branch" });
    this.input.on("change", (_e, cx) => cx.notify());
    this.input.on("submit", (_e, cx) => this.enter(cx));
  }

  show(branches, current) {
    this.branches = branches;
    this.current = current;
    this.input.set_value("");
    this.input.focus();
  }

  typed() {
    return this.input.value().trim();
  }

  shown() {
    const words = this.typed().toLowerCase();
    return this.branches.filter((b) => b.name.toLowerCase().includes(words));
  }

  isNew() {
    return Boolean(this.onCreate && this.typed()) && !this.branches.some((b) => b.name === this.typed());
  }

  /** Enter takes an exact name, or the only match. It never creates: a typo would too. */
  enter(cx) {
    const shown = this.shown();
    const branch = shown.find((b) => b.name === this.typed()) ?? (shown.length === 1 ? shown[0] : null);
    if (branch) this.onPick(branch, cx);
    else if (!shown.length && this.isNew()) this.onCreate(this.typed(), cx);
  }

  render(t) {
    const shown = this.shown();
    return v_flex().flex_none().mx(8).mb(8).p(6).gap(6).rounded(6).bg(t.popover).border(1).border_color(t.border)
      .child(h_flex().child(field(t, `${this.id}-find`, Input.new(this.input))))
      .children(this.isNew() ? [textButton(t, `${this.id}-create`, `Create ${this.typed()}`, (_e, cx) => this.onCreate(this.typed(), cx))] : [])
      .child(v_flex().id(`${this.id}-list`).max_h(180).overflow_y_scrollbar()
        .children(shown.slice(0, MAX_ROWS).map((b) => textButton(t, `${this.id}-${b.ref}`, b.name, (_e, cx) => this.onPick(b, cx), { quiet: true, active: b.name === this.current })))
        .children(shown.length > MAX_ROWS ? [div().p(6).text_size(11).text_color(t.dim).child(`${shown.length - MAX_ROWS} more. Type to narrow it down.`)] : [])
        .children(shown.length ? [] : [emptyNote("No branch by that name.")]));
  }
}
