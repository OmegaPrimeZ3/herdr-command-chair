// The Git panel: branch, remote and pull request, over a tab of changes to stage
// and commit, a tab of history and one of stashes. The rest is in a menu.

import { div, image, svg } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { openOverlay, theme } from "herdr";
import { elapsed } from "./fleet.js";
import { BranchPicker } from "./branchpicker.js";
import { avatarFor, readAvatars } from "./avatars.js";
import { createPr } from "./github.js";
import { switchable } from "./gitmodel.js";
import { MONO, art, countButton, counted, emptyNote, field, heading, iconButton, notice, textButton } from "./kit.js";
import { agentOn, assign } from "./handoff.js";
import { conflictTask } from "./handofftext.js";
import { abortMerge, finishMerge, merge, readMerge } from "./merge.js";
import { MergeForm } from "./mergeform.js";
import { RepoPanel } from "./panel.js";
import { PrForm } from "./prform.js";
import { PullRequest } from "./pullrequest.js";
import * as git from "./repo.js";
import { dropStash, readStashes, restoreStash, stash } from "./stash.js";

const READ_MS = 4000;
const MAX_ROWS = 200;
const conflictsIn = (status) => status.unstaged.filter((f) => f.mark === "U");
const MARK_COLOR = { A: "done", D: "blocked", U: "blocked" };

function face(t, email) {
  const path = avatarFor(email);
  if (path) return image(path).flex_none().size(16).rounded_full();
  return div().flex_none().size(16).flex().items_center().justify_center().rounded_full().bg(t.raised)
    .child(svg(art("person")).size(11).text_color(t.muted));
}

export class GitPanel extends RepoPanel {
  init(cx) {
    this.message = InputState.new({ placeholder: "Commit message" });
    this.message.on("change", (_e, cx) => cx.notify());
    this.message.on("submit", (_e, cx) => this.commit(cx));
    const close = () => this.close();
    const cancel = (cx) => {
      this.close();
      cx.notify();
    };
    this.picker = new BranchPicker("branch", {
      onPick: (branch, cx) => this.act(cx, "Switching", (repo) => git.switchBranch(repo, branch), close),
      onCreate: (name, cx) => this.act(cx, "Creating branch", (repo) => git.createBranch(repo, name), close),
    });
    this.mergeForm = new MergeForm({
      onMerge: (preview, message, cx) => this.act(cx, "Merging", (repo) => merge(repo, preview, message), () => {
        this.close();
        this.tab = "changes"; // Where any conflicts are.
      }),
      onCancel: cancel,
    });
    this.pullRequest = new PullRequest(this);
    this.prForm = new PrForm({
      onCreate: (message, cx) => this.act(cx, "Creating", (repo) => this.createPr(repo, message), () => {
        this.close();
        this.pullRequest.forget();
      }),
      onCancel: cancel,
    });
    this.drafts = new Map();
    this.tab = "changes";
    super.init(cx);
  }

  show(repo) {
    if (this.repo) this.drafts.set(this.repo.root, this.message.value());
    super.show(repo);
    this.status = null;
    this.merging = null;
    this.stashes = [];
    this.dropping = null; // The stash whose Delete was pressed once.
    this.close();
    this.pullRequest.forget();
    this.message.set_value(this.drafts.get(repo?.root) ?? "");
  }

  tick(cx) {
    this.refresh(cx, READ_MS, async (repo) => ({ status: await git.readRepo(repo), merging: await readMerge(repo), stashes: await readStashes(repo) }));
    this.pullRequest.tick(cx, this.repo, this.status);
    if (this.status) readAvatars(cx, this.repo, this.status.log);
  }

  /** Pushes what isn't yet, since GitHub makes it from its own copy of the branch. */
  async createPr(repo, message) {
    const { branch, trunk, ahead, upstream } = await git.readRepo(repo);
    if (ahead || !upstream) await git.push(repo, upstream);
    await createPr(repo.remote.path, { branch, base: trunk.name, ...message });
  }

  commit(cx, after) {
    const text = this.message.value().trim();
    if (!text || !this.status?.staged.length || this.merging) return;
    this.act(cx, "Committing", (repo) => git.commit(repo, text), (cx) => {
      this.message.set_value("");
      after?.(cx);
    });
  }

