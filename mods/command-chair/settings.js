// The Settings dialog: sections at the left, the chosen one at the right. It's
// about the repository shown when it was opened.
//
// A section is { id, title, scope, make }. scope is "repository" or
// "everything". make() gives { render(t) } and, as far as they apply:
//   show(repo)      reads what's saved. Only for "repository", called once
//   tick(cx)        while it's the one shown
//   draft()         what's typed and not saved, else null
//   restore(draft)  types it again

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, props, theme } from "herdr";
import { CheckpointSetup } from "./checkpointsetup.js";
import { CheckSetup } from "./checkview.js";
import { dot, emptyNote, iconButton, textButton } from "./kit.js";
import { LookSettings } from "./looksettings.js";
import { PipelineSetup } from "./pipelineview.js";
import { findRepo, repoKey } from "./repo.js";
import { TrackerSetup } from "./trackersetup.js";
import { WorktreeSetup } from "./worktreesetup.js";

const SECTIONS = [
  { id: "tracker", title: "Issues and tracker", scope: "repository", make: () => new TrackerSetup() },
  { id: "worktrees", title: "New worktrees", scope: "repository", make: () => new WorktreeSetup() },
  { id: "checks", title: "Checks", scope: "repository", make: () => new CheckSetup() },
  { id: "pipeline", title: "Pipeline", scope: "repository", make: () => new PipelineSetup() },
  { id: "checkpoints", title: "Checkpoints", scope: "repository", make: () => new CheckpointSetup() },
  { id: "look", title: "Look and agents", scope: "everything", make: () => new LookSettings() },
];

const TICK_MS = 1000;

// Escape closes a dialog without asking, so what was typed waits here. By repoKey(), then section.
const kept = new Map();

export class SettingsRole {
  init(cx) {
    const { overlay, section, repo, where } = props();
    this.overlay = overlay;
    this.sections = SECTIONS.map((s) => ({ ...s, view: s.make() }));
    this.shown = this.sections.find((s) => s.id === section) ?? this.sections[0];
    this.repo = undefined; // undefined: still looking. null: none.
    this.asking = false; // Whether closing is asking about what isn't saved.
    if (repo) this.show(repo);
    else if (!where) this.show(null);
    else if (!checking()) {
      cx.spawn(async (cx) => {
        this.show(await findRepo(where).catch(() => null));
        this.tick(cx);
        cx.notify();
      });
    }
    if (checking()) return;
    this.tick(cx);
    cx.timer.every(TICK_MS, (cx) => this.tick(cx));
  }

  tick(cx) {
    if (this.ready(this.shown)) this.shown.view.tick?.(cx);
  }

  show(repo) {
    this.repo = repo;
    if (!repo) return;
    const drafts = kept.get(repoKey(repo));
    for (const { id, scope, view } of this.sections) {
      if (scope !== "repository") continue;
      view.show(repo);
      if (drafts?.[id]) view.restore(drafts[id]);
    }
  }

  /** Whether a section has something to show. */
  ready({ scope }) {
    return scope !== "repository" || Boolean(this.repo);
  }

  unsaved() {
    return this.sections.filter((s) => this.ready(s) && s.view.draft?.());
  }

  close() {
    if (!this.repo) return;
    const drafts = this.discarded ? [] : this.unsaved().map((s) => [s.id, s.view.draft()]);
    kept.set(repoKey(this.repo), Object.fromEntries(drafts));
  }

  leave() {
    closeOverlay(this.overlay);
  }

  render() {
    const t = theme();
    const unsaved = this.unsaved();
    return v_flex().size_full().bg(t.popover)
      .child(
        h_flex().flex_none().h(40).pl(14).pr(8).gap(8).items_center().border_b(1).border_color(t.border)
          .child(div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child("Settings"))
          .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(this.repo?.name ?? ""))
          .child(iconButton("settings-close", "mods/workspace-chrome/x.svg", "Close", false, (_e, cx) => {
            if (!this.unsaved().length) return this.leave();
            this.asking = true;
            cx.notify();
          })),
      )
      .children(this.asking && unsaved.length ? [this.ask(t, unsaved)] : [])
      .child(
        h_flex().flex_1().min_h(0).items_stretch()
          .child(v_flex().flex_none().w(170).p(8).gap(2).border_r(1).border_color(t.border)
            .children(this.sections.map((s) => this.tab(t, s, unsaved.includes(s)))))
          .child(this.body(t, unsaved.includes(this.shown))),
      );
  }

  ask(t, unsaved) {
    return h_flex().flex_none().flex_wrap().px(14).py(8).gap(8).items_center().bg(t.raised)
      .child(div().flex_1().min_w(0).text_size(12).text_color(t.foreground)
        .child(`Not saved: ${unsaved.map((s) => s.title).join(", ")}.`))
      .child(textButton(t, "settings-keep", "Keep editing", (_e, cx) => {
        this.asking = false;
        cx.notify();
      }))
      .child(textButton(t, "settings-discard", "Discard and close", () => {
        this.discarded = true;
        this.leave();
      }));
  }

  tab(t, section, unsaved) {
    const label = h_flex().gap(6).items_center().child(section.title)
      .children(unsaved ? [dot(t.accent, 6)] : []);
    return textButton(t, `settings-section-${section.id}`, label, (_e, cx) => {
      this.shown = section;
      this.tick(cx);
      cx.notify();
    }, { quiet: true, active: section === this.shown }).w_full();
  }

  body(t, unsaved) {
    const { id, title, scope, view } = this.shown;
    const whose = scope === "everything" ? "For everything" : this.repo && `For ${this.repo.name}`;
    const line = [whose, unsaved && "Not saved yet"].filter(Boolean).join(" · ");
    const none = this.repo === null
      ? "No Git repository here. Go to a terminal inside one, then open Settings again."
      : "Looking for a repository…";
    return v_flex().id(`settings-body-${id}`).flex_1().min_w(0).min_h(0).overflow_y_scrollbar()
      .child(v_flex().flex_none().p(12).gap(2)
        .child(div().text_size(15).font_semibold().text_color(t.foreground).child(title))
        .children(line ? [div().text_size(11).text_color(unsaved ? t.accent : t.dim).child(line)] : []))
      .child(this.ready(this.shown) ? view.render(t) : emptyNote(none));
  }
}
