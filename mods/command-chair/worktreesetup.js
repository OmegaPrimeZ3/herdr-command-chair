// What a new worktree of a repository needs before an agent can work in it:
// files Git ignores, and a command. Set by the person, never read from the repository.

import { div } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { exec } from "herdr";
import { field, notice, textButton } from "./kit.js";
import { repoKey } from "./repo.js";
import { readSetting, saveSetting } from "./reposettings.js";
import { parsePaths } from "./setupscript.js";
import { filesFolder } from "./worktrees.js";

const SAVED = "command-chair.setup";

/** { command, copy: [path] } */
export const setupFor = (repo) => readSetting(SAVED, repo) ?? { command: "", copy: [] };

// The latest Save of each repository, by repoKey(). Git can take longer over an earlier one.
const latest = new Map();

/** A copied file Git doesn't ignore would end up in the agent's commits. */
async function checkIgnored(repo, paths) {
  const cwd = await filesFolder(repo);
  for (const path of paths) {
    const r = await exec("git", ["check-ignore", "--quiet", "--", path], { cwd, on: repo.on });
    if (r.code !== 0) throw new Error(`Git doesn't ignore ${path}, so an agent could commit the copy. Tracked files are already there. Add others to .gitignore first.`);
  }
}

export class WorktreeSetup {
  constructor() {
    this.command = InputState.new({ placeholder: "e.g. npm install" });
    this.copy = InputState.new({ placeholder: "e.g. .env, config/local.json" });
    for (const input of [this.command, this.copy]) {
      input.on("change", (_e, cx) => {
        this.said = null;
        cx.notify();
      });
      input.on("submit", (_e, cx) => this.save(cx));
    }
  }

  show(repo) {
    this.repo = repo;
    this.said = null; // What the last Save led to: { text, color }.
    const { command, copy } = setupFor(repo);
    this.command.set_value(command);
    this.copy.set_value(copy.join(", "));
    this.stored = this.typed();
  }

  typed() {
    return { command: this.command.value(), copy: this.copy.value() };
  }

  draft() {
    const typed = this.typed();
    return JSON.stringify(typed) === JSON.stringify(this.stored) ? null : typed;
  }

  restore({ command, copy }) {
    this.command.set_value(command);
    this.copy.set_value(copy);
  }

  save(cx) {
    const { repo } = this;
    const sent = this.typed();
    const command = sent.command.trim();
    const key = repoKey(repo);
    const turn = {};
    latest.set(key, turn);
    cx.spawn(async (cx) => {
      let said = { text: "Saved.", color: "done" };
      try {
        const copy = parsePaths(sent.copy);
        await checkIgnored(repo, copy);
        if (latest.get(key) !== turn) return;
        saveSetting(SAVED, repo, { command, copy });
      } catch (e) {
        said = { text: String(e?.message ?? e), color: "blocked" };
      }
      if (latest.get(key) !== turn || repo !== this.repo) return;
      if (said.color === "done") this.stored = sent;
      this.said = said;
      cx.notify();
    });
  }

  render(t) {
    const row = (label, id, input) => v_flex().gap(4)
      .child(div().text_size(11).text_color(t.muted).child(label))
      .child(h_flex().child(field(t, id, Input.new(input))));
    return v_flex().flex_none().px(12).pb(12).gap(12)
      .child(div().text_size(12).text_color(t.dim).child("What Start an agent does in a new worktree before the agent starts."))
      .child(row(this.repo.bare ? "Copy from the default branch's worktree" : "Copy from the main checkout", "setup-copy", this.copy))
      .child(row("Then run", "setup-command", this.command))
      // "Saved." is only true of what's on screen while nothing has been typed since.
      .children(this.said && !(this.said.color === "done" && this.draft()) ? [notice(t, this.said.text, this.said.color)] : [])
      .child(h_flex().justify_end().child(textButton(t, "setup-save", "Save", (_e, cx) => this.save(cx))));
  }
}