  /** Named after the message box, if something is typed there. */
  stash(cx) {
    const name = this.message.value().trim();
    this.act(cx, "Stashing", (repo) => stash(repo, name), () => this.message.set_value(""));
  }

  push(cx) {
    const { upstream } = this.status;
    this.act(cx, "Pushing", (repo) => git.push(repo, upstream));
  }

  /** Commits on both sides can't be pulled, only merged. */
  pull(cx) {
    const { ahead, behind, upstream } = this.status;
    if (ahead && behind) this.open(cx, "merge", upstream);
    else this.act(cx, "Pulling", git.pull);
  }

  /** Opens "branches", "merge", "pr" or "more", or closes it. `from` is a branch to merge right away. */
  open(cx, what, from) {
    if (this.opened === what && !from) {
      this.close();
      cx.notify();
      return;
    }
    const { repo, status } = this;
    if (what === "pr" || what === "more") {
      this.opened = what;
      if (what === "pr") this.prForm.show(cx, repo, status);
      cx.notify();
      return;
    }
    cx.spawn(async (cx) => {
      const branches = await git.readBranches(repo).catch(() => []);
      if (repo !== this.repo) return;
      this.opened = what;
      this.abandoning = false;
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
    this.abandoning = false;
  }

  diff(title, what) {
    openOverlay({
      mod: "command-chair", kind: "dialog", width: 0.7, height: 0.8,
      props: { role: "diff", title, repo: this.repo, what },
    });
  }

  render() {
    const t = theme();
    const s = this.status;
    if (!s) return this.readError ? notice(t, this.readError, "blocked") : emptyNote("Reading…");
    const problem = this.error ?? this.readError;
    return v_flex().flex_1().min_h(0)
      .child(this.branchRow(t, s))
      .children(this.opened === "branches" ? [this.picker.render(t)] : [])
      .children(this.opened === "more" && !this.merging ? [this.menu(t, s)] : [])
      .children(this.pullRequest.render(t, this.repo, s))
      .children(problem ? [notice(t, problem, "blocked")] : [])
      .children(this.body(t, s));
  }

  body(t, s) {
    if (this.opened === "merge" && !this.merging) return [this.mergeForm.render(t, this.busy)];
    if (this.opened === "pr") return [this.prForm.render(t, this.busy)];
    return this.tabbed(t, s);
  }

  tabbed(t, s) {
    if (this.tab === "history") return [this.tabs(t, s), this.history(t, s.log)];
    if (this.tab === "stashes" && this.stashes.length) return [this.tabs(t, s), this.stashList(t)];
    const changed = s.staged.length + s.unstaged.length > 0;
    const box = this.merging ? [this.mergeBox(t, s)] : changed ? [this.commitBox(t, s)] : [];
    return [this.tabs(t, s), ...box, this.changes(t, s)];
  }

  tabs(t, s) {
    // A file can be both staged and changed again since.
    const count = new Set([...s.staged, ...s.unstaged].map((f) => f.path)).size;
    const shown = this.tab === "stashes" && !this.stashes.length ? "changes" : this.tab;
    const tab = (id, label) => textButton(t, `git-tab-${id}`, label, (_e, cx) => {
      this.tab = id;
      cx.notify();
    }, { quiet: true, active: shown === id });
    return h_flex().flex_none().px(8).pb(8).gap(6)
      .child(tab("changes", counted(t, "Changes", count)))
      .child(tab("history", "History"))
      .children(this.stashes.length ? [tab("stashes", counted(t, "Stashes", this.stashes.length))] : []);
  }

  changes(t, s) {
    const conflicts = conflictsIn(s);
    const resolve = (repo, paths) => git.stage(repo, paths, paths);
    const stageAll = (repo) => git.stage(repo, ["."], conflicts.map((f) => f.path));
    return v_flex().id("git-changes").flex_1().min_h(0).overflow_y_scrollbar().pb(8)
      .children(this.files(t, "Staged", s.staged, true))
      .children(conflicts.length ? [heading(t, counted(t, "Conflicts", conflicts.length), this.askButton(t, "git-ask-conflicts", s, "Conflicts", () => conflictTask(this.merging?.message.split("\n")[0] ?? null, conflicts.map((f) => f.path)))), ...this.rows(t, conflicts, false, resolve, "Mark as resolved")] : [])
      .children(this.files(t, "Not staged", s.unstaged.filter((f) => !conflicts.includes(f)), false, stageAll))
      .children(s.staged.length || s.unstaged.length ? [] : [emptyNote("Nothing to commit.")]);
  }

  stashList(t) {
    return v_flex().id("git-stashes").flex_1().min_h(0).overflow_y_scrollbar().pb(8).children(this.stashes.map((e) => this.stashRow(t, e)));
  }

  /** Gives the job `task()` describes to the agent on this branch, or to a new one. */
  askButton(t, id, s, name, task) {
    return textButton(t, id, agentOn(this.repo, s.branch) ? "Ask its agent to fix" : "Ask a new agent to fix", (_e, cx) =>
      this.act(cx, "Asking", (repo) => assign(repo, s.branch, name, task())), { quiet: true });
  }

  stashRow(t, entry) {
    const { hash, name, branch, at } = entry;
    const sure = this.dropping === hash;
    const press = (go) => (_e, cx) => {
      cx.stop_propagation();
      go(cx);
      cx.notify();
    };
    return h_flex().id(`git-stash-${hash}`).flex_none().pl(12).pr(6).py(4).gap(4).items_center().cursor_pointer()
      .hover((el) => el.bg(t.hover)).on_click(() => this.diff(name ?? "Unnamed stash", { stash: hash }))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().truncate().text_size(12).text_color(t.foreground).child(name ?? "Unnamed"))
        .child(div().truncate().text_size(11).text_color(t.dim).child(`${branch}  ${elapsed(at, Date.now())}`)))
      .child(textButton(t, `git-stash-restore-${hash}`, "Restore", press((cx) => this.act(cx, "Restoring", (repo) => restoreStash(repo, hash), () => {
        this.tab = "changes";
      })), { quiet: true, disabled: Boolean(this.merging) }))
      .child(textButton(t, `git-stash-drop-${hash}`, sure ? "Delete for good?" : "Delete", press((cx) => {
        this.dropping = sure ? null : hash;
        if (sure) this.act(cx, "Deleting", (repo) => dropStash(repo, hash));
      }), { quiet: true }));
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
    const canPush = s.branch && s.hasHead && (s.ahead || !s.upstream);
    return [
      countButton(t, "git-pull", "down", s.behind, s.upstream ? "Pull" : "Nothing to pull from yet", (_e, cx) => this.pull(cx), !s.upstream),
      countButton(t, "git-push", "up", s.ahead, s.upstream ? "Push" : "Publish this branch", (_e, cx) => this.push(cx), !canPush),
      iconButton("git-more", art("more"), "Fetch, merge, review, stash…", this.opened === "more", (_e, cx) => this.open(cx, "more")),
    ];
  }

