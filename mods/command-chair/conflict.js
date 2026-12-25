// A conflicted file in a dialog: each conflict with both sides next to each other, to
// take one, the other or both. The file can also be settled as a whole, which is all there
// is to do when one side deleted it or it isn't text.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, props, settings, theme } from "herdr";
import { readConflict, saveChoices, settleWhole } from "./conflictfile.js";
import { around, sideName, whatHappened } from "./conflicttext.js";
import { emptyNote, iconButton, notice, textButton } from "./kit.js";

const CONTEXT = 3;
// These limit what's drawn, never what's written.
const MAX_CONFLICTS = 30;
const MAX_LINES = 100;
const MAX_CHARS = 400;

const UNREADABLE = "This file can't be shown: it's binary, over 1 MB, or text that isn't UTF-8. Take one side's version, or edit it in a terminal.";
const ELSEWHERE = "This repository is on another machine, where single conflicts can't be saved from here. Settle the whole file, or edit it in a terminal.";

const strayNote = (lines) => `There are conflict markers that can't be sorted out here, at line ${lines.slice(0, 5).join(", ")}${lines.length > 5 ? " and more" : ""}.`;

export class ConflictRole {
  init(cx) {
    this.asked = props(); // { repo, path, overlay }
    this.choices = new Map(); // By conflict: "ours", "theirs" or "both".
    this.asWhole = false; // Whether the whole file is being settled though it has conflicts to go through.
    this.way = null; // What to do with the whole file.
    this.run(cx, () => {});
  }

  /** Does `action`, then closes if that's `last`, or else reads the file again. */
  run(cx, action, last) {
    const { repo, path, overlay } = this.asked;
    this.busy = true;
    this.problem = null;
    cx.spawn(async (cx) => {
      try {
        await action(repo);
        if (last) {
          closeOverlay(overlay);
          return;
        }
      } catch (e) {
        this.problem = String(e?.message ?? e);
      }
      try {
        this.show(await readConflict(repo, path));
      } catch (e) {
        this.file = null;
        this.problem ??= String(e?.message ?? e);
      }
      this.busy = false;
      cx.notify();
    });
  }

  /** Choices only hold for the file they were made on. */
  show(file) {
    if (JSON.stringify(file) === JSON.stringify(this.file)) return;
    this.file = file;
    this.choices.clear();
    this.asWhole = false;
    this.way = null;
  }

  /** Pressing a choice again takes it back. */
  choose(cx, conflict, choice) {
    if (this.busy) return;
    if (this.choices.get(conflict) === choice) this.choices.delete(conflict);
    else this.choices.set(conflict, choice);
    cx.notify();
  }

  save(cx, resolve) {
    const { file, choices } = this;
    this.run(cx, (repo) => saveChoices(repo, file, choices, resolve), resolve);
    cx.notify();
  }

  render() {
    const t = theme();
    const { path, overlay } = this.asked;
    return v_flex().size_full().bg(t.popover)
      .child(
        h_flex().flex_none().h(40).pl(14).pr(8).gap(8).items_center().border_b(1).border_color(t.border)
          .child(div().flex_1().min_w(0).truncate().text_size(13).font_semibold().text_color(t.foreground).child(path))
          .child(iconButton("conflict-close", "mods/workspace-chrome/x.svg", "Close", false, () => closeOverlay(overlay))),
      )
      .children(this.problem ? [notice(t, this.problem, "blocked")] : [])
      .children(this.content(t));
  }

  content(t) {
    const { file } = this;
    if (!file) return this.busy ? [emptyNote("Reading…")] : [];
    if (file.conflicts.length && !this.asWhole) return this.conflicts(t, file);
    if (file.ways.length) return this.whole(t, file);
    return [emptyNote(Object.keys(file.versions).length ? "This is a submodule. Pick its commit in a terminal." : "This file has no conflict any more.")];
  }

  conflicts(t, file) {
    const { conflicts, stray } = file;
    const { size } = this.choices;
    const hidden = conflicts.length - MAX_CONFLICTS;
    const elsewhere = Boolean(this.asked.repo.on);
    const off = this.busy || elsewhere;
    return [
      ...(elsewhere ? [notice(t, ELSEWHERE)] : []),
      ...(stray.length ? [notice(t, `${strayNote(stray)} Save what you choose, then edit those in a terminal.`, "blocked")] : []),
      v_flex().id("conflict-list").flex_1().min_h(0).overflow_y_scrollbar().py(6)
        .children(conflicts.slice(0, MAX_CONFLICTS).map((conflict, i) => this.conflict(t, file, conflict, i)))
        .children(hidden > 0 ? [emptyNote(`${hidden} more not shown. Save these to go on to them.`)] : []),
      this.footer(t, `${size} of ${conflicts.length} chosen`,
        this.switcher(t, "Settle the whole file…"),
        textButton(t, "conflict-save", "Save", (_e, cx) => this.save(cx, false), { disabled: off || !size }),
        textButton(t, "conflict-resolve", "Save and mark resolved", (_e, cx) => this.save(cx, true), { primary: true, disabled: off || size < conflicts.length || stray.length > 0 })),
    ];
  }

