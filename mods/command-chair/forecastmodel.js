// Which committed tips to compare, and what a merge-tree result means. Pure.

import { issueKeyOf } from "./issuebranch.js";

export const MAX_PAIRS = 60;
export const pairKey = (a, b) => [a.head, b.head].sort().join(" ");

/** With rename detection off, a move is a deletion and an addition. */
export function parseChanges(text) {
  const fields = text.split("\0");
  const changes = new Map();
  for (let i = 0; i + 1 < fields.length; i += 2) changes.set(fields[i + 1], fields[i]);
  return changes;
}

function indexPaths(changes) {
  const folders = new Set(), removed = new Set(), touched = new Set();
  for (const [path, status] of changes) {
    for (let i = path.indexOf("/"); i >= 0; i = path.indexOf("/", i + 1)) {
      const folder = path.slice(0, i);
      folders.add(folder);
      if (status === "D") removed.add(folder);
      if (status === "D" || status === "A") touched.add(folder);
    }
  }
  return { changes, folders, removed, touched };
}

function overlap(a, b) {
  if (a.size > b.size) return overlap(b, a);
  for (const path of a.keys()) if (b.has(path)) return true;
  return false;
}

function mayConflict(a, b) {
  return overlap(a.changes, b.changes) || overlap(a.folders, b.changes) || overlap(b.folders, a.changes)
    || overlap(a.removed, b.touched) || overlap(b.removed, a.touched);
}

export function pairs(trunk, trees, files) {
  if (!trunk?.head) return [];
  const open = trees.filter(t => t.progress === "open" && t.head && t.head !== trunk.head && t.branch && t.branch !== trunk.name);
  const plan = open.slice(0, MAX_PAIRS).map(tree => [tree, trunk]);
  const current = open.filter(t => t.current);
  if (plan.length >= MAX_PAIRS || current.some(tree => files(tree) === undefined)) return plan;
  const indexes = current.map(tree => indexPaths(files(tree) ?? new Map()));
  for (let i = 0; i < current.length; i++) {
    for (let j = i + 1; j < current.length; j++) {
      if (plan.length >= MAX_PAIRS) return plan;
      if (current[i].head !== current[j].head && mayConflict(indexes[i], indexes[j])) plan.push([current[i], current[j]]);
    }
  }
  return plan;
}

export function parseMerge({ code, stdout }) {
  const [tree, ...paths] = stdout.split("\0");
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(tree) || paths.pop() !== "") return null;
  if (code === 0 && !paths.length) return [];
  return code === 1 && paths.length && paths.every(Boolean) ? paths : null;
}

export function warning(other, files) {
  const text = "Conflicts with " + (other.name ?? issueKeyOf(other.branch) ?? other.branch);
  const shown = files.slice(0, 5);
  if (files.length > 5) shown.push(`and ${files.length - 5} more`);
  return { text, tip: [text + " as committed", ...shown].join("\n") };
}
