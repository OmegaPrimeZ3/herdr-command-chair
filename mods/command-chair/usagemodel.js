// How full an agent's context is and what it has used: from what is read out of its
// log to the numbers and words shown. Pure.

const NEARLY_FULL = 80; // Percent.

const rows = (output) => output.split("\n").filter(Boolean).map((line) => line.split(" "));
const consumedIn = (found) => Number(found.find(([kind]) => kind === "N")?.[1] ?? 0);

/** What CLAUDE_LINES printed. */
export function claudeRead(output) {
  const found = rows(output);
  const events = found.filter(([kind]) => kind === "R" || kind === "C")
    .map(([kind, id, side, context, spent]) => (kind === "C" ? { compacted: true } : { id, side: side === "1", context: Number(context), spent: Number(spent) }));
  return { events, consumed: consumedIn(found) };
}

/** The main agent's context after these: null if just compacted, undefined if they don't say. */
export function lastContext(events) {
  const last = events.findLast((e) => e.compacted || !e.side);
  return last && (last.compacted ? null : last.context);
}

/** Adds to `log.total`, counting a reply once however many lines it was written as. */
export function addSpent(log, events) {
  for (const { id, spent } of events) {
    if (!id) continue;
    log.total += spent - (log.spent.get(id) ?? 0);
    log.spent.set(id, spent);
  }
}

/** What CODEX_LINES printed: the newest counts, or null. */
export function codexRead(output) {
  const last = rows(output).findLast(([kind]) => kind === "T");
  if (!last) return null;
  const [total, context, window] = last.slice(1).map(Number);
  return { total, context, window };
}

/** 812, "182k", "1.4M". */
export function tokens(n) {
  if (n < 1000) return String(n);
  return n < 999500 ? `${Math.round(n / 1000)}k` : `${(n / 1e6).toFixed(1)}M`;
}

const rounded = (n) => {
  if (n == null) return null;
  if (n < 1000) return n;
  return n < 999500 ? Math.round(n / 1000) * 1000 : Math.round(n / 1e5) * 1e5;
};

/** { context, percent, total } as precise as shown, so it only changes when what's on screen does. Null for nothing. */
export function shownUsage({ context = null, window, total = null }) {
  if (context == null && total == null) return null;
  const percent = context != null && window ? Math.min(100, Math.floor((context * 100) / window)) : null;
  return { context: rounded(context), percent, total: rounded(total) };
}

export const nearlyFull = (usage) => (usage?.percent ?? 0) >= NEARLY_FULL;

export function usageLine({ context, percent, total }) {
  return [
    percent != null && `${percent}% full`,
    context != null && `${tokens(context)} in context`,
    total != null && `${tokens(total)} used`,
  ].filter(Boolean).join(" · ");
}
