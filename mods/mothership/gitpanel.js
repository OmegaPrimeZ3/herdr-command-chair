// The Git panel: branch and pull request, over a tab of changes to stage and
// commit and a tab of history.

import { div, svg } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { openOverlay, theme } from "herdr";
import { elapsed } from "./fleet.js";
import { prState } from "./gitmodel.js";
import { branchPr, newPrUrl } from "./github.js";
import { MONO, art, emptyNote, field, heading, iconButton, notice, textButton } from "./kit.js";
import { RepoPanel } from "./panel.js";
import * as git from "./repo.js";

const READ_MS = 4000;
const PR_MS = 60000;
const MAX_ROWS = 200;
const TRUNKS = ["main", "master"];
const onGitHub = (repo) => repo.remote?.host === "github.com";
const MARK_COLOR = { A: "done", D: "blocked", U: "blocked" };

export class GitPanel extends RepoPanel {
  init(cx) {
    this.message = InputState.new({ placeholder: "Commit message" });
    this.message.on("change", (_e, cx) => cx.notify());
    this.message.on("submit", (_e, cx) => this.commit(cx));
    this.branchName = InputState.new({ placeholder: "New branch name" });
    this.branchName.on("submit", (_e, cx) => this.create(cx));
    this.drafts = new Map();
    this.tab = "changes";
    super.init(cx);
  }

  show(repo) {
    if (this.repo) this.drafts.set(this.repo.root, this.message.value());
    super.show(repo);
    this.status = null;
    this.branches = null; // The branch list, while it's open.
    this.pr = undefined;
    this.prFor = null;
    this.message.set_value(this.drafts.get(repo?.root) ?? "");
  }

  tick(cx) {
    this.refresh(cx, READ_MS, async (repo) => ({ status: await git.readRepo(repo) }));
    this.refreshPr(cx);
  }

  refreshPr(cx) {
    const { repo, status } = this;
    if (!onGitHub(repo) || !status?.branch) return;
    const branch = status.branch;
    if (this.prFor === branch && Date.now() - this.prAt < PR_MS) return;
    if (this.prFor !== branch) this.pr = undefined;
    this.prFor = branch;
    this.prAt = Date.now();
    cx.spawn(async (cx) => {
      const pr = await branchPr(repo.remote.path, branch).catch(() => undefined);
      if (repo !== this.repo || this.prFor !== branch) return;
      this.pr = pr;
      cx.notify();
    });
  }

  commit(cx) {
    const text = this.message.value().trim();
    if (!text || !this.status?.staged.length) return;
    this.act(cx, "Committing", (repo) => git.commit(repo, text), () => this.message.set_value(""));
  }

  create(cx) {
    const name = this.branchName.value().trim();
    if (name) this.act(cx, "Creating branch", (repo) => git.createBranch(repo, name), () => this.closeBranches());
  }

  closeBranches() {
    this.branches = null;
    this.branchName.set_value("");
  }

  toggleBranches(cx) {
    if (this.branches) {
      this.closeBranches();
      cx.notify();
      return;
    }
    const repo = this.repo;
    cx.spawn(async (cx) => {
      const branches = await git.readBranches(repo).catch(() => []);
      if (repo !== this.repo) return;
      this.branches = branches;
      cx.notify();
    });
  }

