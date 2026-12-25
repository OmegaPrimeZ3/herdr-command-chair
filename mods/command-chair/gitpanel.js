// The Git panel: branch, remote and pull request, over a tab of changes to stage
// and commit, a tab of history and one of stashes. The rest is in a menu.

import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme } from "herdr";
import { readAvatars } from "./avatars.js";
import { BranchPicker } from "./branchpicker.js";
import { ChangesTab, conflictsIn } from "./changestab.js";
import { checkRows } from "./checkview.js";
import { Forecast } from "./forecast.js";
import { forecastBranch, forecastRow } from "./forecastview.js";
import { forgeFor } from "./forges/index.js";
import { changedCount, switchable } from "./gitmodel.js";
import { GitReader } from "./gitreader.js";
import { agentOn, assign, candidatesFor } from "./handoff.js";
import { historyTab } from "./history.js";
import { noteBranches } from "./known.js";
import { art, countButton, counted, emptyNote, iconButton, notice, textButton } from "./kit.js";
import { merge } from "./merge.js";
import { MergeForm } from "./mergeform.js";
import { RepoPanel } from "./panel.js";
import { pipelineRows } from "./pipelineview.js";
import { PrForm } from "./prform.js";
import { createPr } from "./propose.js";
import { PullRequest } from "./pullrequest.js";
import * as git from "./repo.js";
import { openReview, reviewRow } from "./reviewview.js";
import { stash } from "./stash.js";
import { openDiff } from "./state.js";
import { StashTab } from "./stashtab.js";
import { WaitingList } from "./waitinglist.js";
import { WorktreeOverview } from "./worktreeoverview.js";

const READ_MS = 4000;

export class GitPanel extends RepoPanel {
  init(cx) {
    this.changes = new ChangesTab(this);
    this.stashTab = new StashTab(this);
    const close = () => this.leave("branches");
    const cancel = (cx) => {
      this.close();
      cx.notify();
    };
    this.picker = new BranchPicker("branch", {
      onPick: (branch, cx) => this.act(cx, "Switching", (repo) => git.switchBranch(repo, branch), close),
      onCreate: (name, cx) => this.act(cx, "Creating branch", (repo) => git.createBranch(repo, name), close),
    });
    this.mergeForm = new MergeForm({
      onMerge: (preview, message, cx) => {
        const sent = this.mergeForm.fields.sending();
        this.tab = "changes"; // Where a merge that stopped is.
        this.act(cx, "Merging", async (repo) => {
          await merge(repo, preview, message);
          sent();
        }, () => this.leave("merge"));
      },
      onCancel: cancel,
    });
    this.pullRequest = new PullRequest(this);
    this.prForm = new PrForm({
      onCreate: (shown, message, cx) => {
        const sent = this.prForm.fields.sending();
        this.act(cx, "Creating", async (repo) => {
          await createPr(repo, shown, message);
          sent();
        }, () => {
          this.leave("pr");
          this.pullRequest.forget();
        }, (cx) => {
          if (this.opened === "pr") this.prForm.readAgain(cx);
        });
      },
      onCancel: cancel,
    });
    this.overview = new WorktreeOverview(this, cancel);
    this.waiting = new WaitingList({ onBack: cancel });
    this.tab = "changes";
    super.init(cx);
  }

  show(repo) {
    this.changes.show(repo);
    super.show(repo);
    this.forecast = new Forecast();
    this.status = null;
    this.merging = null;
    this.operation = null; // A rebase, cherry-pick or revert under way, from readSides().
    this.held = []; // Staged files that can't be unstaged for now.
    this.stashes = [];
    this.worktrees = [];
    this.close();
    this.pullRequest.forget();
  }

  /** Everything is read anew after an action. */
  restart() {
    super.restart();
    this.reader = new GitReader();
  }

  tick(cx) {
    const { reader } = this;
    this.refresh(cx, READ_MS, (repo) => reader.read(repo, this.opened === "worktrees"));
    if (this.opened === "worktrees") this.overview.tick(cx);
    forecastBranch(cx, this);
    this.pullRequest.tick(cx, this.repo, this.status);
    this.waiting.tick(cx, this.repo);
    if (this.status) readAvatars(cx, this.repo, this.status.log);
  }

