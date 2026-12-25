// The checkout's checkpoints. The diff and confirmation use the same snapshot of now.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, openOverlay, props, theme } from "herdr";
import { inspect, restore } from "./checkpoint.js";
import { refusal, uncovering, when } from "./checkpointmodel.js";
import { checkoutAgents, exclusive, findAgents } from "./checkpoints.js";
import { isDemo } from "./demoswitch.js";
import { emptyNote, iconButton, notice, textButton } from "./kit.js";

const SAMPLE = "diff --git a/src/tax.js b/src/tax.js\n--- a/src/tax.js\n+++ b/src/tax.js\n@@ -1 +1 @@\n-export const tax = 0.08;\n+export const tax = 0.09;\n";

export class CheckpointList {
  init(cx) {
    this.asked = props();
    this.demo = isDemo();
    this.load(cx);
  }

  agents() {
    if (this.demo !== isDemo()) throw new Error("Open Checkpoints again.");
    return this.demo ? [] : checkoutAgents(this.asked.repo);
  }

  async findAgents() {
    this.agents();
    await findAgents(this.asked.repo);
    return this.agents();
  }

  load(cx, row) {
    if (this.busy) return;
    const { repo } = this.asked;
    const agreed = this.uncovers?.token;
    this.busy = true;
    this.confirm = null;
    this.uncovers = null;
    this.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        this.agents();
        if (this.demo) {
          this.view = { skipped: [], rows: [{ at: Date.now() - 60000, agent: "Storefront", count: row ? 0 : 1 }] };
        } else {
          if (row) this.uncovers = await exclusive(repo, () => restore(repo, this.view, row, () => this.findAgents(), agreed));
          await this.findAgents();
          if (this.uncovers) this.confirm = row;
          else this.view = await inspect(repo);
        }
        this.restored = !!row && !this.uncovers;
      } catch (e) {
        this.error = e.message;
      }
      this.busy = false;
      cx.notify();
    });
  }

  diff(row) {
    if (isDemo() !== this.demo) return;
    const what = this.demo ? { sampleCheckpoint: row.count ? SAMPLE : "" } : { checkpoint: row.tree };
    openOverlay({ mod: "command-chair", kind: "dialog", width: 0.7, height: 0.8,
      props: { role: "diff", title: when(row.at) + " to now", repo: this.asked.repo, what } });
  }

  render() {
    const t = theme();
    const box = v_flex().size_full().bg(t.popover).gap(8).p(12)
      .child(h_flex().items_center().gap(8)
        .child(div().flex_1().font_semibold().text_color(t.foreground).child("Checkpoints"))
        .child(textButton(t, "checkpoint-refresh", "Refresh", (_e, cx) => this.load(cx), { disabled: this.busy }))
        .child(iconButton("checkpoint-close", "mods/workspace-chrome/x.svg", "Close", false, () => closeOverlay(this.asked.overlay))));
    if (this.busy) return box.child(emptyNote("Checking files…"));
    if (this.demo !== isDemo()) return box.child(emptyNote("Open Checkpoints again."));
    if (this.error) return box.child(notice(t, this.error, "blocked"));
    if (this.restored) box.child(notice(t, this.demo ? "Restored in the simulation." : "Restored. Choose Before restore to undo.", "done"));
    const { rows, skipped, operation } = this.view;
    if (skipped.length) box.child(notice(t, "Left out, private or over 20 MB: " + skipped.join(", "), "blocked"));
    if (!rows.length) return box.child(emptyNote("No checkpoints yet. Turn them on in Settings, Checkpoints."));
    const agents = this.agents();
    return box.child(v_flex().id("checkpoint-list").flex_1().min_h(0).overflow_y_scrollbar()
      .children(rows.map((row, i) => {
        const reason = operation || refusal(this.view, row, agents);
        const ask = this.confirm === row;
        const change = (value) => (_e, cx) => { this.confirm = value; this.uncovers = null; cx.notify(); };
        return v_flex().flex_none().py(6).gap(4)
          .child(h_flex().items_center().gap(8)
            .child(v_flex().id("checkpoint-diff-" + i).flex_1().min_w(0).cursor_pointer().hover((s) => s.bg(t.hover))
              .on_click(() => this.diff(row))
              .child(div().truncate().text_size(13).text_color(t.foreground).child(row.agent))
              .child(div().text_size(11).text_color(t.dim).child(`${when(row.at)}   +${row.count} ${row.count === 1 ? "file" : "files"}`)))
            .children(reason ? [] : ask ? [
              textButton(t, "checkpoint-cancel", "Cancel", change(null)),
              textButton(t, "checkpoint-confirm", "Go back", (_e, cx) => this.load(cx, row), { primary: true }),
            ] : [textButton(t, "checkpoint-restore-" + i, "Go back to this", change(row))]))
          .children(reason || ask ? [div().whitespace_normal().text_size(12).text_color(t.dim)
            .child(reason || (this.uncovers ? uncovering(this.uncovers.names) : "Save now, then replace files and staged changes?"))] : []);
      })));
  }
}