  diff(title, what) {
    openOverlay({
      mod: "mothership", kind: "dialog", width: 0.7, height: 0.8,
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
      .children(this.branches ? [this.branchList(t, s)] : [])
      .children(this.prRow(t, s))
      .children(problem ? [notice(t, problem, "blocked")] : [])
      .child(this.tabs(t, s))
      .children(this.tab === "history" ? [this.history(t, s.log)] : [this.commitBox(t, s), this.changes(t, s)]);
  }

  tabs(t, s) {
    // A file can be both staged and changed again since.
    const count = new Set([...s.staged, ...s.unstaged].map((f) => f.path)).size;
    const tab = (id, label) => textButton(t, `git-tab-${id}`, label, (_e, cx) => {
      this.tab = id;
      cx.notify();
    }, { quiet: true, active: this.tab === id });
    return h_flex().flex_none().px(8).pb(8).gap(6)
      .child(tab("changes", count ? `Changes ${count}` : "Changes"))
      .child(tab("history", "History"));
  }

  changes(t, s) {
    return v_flex().id("git-changes").flex_1().min_h(0).overflow_y_scrollbar().pb(8)
      .children(this.files(t, "Staged", s.staged, true))
      .children(this.files(t, "Not staged", s.unstaged, false))
      .children(s.staged.length || s.unstaged.length ? [] : [emptyNote("Nothing to commit.")]);
  }

  branchRow(t, s) {
    const sync = this.busy ? [div().text_size(11).text_color(t.working).child(`${this.busy}…`)] : [
      ...(s.behind ? [textButton(t, "git-pull", `Pull ${s.behind}`, (_e, cx) => this.act(cx, "Pulling", git.pull))] : []),
      ...(s.branch && s.hasHead && (s.ahead || !s.upstream)
        ? [textButton(t, "git-push", s.upstream ? `Push ${s.ahead}` : "Publish", (_e, cx) => this.act(cx, "Pushing", (repo) => git.push(repo, s.upstream)))]
        : []),
      iconButton("git-fetch", art("refresh"), "Fetch from the remote", false, (_e, cx) => this.act(cx, "Fetching", git.fetchRemote)),
    ];
    return h_flex().flex_none().px(8).py(8).gap(6).items_center()
      .child(
        h_flex().id("git-branch").flex_1().min_w(0).h(28).px(8).gap(6).items_center().rounded(6).border(1).border_color(t.border)
          .cursor_pointer().hover((el) => el.bg(t.hover)).on_click((_e, cx) => this.toggleBranches(cx)).tooltip("Switch or create a branch")
          .child(svg(art("branch")).size(13).flex_none().text_color(t.accent))
          .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.foreground).child(s.branch ?? "No branch (detached)")),
      )
      .children(sync);
  }

  branchList(t, s) {
    return v_flex().flex_none().mx(8).mb(8).p(6).gap(6).rounded(6).bg(t.popover).border(1).border_color(t.border)
      .child(field(t, "git-new-branch", Input.new(this.branchName)))
      .child(v_flex().id("git-branches").max_h(180).overflow_y_scrollbar()
        .children(this.branches.map((name) => textButton(t, `branch-${name}`, name, (_e, cx) =>
          this.act(cx, "Switching", (repo) => git.switchBranch(repo, name), () => this.closeBranches()),
        { quiet: true, active: name === s.branch }))));
  }

  prRow(t, s) {
    if (!onGitHub(this.repo) || !s.branch || this.pr === undefined) return [];
    const row = (id, url, children) => h_flex().id(id).flex_none().mx(8).mb(8).px(8).py(6).gap(8).items_center().rounded(6)
      .bg(t.raised).cursor_pointer().text_size(12).hover((el) => el.bg(t.selected)).on_click((_e, cx) => cx.open_url(url)).children(children);
    if (!this.pr) {
      if (TRUNKS.includes(s.branch) || !s.upstream) return [];
      return [row("git-new-pr", newPrUrl(this.repo.remote.path, s.branch), [div().text_color(t.accent).child("Open a pull request on GitHub")])];
    }
    const state = prState(this.pr);
    return [row("git-pr", this.pr.url, [
      div().flex_none().font_family(MONO).text_color(t.dim).child(`#${this.pr.number}`),
      div().flex_1().min_w(0).truncate().text_color(t.foreground).child(this.pr.title),
      div().flex_none().text_color(t[state.color]).child(state.text),
    ])];
  }

  commitBox(t, s) {
    const ready = s.staged.length > 0 && this.message.value().trim() !== "";
    return h_flex().flex_none().px(8).pb(8).gap(6).items_center()
      .child(field(t, "git-message", Input.new(this.message)))
      .child(textButton(t, "git-commit", s.staged.length ? `Commit ${s.staged.length}` : "Commit", (_e, cx) => this.commit(cx), { primary: true, disabled: !ready }));
  }

  files(t, title, files, staged) {
    if (!files.length) return [];
    const move = staged ? git.unstage : git.stage;
    const verb = staged ? "Unstage" : "Stage";
    const all = textButton(t, `git-all-${staged}`, `${verb} all`, (_e, cx) => this.act(cx, verb, (repo) => move(repo, ["."])), { quiet: true });
    return [
      heading(t, `${title} ${files.length}`, all),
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
      h_flex().id(`git-commit-${c.hash}`).flex_none().h(26).px(12).gap(8).items_center().cursor_pointer()
        .hover((el) => el.bg(t.hover)).on_click(() => this.diff(`${c.hash} ${c.subject}`, { hash: c.hash }))
        .child(div().flex_none().text_size(11).font_family(MONO).text_color(t.accent).child(c.hash))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child(c.subject))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(elapsed(c.at, Date.now())))));
  }
}
