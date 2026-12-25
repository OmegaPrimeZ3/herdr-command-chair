// Inside the pull request's card: its unresolved review comments and failed
// checks, folded to one line. Ticked ones go to the agent on the branch.

import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { openOverlay } from "herdr";
import { feedbackKey, feedbackTask, openComments, placeOf, summaryLine } from "./feedbackmodel.js";
import { forgeFor } from "./forges/index.js";
import { agentOn, assign } from "./handoff.js";
import { MONO, checkbox, textButton } from "./kit.js";
import { mustBeOn } from "./repo.js";

export class PrFeedback {
  /** `panel` is the Git panel it's drawn in. `stale()` has the card read its pull request again. */
  constructor(panel, stale) {
    this.panel = panel;
    this.stale = stale;
    this.forget();
  }

  forget() {
    this.key = null; // feedbackKey() of what was last asked for.
    this.data = null; // What the forge's feedback() gave.
    this.readFor = null; // The pull request it gave it for, as it was then.
    this.error = null;
    this.unfolded = false;
    this.ticked = new Set(); // keyOfItem() of each.
  }

  /** Reads unless that's been done for the pull request as it is. `again` retries a failed read. */
  read(cx, repo, pr, { again } = {}) {
    const forge = forgeFor(repo);
    if (!forge?.feedback || pr.state !== "OPEN") return;
    const key = feedbackKey(pr);
    if (key === this.key && !(again && this.error)) return;
    this.key = key;
    this.error = null;
    cx.spawn(async (cx) => {
      let data = null;
      let error = null;
      try {
        data = await forge.feedback(repo, pr);
      } catch (e) {
        error = String(e?.message ?? e).split("\n")[0].slice(0, 300);
      }
      if (key !== this.key) return;
      Object.assign(this, { data, error, readFor: pr });
      cx.notify();
    });
  }

  /** The comments and failed checks, each as { kind, key, item }. */
  items() {
    // Checks without a number can share a page, or even a name too.
    const seen = new Map();
    const of = (kind, list) => list.map((item) => {
      const base = JSON.stringify([kind, item.id ?? [item.name, item.url]]);
      seen.set(base, (seen.get(base) ?? 0) + 1);
      return { kind, key: `${base} ${seen.get(base)}`, item };
    });
    return [...of("comment", openComments(this.data)), ...of("check", this.data?.checks ?? [])];
  }

  render(t, repo, status, pr) {
    const note = (text) => [div().px(8).pb(6).text_size(12).whitespace_normal().text_color(t.dim).child(text)];
    if (!forgeFor(repo).feedback || pr.state !== "OPEN") return [];
    if (this.error) return note(`Can't read the comments. ${this.error}`);
    if (!this.data) return note("Reading comments…");
    const items = this.items();
    const kind = (wanted) => items.filter((one) => one.kind === wanted);
    const cut = this.data.cut ? note(this.data.cut) : [];
    const summary = summaryLine(kind("comment"), kind("check"));
    if (!summary) return cut;
    const toggle = h_flex().id("git-pr-feedback").flex_none().px(8).py(4).gap(6).items_center().cursor_pointer().text_size(12)
      .hover((s) => s.bg(t.hover)).on_click((_e, cx) => {
        this.unfolded = !this.unfolded;
        cx.notify();
      })
      .child(svg(`mods/workspace-chrome/chevron-${this.unfolded ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim))
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(summary));
    if (!this.unfolded) return [toggle, ...cut];
    const ticked = items.filter((one) => this.ticked.has(one.key));
    return [
      toggle,
      ...cut,
      v_flex().id("git-pr-feedback-list").max_h(220).overflow_y_scrollbar().px(4).pb(4)
        .children(kind("comment").map((one, i) => this.row(t, repo, one, `comment-${i}`, this.comment(t, one.item))))
        .children(kind("check").map((one, i) => this.row(t, repo, one, `failed-${i}`, this.check(t, one.item)))),
      ...(ticked.length ? [h_flex().justify_end().px(4).pb(4).child(this.sendButton(t, repo, status, ticked))] : []),
    ];
  }

  /** A tick box, and beside it what opens the whole of it. */
  row(t, repo, { kind, key, item }, id, content) {
    return h_flex().flex_none().gap(2).items_center()
      .child(checkbox(t, `git-pr-tick-${id}`, "", this.ticked.has(key), (_e, cx) => {
        if (!this.ticked.delete(key)) this.ticked.add(key);
        cx.notify();
      }))
      .child(content.id(`git-pr-${id}`).flex_1().min_w(0).px(4).py(3).rounded(4).text_size(12).cursor_pointer()
        .hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.show(cx, repo, kind, item)));
  }

  comment(t, { author, path, line, text }) {
    return v_flex()
      .child(h_flex().gap(6)
        .child(div().flex_none().max_w(110).truncate().text_color(t.foreground).child(author))
        .child(div().flex_1().min_w(0).truncate().font_family(MONO).text_color(t.dim).child(placeOf({ path, line }))))
      .child(div().truncate().text_color(t.muted).child(text.trim().split("\n")[0].slice(0, 200)));
  }

  check(t, { name }) {
    return h_flex().gap(8)
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(name))
      .child(div().flex_none().text_color(t.blocked).child("Failed"));
  }

  /** A comment, or a log there is a way to read, opens in a dialog. Any other check has only its page. */
  show(cx, repo, kind, item) {
    if (kind === "check" && !(item.id && forgeFor(repo).checkLog)) {
      if (item.url) cx.open_url(item.url);
      return;
    }
    const title = kind === "check" ? item.name : [item.author, placeOf(item)].filter(Boolean).join(" on ");
    openOverlay({
      mod: "command-chair", kind: "dialog", width: 0.7, height: 0.8,
      props: { role: "feedback", title, repo, kind, item },
    });
  }

  sendButton(t, repo, status, ticked) {
    const to = agentOn(repo, status.branch)?.address ?? null;
    const label = `Send ${ticked.length} to ${to ? "its agent" : "a new agent"}`;
    return textButton(t, "git-pr-send", label, (_e, cx) => this.send(cx, { branch: status.branch, pr: this.readFor, to }, ticked),
      { primary: true, disabled: Boolean(this.panel.busy) });
  }

  /** `shown` is what the button was drawn with: { branch, pr, to }. */
  send(cx, { branch, pr, to }, ticked) {
    const of = (kind) => ticked.filter((one) => one.kind === kind).map((one) => one.item);
    const selected = this.ticked;
    this.panel.send(cx, "Asking", to, async (repo, last) => {
      const forge = forgeFor(repo);
      const now = await forge.branchPr(repo, branch);
      if (now?.state !== "OPEN" || feedbackKey(now) !== feedbackKey(pr)) {
        this.stale();
        throw new Error(`The ${forge.noun} has changed since this was read. Nothing was sent. Look again, then send.`);
      }
      await mustBeOn(repo, branch, "Nothing was sent.");
      await assign(repo, branch, `Fix ${forge.mark}${pr.number}`, feedbackTask(pr, forge, of("comment"), of("check")), { to, last });
    }, [feedbackKey(pr), ticked.map(one => one.key)], error => {
      if (!error) for (const { key } of ticked) selected.delete(key);
    });
  }
}
