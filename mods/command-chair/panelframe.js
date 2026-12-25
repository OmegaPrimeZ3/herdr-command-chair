// The frame around the Git panel and the Issues panel, each in its own block.
// It finds the repository and refreshes the panel, which draws it and acts on it.

import { checking, theme } from "herdr";
import { v_flex } from "gpui-base";
import { canFold, isFolded, toggleFold } from "./folding.js";
import { panelHeader } from "./kit.js";
import { RepoFinder } from "./repofinder.js";
import { panelShows } from "./state.js";

const WATCH_MS = 1000;

export class PanelFrame {
  /** `id` is the panel's block in the layout. */
  constructor(id, title, panel) {
    this.id = id;
    this.title = title;
    this.panel = panel;
  }

  init(cx) {
    this.finder = new RepoFinder(this.id, (repo, cx) => {
      this.panel.show(repo);
      if (repo) this.panel.tick(cx);
    });
    this.panel.init(cx);
    if (checking()) return;
    this.watch(cx);
    cx.timer.every(WATCH_MS, (cx) => this.watch(cx));
  }

  close() {
    this.panel.closed = true;
    this.panel.dispose?.();
  }

  get repo() {
    return this.finder.repo;
  }

  watch(cx) {
    if (panelShows(this.id) && this.finder.watch(cx) && this.repo) this.panel.tick(cx);
  }

  render(cx) {
    const t = theme();
    const folded = isFolded(this.id);
    return v_flex().size_full().overflow_hidden()
      .child(panelHeader(t, this.title, canFold(this.id) && { folded, toggle: () => toggleFold(this.id) }, this.repo ? [this.finder.name(t)] : []))
      .children(folded ? [] : [this.repo ? this.panel.render(cx) : this.finder.noRepo(t)]);
  }
}
