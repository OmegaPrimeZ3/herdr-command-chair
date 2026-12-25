// The Issues panel: list, read, write, and hand an issue to an agent. It knows
// no tracker by name: `source` says which one this repository uses.

import { div } from "gpui-kit";
import { Input, InputState, TextView, Textarea, TextareaState, h_flex, v_flex } from "gpui-base";
import { theme } from "herdr";
import { limitSetting } from "./agentlimit.js";
import { Drafts } from "./drafts.js";
import { elapsed } from "./fleet.js";
import { selectedAgent, sendToAgent, startAgent } from "./handoff.js";
import { takeIssue } from "./issuefocus.js";
import { matchingIssues } from "./issuesearch.js";
import { PipelineSetup, carryNote } from "./pipelineview.js";
import { noteIssues } from "./known.js";
import { MONO, art, emptyNote, field, iconButton, notice, textButton } from "./kit.js";
import { RepoPanel } from "./panel.js";
import { repoKey } from "./repo.js";
import { releaseOwned } from "./queue.js";
import { StartSeveral } from "./startseveral.js";
import { goToSpace } from "./state.js";
import { clientFor, sourceFor } from "./trackers/index.js";
import { CheckSetup } from "./checkview.js";
import { TrackerSetup } from "./trackersetup.js";
import { WorktreeSetup } from "./worktreesetup.js";
import { issueWorktrees, removeWorktree, spaceAt } from "./worktrees.js";

const READ_MS = 60000;
const TWO_LINES = 38;

export class IssuesPanel extends RepoPanel {
  init(cx) {
    this.mine = false;
    this.words = ""; // What the tracker was last asked to look for.
    this.find = InputState.new({ placeholder: "Find an issue" });
    this.find.on("change", (_e, cx) => {
      if (this.words && !this.typed()) this.search(cx);
      cx.notify();
    });
    this.find.on("submit", (_e, cx) => this.search(cx));
    this.title = InputState.new({ placeholder: "Title" });
    this.title.on("change", (_e, cx) => cx.notify());
    this.body = TextareaState.new({ placeholder: "Describe it", rows: 8 });
    this.reply = TextareaState.new({ placeholder: "Write a comment", rows: 3 });
    this.reply.on("change", (_e, cx) => cx.notify());
    this.unsentIssue = new Drafts(this.title, this.body); // By keyOf().
    this.unsentComment = new Drafts(this.reply); // By commentKey().
    this.setup = new TrackerSetup((cx) => {
      this.source = sourceFor(this.repo);
      this.several.clear();
      this.issues = null;
      this.open(cx, { view: "list" });
    });
    this.checkSetup = new CheckSetup();
    this.pipelineSetup = new PipelineSetup();
    this.worktreeSetup = new WorktreeSetup();
    this.starts = new Map(); // By repoKey(): its StartSeveral.
    super.init(cx);
  }

  /** All of a repository's worktrees have the same issues. */
  keyOf(repo) {
    return repoKey(repo);
  }

  show(repo) {
    if (repo && this.shows(repo) && JSON.stringify(repo.remote) === JSON.stringify(this.repo.remote)) return;
    super.show(repo);
    this.issues = null;
    this.worktrees = [];
    this.source = repo && sourceFor(repo);
    this.several?.leave();
    this.several = repo && this.severalFor(repo);
    this.go({ view: "list" });
    this.unsentIssue.show(repo && this.keyOf(repo));
    this.words = "";
    this.find.set_value("");
  }

  dispose() {
    for (const batch of this.starts.values()) releaseOwned(batch);
  }

  severalFor(repo) {
    const key = repoKey(repo);
    if (!this.starts.has(key)) {
      const several = new StartSeveral(repo, (cx) => {
        if (several === this.several) this.reload(cx);
      });
      this.starts.set(key, several);
    }
    return this.starts.get(key);
  }

  typed() {
    return this.find.value().trim();
  }

  /** Has the tracker look, which also finds words inside issues and ones not loaded. */
  search(cx) {
    this.words = this.typed();
    this.issues = null;
    this.open(cx, { view: "list" });
  }

  /** An issue's id says which one only within its tracker. */
  commentKey(id) {
    const { tracker, config } = this.source;
    return JSON.stringify([this.keyOf(this.repo), tracker.id, config, id]);
  }

  /** view: "list", "issue" (with its id), "new" or "setup". Without a tracker there is only "setup". */
  go(to) {
    const at = this.repo && !this.source ? { view: "setup" } : to;
    this.at = at;
    this.issue = null;
    this.error = null;
    this.restart();
    this.unsentComment.show(at.view === "issue" ? this.commentKey(at.id) : null);
    if (at.view === "setup") {
      this.setup.show(this.repo);
      this.checkSetup.show(this.repo);
      this.pipelineSetup.show(this.repo);
      this.worktreeSetup.show(this.repo);
    }
  }