  /** Named after the message box, if something is typed there. */
  stash(cx) {
    const name = this.changes.typed();
    const sent = this.changes.drafts.sending();
    this.act(cx, "Stashing", async (repo) => {
      await stash(repo, name);
      sent();
    });
  }

  push(cx) {
    const { branch } = this.status;
    this.act(cx, "Pushing", (repo) => git.push(repo, branch));
  }

  /** Commits on both sides can't be pulled, only merged. */
  pull(cx) {
    const { ahead, behind, upstream } = this.status;
    if (ahead && behind) this.open(cx, "merge", upstream);
    else this.act(cx, "Pulling", git.pull);
  }

  /** Opens "branches", "merge", "pr", "worktrees", "waiting" or "more", or closes it. `from` is a branch to merge right away. */
  open(cx, what, from) {
    if (this.opened === what && !from) {
      this.close();
      cx.notify();
      return;
    }
    const { repo, status } = this;
    if (["pr", "worktrees", "waiting", "more"].includes(what)) {
      this.opened = what;
      if (what === "pr") this.prForm.show(cx, repo, status);
      if (what === "worktrees") this.overview.open(cx);
      cx.notify();
      return;
    }
    cx.spawn(async (cx) => {
      const branches = await git.readBranches(repo).catch(() => []);
      if (repo !== this.repo) return;
      if (branches.length) noteBranches(repo, branches);
      this.opened = what;
      this.changes.abandoning = false;
      if (what === "branches") this.picker.show(switchable(branches), status.branch);
      if (what === "merge") {
        this.mergeForm.show(repo, branches, status.branch);
        const branch = branches.find((b) => b.name === from);
        if (branch) this.mergeForm.choose(branch, cx);
      }
      cx.notify();
    });
  }

  close() {
    this.opened = null;
    this.changes.abandoning = false;
  }

  /** Closes `what`, unless the person has opened something else meanwhile. */
  leave(what) {
    if (this.opened === what) this.close();
  }

  diff(title, what) {
    openDiff(this.repo, title, what);
  }

  render() {
    const t = theme();
    const s = this.status;
    if (!s) return this.readError ? notice(t, this.readError, "blocked") : emptyNote("Reading…");
    const problem = this.error ?? this.readError;
    return v_flex().flex_1().min_h(0)
      .child(this.branchRow(t, s))
      .children(forecastRow(t, this, s))
      .children(problem ? [notice(t, problem, "blocked")] : [])
      .children(checkRows(t, this, s))
      .children(pipelineRows(t, this.repo))
      .children(reviewRow(t, this.repo, s.head))
      .children(this.opened === "branches" ? [this.picker.render(t)] : [])
      .children(this.opened === "more" && !this.merging ? [this.menu(t, s)] : [])
      .children(this.pullRequest.render(t, this.repo, s))
      .children(this.body(t, s));
  }

  body(t, s) {
    if (this.opened === "merge" && !this.merging) return [this.mergeForm.render(t, this.busy)];
    if (this.opened === "pr") return [this.prForm.render(t, this.busy)];
    if (this.opened === "worktrees") return [this.overview.render(t)];
    if (this.opened === "waiting") return [this.waiting.render(t, this.repo)];
    return this.tabbed(t, s);
  }

  tabbed(t, s) {
    if (this.tab === "history") return [this.tabs(t, s), historyTab(t, s.log, (title, what) => this.diff(title, what))];
    if (this.tab === "stashes" && this.stashes.length) return [this.tabs(t, s), this.stashTab.render(t)];
    return [this.tabs(t, s), ...this.changes.render(t, s)];
  }

  tabs(t, s) {
    const shown = this.tab === "stashes" && !this.stashes.length ? "changes" : this.tab;
    const tab = (id, label) => textButton(t, `git-tab-${id}`, label, (_e, cx) => {
      this.tab = id;
      cx.notify();
    }, { quiet: true, active: shown === id });
    return h_flex().flex_none().px(8).pb(8).gap(6)
      .child(tab("changes", counted(t, "Changes", changedCount(s))))
      .child(tab("history", "History"))
      .children(this.stashes.length ? [tab("stashes", counted(t, "Stashes", this.stashes.length))] : []);
  }

