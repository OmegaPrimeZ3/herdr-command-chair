// The timeline's facts: who was in what state from when to when, and what a
// range of it shows. Pure.
//
// A span is { id, name, parent, program, status, from, to }. `to` is null while
// it goes on. `cut` marks one that ended only because nothing was watching.

export const RANGES = [
  { id: "15m", label: "15 min", ms: 15 * 60000 },
  { id: "1h", label: "1 h", ms: 3600000 },
  { id: "4h", label: "4 h", ms: 4 * 3600000 },
  { id: "24h", label: "24 h", ms: 24 * 3600000 },
];
/** The shared key the picked range is kept under. */
export const RANGE_KEY = "command-chair.timeline-range";
export const rangeOf = (id) => RANGES.find((range) => range.id === id) ?? RANGES[1];

export const DAY_MS = 86400000;
export const MOST_SPANS = 2000;

const span = (b, status, from, to) =>
  ({ id: b.id, name: b.name, parent: b.parent ?? null, program: b.program ?? null, status, from, to });

/** Drops what ended over a day ago, then the oldest ended ones over the limit. */
export function prune(spans, now) {
  const recent = spans.filter((s) => s.to === null || s.to >= now - DAY_MS);
  const over = recent.length - MOST_SPANS;
  if (over <= 0) return recent;
  const oldest = new Set(recent.filter((s) => s.to !== null).sort((a, b) => a.to - b.to).slice(0, over));
  return recent.filter((s) => !oldest.has(s));
}

/** The spans after a look at the fleet. The same array when nothing changed. */
export function observe(spans, fleet, now) {
  // Nearly every look finds nothing new, so that much is told without copying anything.
  const open = new Map();
  for (const s of spans) if (s.to === null) open.set(s.id, s);
  const same = (b, s) => s && s.status === b.status && s.name === b.name && s.parent === (b.parent ?? null);
  if (open.size === fleet.length && fleet.every((b) => same(b, open.get(b.id)))) return spans;
  const bodies = new Map(fleet.map((b) => [b.id, b]));
  const going = new Set();
  const next = spans.map((s) => {
    if (s.to !== null) return s;
    const b = bodies.get(s.id);
    if (b?.status !== s.status) return { ...s, to: now };
    going.add(s.id);
    return { ...s, name: b.name, parent: b.parent ?? null };
  });
  const latest = new Map(next.map((s) => [s.id, s]));
  for (const b of fleet) {
    if (going.has(b.id)) continue;
    const last = latest.get(b.id);
    if (last?.cut) next.push(span(b, "away", last.to, now));
    next.push(span(b, b.status, now, null));
  }
  return prune(next, now);
}

/** After nothing was watching since `seen`: what was going on ended there, as far as anyone knows. */
export function resume(spans, seen) {
  return spans.map((s) => (s.to === null ? { ...s, to: Math.max(s.from, seen), cut: true } : s));
}

const end = (s) => s.to ?? Infinity;

/** What's left of `s` in the time `other` doesn't cover. */
function outside(s, other) {
  if (other.from >= end(s) || end(other) <= s.from) return [s];
  const { cut, ...plain } = s;
  return [
    ...(s.from < other.from ? [{ ...plain, to: other.from }] : []),
    ...(end(other) < end(s) ? [{ ...s, from: end(other) }] : []),
  ];
}

/**
 * This copy's spans, filled in with what another copy recorded and this one
 * didn't. None of theirs may still be going on. A gap gives way to a record.
 */
export function merge(mine, theirs) {
  const kept = new Map(); // Each agent's, none overlapping.
  const all = [...mine, ...theirs];
  for (const s of [...all.filter((s) => s.status !== "away"), ...all.filter((s) => s.status === "away")]) {
    const have = kept.get(s.id) ?? [];
    let left = s.to === null || s.to > s.from ? [s] : [];
    for (const other of have) {
      if (!left.length) break;
      left = left.flatMap((piece) => outside(piece, other));
    }
    kept.set(s.id, have.concat(left));
  }
  return [...kept.values()].flat().sort((a, b) => a.from - b.from);
}

