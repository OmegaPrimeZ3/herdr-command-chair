// Every worktree of the repository in one list, to open or clean up.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { isDemo } from "./demoswitch.js";
import { elapsed } from "./fleet.js";
import { Forecast } from "./forecast.js";
import { forecastTrees, warnings } from "./forecastview.js";
import { agentOn } from "./handoff.js";
import { issueKeyOf } from "./issuebranch.js";
import { MONO, emptyNote, heading, notice, stateMark, textButton } from "./kit.js";
import { RepoPanel } from "./panel.js";
import { PrLookup } from "./prlookup.js";
import { trunkOf } from "./repo.js";
import { goToSpace } from "./state.js";
import { inOrder } from "./worktreemodel.js";
import { newSpace, removeWorktree, spaceAt } from "./worktrees.js";
import { readWorktrees } from "./worktreestate.js";

const READ_MS = 15000;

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
    this.forecast = new Forecast();
    this.trees = null;
    this.prs = new PrLookup();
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
    this.refresh(cx, READ_MS, async (repo) => {
      const trunk = await trunkOf(repo, true);
      return { trunk, trees: await readWorktrees(repo, worktrees, trunk) };
    });
    this.prs.ask(cx, repo, this.trees ?? []);
    forecastTrees(cx, this);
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
      if (!this.prs.get(tree).merged) return { ...tree, merged: tree.progress === "merged" };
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
      .children(warnings(t, this, tree))
      .children(agent ? [h_flex().pr(6).pt(2).gap(6).items_center().text_size(11).text_color(t.muted)
        .child(stateMark(t, agent.status, { size: 6 }))
        .child(div().flex_1().min_w(0).truncate().child(agent.pane_name || agent.title || agent.program.name))] : [])
      .child(h_flex().gap(4).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim)
          .child(changed === null ? "Its folder can't be read" : counts || "Nothing uncommitted"))
        .children(changed === null ? [] : [textButton(t, `git-worktree-open-${path}`, "Open", (_e, cx) => this.goTo(cx, path), { quiet: true })])
        .children(main || locked ? [] : [textButton(t, `git-worktree-remove-${path}`, "Remove…", () => removeWorktree(path, repo.on), { quiet: true })]));
  }
}
