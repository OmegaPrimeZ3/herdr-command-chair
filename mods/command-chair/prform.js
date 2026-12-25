// The pull request form: what goes in, and its message.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { forgeFor } from "./forges/index.js";
import { prMessage } from "./gitmodel.js";
import { issueKeyOf } from "./issuebranch.js";
import { emptyNote, heading, notice, textButton } from "./kit.js";
import { MessageFields } from "./messagefields.js";
import { previewPr } from "./propose.js";
import { checkoutKey } from "./repo.js";
import { sourceFor } from "./trackers/index.js";
import { plural } from "./words.js";

export class PrForm {
  /** `onCreate(shown, message, cx)` opens the pull request, `shown` being previewPr()'s; `onCancel(cx)` closes the form. */
  constructor({ onCreate, onCancel }) {
    this.onCreate = onCreate;
    this.onCancel = onCancel;
    this.fields = new MessageFields("pr", "Title");
  }

  /** After a refusal: shows what goes in now. */
  readAgain(cx) {
    this.show(cx, this.repo, this.status);
  }

  show(cx, repo, status) {
    const turn = {};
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
      if (fresh.commits) this.fill();
      cx.notify();
    });
  }

  /** Keeps what the person wrote about this branch before. */
  fill() {
    const { branch, trunk } = this.status;
    this.fields.show(JSON.stringify([checkoutKey(this.repo), branch, trunk.name]), prMessage(branch, this.commits, this.closes(this.repo, branch)));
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
    const cancel = textButton(t, "pr-cancel", "Cancel", (_e, cx) => {
      if (this.commits) this.fields.drop();
      this.onCancel(cx);
    }, { quiet: true });
    const form = v_flex().id("pr-form").flex_1().min_h(0).overflow_y_scrollbar().pb(8)
      .child(heading(t, `New ${this.noun}: ${branch} into ${trunk.name}`, cancel));
    if (this.error) return form.child(notice(t, this.error, "blocked"));
    if (!this.commits) return form.child(emptyNote("Reading what goes in…"));
    if (!this.commits.length) return form.child(emptyNote(`${branch} has no commits that ${trunk.name} lacks.`));
    const count = plural(this.commits.length, "commit");
    const left = staged.length + unstaged.length ? ". Uncommitted changes stay out" : "";
    return form.child(v_flex().px(8).gap(8)
      .child(div().px(4).text_size(12).text_color(t.muted).child(count + left))
      .child(this.fields.render(t))
      .child(h_flex().justify_end().child(textButton(t, "pr-create", "Push and create", (_e, cx) => this.onCreate(this.status, this.fields.value(), cx),
        { primary: true, disabled: Boolean(busy) || !this.fields.value().title }))));
  }
}