// ---- keeping it

/** As text. What doesn't change about an agent is written once. */
export function pack(spans, seen) {
  const who = Object.fromEntries(spans.map((s) => [s.id, [s.name, s.parent, s.program]]));
  return JSON.stringify({ v: 1, seen, who, spans: spans.map((s) => [s.id, s.status, s.from, s.to, ...(s.cut ? [1] : [])]) });
}

export function unpack(text) {
  try {
    const { v, seen, who, spans } = JSON.parse(text);
    if (v !== 1) throw new Error("another version");
    return {
      seen,
      spans: spans.map(([id, status, from, to, cut]) => {
        const [name, parent, program] = who[id];
        return { id, name, parent, program, status, from, to, ...(cut ? { cut: true } : {}) };
      }),
    };
  } catch {
    return { spans: [], seen: null };
  }
}

// ---- showing it

/**
 * One row per agent seen between `from` and `to`, in order of appearance, helpers
 * under their parent: { id, name, parent, program, depth, stretches, totals }.
 * A stretch's `from` and `to` are cut to the range; `start` and `length` are its own.
 */
export function rows(spans, from, to) {
  const found = new Map();
  for (const s of [...spans].sort((a, b) => a.from - b.from)) {
    const end = s.to ?? to;
    const stretch = { status: s.status, from: Math.max(s.from, from), to: Math.min(end, to), start: s.from, length: end - s.from };
    if (stretch.to <= stretch.from) continue;
    const row = found.get(s.id) ?? { id: s.id, stretches: [], totals: {} };
    Object.assign(row, { name: s.name, parent: s.parent, program: s.program });
    row.stretches.push(stretch);
    row.totals[s.status] = (row.totals[s.status] ?? 0) + stretch.to - stretch.from;
    found.set(s.id, row);
  }
  const under = new Map();
  for (const row of found.values()) {
    const parent = found.has(row.parent) ? row.parent : null;
    if (!under.has(parent)) under.set(parent, []);
    under.get(parent).push(row);
  }
  const ordered = [];
  const visit = (parent, depth) => {
    for (const row of under.get(parent) ?? []) {
      ordered.push({ ...row, depth });
      visit(row.id, depth + 1);
    }
  };
  visit(null, 0);
  return ordered;
}

/** How long people were waited for in all, and the longest single wait, { name, ms } or null. */
export function summary(list) {
  let waited = 0;
  let longest = null;
  for (const { name, stretches } of list) {
    for (const s of stretches) {
      if (s.status !== "blocked") continue;
      const ms = s.to - s.from;
      waited += ms;
      if (!longest || ms > longest.ms) longest = { name, ms };
    }
  }
  return { waited, longest };
}

export function duration(ms) {
  if (ms < 60000) return `${Math.max(1, Math.round(ms / 1000))} sec`;
  const minutes = Math.round(ms / 60000);
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} h${rest ? ` ${rest} min` : ""}`;
}

export function sentence({ waited, longest }) {
  if (!longest) return "No agent has had to wait for you.";
  return `Waited for you ${duration(waited)} in all. Longest: ${longest.name}, ${duration(longest.ms)}.`;
}

const STEPS = [1, 5, 15, 60, 240].map((minutes) => minutes * 60000);
const MOST_MARKS = 6;

/** Round local times to mark between `from` and `to`. */
export function ticks(from, to) {
  const step = STEPS.find((s) => (to - from) / s <= MOST_MARKS) ?? STEPS.at(-1);
  const offset = new Date(from).getTimezoneOffset() * 60000;
  const marks = [];
  for (let at = Math.ceil((from - offset) / step) * step + offset; at < to; at += step) marks.push(at);
  return marks;
}
