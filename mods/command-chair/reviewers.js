// Which terminals hold reviewers. A reviewer is told to change nothing, so it's
// never taken for the agent working in its checkout. Its tab's name only finds it
// the first time: from then on it's known by its ids, whatever it's renamed to.

import { agents, setShared, shared, spaces } from "herdr";

const KEPT = "command-chair.reviewers"; // [{ name, tab, terminal }], the newest last.
const MAX = 100;

const all = () => shared(KEPT) ?? [];
export const markReviewer = (name) => setShared(KEPT, [...all(), { name, tab: null, terminal: null }].slice(-MAX));

function matches({ name, tab, terminal }, agent) {
  if (terminal) return agent.address === terminal;
  return tab ? agent.tab === tab : agent.tab_name === name;
}

export const isReviewer = (agent) => all().some((r) => matches(r, agent));

const tabsNow = () => spaces().flatMap((space) => (space.tabs ?? []).map((tab) => ({ space, tab })));

/** Records the ids of those seen for the first time. Not to be called while drawing. */
export function identify() {
  let found = false;
  const next = all().map((r) => {
    if (r.terminal) return r;
    const tab = r.tab ?? tabsNow().find((t) => t.tab.name === r.name)?.tab.id ?? null;
    const terminal = (tab && agents().find((a) => a.tab === tab)?.address) ?? null;
    if (tab === r.tab && terminal === r.terminal) return r;
    found = true;
    return { ...r, tab, terminal };
  });
  if (found) setShared(KEPT, next);
}

/** The reviewer first called `name`: its tab as { space, id } and its agent, each null once gone. */
export function reviewerAt(name) {
  const kept = all().find((r) => r.name === name) ?? { name, tab: null, terminal: null };
  const agent = agents().find((a) => matches(kept, a)) ?? null;
  // Moved to another tab, it's where its agent is.
  const at = tabsNow().find(({ tab }) => (agent?.tab ? tab.id === agent.tab : kept.tab ? tab.id === kept.tab : tab.name === name));
  return { tab: at ? { space: at.space, id: at.tab.id } : null, agent };
}
