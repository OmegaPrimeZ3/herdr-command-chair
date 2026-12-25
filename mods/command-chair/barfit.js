// What the title bar and the view header have room for, by their own width. Pure.

import { plural } from "./words.js";

export const TAB_PX = 76; // The least a tab is given, unless its name is short.
const GAP_PX = 4; // Between the tabs and what follows them.
const NEW_PX = 28; // The + after the tabs.
const MORE_PX = 76; // "<n> more".
const MARKS = ["blocked", "error", "done", "working"];

/**
 * Count words go first, then the name, button labels and the long alert, then the counts.
 * `width` is undefined until the bar has been measured.
 */
export function barShows(width = Infinity) {
  return { words: width >= 1500, roomy: width >= 1200, counts: width >= 900 };
}

/** Which of `count` tabs a row `room` wide shows, by index, and which go behind "more". */
export function tabFit(room = Infinity, count, active) {
  const all = Array.from({ length: count }, (_, i) => i);
  const each = TAB_PX + GAP_PX;
  if (count * each <= room - NEW_PX) return { shown: all, more: [] };
  const fit = Math.max(1, Math.floor((room - NEW_PX - MORE_PX - GAP_PX) / each));
  const shown = all.slice(0, fit);
  if (active >= fit) shown[fit - 1] = active;
  return { shown, more: all.filter((i) => !shown.includes(i)) };
}

/** The most urgent of these statuses, for the "more" button. */
export const moreMark = (statuses) => MARKS.find((status) => statuses.includes(status));

/** The bar's counts, those above zero, from countByStatus(). Those waiting are the alert's. */
export function tallies(counts) {
  return ["error", "working", "done", "idle"].filter((status) => counts[status]).map((status) => ({
    status,
    count: counts[status],
    text: status === "error" ? plural(counts[status], "error") : `${counts[status]} ${status}`,
  }));
}

/** "full": every view labelled. "short": the shown one. "menu": one button for all four. */
export function headerSize(width = Infinity) {
  if (width >= 800) return "full";
  return width >= 640 ? "short" : "menu";
}

/** Whether the timeline's four ranges are one button. Expanded, the header also says "Show terminals". */
export const rangesFold = (width = Infinity, expanded) => width < (expanded ? 900 : 640);

/** Whether the board's filters take a row of their own. */
export const boardWraps = (width = Infinity) => width < 400;
