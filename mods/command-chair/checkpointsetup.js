// The Checkpoints section of Settings. It applies at once.

import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { enabled, toggle } from "./checkpoints.js";
import { checkbox } from "./kit.js";

export class CheckpointSetup {
  show(repo) {
    this.repo = repo;
  }

  render(t) {
    return v_flex().px(12).gap(8)
      .child(div().whitespace_normal().text_size(12).text_color(t.dim)
        .child("Off unless you tick it. Keeps copies of your files, new ones too, as they were before each agent's turn, in this repository for up to 7 days. Ignored and private files are left out. Go back from … in Git."))
      .child(checkbox(t, "setup-checkpoints", "Keep a checkpoint when an agent starts working", enabled(this.repo), (_e, cx) => {
        toggle(this.repo);
        cx.notify();
      }));
  }
}
