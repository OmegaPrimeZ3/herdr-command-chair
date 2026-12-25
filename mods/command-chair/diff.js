// Diffs in a dialog: a file's changes, whose hunks can be staged one by one, or all of a commit's.
// Lines of code can be commented on.

import { div, uniform_list } from "gpui-kit";
import { VirtualListScrollHandle, h_flex, v_flex, v_virtual_list } from "gpui-base";
import { closeOverlay, props, settings, theme } from "herdr";
import { parseDiff } from "./difftext.js";
import { MONO, emptyNote, fileLabel, iconButton, notice } from "./kit.js";
import { CLEAR, tint } from "./looks.js";
import { NotesBar } from "./notesbar.js";
import { readDiff } from "./repo.js";
import { linesOf, movable, moveHunk } from "./stagehunk.js";

// These limit what's drawn, never what's staged.
export const MAX_LINES = 5000;
const MAX_CHARS = 400;
const LINE_PX = 20;
const SETTLE_MS = 500;

/** Where a file starts. One past the limit is at the row that says so. */
const rowOf = (file) => Math.min(file.at, MAX_LINES);

export class DiffRole {
  init(cx) {
    this.asked = props(); // { title, repo, what, overlay }
    this.scroll = VirtualListScrollHandle.new();
    this.top = 0; // The first line on screen.
    this.bottom = 0;
    this.notes = this.makeNotes({
      run: (cx, action) => this.run(cx, action),
      jump: (at) => this.scroll.scroll_to_item(Math.min(at, MAX_LINES)),
    });
    this.run(cx, () => {});
  }

  /** The comments at the bottom, and where they can go. A pull request's dialog has its own. */
  makeNotes(actions) {
    return new NotesBar(this.asked.repo, this.asked.what, actions);
  }

  readText(repo, what) {
    return readDiff(repo, what);
  }

  /** Buttons before the one that closes. */
  headerButtons() {
    return [];
  }

  /** Keeps what's typed and not added yet. */
  close() {
    this.notes.close();
  }

  /** Does `action`, then reads the diff, whether or not it worked. */
  run(cx, action) {
    const { repo, what } = this.asked;
    this.busy = true;
    cx.spawn(async (cx) => {
      this.problem = await failure(action(repo, what));
      this.error = await failure(this.readText(repo, what).then((text) => this.show(what, text)));
      this.busy = false;
      this.readAt = Date.now();
      cx.notify();
    });
  }

  show(what, text) {
    this.lines = linesOf(text);
    this.files = parseDiff(this.lines);
    this.hunks = new Map(movable(what, this.files)?.hunks.map((h) => [h.at, h]));
    this.picked = null; // The file last jumped to.
    return this.notes.read(this.files);
  }

  render() {
    const t = theme();
    this.notes.refresh();
    return v_flex().size_full().bg(t.popover)
      .child(this.header(t))
      .children(this.problem ? [notice(t, this.problem, "blocked")] : [])
      .child(this.content(t))
      .children(this.notes.render(t, this.busy));
  }

  header(t) {
    const { title, overlay } = this.asked;
    return h_flex().flex_none().h(40).pl(14).pr(8).gap(8).items_center().border_b(1).border_color(t.border)
      .child(div().flex_1().min_w(0).truncate().text_size(13).font_semibold().text_color(t.foreground).child(title))
      .children(this.headerButtons(t))
      .child(iconButton("diff-close", "mods/workspace-chrome/x.svg", "Close", false, () => closeOverlay(overlay)));
  }

  content(t) {
    if (this.error) return notice(t, this.error, "blocked");
    if (!this.lines) return emptyNote("Reading…");
    const { file, staged } = this.asked.what;
    if (!this.lines.length) return emptyNote(file ? `Nothing left to ${staged ? "unstage" : "stage"}.` : "No text changes.");
    // The list of files comes second, on the left: by then the lines have said which are on screen.
    return div().flex().flex_row_reverse().flex_1().min_h(0)
      .child(div().flex_1().min_w(0).h_full().py(6).child(this.text(t, staged ? "Unstage hunk" : "Stage hunk")))
      .children(this.files.length > 1 ? [this.fileList(t)] : []);
  }

