// Merging a pull request from its card: asks first, with the ways its repository allows.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { forgeFor } from "./forges/index.js";
import { notice, textButton } from "./kit.js";
import { mergeBlockers } from "./prmodel.js";

export class PrMerge {
  /** `onMerge(pr, way, cx)` does it. */
  constructor(onMerge) {
    this.onMerge = onMerge;
    this.close();
  }

  close() {
    this.pr = null; // The one asked about, as it was then.
  }

  ask(cx, repo, pr) {
    Object.assign(this, { pr, ways: null, way: null, error: null });
    cx.notify();
    cx.spawn(async (cx) => {
      let ways = null;
      let error = null;
      try {
        ways = await forgeFor(repo).mergeWays(repo);
      } catch (e) {
        error = String(e?.message ?? e);
      }
      if (pr !== this.pr) return;
      Object.assign(this, { ways, way: ways?.[0], error });
      cx.notify();
    });
  }

  /** Takes the question back when the pull request, read again, isn't what it was about. */
  recheck(pr) {
    if (this.pr?.headRefOid !== pr?.headRefOid || this.pr?.baseRefName !== pr?.baseRefName || pr?.state !== "OPEN" || mergeBlockers(pr).length) this.close();
  }

  render(t, status, busy) {
    const line = (text, color) => div().text_size(12).whitespace_normal().text_color(t[color]).child(text);
    const { toPush, staged, unstaged } = status;
    const left = [toPush && "commits you haven't pushed", staged.length + unstaged.length && "uncommitted changes"].filter(Boolean).join(" and ");
    const cancel = textButton(t, "git-pr-merge-cancel", "Cancel", (_e, cx) => {
      this.close();
      cx.notify();
    }, { quiet: true });
    const box = v_flex().px(8).pb(8).gap(6).child(line(`Merge ${status.branch} into ${this.pr.baseRefName}?`, "foreground"));
    if (this.error) return box.child(notice(t, this.error, "blocked").mx(0)).child(h_flex().justify_end().child(cancel));
    return box
      .children(left ? [line(`Your ${left} won't be in it.`, "working")] : [])
      .children(this.ways ? [
        h_flex().flex_wrap().gap(4).children(this.ways.map((way) => textButton(t, `git-pr-way-${way.id}`, way.name, (_e, cx) => {
          this.way = way;
          cx.notify();
        }, { quiet: true, active: way === this.way }))),
        line(this.way.about, "dim"),
      ] : [line("Reading how it can be merged…", "dim")])
      .child(h_flex().justify_end().gap(4).child(cancel)
        .child(textButton(t, "git-pr-merge-go", "Merge", (_e, cx) => this.onMerge(this.pr, this.way.id, cx), { primary: true, disabled: Boolean(busy) || !this.way })));
  }
}
