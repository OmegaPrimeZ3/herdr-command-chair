// The frame around the Git panel and the Issues panel, each in its own block.
// It finds the repository and refreshes the panel, which draws it and acts on it.

import { checking, theme, window as win } from "herdr";
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { canFold, isFolded, toggleFold } from "./folding.js";
import { MONO, emptyNote, notice, panelHeader, textButton } from "./kit.js";
import { findRepo, nearbyRepos, pickRepo, place } from "./repo.js";
import { panelShows } from "./state.js";

const WATCH_MS = 1000;
const LOOK_MS = 10000; // For a repository, while there is none.
const RECHECK_MS = 30000; // For a changed remote.

/** What makes it another repository to the panels. */
const whereOf = (repo) => JSON.stringify([repo?.root, repo?.on, repo?.remote]);

export class PanelFrame {
  /** `id` is the panel's block in the layout. */
  constructor(id, title, panel) {
    this.id = id;
    this.title = title;
    this.panel = panel;
  }

  init(cx) {
    this.repo = undefined; // undefined: still looking. null: none here.
    this.nearby = [];
    this.panel.init(cx);
    if (checking()) return;
    this.watch(cx);
    cx.timer.every(WATCH_MS, (cx) => this.watch(cx));
  }

  watch(cx) {
    if (!panelShows(this.id)) return;
    const at = place() ?? this.at;
    if (!at) return;
    const key = JSON.stringify(at);
    if (key !== this.key) {
      Object.assign(this, { at, key });
      this.locate(at, key, cx);
    } else if (win()?.active === false) {
      return; // Someone looking elsewhere can wait for news.
    } else {
      if (this.repo) this.panel.tick(cx);
      if (this.lookedAt && Date.now() - this.lookedAt >= (this.repo ? RECHECK_MS : LOOK_MS)) this.locate(at, key, cx);
    }
  }

  locate(at, key, cx) {
    this.lookedAt = null; // Until it has finished looking.
    cx.spawn(async (cx) => {
      const repo = await findRepo(at).catch(() => null);
      const nearby = repo ? [] : await nearbyRepos(at).catch(() => []);
      if (key !== this.key) return; // The person moved on meanwhile.
      this.lookedAt = Date.now();
      const found = JSON.stringify([repo, nearby, at.picked]);
      if (found === this.found) return;
      this.found = found;
      const moved = whereOf(repo) !== whereOf(this.repo);
      this.nearby = nearby;
      this.picked = at.picked;
      if (moved || this.repo === undefined) {
        this.repo = repo;
        this.panel.show(repo);
        if (repo) this.panel.tick(cx);
      }
      cx.notify();
    });
  }

  render(cx) {
    const t = theme();
    const folded = isFolded(this.id);
    return v_flex().size_full().overflow_hidden()
      .child(panelHeader(t, this.title, canFold(this.id) && { folded, toggle: () => toggleFold(this.id) }, this.repo ? [this.repoName(t)] : []))
      .children(folded ? [] : [this.repo ? this.panel.render(cx) : this.noRepo(t)]);
  }

  /** A picked repository can be changed; the terminal's own can't. */
  repoName(t) {
    const name = div().id(`${this.id}-repo`).max_w(150).truncate().text_size(11).font_family(MONO).text_color(t.dim).child(this.repo.name);
    if (this.repo.root !== this.picked) return name;
    return name.cursor_pointer().hover((s) => s.text_color(t.foreground)).tooltip("Pick another repository").on_click((_e, cx) => {
      cx.stop_propagation(); // The header folds.
      pickRepo(null);
    });
  }

  noRepo(t) {
    if (this.repo === undefined) return emptyNote("Looking for a repository…");
    if (!this.nearby.length) return emptyNote("No Git repository here. Go to a terminal inside one.");
    return v_flex().flex_1().min_h(0)
      .child(notice(t, "This terminal isn't in a repository. Pick one for this space:"))
      .child(v_flex().id(`${this.id}-repos`).flex_1().min_h(0).overflow_y_scrollbar().px(8).pb(8).gap(2)
        .children(this.nearby.map((root) =>
          textButton(t, `repo-${root}`, root.split("/").pop(), () => pickRepo(root), { quiet: true }))));
  }
}