  /** Gives the job `task(repo)` describes to the agent on this branch, or to a new one. */
  askButton(t, id, s, name, task) {
    return textButton(t, id, agentOn(this.repo, s.branch) ? "Ask its agent to fix" : "Ask a new agent to fix", (_e, cx) => {
      const candidates = candidatesFor(this.repo, s.branch);
      this.send(cx, "Asking", candidates.map(a => a.address), async (repo, last) =>
        assign(repo, s.branch, name, await task(repo), { candidates, last }), [id, s.branch, name]);
    }, { quiet: true, disabled: Boolean(this.busy) });
  }

  branchRow(t, s) {
    return h_flex().flex_none().px(8).py(8).gap(6).items_center()
      .child(
        h_flex().id("git-branch").flex_1().min_w(0).h(28).px(8).gap(6).items_center().rounded(6).border(1).border_color(t.border)
          .cursor_pointer().hover((el) => el.bg(t.hover)).on_click((_e, cx) => this.open(cx, "branches")).tooltip("Switch or create a branch")
          .child(svg(art("branch")).size(13).flex_none().text_color(t.accent))
          .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.foreground).child(s.branch ?? "No branch (detached)")),
      )
      .children(this.busy
        ? [div().text_size(11).text_color(t.working).child(`${this.busy}…`)]
        : this.merging ? [] : this.remoteButtons(t, s));
  }

  remoteButtons(t, s) {
    const canPush = s.branch && s.hasHead && s.toPush !== 0;
    return [
      countButton(t, "git-pull", "down", s.behind, s.upstream ? "Pull" : "Nothing to pull from yet", (_e, cx) => this.pull(cx), !s.upstream),
      countButton(t, "git-push", "up", s.toPush, s.toPush === null ? "Publish this branch" : "Push", (_e, cx) => this.push(cx), !canPush),
      iconButton("git-more", art("more"), "Fetch, merge, review, worktrees, stash…", this.opened === "more", (_e, cx) => this.open(cx, "more")),
    ];
  }

  /** What isn't needed every minute. Only what can be done now is listed. */
  menu(t, s) {
    const item = (id, label, go) => textButton(t, `git-menu-${id}`, label, (_e, cx) => {
      this.close();
      go(cx);
      cx.notify();
    }, { quiet: true });
    const name = this.changes.typed();
    const dirty = s.hasHead && s.staged.length + s.unstaged.length > 0 && !conflictsIn(s).length;
    return v_flex().flex_none().mx(8).mb(8).p(4).rounded(6).bg(t.popover).border(1).border_color(t.border)
      .child(item("fetch", "Fetch from the remote", (cx) => this.act(cx, "Fetching", git.fetchRemote)))
      .children(s.branch && s.hasHead ? [item("merge", `Merge a branch into ${s.branch}…`, (cx) => this.open(cx, "merge"))] : [])
      .children(s.trunk && s.hasHead && s.branch !== s.trunk.name
        ? [item("review", `Review what's new since ${s.trunk.name}`, () => this.diff(`${s.branch ?? "This commit"}, since ${s.trunk.name}`, { since: s.trunk.ref }))]
        : [])
      .children(s.hasHead ? [item("reviewed", "Have it reviewed…", () => openReview(this.repo, true))] : [])
      .children(this.waiting.offered(this.repo)
        ? [item("waiting", counted(t, "Waiting for your review", this.waiting.count(this.repo)), (cx) => this.open(cx, "waiting"))]
        : [])
      .children(this.pullRequest.canCreate(s) ? [item("pr", `Create a ${forgeFor(this.repo).noun}…`, (cx) => this.open(cx, "pr"))] : [])
      .child(item("worktrees", counted(t, "Worktrees", this.worktrees.length), (cx) => this.open(cx, "worktrees")))
      .child(item("checkpoints", "Checkpoints…", () => openOverlay({
        mod: "command-chair", kind: "dialog", width: 640, height: 480,
        props: { role: "checkpoints", repo: this.repo },
      })))
      .children(dirty ? [item("stash", name ? `Stash changes as "${name}"` : "Stash changes", (cx) => this.stash(cx))] : []);
  }
}