  text(t, verb) {
    const hidden = this.lines.length - MAX_LINES;
    return v_virtual_list("diff-lines", Math.min(this.lines.length, MAX_LINES + 1), LINE_PX, String, ({ start, end }) => {
      this.top = start;
      this.bottom = end;
      return this.lines.slice(start, end).map((line, i) => {
        const at = start + i;
        if (at === MAX_LINES) return this.line(t, `… ${hidden} more lines not shown`);
        if (this.hunks.has(at)) return this.hunkLine(t, line, verb);
        return this.notes.canNote(at) ? this.codeLine(t, line, this.notes.marks.has(at)) : this.line(t, line);
      });
    }).size_full().track_scroll(this.scroll).on_item_click((key, cx) => this.click(cx, Number(key)));
  }

  click(cx, at) {
    if (at >= MAX_LINES) return;
    if (this.hunks.has(at)) this.move(cx, this.hunks.get(at));
    else this.notes.pick(at, cx);
  }

  /** One that can be commented on. A comment shows as a mark at its left edge. */
  codeLine(t, line, noted) {
    return h_flex().w_full().h(LINE_PX).cursor_pointer().bg(noted ? t.selected : CLEAR).hover((el) => el.bg(t.hover))
      .child(div().flex_none().w(3).h_full().bg(noted ? t.accent : CLEAR))
      .child(this.line(t, line).flex_1().min_w(0).truncate().px(11));
  }

  line(t, line) {
    const look = { "+": [t.done, tint(t.done, "14")], "-": [t.blocked, tint(t.blocked, "14")], "@": [t.accent, CLEAR] }[line[0]] ?? [t.muted, CLEAR];
    const shown = line.slice(0, MAX_CHARS).replaceAll("\t", "    ");
    return div().h(LINE_PX).px(14).whitespace_nowrap().font_family(settings().font_family).text_size(12).text_color(look[0]).bg(look[1]).child(shown || " ");
  }

  /** A virtual list only takes clicks for a whole row, so the whole row is the button. */
  hunkLine(t, line, verb) {
    return h_flex().w_full().h(LINE_PX).pr(14).items_center().cursor_pointer().hover((el) => el.bg(t.hover))
      .child(this.line(t, line).flex_1().min_w(0).truncate())
      .child(div().flex_none().h(18).px(8).flex().items_center().rounded(4).border(1).border_color(t.input).text_size(11).text_color(this.busy ? t.dim : t.foreground).child(verb));
  }

  move(cx, hunk) {
    // After one is moved the next takes its place, where a double click would move it too.
    if (!hunk || this.busy || Date.now() - this.readAt < SETTLE_MS) return;
    this.run(cx, (repo, what) => moveHunk(repo, what, hunk));
    cx.notify();
  }

  fileList(t) {
    return div().flex_none().w(220).h_full().py(6).border_r(1).border_color(t.border).child(
      uniform_list("diff-files", this.files.length, String, ({ start, end }) => {
        const current = this.fileInView();
        return this.files.slice(start, end).map((file) => this.fileRow(t, file, file === current));
      }).size_full().on_item_click((key, cx) => {
        this.picked = this.files[Number(key)];
        this.scroll.scroll_to_item(rowOf(this.picked));
        cx.notify();
      }));
  }

  /** The file at the top, or the one jumped to: one near the end can't reach the top. */
  fileInView() {
    const { picked, top, bottom } = this;
    if (picked && rowOf(picked) >= top && rowOf(picked) < bottom) return picked;
    return this.files.findLast((f) => f.at <= top);
  }

  fileRow(t, file, current) {
    const count = (sign, n, color) => (n ? [div().flex_none().text_color(color).child(`${sign}${n}`)] : []);
    return h_flex().w_full().h(26).px(10).gap(6).items_center().cursor_pointer().bg(current ? t.selected : CLEAR).hover((el) => el.bg(t.hover))
      .children(fileLabel(t, file, 110))
      .child(h_flex().flex_none().gap(4).text_size(11).font_family(MONO).text_color(t.dim)
        .children(file.binary ? ["binary"] : [...count("+", file.added, t.done), ...count("−", file.removed, t.blocked)]));
  }
}

/** What went wrong with `work`, or null. */
async function failure(work) {
  try {
    await work;
    return null;
  } catch (e) {
    return String(e?.message ?? e);
  }
}