  open(cx, at) {
    this.go(at);
    this.tick(cx);
    cx.notify();
  }

  tick(cx) {
    const asked = takeIssue(this.repo);
    if (asked !== null) {
      this.go({ view: "issue", id: asked });
      cx.notify();
    }
    const { at, mine, words, source } = this;
    if (at.view === "setup") {
      this.setup.tick(cx);
      this.pipelineSetup.tick(cx);
    }
    if (!["list", "issue"].includes(at.view)) return;
    this.refresh(cx, READ_MS, async (repo) => {
      const client = await clientFor(source);
      const worktrees = await issueWorktrees(repo);
      if (at.view === "issue") return { worktrees, issue: await client.read(at.id) };
      const issues = await client.list(mine, words);
      if (!mine && !words) noteIssues(repo, source, issues);
      return { worktrees, issues };
    });
  }

  /** Runs `change(client)` on the tracker, then reads again. */
  change(cx, label, change, done) {
    const { source } = this;
    this.act(cx, label, async () => change(await clientFor(source)), done);
  }

  render() {
    const t = theme();
    const problem = this.error ?? this.readError;
    const views = { list: () => this.list(t), issue: () => this.detail(t), new: () => this.form(t), setup: () => this.settings(t) };
    return v_flex().flex_1().min_h(0)
      .child(this.toolbar(t))
      .children(problem ? [notice(t, problem, "blocked")] : [])
      .child(views[this.at.view]());
  }

  settings(t) {
    return v_flex().id("issues-settings").flex_1().min_h(0).overflow_y_scrollbar().gap(12)
      .child(this.setup.render(t))
      .child(this.worktreeSetup.render(t))
      .child(this.checkSetup.render(t))
      .child(this.pipelineSetup.render(t))
      .child(limitSetting(t));
  }

  worktreeOf(issue) {
    return this.worktrees.find((w) => w.key === issue.key);
  }

  toolbar(t) {
    const bar = h_flex().flex_none().px(8).py(8).gap(6).items_center();
    const status = this.busy ? [div().text_size(11).text_color(t.working).child(`${this.busy}…`)] : [];
    if (!this.source) return div();
    if (this.at.view !== "list") {
      return bar.child(textButton(t, "issues-back", "All issues", (_e, cx) => this.open(cx, { view: "list" }))).child(div().flex_1()).children(status);
    }
    const filter = (id, label, mine) => textButton(t, id, label, (_e, cx) => {
      this.mine = mine;
      this.issues = null;
      this.open(cx, { view: "list" });
    }, { quiet: true, active: this.mine === mine });
    return bar
      .child(filter("issues-open", "Open", false))
      .child(filter("issues-mine", "Mine", true))
      .child(div().flex_1())
      .children(status)
      .child(iconButton("issues-refresh", art("refresh"), "Refresh", false, (_e, cx) => this.reload(cx)))
      .child(iconButton("issues-setup", art("tune"), `Settings: ${this.source.tracker.name} and new worktrees`, false, (_e, cx) => this.open(cx, { view: "setup" })))
      .child(textButton(t, "issues-new", "New", (_e, cx) => this.open(cx, { view: "new" }), { primary: true }));
  }

  list(t) {
    const standing = this.several.standing(this.worktrees);
    return v_flex().flex_1().min_h(0)
      .child(h_flex().flex_none().px(8).pb(8).child(field(t, "issues-find", Input.new(this.find))))
      .children(this.several.bar(t, this.source, standing, Boolean(this.busy)))
      .child(this.results(t, standing));
  }

  /** Typing narrows what's loaded at once. Enter asks the tracker. */
  results(t, { taken, queued }) {
    if (!this.issues) return this.readError ? div() : emptyNote(this.words ? `Searching for "${this.words}"…` : "Reading issues…");
    const typed = this.typed();
    const asked = typed === this.words;
    const shown = asked ? this.issues : matchingIssues(this.issues, typed);
    const none = typed ? `No open issue here matches "${typed}".` : this.mine ? "No open issues assigned to you." : "No open issues.";
    return v_flex().id("issues-list").flex_1().min_h(0).overflow_y_scrollbar().pb(8)
      .children(shown.map((issue) => this.row(t, issue, taken.has(issue.key), queued.has(issue.key))))
      .children(shown.length ? [] : [emptyNote(none)])
      .children(asked ? [] : [h_flex().px(8).pt(4).child(textButton(t, "issues-search", `Search all of ${this.source.tracker.name}`, (_e, cx) => this.search(cx)))]);
  }