  /** Goes between the conflicts and the file as a whole. */
  switcher(t, label) {
    return textButton(t, "conflict-whole-file", label, (_e, cx) => {
      this.asWhole = !this.asWhole;
      cx.notify();
    }, { quiet: true, disabled: this.busy });
  }

  conflict(t, file, conflict, i) {
    const { names, parts, conflicts } = file;
    const { before, after } = around(parts, conflict, CONTEXT);
    const name = (side) => sideName(conflict.labels[side], names.branch) || names[side];
    const choice = this.choices.get(conflict);
    return v_flex().flex_none().pb(12)
      .child(h_flex().h(32).px(14).gap(8).items_center()
        .child(div().flex_1().text_size(12).font_semibold().text_color(t.muted).child(`Conflict ${i + 1} of ${conflicts.length}, line ${conflict.at + 1}`))
        .child(textButton(t, `conflict-both-${i}`, "Take both", (_e, cx) => this.choose(cx, conflict, "both"), { active: choice === "both" })))
      .child(this.code(t, before, t.dim))
      .children(conflict.base ? [this.box(t, "Before either change", conflict.base, false).mx(14).mb(6)] : [])
      .child(div().flex().flex_none().px(14).gap(8)
        .children(["ours", "theirs"].map((side) => {
          const button = textButton(t, `conflict-${side}-${i}`, "Take this", (_e, cx) => this.choose(cx, conflict, side), { active: choice === side });
          return this.box(t, name(side), conflict[side], choice === side || choice === "both", button).flex_1().min_w(0);
        })))
      .child(this.code(t, after, t.dim));
  }

  box(t, title, lines, taken, ...aside) {
    return v_flex().flex_none().overflow_hidden().rounded(6).border(1).border_color(taken ? t.accent : t.border)
      .child(h_flex().h(36).pl(10).pr(4).gap(6).items_center().bg(t.raised)
        .child(div().flex_1().min_w(0).truncate().text_size(12).font_semibold().text_color(taken ? t.accent : t.foreground).child(title))
        .children(aside))
      .child(lines.length ? this.code(t, lines, t.foreground) : emptyNote("Nothing here: these lines aren't on this side."));
  }

  /** Long lines wrap, since a side cut short can't be compared. */
  code(t, lines, color) {
    const line = (text, tint) => div().min_h(18).text_color(tint).child(text || " ");
    const shown = lines.slice(0, MAX_LINES).map((text) => {
      const plain = text.replace(/\r?\n$/, "").replaceAll("\t", "    ");
      return line(plain.length > MAX_CHARS ? `${plain.slice(0, MAX_CHARS)}…` : plain, color);
    });
    const hidden = lines.length - MAX_LINES;
    return v_flex().flex_none().px(10).py(4).font_family(settings().font_family).text_size(12)
      .children(shown)
      .children(hidden > 0 ? [line(`… ${hidden} more lines not shown`, t.dim)] : []);
  }

  /** Which version of the file to keep, if any. */
  whole(t, file) {
    const { names, versions, ways, conflicts, unreadable, stray } = file;
    const label = { asis: "Keep it as it is in the folder now", ours: `Keep the version from ${names.ours}`, theirs: `Keep the version from ${names.theirs}`, delete: "Delete the file" };
    const note = (text, color = t.muted) => div().text_size(12).text_color(color).child(text);
    return [
      v_flex().id("conflict-whole").flex_1().min_h(0).overflow_y_scrollbar().p(14).gap(8)
        .child(div().text_size(13).text_color(t.foreground).child(whatHappened(versions, names)))
        .children(unreadable ? [note(UNREADABLE)] : [])
        .children(conflicts.length ? [note("This replaces everything in the file, with anything already fixed in it.")] : [])
        .children(stray.length ? [note(`${strayNote(stray)} Edit it in a terminal to keep both sides.`, t.blocked)] : [])
        .children(ways.includes("asis") ? [note("It has been edited since the conflict. Any other choice here loses those edits.")] : [])
        .children(ways.map((way) => h_flex().child(textButton(t, `conflict-file-${way}`, label[way], (_e, cx) => {
          this.way = way;
          cx.notify();
        }, { active: this.way === way })))),
      this.footer(t, "", ...(conflicts.length ? [this.switcher(t, "Back to its conflicts")] : []), textButton(t, "conflict-resolve", "Save and mark resolved", (_e, cx) => {
        const { way } = this;
        this.run(cx, (repo) => settleWhole(repo, file, way), true);
        cx.notify();
      }, { primary: true, disabled: this.busy || !this.way })),
    ];
  }

  footer(t, said, ...buttons) {
    return h_flex().flex_none().p(12).gap(8).items_center().border_t(1).border_color(t.border)
      .child(div().flex_1().min_w(0).text_size(11).text_color(t.muted).child(said))
      .children(buttons);
  }
}
