// The Issues panel: list, read, write, and hand an issue to an agent.

import { div } from "gpui-kit";
import { Input, InputState, TextView, Textarea, TextareaState, h_flex, v_flex } from "gpui-base";
import { agents, focused, hc, knownAgents, run, theme } from "herdr";
import { elapsed } from "./fleet.js";
import { issueTask } from "./gitmodel.js";
import * as tracker from "./github.js";
import { MONO, art, emptyNote, field, iconButton, notice, textButton } from "./kit.js";
import { RepoPanel } from "./panel.js";

const READ_MS = 60000;

export class IssuesPanel extends RepoPanel {
  init(cx) {
    this.mine = false;
    this.title = InputState.new({ placeholder: "Title" });
    this.title.on("change", (_e, cx) => cx.notify());
    this.body = TextareaState.new({ placeholder: "Describe it (Markdown)", rows: 8 });
    this.reply = TextareaState.new({ placeholder: "Write a comment", rows: 3 });
    this.reply.on("change", (_e, cx) => cx.notify());
    super.init(cx);
  }

  show(repo) {
    super.show(repo);
    this.issues = null;
    this.go({ view: "list" });
    this.title.set_value("");
    this.body.set_value("");
  }

  /** view: "list", "issue" (with its number) or "new". */
  go(at) {
    this.at = at;
    this.issue = null;
    this.error = null;
    this.restart();
    this.reply.set_value("");
  }

  open(cx, at) {
    this.go(at);
    this.tick(cx);
    cx.notify();
  }

  tick(cx) {
    const { slug } = this.repo;
    const { at, mine } = this;
    if (!slug || at.view === "new") return;
    this.refresh(cx, READ_MS, async () => (at.view === "issue"
      ? { issue: await tracker.readIssue(slug, at.number) }
      : { issues: await tracker.listIssues(slug, mine) }));
  }

  render() {
    const t = theme();
    if (!this.repo.slug) return emptyNote("Issues come from GitHub, and this repository's origin isn't there.");
    const problem = this.error ?? this.readError;
    const views = { list: () => this.list(t), issue: () => this.detail(t), new: () => this.form(t) };
    return v_flex().flex_1().min_h(0)
      .child(this.toolbar(t))
      .children(problem ? [notice(t, problem, "blocked")] : [])
      .child(views[this.at.view]());
  }

  toolbar(t) {
    const bar = h_flex().flex_none().px(8).py(8).gap(6).items_center();
    const status = this.busy ? [div().text_size(11).text_color(t.working).child(`${this.busy}…`)] : [];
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
      .child(textButton(t, "issues-new", "New issue", (_e, cx) => this.open(cx, { view: "new" }), { primary: true }));
  }

  list(t) {
    if (!this.issues) return this.readError ? div() : emptyNote("Reading issues…");
    if (!this.issues.length) return emptyNote(this.mine ? "No open issues assigned to you." : "No open issues.");
    return v_flex().id("issues-list").flex_1().min_h(0).overflow_y_scrollbar().pb(8)
      .children(this.issues.map((issue) =>
        h_flex().id(`issue-${issue.number}`).flex_none().px(12).py(6).gap(8).items_start().cursor_pointer()
          .hover((el) => el.bg(t.hover)).on_click((_e, cx) => this.open(cx, { view: "issue", number: issue.number }))
          .child(div().flex_none().pt(1).text_size(11).font_family(MONO).text_color(t.accent).child(`#${issue.number}`))
          .child(
            v_flex().flex_1().min_w(0).gap(2)
              .child(div().truncate().text_size(12).text_color(t.foreground).child(issue.title))
              .child(div().truncate().text_size(11).text_color(t.dim)
                .child([...issue.labels.map((l) => l.name), ...issue.assignees.map((a) => `@${a.login}`)].join("  ") || "No labels")),
          )
          .child(div().flex_none().pt(1).text_size(11).text_color(t.dim).child(elapsed(Date.parse(issue.updatedAt), Date.now())))));
  }

