// The pull request form: what goes in, and its message.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { forgeFor } from "./forges/index.js";
import { prMessage } from "./gitmodel.js";
import { issueKeyOf } from "./issuebranch.js";
import { emptyNote, heading, notice, textButton } from "./kit.js";
import { MessageFields } from "./messagefields.js";
import { previewPr } from "./propose.js";
import { sourceFor } from "./trackers/index.js";

export class PrForm {
  /** `onCreate(shown, message, cx)` opens the pull request, `shown` being previewPr()'s; `onCancel(cx)` closes the form. */
  constructor({ onCreate, onCancel }) {
    this.onCreate = onCreate;
    this.onCancel = onCancel;
    this.fields = new MessageFields("pr", "Title");
  }

  show(cx, repo, status) {
    this.written = null; // The message as filled in here, before the person edits it.
    this.read(cx, repo, status);
  }

  /** After a refusal: shows what goes in now, keeping what the person wrote about this branch. */
  readAgain(cx) {
    this.read(cx, this.repo, this.status);
  }

  read(cx, repo, status) {
    const turn = {};
    const { branch } = status;
    Object.assign(this, { turn, repo, status, noun: forgeFor(repo).noun, commits: null, error: null });
    cx.spawn(async (cx) => {
      let fresh = { status, commits: null };
      let error = null;
      try {
        fresh = await previewPr(repo);
      } catch (e) {
        error = String(e?.message ?? e);
      }
      if (turn !== this.turn) return;
      Object.assign(this, { ...fresh, error });
      if (fresh.commits && !(fresh.status.branch === branch && this.isEdited())) this.fill();
      cx.notify();
    });
  }

  isEdited() {
    return this.written !== null && JSON.stringify(this.fields.value()) !== this.written;
  }

  fill() {
    const { branch } = this.status;
    this.fields.set(prMessage(branch, this.commits, this.closes(this.repo, branch)));
    this.written = JSON.stringify(this.fields.value());
  }

  /** The line that ties it to the branch's issue. A forge closes its own issues when this merges. */
  closes(repo, branch) {
    const key = issueKeyOf(branch);
    const source = key && sourceFor(repo);
    if (!source) return "";
    const { tracker, config } = source;
    // "#12" would link to the forge's own issue 12, whatever tracker it came from.
    if (!forgeFor(repo).closes?.(repo, source)) return `${tracker.name} issue ${key.replace("#", "")}`;
    return `Closes ${config.project === repo.remote.path ? "" : config.project}${key}`;
  }

  render(t, busy) {
    const { branch, trunk, staged, unstaged } = this.status;
    const cancel = textButton(t, "pr-cancel", "Cancel", (_e, cx) => this.onCancel(cx), { quiet: true });
    const form = v_flex().id("pr-form").flex_1().min_h(0).overflow_y_scrollbar().pb(8)
      .child(heading(t, `New ${this.noun}: ${branch} into ${trunk.name}`, cancel));
    if (this.error) return form.child(notice(t, this.error, "blocked"));
    if (!this.commits) return form.child(emptyNote("Reading what goes in…"));
    if (!this.commits.length) return form.child(emptyNote(`${branch} has no commits that ${trunk.name} lacks.`));
    const count = this.commits.length === 1 ? "1 commit" : `${this.commits.length} commits`;
    const left = staged.length + unstaged.length ? ". Uncommitted changes stay out" : "";
    return form.child(v_flex().px(8).gap(8)
      .child(div().px(4).text_size(12).text_color(t.muted).child(count + left))
      .child(this.fields.render(t))
      .child(h_flex().justify_end().child(textButton(t, "pr-create", "Push and create", (_e, cx) => this.onCreate(this.status, this.fields.value(), cx),
        { primary: true, disabled: Boolean(busy) || !this.fields.value().title }))));
  }
}
