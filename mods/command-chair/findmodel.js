// What Find anything shows for what's typed: which entries match, in what order,
// and which letters matched. An entry is { id, kind, title, words, rank, waiting?, key? }:
// `words` also match, a lower `rank` comes first within a kind, and typing all of `key` puts it first. Pure.

export const KINDS = ["agent", "space", "issue", "worktree", "branch", "file", "command", "instruction"];
const SIGNS = { ">": "command", "#": "issue", "@": "agent", "/": "file" };
const PER_KIND = 8;
const MOST = 40;
const RECENT = 5;

// How good a match is, the best first. A title beats the other words.
const EXACT_KEY = -1;
const TITLE_START = 0;
const WORDS_START = 1;
const TITLE_INSIDE = 2;
const WORDS_INSIDE = 3;
const LETTERS = 4;

const tokens = (text) => [...text.matchAll(/[\p{L}\p{N}]+/gu)];
const range = (from, length) => Array.from({ length }, (_, i) => from + i);

/** { tier, lit } for one typed word, or null. `lit` are places in the title. */
function matchWord(title, words, word) {
  const start = (text) => tokens(text).find((t) => t[0].startsWith(word));
  const inTitle = start(title);
  if (inTitle) return { tier: TITLE_START, lit: range(inTitle.index, word.length) };
  if (start(words)) return { tier: WORDS_START, lit: [] };
  const inside = title.indexOf(word);
  if (inside >= 0) return { tier: TITLE_INSIDE, lit: range(inside, word.length) };
  return words.includes(word) ? { tier: WORDS_INSIDE, lit: [] } : null;
}

/** Where the letters are, in order. With `starts`, a word's first letter is taken over an earlier one. */
function lettersIn(text, letters, starts) {
  const lit = [];
  let from = 0;
  for (const letter of letters) {
    let at = starts.find((s) => s >= from && text[s] === letter);
    at ??= text.indexOf(letter, from);
    if (at < 0) return null;
    lit.push(at);
    from = at + 1;
  }
  return lit;
}

function match(entry, words) {
  const title = entry.title.toLowerCase();
  const other = entry.words.toLowerCase();
  const each = words.map((word) => matchWord(title, other, word));
  if (each.every(Boolean)) return { tier: Math.max(...each.map((m) => m.tier)), lit: [...new Set(each.flatMap((m) => m.lit))] };
  const letters = words.join("");
  if (letters.length < 2) return null;
  const lit = lettersIn(title, letters, tokens(title).map((t) => t.index)) ?? lettersIn(title, letters, []);
  return lit && { tier: LETTERS, lit };
}

const joined = (text) => tokens(text.toLowerCase()).map((t) => t[0]).join(" ");

/** Nothing typed: the agents, whose ranks go by urgency, then the last places gone to. */
function idle(entries, recent) {
  const agents = entries.filter((e) => e.kind === "agent").sort((a, b) => a.rank - b.rank).slice(0, PER_KIND);
  const gone = recent.map((id) => entries.find((e) => e.id === id)).filter((e) => e && !agents.includes(e));
  return [...agents, ...gone.slice(0, RECENT)].map((e) => ({ ...e, lit: [] }));
}

/** The rows for `typed`. `recent` are the ids last gone to, latest first. */
export function find(entries, typed, recent = []) {
  const text = typed.trim().toLowerCase();
  const only = SIGNS[text[0]];
  const words = tokens(only ? text.slice(1) : text).map((t) => t[0]);
  if (!only && !words.length) return idle(entries, recent);

  const gone = (e) => (recent.includes(e.id) ? recent.indexOf(e.id) : RECENT);
  const found = entries.flatMap((e) => {
    if (only && e.kind !== only) return [];
    const m = words.length ? match(e, words) : { tier: 0, lit: [] };
    if (!m) return [];
    const exact = e.key && joined(e.key) === words.join(" ");
    return [{ ...e, ...m, ...(exact ? { tier: EXACT_KEY } : {}) }];
  }).sort((a, b) => a.tier - b.tier
    || KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind)
    || Boolean(b.waiting) - Boolean(a.waiting)
    || gone(a) - gone(b)
    || a.rank - b.rank);

  const shown = {};
  return found.filter((e) => (shown[e.kind] = (shown[e.kind] ?? 0) + 1) <= PER_KIND).slice(0, MOST);
}

/** `fresh` rows, with those down to the selected one left where `old` had them. */
export function settle(old, fresh, selected) {
  const at = old.findIndex((r) => r.id === selected);
  const now = new Map(fresh.map((r) => [r.id, r]));
  if (at < 0 || !now.has(selected)) return fresh;
  const kept = old.slice(0, at + 1).flatMap((r) => (now.has(r.id) ? [now.get(r.id)] : []));
  const above = new Set(kept.map((r) => r.id));
  return [...kept, ...fresh.filter((r) => !above.has(r.id))];
}

export const remember = (recent, id) => [id, ...recent.filter((other) => other !== id)].slice(0, RECENT);

/** `title` cut into [{ text, on }], `on` for the lit letters. */
export function segments(title, lit) {
  const on = new Set(lit);
  const parts = [];
  for (let i = 0; i < title.length; i += 1) {
    const last = parts.at(-1);
    if (last && last.on === on.has(i)) last.text += title[i];
    else parts.push({ text: title[i], on: on.has(i) });
  }
  return parts;
}