  row(t, issue, taken, queued) {
    const facts = [...(queued ? ["Queued"] : taken ? ["Has an agent"] : this.worktreeOf(issue) ? ["Has a worktree"] : []), ...issue.labels, ...issue.people.map((p) => `@${p}`)].join("  ");
    // The box stays outside what opens the issue, so ticking doesn't.
    const opens = h_flex().id(`issue-${issue.id}`).flex_1().min_w(0).pr(12).py(6).gap(8).items_start().cursor_pointer()
      .on_click((_e, cx) => this.open(cx, { view: "issue", id: issue.id }))
      .child(div().flex_none().pt(1).text_size(11).font_family(MONO).text_color(t.accent).child(issue.key))
      .child(
        v_flex().flex_1().min_w(0).gap(2)
          .child(div().max_h(TWO_LINES).overflow_hidden().whitespace_normal().text_size(12).text_color(t.foreground).child(issue.title))
          .children(facts ? [div().truncate().text_size(11).text_color(t.dim).child(facts)] : []),
      )
      .child(div().flex_none().pt(1).text_size(11).text_color(t.dim).child(elapsed(Date.parse(issue.updated), Date.now())));
    return h_flex().id(`issue-row-${issue.id}`).flex_none().items_start().hover((el) => el.bg(t.hover))
      .child(this.several.box(t, issue, taken || queued, queued))
      .child(opens);
  }

  detail(t) {
    const { issue } = this;
    if (!issue) return this.readError ? div() : emptyNote("Reading the issue…");
    const { several, source } = this;
    const { open } = issue;
    const agent = selectedAgent();
    const worktree = this.worktreeOf(issue);
    const space = worktree && spaceAt(worktree.path, this.repo.on);
    const prose = (id, author, text) => v_flex().gap(4)
      .child(div().text_size(11).text_color(t.dim).child(author))
      .child(div().text_size(12).text_color(t.muted).child(TextView.markdown(id, text || "No description.").raw_html(false).selectable(true)));
    return v_flex().id("issue-detail").flex_1().min_h(0).overflow_y_scrollbar().px(12).pb(12).gap(12)
      .child(
        v_flex().gap(4)
          .child(div().text_size(14).font_semibold().text_color(t.foreground).child(issue.title))
          .child(div().text_size(11).text_color(open ? t.done : t.dim)
            .child([issue.key, open ? "Open" : "Closed", ...issue.labels].join("  "))),
      )
      .child(
        h_flex().flex_wrap().gap(6)
          .child(space
            ? textButton(t, "issue-go", "Go to its worktree", () => goToSpace(space), { primary: true })
            : textButton(t, "issue-start", "Start an agent", (_e, cx) =>
              this.act(cx, "Starting", (repo) => startAgent(source, repo, issue)), { primary: true, disabled: Boolean(this.busy || several.progress) }))
          .children(agent ? [textButton(t, "issue-send", "Send to selected agent", (_e, cx) =>
            this.act(cx, "Sending", (repo) => sendToAgent(agent, source, repo, issue)), { disabled: Boolean(this.busy) })] : [])
          .child(textButton(t, "issue-web", `Open in ${source.tracker.name}`, (_e, cx) => cx.open_url(issue.url)))
          .child(textButton(t, "issue-state", open ? "Close issue" : "Reopen issue", (_e, cx) =>
            this.change(cx, open ? "Closing" : "Reopening", (client) => client.setOpen(issue.id, !open)), { disabled: Boolean(this.busy) }))
          .children(worktree ? [textButton(t, "issue-worktree-remove", "Remove worktree…", () => removeWorktree(worktree.path, this.repo.on))] : []),
      )
      .children(space ? [] : carryNote(t, this.repo))
      .child(prose("issue-body", issue.author, issue.body))
      .children(issue.comments.map((c, i) => prose(`issue-comment-${i}`, c.author, c.body)))
      .child(field(t, "issue-reply", Textarea.new(this.reply), 72))
      .child(h_flex().justify_end().child(textButton(t, "issue-comment", "Comment", (_e, cx) => {
        const text = this.reply.value().trim();
        const sent = this.unsentComment.sending();
        this.change(cx, "Commenting", async (client) => {
          await client.comment(issue.id, text);
          sent();
        });
      }, { disabled: Boolean(this.busy) || !this.reply.value().trim() })));
  }

  form(t) {
    return v_flex().px(12).gap(8)
      .child(field(t, "issue-title", Input.new(this.title)))
      .child(div().text_size(11).text_color(t.dim).child(`The description takes ${this.source.tracker.markup}.`))
      .child(field(t, "issue-text", Textarea.new(this.body), 180))
      .child(h_flex().justify_end().child(textButton(t, "issue-create", "Create issue", (_e, cx) => {
        const title = this.title.value().trim();
        const body = this.body.value();
        const sent = this.unsentIssue.sending();
        const { at } = this;
        this.change(cx, "Creating", async (client) => {
          await client.create(title, body);
          sent();
        }, () => {
          if (at === this.at) this.go({ view: "list" });
        });
      }, { primary: true, disabled: Boolean(this.busy) || !this.title.value().trim() })));
  }
}
