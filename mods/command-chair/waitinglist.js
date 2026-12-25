// The repository's pull requests waiting for the person's review: reading them
// now and then, and the list in the Git panel.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { openOverlay, spaces, window } from "herdr";
import { oneLine } from "./diffnotes.js";
import { elapsed } from "./fleet.js";
import { forgeFor } from "./forges/index.js";
import { MONO, emptyNote, heading, notice, textButton } from "./kit.js";
import { MAX_WAITING, checkSummary, forgeKey } from "./prreviewmodel.js";

const READ_MS = 5 * 60000;

export class WaitingList {
  /** `onBack` leaves the list. */
  constructor({ onBack } = {}) {
    this.onBack = onBack;
    this.known = new Map(); // By forgeKey(): { list, problem, at }. `list` is null when it can't be asked.
    this.reading = new Map(); // By forgeKey(): what to do with the list being read, if anything.
  }

  /** Whether the menu has it: the forge can say, as far as is known. */
  offered(repo) {
    return Boolean(forgeFor(repo)?.waiting) && this.known.get(forgeKey(repo))?.list !== null;
  }

  /** A number, or "50+" when not all are listed. */
  count(repo) {
    const n = this.known.get(forgeKey(repo))?.list?.length ?? 0;
    return n > MAX_WAITING ? `${MAX_WAITING}+` : n;
  }

  /** Call while Git is shown. */
  tick(cx, repo) {
    if (!window().active || !forgeFor(repo)?.waiting) return;
    if (Date.now() - (this.known.get(forgeKey(repo))?.at ?? 0) >= READ_MS) this.read(cx, repo);
  }

  read(cx, repo, then) {
    const key = forgeKey(repo);
    const under = this.reading.has(key);
    if (then || !under) this.reading.set(key, then);
    if (under) return;
    cx.spawn(async (cx) => {
      let { list } = this.known.get(key) ?? {};
      let problem = null;
      try {
        list = await forgeFor(repo).waiting(repo);
      } catch (e) {
        problem = String(e?.message ?? e).split("\n")[0].slice(0, 300);
      }
      const wanted = this.reading.get(key);
      this.reading.delete(key);
      this.known.set(key, { list, problem, at: Date.now() });
      if (!problem) wanted?.(list);
      cx.notify();
    });
  }

  /** Reads anew first, so the diff and the review are of the commit it has now. */
  open(cx, repo, number) {
    this.read(cx, repo, (list) => {
      const pr = list?.find((p) => p.number === number);
      if (!pr) return;
      openOverlay({
        mod: "command-chair", kind: "dialog", width: 0.8, height: 0.85,
        props: { role: "prdiff", title: `${forgeFor(repo).mark}${pr.number} ${oneLine(pr.title)}`, repo, what: { pr }, space: spaces().find((s) => s.active)?.id },
      });
    });
    cx.notify();
  }

  render(t, repo) {
    const { list, problem } = this.known.get(forgeKey(repo)) ?? {};
    const busy = this.reading.has(forgeKey(repo));
    const button = (id, label, go, more) => textButton(t, id, label, go, { quiet: true, ...more });
    return v_flex().id("git-waiting").flex_1().min_h(0).overflow_y_scrollbar().pb(8)
      .child(heading(t, "Waiting for your review",
        button("git-waiting-refresh", busy ? "Reading…" : "Refresh", (_e, cx) => this.read(cx, repo), { disabled: busy }),
        ...(this.onBack ? [button("git-waiting-back", "Back", (_e, cx) => this.onBack(cx))] : [])))
      .children(problem ? [notice(t, problem, "blocked")] : [])
      .children(!list && !problem ? [emptyNote("Reading…")] : [])
      .children(list && !list.length ? [emptyNote("Nothing is waiting for your review.")] : [])
      .children(list?.length > MAX_WAITING ? [emptyNote(`${this.count(repo)} are waiting. Only the first ${MAX_WAITING} are listed.`)] : [])
      .children((list ?? []).slice(0, MAX_WAITING).map((pr) => this.row(t, repo, pr)));
  }

  row(t, repo, pr) {
    const checks = checkSummary(pr.checks);
    const size = pr.additions === null ? [] : [
      div().flex_none().text_color(t.done).child(`+${pr.additions}`),
      div().flex_none().text_color(t.blocked).child(`−${pr.deletions}`),
    ];
    return v_flex().id(`git-waiting-${pr.number}`).flex_none().pl(12).pr(8).py(4).gap(2).border_b(1).border_color(t.border)
      .cursor_pointer().hover((el) => el.bg(t.hover)).on_click((_e, cx) => this.open(cx, repo, pr.number))
      .child(h_flex().gap(8).items_center().text_size(12)
        .child(div().flex_none().font_family(MONO).text_color(t.dim).child(`${forgeFor(repo).mark}${pr.number}`))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(oneLine(pr.title)))
        .children(pr.draft ? [div().flex_none().text_size(11).text_color(t.dim).child("Draft")] : []))
      .child(h_flex().gap(8).items_center().text_size(11).text_color(t.dim)
        .child(div().flex_1().min_w(0).truncate().child(`${pr.author} · ${elapsed(Date.parse(pr.createdAt), Date.now())}`))
        .children(size)
        .children(checks ? [div().flex_none().text_color(t[checks.color]).child(checks.text)] : []));
  }
}
