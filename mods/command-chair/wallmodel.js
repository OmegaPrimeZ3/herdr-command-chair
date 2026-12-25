// What the wall shows: the order of its tiles, their grid, what of a screen goes
// in one, and when a screen is due to be read again. Pure.

// In the order they're shown. `unknown` is one that's running.
const GROUPS = [
  { status: "blocked", word: "waiting", of: ["blocked"] },
  { status: "error", word: "error", of: ["error"] },
  { status: "working", word: "working", of: ["working", "unknown"] },
  { status: "done", word: "finished", of: ["done"] },
  { status: "idle", word: "idle", of: ["idle"] },
];
const groupOf = (body) => GROUPS.findIndex((g) => g.of.includes(body.status));

export const isFinished = (body) => body.status === "done" || body.status === "idle";

/** [{ status, label }] for the groups that have any. */
export function counts(fleet) {
  return GROUPS.flatMap(({ status, word }, i) => {
    const count = fleet.filter((b) => groupOf(b) === i).length;
    return count ? [{ status, label: `${count} ${word}` }] : [];
  });
}

/**
 * The bodies in the wall's order. `memory` is what the last call returned: a
 * body keeps its place until its group changes, and then goes to the end of the
 * new one, so tiles don't jump about.
 */
export function arrange(fleet, memory) {
  let next = Math.max(0, ...[...memory.values()].map((m) => m.at + 1));
  const kept = new Map(fleet.map((b) => {
    const group = groupOf(b);
    const was = memory.get(b.id);
    return [b.id, was?.group === group ? was : { group, at: next++ }];
  }));
  const place = (b) => kept.get(b.id);
  const bodies = [...fleet].sort((a, b) => place(a).group - place(b).group || place(a).at - place(b).at);
  return { bodies, memory: kept };
}

// ---- the grid

const GAP = 8;
const LEAST = { w: 260, h: 120 };
const COMFORTABLE = { w: 520, h: 300 }; // About 80 columns of terminal text.

/**
 * How `count` tiles go in `w` x `h`: as large as they can all be in view, and
 * when they can't, as many columns as there's room for, scrolling.
 */
export function grid(count, w, h) {
  const most = Math.max(1, Math.min(count, Math.floor((w + GAP) / (LEAST.w + GAP))));
  const shape = (columns) => {
    const rows = Math.ceil(count / columns);
    return {
      columns,
      rows,
      gap: GAP,
      width: Math.floor((w - GAP * (columns - 1)) / columns),
      height: Math.floor((h - GAP * (rows - 1)) / Math.max(1, rows)),
    };
  };
  const size = (g) => Math.min(g.width / COMFORTABLE.w, g.height / COMFORTABLE.h);
  const fitting = Array.from({ length: most }, (_, i) => shape(i + 1)).filter((g) => g.height >= LEAST.h);
  if (!fitting.length) return { ...shape(most), height: LEAST.h };
  // Of two as large, the one with fewer rows.
  return fitting.reduce((best, g) => (size(g) >= size(best) ? g : best));
}

/** [from, to): the tiles of `grid` on screen, `top` px down an area `height` px high. */
export function inView({ columns, height: tile, gap }, count, top, height) {
  const at = (row) => Math.min(count, Math.max(0, row * columns));
  return [at(Math.floor(top / (tile + gap))), at(Math.ceil((top + height) / (tile + gap)))];
}

// ---- a screen in a tile

const ESCAPES = /\x1b\][\s\S]*?(?:\x07|\x1b\\)|\x1b[P^_X][\s\S]*?\x1b\\|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[ -/]*[0-~]/g;
const CONTROLS = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;
const FRAME_EDGE = /^\s*(?:[╭┌╰└][─━]{2,}.*[╮┐╯┘]|[─━]{8,}.*)$/;
const EMPTY_ROW = /^\s*(?:[│┃]\s*)?(?:[>❯›]\s*)?[│┃]?$/; // \s takes the non-breaking space after a prompt.
const PROMPT = /[>❯›]/;
const LONE_PROMPT = /^\s*[>❯›]?$/; // Or a blank line.
const DRAWING = /^[\s─━═╭╮╰╯┌┐└┘│┃]*$/;
const UNDER_INPUT = 6; // Most lines under an input frame for it to be the input.
// Claude Code's lines under its input. Anything else there is kept.
const HINT = /^\s*(?:\? for shortcuts\b|(?:⏵⏵|⏸) .*\(shift\+tab to cycle\)|esc to interrupt\b)/;
const FRAME_ROWS = 3;

/** `lines` without an empty input frame at the bottom, when there's one to be sure of, and its hints. */
function withoutInput(lines) {
  for (let bottom = lines.length - 1; bottom >= Math.max(0, lines.length - 1 - UNDER_INPUT); bottom -= 1) {
    if (!FRAME_EDGE.test(lines[bottom])) continue;
    for (let top = bottom - 2; top >= Math.max(0, bottom - 1 - FRAME_ROWS); top -= 1) {
      const inside = lines.slice(top + 1, bottom);
      if (FRAME_EDGE.test(lines[top]) && inside.every((l) => EMPTY_ROW.test(l)) && inside.some((l) => PROMPT.test(l))) {
        return [...lines.slice(0, top), ...lines.slice(bottom + 1).filter((l) => !HINT.test(l))];
      }
    }
  }
  return lines;
}

function cut(line, columns) {
  if (line.length <= columns) return line;
  const chars = Array.from(line);
  if (chars.length <= columns) return line;
  return DRAWING.test(line) ? chars.slice(0, columns).join("") : `${chars.slice(0, columns - 1).join("")}…`;
}

const trimBottom = (lines) => {
  while (lines.length && LONE_PROMPT.test(lines[lines.length - 1])) lines.pop();
  return lines;
};

/** The lines of a terminal's screen to draw as plain text: its last `lines`, none wider than `columns`. */
export function cleanScreen(text, { lines, columns }) {
  if (lines < 1) return [];
  // A picture in a terminal is lines of this placeholder.
  const words = text.split("\n").filter((l) => !l.includes("\u{10EEEE}")).join("\n");
  const all = words.replace(ESCAPES, "").replace(/\t/g, "  ").replace(CONTROLS, "").split("\n").map((l) => l.trimEnd());
  while (all.length && !all[all.length - 1]) all.pop();
  return trimBottom(withoutInput(all)).slice(-lines).map((l) => cut(l, columns));
}

// ---- reading

const SOON_MS = 3000; // The most often any screen is read.
const QUIET_MS = 15000; // One that has stopped, or couldn't be read.
const QUIET = ["done", "idle", "error"];

/** { due, stamp } for a body whose screen was last read as `last`, { at, stamp, failed }. */
export function dueForRead(body, last, now) {
  const stamp = `${body.status} ${body.since} ${body.activity}`;
  if (!last) return { due: true, stamp };
  const wait = last.failed ? QUIET_MS : last.stamp !== stamp || !QUIET.includes(body.status) ? SOON_MS : QUIET_MS;
  return { due: now - last.at >= wait, stamp };
}
