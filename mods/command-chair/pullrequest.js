// The branch's pull request: its state and checks, and what to do next about it.

import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { forgeFor } from "./forges/index.js";
import { fixTask } from "./handofftext.js";
import { MONO, textButton } from "./kit.js";
import { PrFeedback } from "./prfeedback.js";
import { PrMerge } from "./prmerge.js";
import { checkList, failingChecks, isPast, isUndecided, mergeBlockers, prState, reviewedSince } from "./prmodel.js";
import { removeWorktree } from "./worktrees.js";
import { wentIn } from "./worktreestate.js";

const READ_MS = 60000;
const UNDECIDED_MS = 10000;

export class PullRequest {
  /** `panel` is the Git panel it's drawn in: it runs the actions. */
  constructor(panel) {
    this.panel = panel;
    this.merging = new PrMerge((pr, way, cx) => this.merge(pr, way, cx));
    this.feedback = new PrFeedback(panel, () => { this.at = 0; });
    this.forget();
  }

  /** Reads again on the next tick, as if for the first time. */
  forget() {
    this.pr = undefined; // undefined: not read. null: the branch has none.
    this.problem = null; // Why the last read failed.
    this.branch = null;
    this.turn = {};
    this.landed = null;
    this.open = false;
    this.merging.close();
    this.feedback.forget();
  }

  tick(cx, repo, status) {
    const forge = forgeFor(repo);
    if (!forge || !status?.branch) return;
    this.checkLanded(cx, repo, status);
    const { branch } = status;
    if (this.open && this.pr && this.branch === branch) this.feedback.read(cx, repo, this.pr);
    const every = this.pr && isUndecided(this.pr) ? UNDECIDED_MS : READ_MS;
    if (this.branch === branch && Date.now() - this.at < every) return;
    if (this.branch !== branch) this.forget();
    const turn = {};
    Object.assign(this, { turn, branch, at: Date.now() });
    cx.spawn(async (cx) => {
      let { pr } = this;
      let problem = null;
      try {
        pr = await forge.branchPr(repo, branch);
      } catch (e) {
        problem = String(e?.message ?? e).split("\n")[0].slice(0, 300);
      }
      if (turn !== this.turn) return;
      Object.assign(this, { pr, problem });
      this.merging.recheck(pr);
      cx.notify();
    });
  }

  /** Finds out whether a merged one has every commit here. Only then is nothing lost with the worktree. */
  checkLanded(cx, repo, status) {
    const { pr } = this;
    if (pr?.state !== "MERGED" || this.branch !== status.branch) return;
    const key = landedKey(pr, status);
    if (this.landed?.key === key) return;
    const landed = { key, all: false };
    this.landed = landed;
    cx.spawn(async (cx) => {
      landed.all = Boolean(status.log.length) && await wentIn(repo, pr, status.log[0].hash);
      if (landed === this.landed && landed.all) cx.notify();
    });
  }

  /** Whether the branch can have a new one: it has none, or work since the last. */
  canCreate({ branch, trunk, log }) {
    const { pr } = this;
    if (!forgeFor(this.panel.repo) || pr === undefined || this.branch !== branch || !trunk || trunk.name === branch) return false;
    return !pr || isPast(pr, log[0]?.at ?? 0);
  }

  merge(pr, way, cx) {
    this.panel.act(cx, "Merging", async (repo) => {
      try {
        await forgeFor(repo).mergePr(repo, pr, way);
      } finally {
        this.at = 0; // Refused or not, it isn't what the card says any more.
      }
    }, () => this.merging.close());
  }

