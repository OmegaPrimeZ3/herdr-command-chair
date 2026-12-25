// The dock: Git and Issues for one repository. It finds the repository and
// refreshes the open panel; the panels draw it and act on it.

import { checking, layout, setShared, theme, window as win } from "herdr";
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { GitPanel } from "./gitpanel.js";
import { IssuesPanel } from "./issuespanel.js";
import { MONO, emptyNote, notice, textButton } from "./kit.js";
import { findRepo, nearbyRepos, pickRepo, place } from "./repo.js";
import { DOCK, dockTab, findNode } from "./state.js";

const WATCH_MS = 1000;

export class DockRole {
  init(cx) {
    this.repo = undefined; // undefined: still looking. null: none here.
    this.nearby = [];
    this.panels = { git: new GitPanel(), issues: new IssuesPanel() };
    for (const panel of Object.values(this.panels)) panel.init(cx);
    if (checking()) return;
    this.watch(cx);
    cx.timer.every(WATCH_MS, (cx) => this.watch(cx));
  }

  watch(cx) {
    if (win()?.active === false || findNode(layout(), DOCK)?.hidden) return;
    const at = place();
    const key = JSON.stringify(at);
    if (key !== this.key) {
      this.key = key;
      this.locate(at, key, cx);
    } else if (this.repo) {
      this.panels[dockTab()].tick(cx);
    }
  }

  locate(at, key, cx) {
    cx.spawn(async (cx) => {
      const repo = await findRepo(at);
      const nearby = repo ? [] : await nearbyRepos(at).catch(() => []);
      if (key !== this.key) return; // The person moved on meanwhile.
      const moved = repo?.root !== this.repo?.root || repo?.on !== this.repo?.on;
      this.nearby = nearby;
      this.picked = at.picked;
      if (moved || this.repo === undefined) {
        this.repo = repo;
        for (const panel of Object.values(this.panels)) panel.show(repo);
        if (repo) this.panels[dockTab()].tick(cx);
      }
      cx.notify();
    });
  }

  render(cx) {
    const t = theme();
    return v_flex().size_full().overflow_hidden()
      .child(
        h_flex().flex_none().h(36).px(8).gap(4).items_center().border_b(1).border_color(t.border)
          .child(this.tab(t, "git", "Git"))
          .child(this.tab(t, "issues", "Issues"))
          .child(div().flex_1())
          .children(this.repo ? [this.repoName(t)] : []),
      )
      .child(this.repo ? this.panels[dockTab()].render(cx) : this.noRepo(t));
  }

  tab(t, id, label) {
    const on = dockTab() === id;
    return div().id(`dock-${id}`).px(10).py(4).rounded(6).cursor_pointer().text_size(12).font_semibold()
      .bg(on ? t.selected : "#00000000").text_color(on ? t.foreground : t.muted)
      .hover((s) => s.bg(t.hover)).on_click(() => setShared("mothership.dock", id)).child(label);
  }

  /** A picked repository can be changed; the terminal's own can't. */
  repoName(t) {
    const name = div().id("dock-repo").max_w(150).truncate().text_size(11).font_family(MONO).text_color(t.dim).child(this.repo.name);
    if (this.repo.root !== this.picked) return name;
    return name.cursor_pointer().hover((s) => s.text_color(t.foreground)).tooltip("Pick another repository").on_click(() => pickRepo(null));
  }

  noRepo(t) {
    if (this.repo === undefined) return emptyNote("Looking for a repository…");
    if (!this.nearby.length) return emptyNote("No Git repository here. Go to a terminal inside one.");
    return v_flex().flex_1().min_h(0)
      .child(notice(t, "This terminal isn't in a repository. Pick one for this space:"))
      .child(v_flex().id("dock-repos").flex_1().min_h(0).overflow_y_scrollbar().px(8).pb(8).gap(2)
        .children(this.nearby.map((root) =>
          textButton(t, `repo-${root}`, root.split("/").pop(), () => pickRepo(root), { quiet: true }))));
  }
}