  /** What isn't needed every minute. Only what can be done now is listed. */
  menu(t, s) {
    const item = (id, label, go) => textButton(t, `git-menu-${id}`, label, (_e, cx) => {
      this.close();
      go(cx);
      cx.notify();
    }, { quiet: true });
    const name = this.message.value().trim();
    const dirty = s.hasHead && s.staged.length + s.unstaged.length > 0 && !conflictsIn(s).length;
    return v_flex().flex_none().mx(8).mb(8).p(4).rounded(6).bg(t.popover).border(1).border_color(t.border)
      .child(item("fetch", "Fetch from the remote", (cx) => this.act(cx, "Fetching", git.fetchRemote)))
      .children(s.branch && s.hasHead ? [item("merge", `Merge a branch into ${s.branch}…`, (cx) => this.open(cx, "merge"))] : [])
      .children(s.trunk && s.hasHead && s.branch !== s.trunk.name
        ? [item("review", `Review what's new since ${s.trunk.name}`, () => this.diff(`${s.branch ?? "This commit"}, since ${s.trunk.name}`, { since: s.trunk.ref }))]
        : [])
      .children(this.pullRequest.canCreate(s) ? [item("pr", "Create a pull request…", (cx) => this.open(cx, "pr"))] : [])
      .children(dirty ? [item("stash", name ? `Stash changes as "${name}"` : "Stash changes", (cx) => this.stash(cx))] : []);
  }

