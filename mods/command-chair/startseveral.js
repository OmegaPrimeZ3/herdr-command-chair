// Ticking issues of one repository in the list, and starting an agent on each.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agentLimit } from "./agentlimit.js";
import { issueAgents, startAgent } from "./handoff.js";
import { checkbox, textButton } from "./kit.js";
import { once, planFor, planText, progressText, resultText, standing, startEach } from "./startplan.js";
import { clientFor } from "./trackers/index.js";
import { freshBase, issueWorktrees } from "./worktrees.js";

export class StartSeveral {
  /** `onDone(cx)` runs once all have been tried. */
  constructor(repo, onDone) {
    this.repo = repo;
    this.onDone = onDone;
    this.started = new Map(); // By issue key: when an agent was last started on it.
    this.progress = null; // What it says while it's starting them.
    this.clear();
  }

  clear() {
    this.ticked = new Map(); // By id: the issue, which a search or a filter can take off the list.
    this.results = [];
  }

  /** The person went to another repository. What's being started goes on, and is still here when they're back. */
  leave() {
    if (!this.progress) this.clear();
  }

  note(issue) {
    this.started.set(issue.key, Date.now());
  }

  /** See standing(). `worktrees` are the repository's, from issueWorktrees(). */
  standing(worktrees) {
    return standing(issueAgents(this.repo, worktrees), this.started, Date.now());
  }

  start(cx, source, issues) {
    if (this.progress) return;
    const base = once(() => freshBase(this.repo));
    const background = issues.length > 1;
    const onStep = (cx) => (at, results) => {
      this.progress = progressText(at, issues.length, issues[at - 1]);
      this.results = results;
      cx.notify();
    };
    this.progress = "Starting";
    cx.spawn(async (cx) => {
      this.results = await startEach(issues, (issue) => this.startOne(source, issue, { background, base }), onStep(cx));
      for (const { issue, error } of this.results) if (error === null) this.ticked.delete(issue.id);
      this.progress = null;
      this.onDone(cx);
      cx.notify();
    });
  }

  /** Looks again first: the ones before it can have taken minutes. */
  async startOne(source, { id, key }, options) {
    const { taken, running } = this.standing(await issueWorktrees(this.repo));
    if (taken.has(key)) throw new Error("It already has an agent.");
    if (running >= agentLimit()) throw new Error("There's no room for another agent now.");
    const issue = await (await clientFor(source)).read(id); // The list has only a summary.
    if (!issue.open) throw new Error("It has been closed.");
    await startAgent(source, this.repo, issue, options);
    this.note(issue);
  }

  /** The box on an issue's row. */
  box(t, issue, taken) {
    const on = !taken && this.ticked.has(issue.id);
    const box = checkbox(t, `issue-tick-${issue.id}`, "", on, (_e, cx) => {
      if (!this.ticked.delete(issue.id)) this.ticked.set(issue.id, issue);
      cx.notify();
    }, { disabled: taken });
    return box.pl(12).py(8).tooltip(taken ? "It already has an agent" : "Tick to start an agent on it").opacity(taken ? 0.4 : 1);
  }

  /** What to do with the ticked ones, or how that's going. Nothing while none are. */
  bar(t, source, { taken, running }, busy) {
    const issues = [...this.ticked.values()].filter((i) => !taken.has(i.key));
    if (!issues.length && !this.progress && !this.results.length) return [];
    const plan = planFor(issues, agentLimit(), running);
    const said = (text, color) => div().whitespace_normal().text_size(11).text_color(color).child(text);
    const start = textButton(t, "issues-start", plan.label, (_e, cx) => this.start(cx, source, plan.now), { primary: true, disabled: busy || !plan.now.length });
    const clear = textButton(t, "issues-clear", "Clear", (_e, cx) => {
      this.clear();
      cx.notify();
    }, { quiet: true });
    return [v_flex().flex_none().mx(8).mb(8).p(8).gap(6).rounded(6).bg(t.raised)
      .children(this.results.length ? [v_flex().id("issues-results").max_h(140).overflow_y_scrollbar().gap(4)
        .children(this.results.map((r) => said(resultText(r), r.error === null ? t.done : t.blocked)))] : [])
      .children(this.progress ? [said(`${this.progress}…`, t.working)] : [
        ...(issues.length ? [said(planText(plan), t.muted)] : []),
        h_flex().gap(6).children(issues.length ? [start] : []).child(clear),
      ])];
  }
}