  render(t, repo, status) {
    const { pr } = this;
    // The tracker settings can stop naming the remote's host as a GitLab.
    const forge = forgeFor(repo);
    if (!forge || this.branch !== status.branch) return [];
    const trouble = this.problem ? [div().flex_none().px(12).pb(8).text_size(12).whitespace_normal().text_color(t.dim)
      .child(`Can't read this branch's ${forge.noun}. ${this.problem}`)] : [];
    if (!pr) return trouble;
    const blockers = pr.state === "OPEN" ? mergeBlockers(pr) : [];
    const asking = Boolean(this.merging.pr);
    const actions = [
      ...this.next(t, repo, status),
      ...(pr.state === "OPEN" && !blockers.length && !asking
        ? [textButton(t, "git-pr-merge", "Merge…", (_e, cx) => this.merging.ask(cx, repo, pr), { quiet: true, disabled: Boolean(this.panel.busy) })] : []),
    ];
    return [...trouble, v_flex().flex_none().mx(8).mb(8).rounded(6).bg(t.raised)
      .child(this.header(t, repo))
      .children(this.open ? [this.checks(t), ...this.feedback.render(t, repo, status, pr), ...blockers.map((text) =>
        div().px(8).pb(6).text_size(12).whitespace_normal().text_color(t.muted).child(text))] : [])
      .children(actions.length ? [h_flex().flex_wrap().px(4).pb(4).children(actions)] : [])
      .children(asking ? [this.merging.render(t, status, this.panel.busy)] : [])];
  }

  /** The title opens its page; the chevron and the state open the card. */
  header(t, repo) {
    const { pr } = this;
    const state = prState(pr);
    const toggle = (el) => el.flex_none().py(6).cursor_pointer().rounded(6).hover((s) => s.bg(t.hover)).tooltip(this.open ? "Hide its checks" : "Show its checks")
      .on_click((_e, cx) => {
        this.open = !this.open;
        if (this.open) this.feedback.read(cx, repo, pr, { again: true });
        cx.notify();
      });
    return h_flex().items_center().text_size(12)
      .child(toggle(div().id("git-pr-toggle")).pl(8).pr(4)
        .child(svg(`mods/workspace-chrome/chevron-${this.open ? "down" : "right"}.svg`).size(12).text_color(t.dim)))
      .child(h_flex().id("git-pr").flex_1().min_w(0).px(4).py(6).gap(8).items_center().rounded(6).cursor_pointer()
        .hover((el) => el.bg(t.selected)).tooltip("Open its page").on_click((_e, cx) => cx.open_url(pr.url))
        .child(div().flex_none().font_family(MONO).text_color(t.dim).child(`${forgeFor(repo).mark}${pr.number}`))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(pr.title)))
      .child(toggle(div().id("git-pr-state")).pl(4).pr(8).text_color(t[state.color]).child(state.text));
  }

  checks(t) {
    const checks = checkList(this.pr);
    if (!checks.length) return div().px(8).pb(6).text_size(12).text_color(t.dim).child(this.pr.state === "OPEN" ? "No checks have reported." : "No checks to show.");
    return v_flex().id("git-pr-checks").max_h(180).overflow_y_scrollbar().px(4).pb(6).children(checks.map(({ name, url, text, color }, i) => {
      const row = h_flex().id(`git-pr-check-${i}`).flex_none().px(4).py(3).gap(8).items_center().rounded(4).text_size(12)
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(name))
        .child(div().flex_none().text_color(t[color]).child(text));
      return url ? row.cursor_pointer().hover((s) => s.bg(t.hover)).tooltip("Open its page").on_click((_e, cx) => cx.open_url(url)) : row;
    }));
  }

  hasLanded(status) {
    return this.branch === status.branch && this.pr?.state === "MERGED" && this.landed?.all && this.landed.key === landedKey(this.pr, status);
  }

  /** Failures and reviews go to an agent; a worktree whose work is all in can go. */
  next(t, repo, status) {
    const { pr } = this;
    if (repo.root !== repo.main && this.hasLanded(status)) {
      return [textButton(t, "git-pr-done", "Remove this worktree…", () => removeWorktree(repo.root, repo.on), { quiet: true })];
    }
    if (pr.state !== "OPEN" || status.toPush) return []; // Unpushed commits may be the fix.
    const failing = failingChecks(pr);
    const reviewed = reviewedSince(pr, status.log[0]?.at ?? 0);
    if (!failing.length && !reviewed) return [];
    const { mark, noun, howToRead } = forgeFor(repo);
    return [this.panel.askButton(t, "git-pr-ask", status, `Fix ${mark}${pr.number}`, () => fixTask(pr, noun, howToRead(repo, pr), failing, reviewed))];
  }
}

const landedKey = (pr, { log }) => `${pr.headRefOid} ${log[0]?.hash}`;
