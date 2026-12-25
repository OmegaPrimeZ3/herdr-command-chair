// Panels folded to their header. The layout's own sizes are the record of it, so
// dragging a folded panel open unfolds it.

import { layout, run, setShared, shared } from "herdr";
import { FOLDED_PX } from "./kit.js";
import { findNode, hidden } from "./layouttree.js";

const SIZES = "command-chair.sizes"; // What each folded panel goes back to.
// These two share a column with nothing else to fill it: one of them has to.
const PARTNER = { git: "issues", issues: "git" };

const sizeOf = (id) => findNode(layout(), id)?.size;
export const isFolded = (id) => sizeOf(id)?.px <= FOLDED_PX + 1;
export const canFold = (id) => !PARTNER[id] || !hidden(PARTNER[id]);

export function unfold(id) {
  if (isFolded(id)) run("layout.resize", { id, ...(shared(SIZES)?.[id] ?? { weight: 1 }) });
}

export function toggleFold(id) {
  if (isFolded(id)) {
    unfold(id);
    return;
  }
  if (!canFold(id)) return;
  const { px, weight } = sizeOf(id) ?? {};
  setShared(SIZES, { ...shared(SIZES), [id]: px ? { px } : { weight: weight ?? 1 } });
  run("layout.resize", { id, px: FOLDED_PX });
  if (PARTNER[id]) unfold(PARTNER[id]);
}

/** The other panel of a column has to fill it when this one goes. */
export function fillFor(id) {
  if (PARTNER[id]) unfold(PARTNER[id]);
}