  commitBox(t, s) {
    const disabled = !this.message.value().trim();
    return v_flex().flex_none().px(8).pb(8).gap(6)
      .child(h_flex().child(field(t, "git-message", Input.new(this.message))))
      .children(s.staged.length ? [h_flex().gap(6).justify_end()
        .children(s.branch ? [textButton(t, "git-commit-push", "Commit and push", (_e, cx) => this.commit(cx, (cx) => this.push(cx)), { disabled })] : [])
        .child(textButton(t, "git-commit", s.staged.length === 1 ? "Commit 1 file" : `Commit ${s.staged.length} files`, (_e, cx) => this.commit(cx), { primary: true, disabled }))] : []);
  }

  /** In place of the commit box while a merge waits on conflicts. */
  mergeBox(t, s) {
    const left = conflictsIn(s).length;
    const text = left ? "Fix the files under Conflicts, or have an agent do it. Press + on each to mark it resolved." : "No conflicts left.";
    return v_flex().flex_none().mx(8).mb(8).p(8).gap(6).rounded(6).bg(t.raised).text_size(12)
      .child(div().truncate().font_semibold().text_color(t.foreground).child(this.merging.message.split("\n")[0]))
      .child(div().text_color(t.muted).child(text))
      .child(h_flex().gap(6).justify_end()
        .child(textButton(t, "git-merge-abort", this.abandoning ? "Lose the fixes and abort?" : "Abort", (_e, cx) => {
          if (this.abandoning) this.act(cx, "Aborting", abortMerge, () => this.close());
          this.abandoning = !this.abandoning;
          cx.notify();
        }))
        .child(textButton(t, "git-merge-finish", "Finish merge", (_e, cx) => {
          const { merging } = this;
          this.act(cx, "Merging", (repo) => finishMerge(repo, merging), () => this.close());
        }, { primary: true, disabled: left > 0 })));
  }

  files(t, title, files, staged, moveAll = (repo) => git.unstage(repo, ["."])) {
    if (!files.length) return [];
    const verb = staged ? "Unstage" : "Stage";
    const all = textButton(t, `git-all-${staged}`, `${verb} all`, (_e, cx) => this.act(cx, verb, moveAll), { quiet: true });
    return [heading(t, counted(t, title, files.length), all), ...this.rows(t, files, staged, staged ? git.unstage : git.stage, verb)];
  }

  rows(t, files, staged, move, verb) {
    return [
      ...files.slice(0, MAX_ROWS).map((file) => this.file(t, file, staged, move, verb)),
      ...(files.length > MAX_ROWS ? [emptyNote(`${files.length - MAX_ROWS} more not shown.`)] : []),
    ];
  }

  file(t, file, staged, move, verb) {
    const cut = file.path.lastIndexOf("/") + 1;
    return h_flex().id(`git-${staged}-${file.path}`).flex_none().h(26).pl(12).pr(6).gap(8).items_center().cursor_pointer()
      .hover((el) => el.bg(t.hover)).on_click(() => this.diff(file.path, { file, staged }))
      .child(div().flex_none().w(10).text_size(11).font_family(MONO).text_color(t[MARK_COLOR[file.mark] ?? "working"]).child(file.mark))
      .child(div().flex_none().max_w(170).truncate().text_size(12).text_color(t.foreground).child(file.path.slice(cut)))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(file.path.slice(0, cut)))
      .child(iconButton(`git-move-${staged}-${file.path}`, art(staged ? "minus" : "plus"), verb, false, (_e, cx) => {
        cx.stop_propagation();
        this.act(cx, verb, (repo) => move(repo, [file.path]));
      }, 12));
  }

  history(t, log) {
    if (!log.length) return emptyNote("No commits yet.");
    return v_flex().id("git-history").flex_1().min_h(0).overflow_y_scrollbar().pb(8).children(log.map((c) =>
      v_flex().id(`git-commit-${c.hash}`).flex_none().px(12).py(5).gap(2).cursor_pointer()
        .hover((el) => el.bg(t.hover)).on_click(() => this.diff(`${c.hash} ${c.subject}`, { hash: c.hash }))
        .child(div().truncate().text_size(12).text_color(t.foreground).child(c.subject))
        .child(h_flex().gap(8).items_center().text_size(11).text_color(t.dim)
          .child(div().flex_none().font_family(MONO).text_color(t.accent).child(c.hash))
          .child(face(t, c.email))
          .child(div().flex_1().min_w(0).truncate().child(c.author))
          .child(div().flex_none().child(elapsed(c.at, Date.now()))))));
  }
}
