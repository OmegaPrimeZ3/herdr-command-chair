// The branch's pull request on GitHub: its state, and what to do next about it.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { failingChecks, isPast, prState, reviewedSince } from "./gitmodel.js";
import { branchPr } from "./github.js";
import { fixTask } from "./handofftext.js";
import { MONO, textButton } from "./kit.js";
import { removeWorktree } from "./worktrees.js";

const READ_MS = 60000;

export class PullRequest {
  /** `panel` is the Git panel it's drawn in: it runs the actions. */
  constructor(panel) {
    this.panel = panel;
    this.forget();
  }

  /** Reads again on the next tick. */
  forget() {
    this.pr = undefined; // undefined: not read. null: the branch has none.
    this.branch = null;
  }

  tick(cx, repo, status) {
    if (repo.remote?.host !== "github.com" || !status?.branch) return;
    const { branch } = status;
    if (this.branch === branch && Date.now() - this.at < READ_MS) return;
    if (this.branch !== branch) this.pr = undefined;
    this.branch = branch;
    this.at = Date.now();
    cx.spawn(async (cx) => {
      const pr = await branchPr(repo.remote.path, branch).catch(() => undefined);
      if (repo !== this.panel.repo || this.branch !== branch) return;
      this.pr = pr;
      cx.notify();
    });
  }

  render(t, repo, status) {
    const { pr } = this;
    if (pr === undefined || this.branch !== status.branch) return [];
    if (!pr) {
      const create = this.create(t, status);
      return create ? [h_flex().flex_none().px(8).pb(8).child(create)] : [];
    }
    const state = prState(pr);
    const next = this.next(t, repo, status);
    return [v_flex().flex_none().mx(8).mb(8).rounded(6).bg(t.raised)
      .child(h_flex().id("git-pr").px(8).py(6).gap(8).items_center().rounded(6).cursor_pointer().text_size(12)
        .hover((el) => el.bg(t.selected)).on_click((_e, cx) => cx.open_url(pr.url))
        .child(div().flex_none().font_family(MONO).text_color(t.dim).child(`#${pr.number}`))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(pr.title))
        .child(div().flex_none().text_color(t[state.color]).child(state.text)))
      .children(next ? [h_flex().px(4).pb(4).child(next)] : [])];
  }

  create(t, { branch, trunk }) {
    if (!trunk || trunk.name === branch) return null;
    return textButton(t, "git-new-pr", "Create a pull request…", (_e, cx) => this.panel.open(cx, "pr"), { active: this.panel.opened === "pr" });
  }

  /** Failures and reviews go to an agent; a merged worktree can go; new work needs a new one. */
  next(t, repo, status) {
    const { pr } = this;
    const latest = status.log[0]?.at ?? 0;
    if (isPast(pr, latest)) return this.create(t, status);
    if (pr.state === "MERGED" && repo.root !== repo.main) {
      return textButton(t, "git-pr-done", "Remove this worktree…", () => removeWorktree(repo.root, repo.on), { quiet: true });
    }
    if (pr.state !== "OPEN" || status.ahead) return null; // Unpushed commits may be the fix.
    const failing = failingChecks(pr);
    const reviewed = reviewedSince(pr, latest);
    if (!failing.length && !reviewed) return null;
    return this.panel.askButton(t, "git-pr-ask", status, `Fix #${pr.number}`, () => fixTask(pr, repo.remote.path, failing, reviewed));
  }
}
