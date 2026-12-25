// The Git panel's Changes tab: files to stage, and committing or finishing a merge.

import { div } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { openOverlay } from "herdr";
import { Drafts } from "./drafts.js";
import { conflictTask } from "./handofftext.js";
import { art, counted, emptyNote, field, fileLabel, heading, iconButton, textButton } from "./kit.js";
import { abortMerge, finishMerge } from "./merge.js";
import { readSides } from "./operation.js";
import { checkoutKey, commit, push } from "./repo.js";
import { stage, stageShown, unstage } from "./staging.js";

const MAX_ROWS = 200;
export const conflictsIn = (status) => status.unstaged.filter((f) => f.mark === "U");

export class ChangesTab {
  /** `panel` is the Git panel it's drawn in: it holds what was read and runs the actions. */
  constructor(panel) {
    this.panel = panel;
    this.abandoning = false; // Whether Abort was pressed once.
    this.message = InputState.new({ placeholder: "Commit message" });
    this.message.on("change", (_e, cx) => cx.notify());
    this.message.on("submit", (_e, cx) => this.commit(cx));
    this.drafts = new Drafts(this.message);
  }

  /** Each checkout keeps its own unsent message. */
  show(repo) {
    this.drafts.show(repo && checkoutKey(repo));
  }

  /** What's typed in the message box. */
  typed() {
    return this.message.value().trim();
  }

  render(t, s) {
    const changed = s.staged.length + s.unstaged.length > 0;
    const { merging, operation } = this.panel;
    const box = merging ? [this.mergeBox(t, s)] : operation ? [this.operationBox(t, s, operation)] : changed ? [this.commitBox(t, s)] : [];
    return [...box, this.list(t, s)];
  }

  /** Pushing after it is part of the same action, so it goes on if the person leaves in between. */
  commit(cx, { thenPush = false } = {}) {
    const { panel } = this;
    const text = this.message.value().trim();
    if (!text || !panel.status?.staged.length || panel.merging || panel.operation) return;
    const { branch } = panel.status;
    const sent = this.drafts.sending();
    panel.act(cx, thenPush ? "Committing and pushing" : "Committing", async (repo) => {
      await commit(repo, branch, text);
      sent();
      if (thenPush) await push(repo, branch).catch((e) => { throw new Error(`Committed, but not pushed: ${e.message}`); });
    });
  }

  list(t, s) {
    const { panel } = this;
    const conflicts = conflictsIn(s);
    const task = async (repo) => conflictTask(await readSides(repo), conflicts.map((f) => f.path));
    return v_flex().id("git-changes").flex_1().min_h(0).overflow_y_scrollbar().pb(8)
      .children(this.files(t, "Staged", s.staged, true))
      .children(conflicts.length ? [heading(t, counted(t, "Conflicts", conflicts.length), panel.askButton(t, "git-ask-conflicts", s, "Conflicts", task)), ...this.rows(t, conflicts, false, stage, "Mark as resolved")] : [])
      .children(this.files(t, "Not staged", s.unstaged.filter((f) => !conflicts.includes(f)), false))
      .children(s.staged.length || s.unstaged.length ? [] : [emptyNote("Nothing to commit.")]);
  }

  commitBox(t, s) {
    const { panel } = this;
    const disabled = Boolean(panel.busy) || !this.message.value().trim();
    return v_flex().flex_none().px(8).pb(8).gap(6)
      .child(h_flex().child(field(t, "git-message", Input.new(this.message))))
      .children(s.staged.length ? [h_flex().gap(6).justify_end()
        .children(s.branch ? [textButton(t, "git-commit-push", "Commit and push", (_e, cx) => this.commit(cx, { thenPush: true }), { disabled })] : [])
        .child(textButton(t, "git-commit", s.staged.length === 1 ? "Commit 1 file" : `Commit ${s.staged.length} files`, (_e, cx) => this.commit(cx), { primary: true, disabled }))] : []);
  }