  detail(t) {
    const { issue } = this;
    if (!issue) return this.readError ? div() : emptyNote("Reading the issue…");
    const { slug } = this.repo;
    const open = issue.state === "OPEN";
    const prose = (id, author, text) => v_flex().gap(4)
      .child(div().text_size(11).text_color(t.dim).child(author?.login ?? "ghost"))
      .child(div().text_size(12).text_color(t.muted).child(TextView.markdown(id, text || "No description.").raw_html(false).selectable(true)));
    return v_flex().id("issue-detail").flex_1().min_h(0).overflow_y_scrollbar().px(12).pb(12).gap(12)
      .child(
        v_flex().gap(4)
          .child(div().text_size(14).font_semibold().text_color(t.foreground).child(issue.title))
          .child(div().text_size(11).text_color(open ? t.done : t.dim)
            .child([`#${issue.number}`, open ? "Open" : "Closed", ...issue.labels.map((l) => l.name)].join("  "))),
      )
      .child(
        h_flex().flex_wrap().gap(6)
          .child(textButton(t, "issue-start", "Start an agent", (_e, cx) => this.startAgent(cx, issue), { primary: true }))
          .children(this.selectedAgent() ? [textButton(t, "issue-send", "Send to selected agent", (_e, cx) => this.sendToAgent(cx, issue))] : [])
          .child(textButton(t, "issue-web", "Open on GitHub", (_e, cx) => cx.open_url(issue.url)))
          .child(textButton(t, "issue-state", open ? "Close issue" : "Reopen issue", (_e, cx) =>
            this.act(cx, open ? "Closing" : "Reopening", () => tracker.setIssueOpen(slug, issue.number, !open)))),
      )
      .child(prose("issue-body", issue.author, issue.body))
      .children(issue.comments.map((c, i) => prose(`issue-comment-${i}`, c.author, c.body)))
      .child(field(t, "issue-reply", Textarea.new(this.reply), 72))
      .child(h_flex().justify_end().child(textButton(t, "issue-comment", "Comment", (_e, cx) => {
        const text = this.reply.value().trim();
        this.act(cx, "Commenting", () => tracker.commentOn(slug, issue.number, text), () => this.reply.set_value(""));
      }, { disabled: !this.reply.value().trim() })));
  }

  form(t) {
    return v_flex().px(12).gap(8)
      .child(field(t, "issue-title", Input.new(this.title)))
      .child(field(t, "issue-text", Textarea.new(this.body), 180))
      .child(h_flex().justify_end().child(textButton(t, "issue-create", "Create issue", (_e, cx) => {
        const title = this.title.value().trim();
        this.act(cx, "Creating", (repo) => tracker.createIssue(repo.slug, title, this.body.value()), () => {
          this.title.set_value("");
          this.body.set_value("");
          this.go({ view: "list" });
        });
      }, { primary: true, disabled: !this.title.value().trim() })));
  }

  // ---- agents

  selectedAgent() {
    const at = focused()?.terminal;
    return agents().find((a) => a.address === at) ?? null;
  }

  /** A new tab with the agent picked most often, in this repository. */
  startAgent(cx, issue) {
    this.act(cx, "Starting", async (repo) => {
      const agent = (await knownAgents({ on: repo.on })).find((a) => a.installed);
      if (!agent) throw new Error("No coding agent is installed.");
      run("tab.new", { name: `#${issue.number} ${issue.title}`.slice(0, 40), folder: repo.root, argv: agent.run, task: issueTask(repo.slug, issue.number) });
    });
  }

  sendToAgent(cx, issue) {
    const agent = this.selectedAgent();
    if (!agent) return;
    this.act(cx, "Sending", async (repo) => {
      const r = await hc(["send", agent.address, issueTask(repo.slug, issue.number)]);
      if (r.code !== 0) throw new Error(r.stderr.trim());
    });
  }
}
