// The Git panel's Stashes tab.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { conflictsIn } from "./changestab.js";
import { elapsed } from "./fleet.js";
import { textButton } from "./kit.js";
import { dropStash, restoreStash } from "./stash.js";

export class StashTab {
  /** `panel` is the Git panel it's drawn in: it holds the stashes and runs the actions. */
  constructor(panel) {
    this.panel = panel;
    this.dropping = null; // The stash whose Delete was pressed once.
  }

  render(t) {
    const { panel } = this;
    return v_flex().id("git-stashes").flex_1().min_h(0).overflow_y_scrollbar().pb(8).children(panel.stashes.map((e) => this.row(t, e)));
  }

  row(t, entry) {
    const { panel } = this;
    const { hash, name, branch, at } = entry;
    const sure = this.dropping === hash;
    const press = (go) => (_e, cx) => {
      cx.stop_propagation();
      go(cx);
      cx.notify();
    };
    return h_flex().id(`git-stash-${hash}`).flex_none().pl(12).pr(6).py(4).gap(4).items_center().cursor_pointer()
      .hover((el) => el.bg(t.hover)).on_click(() => panel.diff(name ?? "Unnamed stash", { stash: hash }))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().truncate().text_size(12).text_color(t.foreground).child(name ?? "Unnamed"))
        .child(div().truncate().text_size(11).text_color(t.dim).child(`${branch}  ${elapsed(at, Date.now())}`)))
      .child(textButton(t, `git-stash-restore-${hash}`, "Restore", press((cx) => panel.act(cx, "Restoring", (repo) => restoreStash(repo, hash), () => {
        panel.tab = "changes";
      })), { quiet: true, disabled: Boolean(panel.busy) || Boolean(panel.merging) || conflictsIn(panel.status).length > 0 }))
      .child(textButton(t, `git-stash-drop-${hash}`, sure ? "Delete for good?" : "Delete", press((cx) => {
        this.dropping = sure ? null : hash;
        if (sure) panel.act(cx, "Deleting", (repo) => dropStash(repo, hash));
      }), { quiet: true, disabled: Boolean(panel.busy) }));
  }
}
