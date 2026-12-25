// The log's entries, latest first: how many are kept and how they're shown. Pure.

const PER_AGENT = 20; // So a busy one doesn't push the others out.
const IN_ALL = 200;

export function addEntries(entries, fresh) {
  const count = new Map();
  return [...fresh, ...entries].filter((e) => {
    count.set(e.id, (count.get(e.id) ?? 0) + 1);
    return count.get(e.id) <= PER_AGENT;
  }).slice(0, IN_ALL);
}

/** "14:05". */
export function clock(at) {
  const d = new Date(at);
  return [d.getHours(), d.getMinutes()].map((n) => String(n).padStart(2, "0")).join(":");
}

/** One group per agent, by its latest entry: [{ latest, earlier }]. */
export function byAgent(entries) {
  const groups = new Map();
  for (const e of entries) {
    if (groups.has(e.id)) groups.get(e.id).earlier.push(e);
    else groups.set(e.id, { latest: e, earlier: [] });
  }
  return [...groups.values()];
}
