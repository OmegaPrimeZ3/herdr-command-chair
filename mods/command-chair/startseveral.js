// Ticking issues of one repository in the list, and starting an agent on each.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agentLimit } from "./agentlimit.js";
import { openIssue, refuseInDemo, startAgent } from "./handoff.js";
import { checkbox, textButton } from "./kit.js";
import { carryNote } from "./pipelineview.js";
import { once, planFor, planText, progressText, resultText, startEach } from "./startplan.js";
import { atWork, enqueue, queueFor, reserve } from "./queue.js";
import { freshBase, issueWorktrees } from "./worktrees.js";

export class StartSeveral {
  /** `onDone(cx)` runs once all have been tried. */
  constructor(repo, onDone) {
    this.repo = repo;
    this.onDone = onDone;
    this.progress = null; // What it says while it's starting them.
    this.clear();
  }

  clear() {
    this.ticked = new Map(); // By id: the issue, which a search or a filter can take off the list.
    this.results = [];
    this.problem = null;
  }

  /** The person went to another repository. What's being started goes on, and is still here when they're back. */
  leave() {
    if (!this.progress) this.clear();
  }

  standing(worktrees) {
    const work = atWork(this.repo, worktrees);
    const queued = new Set(queueFor(this.repo).items.map(item => item.key));
    return { ...work, queued };
  }

  start(cx, source, { now: issues, later }) {
    if (this.progress) return;
    this.problem = null;
    const release = issues.length ? reserve(this.repo, this) : null;
    try {
      if (issues.length && !release) throw new Error("An agent is starting. Try again in a moment.");
      if (later.length) enqueue(this.repo, source, later);
      for (const issue of later) this.ticked.delete(issue.id);
    } catch (e) {
      this.problem = e.message;
    }
    if (this.problem || !issues.length) {
      release?.();
      cx.notify();
      return;
    }
    const base = once(() => freshBase(this.repo));
    const background = issues.length + later.length > 1;
    const onStep = (cx) => (at, results) => {
      this.progress = progressText(at, issues.length, issues[at - 1]);
      this.results = results;
      cx.notify();
    };
    this.progress = "Starting";
    cx.spawn(async (cx) => {
      try {
        this.results = await startEach(issues, (issue) => this.startOne(source, issue, { background, base }, release.active), onStep(cx));
      } finally {
        release();
        this.progress = null;
      }
      for (const { issue, error } of this.results) if (error === null) this.ticked.delete(issue.id);
      this.onDone(cx);
      cx.notify();
    });
  }

  /** Looks again first: the ones before it can have taken minutes. */
  async startOne(source, { id, key }, options, active) {
    const check = () => {
      if (!active()) throw new Error("Issues was closed.");
      refuseInDemo();
    };
    check();
    const beforeStart = trees => {
      check();
      const { taken, running, queued } = this.standing(trees);
      if (queued.has(key)) throw new Error("It is already queued.");
      if (taken.has(key)) throw new Error("It already has an agent.");
      if (running >= agentLimit()) throw new Error("There's no room for another agent now.");
    };
    beforeStart(await issueWorktrees(this.repo));
    const issue = await openIssue(source, id); // The list has only a summary.
    check();
    await startAgent(source, this.repo, issue, { ...options, beforeStart });
  }

  /** The box on an issue's row. */
  box(t, issue, taken, queued) {
    const on = !taken && this.ticked.has(issue.id);
    const box = checkbox(t, `issue-tick-${issue.id}`, "", on, (_e, cx) => {
      if (!this.ticked.delete(issue.id)) this.ticked.set(issue.id, issue);
      cx.notify();
    }, { disabled: taken });
    return box.pl(12).py(8).tooltip(queued ? "Queued on the board" : taken ? "It already has an agent" : "Tick to start an agent on it").opacity(taken ? 0.4 : 1);
  }

  /** What to do with the ticked ones, or how that's going. Nothing while none are. */
  bar(t, source, { taken, running, queued }, busy) {
    const issues = [...this.ticked.values()].filter((i) => !taken.has(i.key) && !queued.has(i.key));
    if (!issues.length && !this.progress && !this.results.length) return [];
    const plan = planFor(issues, agentLimit(), running);
    const said = (text, color) => div().whitespace_normal().text_size(11).text_color(color).child(text);
    const start = textButton(t, "issues-start", plan.label, (_e, cx) => this.start(cx, source, plan), { primary: true, disabled: busy || !issues.length });
    const clear = textButton(t, "issues-clear", "Clear", (_e, cx) => {
      this.clear();
      cx.notify();
    }, { quiet: true });
    return [v_flex().flex_none().mx(8).mb(8).p(8).gap(6).rounded(6).bg(t.raised)
      .children(this.problem ? [said(this.problem, t.blocked)] : [])
      .children(this.results.length ? [v_flex().id("issues-results").max_h(140).overflow_y_scrollbar().gap(4)
        .children(this.results.map((r) => said(resultText(r), r.error === null ? t.done : t.blocked)))] : [])
      .children(this.progress ? [said(`${this.progress}…`, t.working)] : [
        ...(issues.length ? [said(planText(plan), t.muted), ...carryNote(t, this.repo)] : []),
        h_flex().gap(6).children(issues.length ? [start] : []).child(clear),
      ])];
  }
}
