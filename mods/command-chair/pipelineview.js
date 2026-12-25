// What the pipeline shows: the line about a run with what can be done to it,
// its settings beside the checks', and the note where agents are started.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { settingsFor } from "./checks.js";
import { isDemo } from "./demoswitch.js";
import { art, checkbox, choiceRow, dot, iconButton, textButton } from "./kit.js";
import { menu } from "./launcher.js";
import { asRounds, planText, refusal, runLabel, runNote } from "./pipelinemodel.js";
import { SETTINGS, carries, clearRun, pause, pipelineSettings, resume, runFor, runOfAgent, stopRun } from "./pipelineruns.js";
import { saveSetting } from "./reposettings.js";
import { suggest } from "./reviewmodel.js";

const color = (t, run) => (run.state === "ready" ? t.done : run.state === "stopped" ? t.blocked
  : run.state === "paused" ? t.dim : run.why ? t.blocked : t.accent);

/** Pause or Resume and Stop, or Clear once it's over. Pressing one does nothing else. */
function buttons(t, prefix, suffix, run, [height, pad] = [22, 6]) {
  const button = (what, label, go) => textButton(t, `${prefix}-${what}${suffix}`, label, (_e, cx) => {
    cx.stop_propagation?.();
    go(run);
    cx.notify();
  }, { quiet: true }).h(height).px(pad).text_size(11);
  if (run.state === "stopped" || run.state === "ready") return [button("clear", "Clear", clearRun)];
  return [run.state === "paused" ? button("resume", "Resume", resume) : button("pause", "Pause", pause), button("stop", "Stop", stopRun)];
}

function lines(t, run) {
  const note = runNote(run);
  return [
    div().truncate().text_size(11).text_color(color(t, run)).tooltip(runLabel(run)).child(runLabel(run)),
    ...(note ? [div().whitespace_normal().max_h(48).overflow_hidden().text_size(11).text_color(t.muted).tooltip(note).child(note)] : []),
  ];
}

/** Under the branch in Git, laid out as the checks' line is. */
export function pipelineRows(t, repo) {
  const run = runFor({ root: repo.root });
  if (!run) return [];
  const tone = color(t, run);
  const note = runNote(run);
  return [v_flex().id("git-pipeline").flex_none().pb(6)
    .child(h_flex().pl(16).pr(8).items_center().gap(2)
      .child(dot(tone, 6))
      .child(div().flex_1().min_w(0).truncate().pl(6).text_size(12).text_color(tone).tooltip(runLabel(run)).child(runLabel(run)))
      .children(buttons(t, "pipeline", "", run, [24, 7])))
    .children(note ? [div().pl(30).pr(8).whitespace_normal().max_h(48).overflow_hidden().text_size(11).text_color(t.muted).tooltip(note).child(note)] : [])];
}

/** On a board card. */
export function cardRun(t, card) {
  const run = runFor({ root: card.tree?.path, key: card.key });
  if (!run) return [];
  return [v_flex().id(`board-pipeline-${card.id}`)
    .children(lines(t, run))
    .child(h_flex().gap(2).children(buttons(t, "board-pipeline", `-${card.id}`, run)))];
}

/** Under an agent's name in the list. */
export function agentRun(t, b) {
  const run = runOfAgent(b.id);
  if (!run) return [];
  return [div().truncate().text_size(11).text_color(color(t, run)).tooltip(runNote(run) || runLabel(run)).child(runLabel(run))];
}

/** Said where an agent can be started on an issue, when it will be carried on. */
export function carryNote(t, repo) {
  if (!carries(repo)) return [];
  return [div().id("pipeline-note").whitespace_normal().text_size(11).text_color(t.muted)
    .child(`A new issue branch carries on by itself: ${planText(pipelineSettings(repo))}.`)];
}

export class PipelineSetup {
  show(repo) {
    this.repo = repo;
    this.value = pipelineSettings(repo);
    this.choices = null;
    this.asked = false;
    this.said = null;
  }

  /** Finds who could review. */
  tick(cx) {
    if (this.asked || !this.repo || this.repo.on) return;
    this.asked = true;
    const { repo } = this;
    cx.spawn(async (cx) => {
      const found = await menu({ tries: [repo.root], on: null }).catch(() => ({ list: [] }));
      if (repo !== this.repo) return;
      this.choices = suggest(found.list, null).list;
      cx.notify();
    });
  }

  change(cx, fields) {
    this.value = { ...this.value, ...fields };
    this.said = null;
    cx.notify();
  }

  save(cx) {
    const why = refusal(this.value, settingsFor(this.repo).command);
    if (!why) saveSetting(SETTINGS, this.repo, this.value);
    this.said = why ?? "Saved.";
    cx.notify();
  }

  render(t) {
    const box = v_flex().px(12).pb(12).gap(8)
      .child(div().text_size(14).font_semibold().text_color(t.foreground).child("Carry issues through"));
    const note = (text) => div().whitespace_normal().text_size(12).text_color(t.dim).child(text);
    if (this.repo.on) return box.child(note("Open a checkout on this computer to carry issues through."));
    const v = this.value;
    const tick = (id, label, on, fields) => checkbox(t, id, label, on, (_e, cx) => this.change(cx, fields));
    box.child(note(isDemo() ? "Simulated. Nothing is started." : "An agent you start on an issue is taken through these steps to ready. It never pushes, merges or answers for you."))
      .child(tick("pipeline-on", "Carry issues through by themselves", v.on, { on: !v.on }));
    if (v.on) {
      box.child(tick("pipeline-checks", "Run the checks", v.checks, { checks: !v.checks }))
        .child(tick("pipeline-review", "Have another agent review the branch", v.review, { review: !v.review }));
      if (v.review) box.child(this.reviewers(t, note));
      box.child(this.rounds(t))
        .child(note("What goes back from a review"))
        .child(tick("pipeline-fix-blockers", "Blockers", v.fix === "blockers", { fix: "blockers" }))
        .child(tick("pipeline-fix-should-fix", "Blockers and should-fix", v.fix === "should-fix", { fix: "should-fix" }));
    }
    return box.child(h_flex().justify_end().items_center().gap(8)
      .children(this.said ? [note(this.said)] : [])
      .child(textButton(t, "pipeline-save", "Save", (_e, cx) => this.save(cx))));
  }

  reviewers(t, note) {
    if (!this.choices) return note("Looking for who can review…");
    if (!this.choices.length) return note("No agents or templates found.");
    return v_flex().id("pipeline-reviewers").max_h(160).overflow_y_scrollbar().pl(14)
      .children(this.choices.map((c) => choiceRow(t, `pipeline-reviewer-${c.id}`, c.name, c.error ?? c.description,
        this.value.reviewer?.id === c.id, (_e, cx) => this.change(cx, { reviewer: { id: c.id, name: c.name } }), { disabled: Boolean(c.error) })));
  }

  rounds(t) {
    const step = (id, icon, hint, by) => iconButton(id, art(icon), hint, false, (_e, cx) => this.change(cx, { rounds: asRounds(this.value.rounds + by) }));
    return h_flex().gap(6).items_center()
      .child(div().flex_1().text_size(12).text_color(t.muted).child("Rounds back to the agent, at most"))
      .child(step("pipeline-rounds-less", "minus", "Fewer", -1))
      .child(div().w(20).text_center().text_size(13).text_color(t.foreground).child(String(this.value.rounds)))
      .child(step("pipeline-rounds-more", "plus", "More", 1));
  }
}
