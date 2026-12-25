// Which repository a part of the window is about: where the person is, looked at
// again as they move and as repositories appear. The panels and the board use it.

import { window as win } from "herdr";
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { MONO, emptyNote, notice, textButton } from "./kit.js";
import { noteRepo } from "./known.js";
import { findRepo, nearbyRepos, pickRepo, place } from "./repo.js";

const LOOK_MS = 10000; // For a repository, while there is none.
const RECHECK_MS = 30000; // For a changed remote.

/** What makes it another repository to whoever shows it. */
const whereOf = (repo) => JSON.stringify([repo?.root, repo?.on, repo?.remote]);

export class RepoFinder {
  repo = undefined; // undefined: still looking. null: none here.
  nearby = [];

  /** `id` names the list to pick from. `onRepo(repo, cx)` runs when it's another one. */
  constructor(id, onRepo) {
    this.id = id;
    this.onRepo = onRepo;
  }

  /** Looks again when it's time. True while the person hasn't moved and the window is theirs. */
  watch(cx) {
    const at = place() ?? this.at;
    if (!at) return false;
    const key = JSON.stringify(at);
    if (key !== this.key) {
      Object.assign(this, { at, key });
      this.locate(at, key, cx);
      return false;
    }
    if (win()?.active === false) return false; // Someone looking elsewhere can wait for news.
    if (this.lookedAt && Date.now() - this.lookedAt >= (this.repo ? RECHECK_MS : LOOK_MS)) this.locate(at, key, cx);
    return true;
  }

  locate(at, key, cx) {
    this.lookedAt = null; // Until it has finished looking.
    cx.spawn(async (cx) => {
      const repo = await findRepo(at).catch(() => null);
      const nearby = repo ? [] : await nearbyRepos(at).catch(() => []);
      if (key !== this.key) return; // The person moved on meanwhile.
      this.lookedAt = Date.now();
      noteRepo(repo, at);
      const found = JSON.stringify([repo, nearby, at.picked]);
      if (found === this.found) return;
      this.found = found;
      const moved = whereOf(repo) !== whereOf(this.repo);
      this.nearby = nearby;
      this.picked = at.picked;
      if (moved || this.repo === undefined) {
        this.repo = repo;
        this.onRepo(repo, cx);
      }
      cx.notify();
    });
  }

  /** A picked repository can be changed; the terminal's own can't. */
  name(t) {
    const name = div().id(`${this.id}-repo`).max_w(150).truncate().text_size(11).font_family(MONO).text_color(t.dim).child(this.repo.name);
    if (this.repo.root !== this.picked) return name;
    return name.cursor_pointer().hover((s) => s.text_color(t.foreground)).tooltip("Pick another repository").on_click((_e, cx) => {
      cx.stop_propagation(); // A panel's header folds.
      pickRepo(null);
    });
  }

  /** In place of the content while there is no repository. */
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