  openConflict(path) {
    openOverlay({
      mod: "command-chair", kind: "dialog", width: 0.8, height: 0.8,
      props: { role: "conflict", repo: this.panel.repo, path },
    });
  }

  /** In place of the commit box: going on with one of these commits by itself, and can stop again. */
  operationBox(t, s, { kind, doing }) {
    const left = conflictsIn(s).length ? "Fix the files under Conflicts, then run" : "Run";
    return v_flex().flex_none().mx(8).mb(8).p(8).gap(6).rounded(6).bg(t.raised).text_size(12)
      .child(div().whitespace_normal().font_semibold().text_color(t.foreground).child(doing))
      .child(div().whitespace_normal().text_color(t.muted).child(`${left} git ${kind} --continue in a terminal. To go back, run git ${kind} --abort.`));
  }

  /** In place of the commit box while a merge waits on conflicts. */
  mergeBox(t, s) {
    const { panel } = this;
    const left = conflictsIn(s).length;
    const text = left ? "Click each file under Conflicts to fix it, or have an agent do it. Press + on one fixed elsewhere." : "No conflicts left.";
    return v_flex().flex_none().mx(8).mb(8).p(8).gap(6).rounded(6).bg(t.raised).text_size(12)
      .child(div().truncate().font_semibold().text_color(t.foreground).child(panel.merging.message.split("\n")[0]))
      .child(div().text_color(t.muted).child(text))
      .child(h_flex().gap(6).justify_end()
        .child(textButton(t, "git-merge-abort", this.abandoning ? "Lose the fixes and abort?" : "Abort", (_e, cx) => {
          if (this.abandoning) panel.act(cx, "Aborting", abortMerge, () => panel.close());
          this.abandoning = !this.abandoning;
          cx.notify();
        }, { disabled: Boolean(panel.busy) }))
        .child(textButton(t, "git-merge-finish", "Finish merge", (_e, cx) => {
          const { merging } = panel;
          panel.act(cx, "Merging", (repo) => finishMerge(repo, merging), () => panel.close());
        }, { primary: true, disabled: Boolean(panel.busy) || left > 0 })));
  }

  files(t, title, files, staged) {
    if (!files.length) return [];
    const { panel } = this;
    const verb = staged ? "Unstage" : "Stage";
    // Only those listed here: "." would settle conflicts that have no markers, such as in a picture.
    const moveAll = (repo) => (staged ? unstage : stageShown)(repo, files.map((f) => f.path));
    const all = staged && panel.held.length ? [] : [textButton(t, `git-all-${staged}`, `${verb} all`, (_e, cx) => panel.act(cx, verb, moveAll), { quiet: true, disabled: Boolean(panel.busy) })];
    return [heading(t, counted(t, title, files.length), ...all), ...this.rows(t, files, staged, staged ? unstage : stageShown, verb)];
  }

  rows(t, files, staged, move, verb) {
    return [
      ...files.slice(0, MAX_ROWS).map((file) => this.file(t, file, staged, move, verb)),
      ...(files.length > MAX_ROWS ? [emptyNote(`${files.length - MAX_ROWS} more not shown.`)] : []),
    ];
  }

  file(t, file, staged, move, verb) {
    const { panel } = this;
    const held = staged && panel.held.includes(file.path);
    return h_flex().id(`git-${staged}-${file.path}`).flex_none().h(26).pl(12).pr(6).gap(8).items_center().cursor_pointer()
      .hover((el) => el.bg(t.hover)).on_click(() => (file.mark === "U" ? this.openConflict(file.path) : panel.diff(file.path, { file, staged, held })))
      .children(fileLabel(t, file, 170))
      .children(held ? [] : [iconButton(`git-move-${staged}-${file.path}`, art(staged ? "minus" : "plus"), verb, false, (_e, cx) => {
        cx.stop_propagation();
        panel.act(cx, verb, (repo) => move(repo, [file.path]));
      }, 12)]);
  }
}
