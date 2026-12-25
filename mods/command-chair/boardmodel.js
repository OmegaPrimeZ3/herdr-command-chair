// Which column each piece of work is in, from its issue, worktree, agents and
// pull request. Nothing is stored: the board is worked out again each time. Pure.

import { issueKeyOf } from "./issuebranch.js";
import { prState } from "./prmodel.js";
import { plural } from "./words.js";

const COLUMNS = [
  { id: "todo", title: "To do" },
  { id: "working", title: "Working" },
  { id: "needs", title: "Needs you" },
  { id: "ready", title: "Ready to review" },
  { id: "review", title: "In review" },
  { id: "merged", title: "Merged" },
];

const URGENCY = ["blocked", "error", "working", "done", "idle", "unknown"];
const rank = (agent) => URGENCY.indexOf(agent.status);
// One of these says an agent started a moment ago isn't at work any more.
const SETTLED = ["done"];

const hasWork = (tree) => tree.changed > 0 || tree.commits > 0;

/** "+2 files, 1 commit", or "" for a worktree with nothing of its own. */
export function factsText(tree) {
  return [tree?.changed > 0 && `+${plural(tree.changed, "file")}`, tree?.commits > 0 && plural(tree.commits, "commit")].filter(Boolean).join(", ");
}

/** "Fix the cart" from issue/9/fix-the-cart; any other branch, or folder, as it is. */
function titleOf({ branch, path }) {
  if (!issueKeyOf(branch)) return branch ?? path.split("/").pop();
  const words = branch.split("/").slice(2).join(" ").replace(/-+/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function columnOf({ tree, agent, pr, starting, run }) {
  if (tree?.progress === "merged" || pr?.landed) return "merged";
  if (pr?.pr.state === "OPEN") return "review";
  if (agent?.status === "blocked" || agent?.status === "error") return "needs";
  // Between steps its agent is idle, though nothing is the person's to do yet.
  if (run?.state === "going") return "working";
  if (run?.state === "ready" && agent?.status !== "working") return "ready";
  if (agent?.status === "working" || (starting && !SETTLED.includes(agent?.status))) return "working";
  return tree && hasWork(tree) ? "ready" : "todo";
}

/** A pull request that is over, and lacks commits made here, says nothing about the work now. */
const current = (pr) => (pr && (pr.pr.state === "OPEN" || pr.landed) ? pr : null);

function cardOf({ issue, key, tree, agents, pr, started, run }) {
  const agent = [...agents].sort((a, b) => rank(a) - rank(b))[0] ?? null;
  const shown = current(pr);
  return {
    id: tree?.path ?? key,
    key,
    title: issue?.title ?? titleOf(tree),
    labels: issue?.labels ?? [],
    issue: issue ?? null,
    tree: tree ?? null,
    agent,
    pr: shown && { ...shown, state: prState(shown.pr) },
    column: columnOf({ tree, agent, pr: shown, starting: started.has(key), run }),
  };
}

/**
 * The columns, as COLUMNS with `cards`.
 *   issues        the open ones, in the order to show them
 *   worktrees     [{ path, branch, main, locked, changed, commits, progress }]
 *   agents        bodies of the fleet, each with the `tree` (path) it's in, or for one
 *                 with no folder, the `key` of its issue
 *   pullRequests  Map of a worktree's path to { pr, landed }
 *   started       issue keys an agent was started on a moment ago
 *   queued        waiting issues in queue order, even those outside the tracker list
 *   runOf         (key, tree) => the pipeline's run of that work, or null
 */
export function cards(issues, worktrees, agents, pullRequests, started = new Set(), runOf = () => null, queued = []) {
  const inTree = (tree) => agents.filter((a) => a.tree === tree.path);
  const keyed = worktrees.map((tree) => ({ tree, key: issueKeyOf(tree.branch) }));
  // The one to show for an issue with several: where an agent is, else where there is work.
  const worth = ({ tree }) => (inTree(tree).length ? 2 : hasWork(tree) ? 1 : 0);
  const treeOf = new Map(keyed.filter((k) => k.key).sort((a, b) => worth(a) - worth(b)).map((k) => [k.key, k.tree]));

  const make = (key, tree, issue) => cardOf({
    issue, key, tree, started, run: runOf(key, tree),
    agents: tree ? inTree(tree) : agents.filter((a) => a.key === key),
    pr: tree && pullRequests.get(tree.path),
  });
  const waiting = new Map(queued.map((item, index) => [item.key, index + 1]));
  const issueCard = issue => {
    const card = make(issue.key, treeOf.get(issue.key), issue);
    const position = waiting.get(issue.key);
    if (!position) return card;
    if (card.tree || card.agent || card.column !== "todo") return { ...card, queued: true };
    return { ...card, queued: true, position, last: position === queued.length };
  };
  const listed = new Set(issues.map((i) => i.key));
  const all = [
    ...queued.filter(item => !listed.has(item.key)).map(issueCard),
    ...issues.map(issueCard),
    ...[...treeOf].filter(([key]) => !listed.has(key) && !waiting.has(key)).map(([key, tree]) => make(key, tree, null)),
    ...keyed.filter(({ key, tree }) => !key && (inTree(tree).length || hasWork(tree))).map(({ tree }) => make(null, tree, null)),
  ];
  if (queued.length) all.sort((a, b) => (a.position ?? queued.length + 1) - (b.position ?? queued.length + 1));
  return COLUMNS.map((column) => ({ ...column, cards: all.filter((card) => card.column === column.id) }));
}

const needsPerson = ({ agent }) => ["blocked", "error"].includes(agent?.status);

/** Keep the original queue positions and count hidden cards that need an answer. */
export function narrow(columns, { words = "", active = false }) {
  const terms = words.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = ({ key, title, labels, tree, agent, queued, column }) => {
    if (active && column === "todo" && !agent && !tree && !queued) return false;
    if (!terms.length) return true;
    const text = [key, title, ...labels, tree?.branch, agent?.name].join(" ").toLowerCase();
    return terms.every(word => text.includes(word));
  };
  const filtered = active || terms.length > 0;
  let hidden = 0;
  const shown = columns.map(column => {
    const all = column.cards;
    const cards = filtered ? all.filter(matches) : all;
    // Wherever it stands: one with a pull request is in another column than Needs you.
    hidden += all.filter((card) => needsPerson(card) && !cards.includes(card)).length;
    const count = filtered ? `${cards.length} of ${all.length}` : String(all.length);
    return { ...column, cards, count };
  });
  return { columns: shown, hidden };
}
