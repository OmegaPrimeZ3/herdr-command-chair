// Every worktree of the repository in one list, to open or clean up.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { isDemo } from "./demoswitch.js";
import { elapsed } from "./fleet.js";
import { forgeFor } from "./forges/index.js";
import { agentOn } from "./handoff.js";
import { issueKeyOf } from "./issuebranch.js";
import { MONO, dot, emptyNote, heading, notice, statusColor, textButton } from "./kit.js";
import { RepoPanel } from "./panel.js";
import { goToSpace } from "./state.js";
import { inOrder } from "./worktreemodel.js";
import { newSpace, removeWorktree, spaceAt } from "./worktrees.js";
import { eachOf, mergedByPr, readWorktrees } from "./worktreestate.js";

const READ_MS = 15000;
const PR_MS = 120000; // One request per branch, and GitHub limits them by the hour.

const prKey = (tree) => `${tree.branch} ${tree.head}`;

export class WorktreeOverview extends RepoPanel {
  /** `panel` is the Git panel it's drawn in: it lists the worktrees and runs the actions. */
  constructor(panel, onBack) {
    super();
    this.panel = panel;
    this.onBack = onBack;
    this.show(null);
  }

  show(repo) {
    super.show(repo);
    this.trees = null;
    this.prs = new Map(); // By prKey(): { merged, at }, as last asked.
    this.asking = false;
  }

  open(cx) {
    this.restart();
    this.tick(cx);
  }

  tick(cx) {
    const { repo, worktrees } = this.panel;
    if (repo !== this.repo) this.show(repo);
    // One was added, removed or committed to.
    const listed = JSON.stringify(worktrees);
    if (listed !== this.listed) this.restart();
    this.listed = listed;
    this.refresh(cx, READ_MS, async (repo) => ({ trees: await readWorktrees(repo, worktrees) }));
    this.askForge(cx);
  }

  /** Looks up the pull requests of branches Git can't tell are merged. The list doesn't wait for it. */
  askForge(cx) {
    const { repo, prs } = this;
    if (!forgeFor(repo) || this.asking) return;
    const due = (this.trees ?? []).filter((tree) => {
      const known = prs.get(prKey(tree));
      return tree.progress === "open" && !known?.merged && !(Date.now() - known?.at < PR_MS);
    });
    if (!due.length) return;
    this.asking = true;
    cx.spawn(async (cx) => {
      await eachOf(due, async (tree) => {
        const merged = await mergedByPr(repo, tree).catch(() => false);
        prs.set(prKey(tree), { merged, at: Date.now() });
      });
      if (prs !== this.prs) return;
      this.asking = false;
      cx.notify();
    });
  }

  goTo(cx, path) {
    this.panel.act(cx, "Opening", async (repo) => {
      if (isDemo()) throw new Error("The simulation doesn't open spaces.");
      const space = spaceAt(path, repo.on);
      if (space) goToSpace(space);
      else newSpace(path, repo.on);
    });
  }

  render(t) {
    const back = textButton(t, "git-worktrees-back", "Back", (_e, cx) => this.onBack(cx), { quiet: true });
    const trees = (this.trees ?? []).map((tree) => {
      if (!this.prs.get(prKey(tree))?.merged) return { ...tree, merged: tree.progress === "merged" };
      return { ...tree, merged: true, unpushed: 0 }; // The pull request has them, even if its branch is gone.
    });
    return v_flex().id("git-worktrees").flex_1().min_h(0).overflow_y_scrollbar().pb(8)
      .child(heading(t, "Worktrees", back))
      .children(this.readError ? [notice(t, this.readError, "blocked")] : this.trees ? [] : [emptyNote("Reading…")])
      .children(inOrder(trees).map((tree) => this.row(t, tree)));
  }

  row(t, tree) {
    const { path, branch, main, locked, merged, changed, unpushed, at } = tree;
    const { repo } = this.panel;
    const key = issueKeyOf(branch);
    const agent = agentOn({ ...repo, root: path }, branch);
    const tags = [main && ["Main checkout", "muted"], merged && ["Merged", "done"], locked && ["Locked", "muted"]].filter(Boolean);
    const counts = [changed && `${changed} uncommitted`, unpushed && `${unpushed} not pushed`].filter(Boolean).join(", ");
    return v_flex().id(`git-worktree-${path}`).flex_none().pl(12).pr(6).py(4).border_b(1).border_color(t.border).tooltip(path)
      .child(h_flex().pr(6).gap(8).items_center().text_size(11)
        .children(key ? [div().flex_none().font_family(MONO).text_color(t.accent).child(key)] : [])
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.foreground).child(branch ?? "No branch"))
        .children(tags.map(([text, color]) => div().flex_none().text_color(t[color]).child(text)))
        .child(div().flex_none().text_color(t.dim).child(elapsed(at, Date.now()))))
      .children(agent ? [h_flex().pr(6).pt(2).gap(6).items_center().text_size(11).text_color(t.muted)
        .child(dot(statusColor(t, agent.status), 6))
        .child(div().flex_1().min_w(0).truncate().child(agent.pane_name || agent.title || agent.program.name))] : [])
      .child(h_flex().gap(4).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim)
          .child(changed === null ? "Its folder can't be read" : counts || "Nothing uncommitted"))
        .children(changed === null ? [] : [textButton(t, `git-worktree-open-${path}`, "Open", (_e, cx) => this.goTo(cx, path), { quiet: true })])
        .children(main || locked ? [] : [textButton(t, `git-worktree-remove-${path}`, "Remove…", () => removeWorktree(path, repo.on), { quiet: true })]));
  }
}
