// Finds the conflicts in a file's text, and puts the text back together once sides
// are chosen. Pure: no Herdr, so it runs in Node's tests.

// Seven of a character, or more: Git uses longer ones when a conflict could hold another.
const MARKER = /^(<{7,}|\|{7,}|={7,}|>{7,})(?: ([^\r\n]*))?\r?\n?$/;

function markerOf(line) {
  const found = MARKER.exec(line);
  return found && { kind: found[1][0], size: found[1].length, label: found[2] ?? "" };
}

/** Lines with their ends, so that joining them gives back the same text. */
const linesOf = (text) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

/** Whether these lines are somewhere in a side's text. Git may have changed the line ends in between. */
function within(lines, side) {
  const plain = (text) => text.replace(/\r?\n/g, "\n").replace(/\n?$/, "\n");
  return !lines.length || `\n${plain(side)}`.includes(`\n${plain(lines.join(""))}`);
}

/** The markers of the conflict that starts at `start`, or null if it isn't a whole one. */
function frameAt(lines, start) {
  const { kind, size } = markerOf(lines[start]) ?? {};
  if (kind !== "<") return null;
  let base = null;
  const middles = [];
  for (let at = start + 1; at < lines.length; at += 1) {
    const marker = markerOf(lines[at]);
    if (marker?.size !== size) continue;
    if (marker.kind === "<") return null;
    if (marker.kind === "|" && !middles.length) base ??= at;
    if (marker.kind === "=") middles.push(at);
    if (marker.kind === ">" && middles.length) return { start, base, middles, end: at };
  }
  return null;
}

/** The conflict in a frame, or null when a side has a line like "=======" and there's no telling which one splits it. */
function conflictIn(lines, { start, base, middles, end }, sides) {
  const label = (at) => markerOf(lines[at]).label;
  const splits = middles.map((middle) => ({
    at: start,
    lines: lines.slice(start, end + 1),
    ours: lines.slice(start + 1, base ?? middle),
    base: base === null ? null : lines.slice(base + 1, middle),
    theirs: lines.slice(middle + 1, end),
    labels: { ours: label(start), theirs: label(end) },
  }));
  if (splits.length === 1) return splits[0];
  const fitting = sides ? splits.filter((s) => within(s.ours, sides.ours) && within(s.theirs, sides.theirs)) : [];
  return fitting.length === 1 ? fitting[0] : null;
}

/**
 * A conflicted file's text as { parts, conflicts, stray }. `parts` are in order: { lines } for
 * text outside conflicts, and for a conflict also { at, ours, theirs, base, labels }, where `at`
 * is its first line, counted from 0, and `base` is null unless Git was set to show it. `stray` are the
 * numbers of lines that look like left over markers, counted from 1. `sides` is { ours, theirs },
 * each side's whole file, if there are both: a marker one of them has is part of what it says.
 */
export function parseConflicts(text, sides = null) {
  const lines = linesOf(text);
  const parts = [];
  const stray = [];
  const known = new Set(sides ? [...linesOf(sides.ours), ...linesOf(sides.theirs)].map((l) => l.trimEnd()) : []);
  const keep = (from, to) => {
    if (!parts.length || parts.at(-1).ours) parts.push({ lines: [] });
    for (let at = from; at < to; at += 1) {
      parts.at(-1).lines.push(lines[at]);
      if (["<", ">"].includes(markerOf(lines[at])?.kind) && !known.has(lines[at].trimEnd())) stray.push(at + 1);
    }
  };
  for (let at = 0; at < lines.length;) {
    const frame = frameAt(lines, at);
    const end = frame ? frame.end + 1 : at + 1;
    const whole = frame && lines.slice(at, end);
    // Its first line being in a side is quick to tell, in a long file with many conflicts.
    const quoted = frame && known.has(lines[at].trimEnd()) && (within(whole, sides.ours) || within(whole, sides.theirs));
    const conflict = frame && !quoted ? conflictIn(lines, frame, sides) : null;
    if (conflict) parts.push(conflict);
    else keep(at, end);
    at = end;
  }
  return { parts, conflicts: parts.filter((p) => p.ours), stray };
}

/** The file's text with each conflict in `choices` settled as "ours", "theirs" or "both". The rest keep their markers. */
export function settle(parts, choices) {
  return parts.flatMap((part) => {
    const choice = choices.get(part);
    if (!choice) return part.lines;
    return choice === "both" ? [...part.ours, ...part.theirs] : part[choice];
  }).join("");
}

/** Up to `count` lines on each side of a conflict. Lines between two conflicts are only given once. */
export function around(parts, conflict, count) {
  const at = parts.indexOf(conflict);
  const text = (part) => (part && !part.ours ? part.lines : []);
  const before = text(parts[at - 1]);
  const taken = at > 1 ? count : 0; // By the conflict above.
  return { before: before.slice(Math.max(taken, before.length - count)), after: text(parts[at + 1]).slice(0, count) };
}

/** What to call a side, from Git's label for it. `branch` is the checked out one, or null. */
export function sideName(label, branch) {
  if (label === "Stashed changes") return "the stash";
  return label.replace(/^refs\/(heads|remotes)\//, "").replace(/^(HEAD|Updated upstream)(?=:|$)/, branch ?? "HEAD");
}

/** What happened to a file, from the versions Git's index has of it: base, ours and theirs. */
export function whatHappened({ base, ours, theirs }, names) {
  if (ours && theirs) return `${base ? "Changed" : "Added"} on both ${names.ours} and ${names.theirs}.`;
  if (base && ours) return `Deleted on ${names.theirs}, changed on ${names.ours}.`;
  if (base && theirs) return `Deleted on ${names.ours}, changed on ${names.theirs}.`;
  if (base) return "Renamed or deleted on both sides. If it was renamed, the new names are conflicts of their own.";
  return `Only ${ours ? names.ours : names.theirs} has a file by this name. It may be called something else on the other side.`;
}
