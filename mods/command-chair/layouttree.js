// Finding things in the shown layout.

import { layout } from "herdr";

export function findNode(node, id) {
  if (!node) return null;
  if (node.id === id) return node;
  for (const child of node.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

export const hidden = (id) => findNode(layout(), id)?.hidden === true;
