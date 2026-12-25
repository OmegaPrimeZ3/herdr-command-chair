// The Git panel's Changes tab: files to stage, and committing or finishing a merge.

import { div } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { conflictTask } from "./handofftext.js";
import { MONO, art, counted, emptyNote, field, heading, iconButton, textButton } from "./kit.js";
import { abortMerge, finishMerge } from "./merge.js";
import * as git from "./repo.js";

const MAX_ROWS = 200;
const MARK_COLOR = { A: "done", D: "blocked", U: "blocked" };
export const conflictsIn = (status) => status.unstaged.filter((f) => f.mark === "U");

export class ChangesTab {
  /** `panel` is the Git panel it's drawn in: it holds what was read and runs the actions. */
  constructor(panel) {
    this.panel = panel;
    this.abandoning = false; // Whether Abort was pressed once.
    this.drafts = new Map();
    this.message = InputState.new({ placeholder: "Commit message" });
    this.message.on("change", (_e, cx) => cx.notify());
    this.message.on("submit", (_e, cx) => this.commit(cx));
  }

  /** Each checkout keeps its own unsent message. */
  show(before, repo) {
    if (before) this.drafts.set(before.root, this.message.value());
    this.message.set_value(this.drafts.get(repo?.root) ?? "");
  }

  /** What's typed in the message box. */
  typed() {
    return this.message.value().trim();
  }

  render(t, s) {
    const changed = s.staged.length + s.unstaged.length > 0;
    const box = this.panel.merging ? [this.mergeBox(t, s)] : changed ? [this.commitBox(t, s)] : [];
    return [...box, this.list(t, s)];
  }

  commit(cx, after) {
    const { panel } = this;
    const text = this.message.value().trim();
    if (!text || !panel.status?.staged.length || panel.merging) return;
    panel.act(cx, "Committing", (repo) => git.commit(repo, text), (cx) => {
      this.message.set_value("");
      after?.(cx);
    });
  }

  list(t, s) {
    const { panel } = this;
    const conflicts = conflictsIn(s);
    const resolve = (repo, paths) => git.stage(repo, paths, paths);
    const stageAll = (repo) => git.stage(repo, ["."], conflicts.map((f) => f.path));
    return v_flex().id("git-changes").flex_1().min_h(0).overflow_y_scrollbar().pb(8)
      .children(this.files(t, "Staged", s.staged, true))
      .children(conflicts.length ? [heading(t, counted(t, "Conflicts", conflicts.length), panel.askButton(t, "git-ask-conflicts", s, "Conflicts", () => conflictTask(panel.merging?.message.split("\n")[0] ?? null, conflicts.map((f) => f.path)))), ...this.rows(t, conflicts, false, resolve, "Mark as resolved")] : [])
      .children(this.files(t, "Not staged", s.unstaged.filter((f) => !conflicts.includes(f)), false, stageAll))
      .children(s.staged.length || s.unstaged.length ? [] : [emptyNote("Nothing to commit.")]);
  }

  commitBox(t, s) {
    const { panel } = this;
    const disabled = !this.message.value().trim();
    return v_flex().flex_none().px(8).pb(8).gap(6)
      .child(h_flex().child(field(t, "git-message", Input.new(this.message))))
      .children(s.staged.length ? [h_flex().gap(6).justify_end()
        .children(s.branch ? [textButton(t, "git-commit-push", "Commit and push", (_e, cx) => this.commit(cx, (cx) => panel.push(cx)), { disabled })] : [])
        .child(textButton(t, "git-commit", s.staged.length === 1 ? "Commit 1 file" : `Commit ${s.staged.length} files`, (_e, cx) => this.commit(cx), { primary: true, disabled }))] : []);
  }

  /** In place of the commit box while a merge waits on conflicts. */
  mergeBox(t, s) {
    const { panel } = this;
    const left = conflictsIn(s).length;
    const text = left ? "Fix the files under Conflicts, or have an agent do it. Press + on each to mark it resolved." : "No conflicts left.";
    return v_flex().flex_none().mx(8).mb(8).p(8).gap(6).rounded(6).bg(t.raised).text_size(12)
      .child(div().truncate().font_semibold().text_color(t.foreground).child(panel.merging.message.split("\n")[0]))
      .child(div().text_color(t.muted).child(text))
      .child(h_flex().gap(6).justify_end()
        .child(textButton(t, "git-merge-abort", this.abandoning ? "Lose the fixes and abort?" : "Abort", (_e, cx) => {
          if (this.abandoning) panel.act(cx, "Aborting", abortMerge, () => panel.close());
          this.abandoning = !this.abandoning;
          cx.notify();
        }))
        .child(textButton(t, "git-merge-finish", "Finish merge", (_e, cx) => {
          const { merging } = panel;
          panel.act(cx, "Merging", (repo) => finishMerge(repo, merging), () => panel.close());
        }, { primary: true, disabled: left > 0 })));
  }

  files(t, title, files, staged, moveAll = (repo) => git.unstage(repo, ["."])) {
    if (!files.length) return [];
    const { panel } = this;
    const verb = staged ? "Unstage" : "Stage";
    const all = textButton(t, `git-all-${staged}`, `${verb} all`, (_e, cx) => panel.act(cx, verb, moveAll), { quiet: true });
    return [heading(t, counted(t, title, files.length), all), ...this.rows(t, files, staged, staged ? git.unstage : git.stage, verb)];
  }

  rows(t, files, staged, move, verb) {
    return [
      ...files.slice(0, MAX_ROWS).map((file) => this.file(t, file, staged, move, verb)),
      ...(files.length > MAX_ROWS ? [emptyNote(`${files.length - MAX_ROWS} more not shown.`)] : []),
    ];
  }

  file(t, file, staged, move, verb) {
    const { panel } = this;
    const cut = file.path.lastIndexOf("/") + 1;
    return h_flex().id(`git-${staged}-${file.path}`).flex_none().h(26).pl(12).pr(6).gap(8).items_center().cursor_pointer()
      .hover((el) => el.bg(t.hover)).on_click(() => panel.diff(file.path, { file, staged }))
      .child(div().flex_none().w(10).text_size(11).font_family(MONO).text_color(t[MARK_COLOR[file.mark] ?? "working"]).child(file.mark))
      .child(div().flex_none().max_w(170).truncate().text_size(12).text_color(t.foreground).child(file.path.slice(cut)))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(file.path.slice(0, cut)))
      .child(iconButton(`git-move-${staged}-${file.path}`, art(staged ? "minus" : "plus"), verb, false, (_e, cx) => {
        cx.stop_propagation();
        panel.act(cx, verb, (repo) => move(repo, [file.path]));
      }, 12));
  }
}
