// The merge form: which branch, what it brings in, and the message.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { setShared, shared } from "herdr";
import { BranchPicker } from "./branchpicker.js";
import { mergeMessage } from "./gitmodel.js";
import { checkbox, emptyNote, heading, notice, textButton } from "./kit.js";
import { previewMerge } from "./merge.js";
import { MessageFields } from "./messagefields.js";
import { checkoutKey } from "./repo.js";
import { plural } from "./words.js";

const SETTING = "command-chair.mergeMessage";
const writesMessage = () => shared(SETTING) !== false;

export class MergeForm {
  /** `onMerge(preview, message, cx)` does it; `onCancel(cx)` closes the form. */
  constructor({ onMerge, onCancel }) {
    this.onMerge = onMerge;
    this.onCancel = onCancel;
    this.picker = new BranchPicker("merge", { onPick: (branch, cx) => this.choose(branch, cx) });
    this.fields = new MessageFields("merge", "Merge message");
  }

  show(repo, branches, target) {
    this.repo = repo;
    this.target = target;
    this.branch = this.preview = this.error = null;
    this.picker.show(branches.filter((b) => b.name !== target), null);
  }

  choose(branch, cx) {
    const { repo, target } = this;
    this.branch = branch;
    this.preview = this.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      let preview = null;
      let error = null;
      try {
        preview = await previewMerge(repo, branch, target);
      } catch (e) {
        error = String(e?.message ?? e);
      }
      if (repo !== this.repo || branch !== this.branch) return;
      this.preview = preview;
      this.error = error;
      if (preview) this.fields.show(JSON.stringify([checkoutKey(repo), this.target, branch.ref]), this.written());
      cx.notify();
    });
  }

  /** The message to start from. */
  written() {
    return writesMessage() ? mergeMessage(this.branch.name, this.target, this.preview.commits) : { title: "", body: "" };
  }

  message() {
    const { title, body } = this.fields.value();
    return title && `${title}\n\n${body}`.trim();
  }

  render(t, busy) {
    const cancel = textButton(t, "merge-cancel", "Cancel", (_e, cx) => {
      if (this.preview) this.fields.drop();
      this.onCancel(cx);
    }, { quiet: true });
    const form = v_flex().id("merge-form").flex_1().min_h(0).overflow_y_scrollbar().pb(8)
      .child(heading(t, this.branch ? `Merge ${this.branch.name} into ${this.target}` : `Merge into ${this.target}`, cancel));
    if (!this.branch) return form.child(this.picker.render(t));
    if (this.error) return form.child(notice(t, this.error, "blocked"));
    if (!this.preview) return form.child(emptyNote("Reading what it brings in…"));
    const count = this.preview.commits.length;
    if (!count) return form.child(emptyNote(`${this.target} already has everything on ${this.branch.name}.`));
    return form.child(v_flex().px(8).gap(8)
      .child(div().px(4).text_size(12).text_color(t.muted).child(plural(count, "commit")))
      .child(checkbox(t, "merge-writes", "Write the message for me", writesMessage(), (_e, cx) => {
        setShared(SETTING, !writesMessage());
        this.fields.set(this.written());
        cx.notify();
      }))
      .child(this.fields.render(t))
      .children(this.message() ? [] : [div().px(4).text_size(11).text_color(t.dim).child("Without a message there is no merge commit if the branch can just move forward.")])
      .child(h_flex().justify_end().child(textButton(t, "merge-go", "Merge", (_e, cx) => this.onMerge(this.preview, this.message(), cx), { primary: true, disabled: Boolean(busy) }))));
  }
}
