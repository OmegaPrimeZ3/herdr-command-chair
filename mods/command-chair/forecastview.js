// Committed conflicts on cards, worktrees and the checked out branch.

import { window as win } from "herdr";
import { div } from "gpui-kit";
import { isDemoRoot } from "./demorepo.js";
import { isDemo } from "./demoswitch.js";
import { checkTips } from "./forecast.js";
import { agentOn, assign } from "./handoff.js";
import { forecastTask } from "./handofftext.js";
import { lineButton, statusLine } from "./kit.js";
import { boardShown } from "./stage.js";
import { panelShows } from "./state.js";

function active(repo) {
  return win()?.active !== false && win()?.visible !== false && isDemoRoot(repo.main) === isDemo();
}

export function forecastTrees(cx, view, board = false) {
  const { repo, trees, trunk, prs } = view;
  if (!trees || !trunk) return;
  const visible = () => view.repo === repo && active(repo) && (board ? boardShown()
    : view.panel.repo === repo && panelShows("git") && view.panel.opened === "worktrees");
  if (!visible()) return;
  const branches = trees.map(tree => {
    const { pr, merged } = prs.get(tree);
    const current = tree.changed > 0 || pr?.state === "OPEN" || agentOn({ ...repo, root: tree.path }, tree.branch);
    return { ...tree, landed: merged, progress: merged ? "merged" : tree.progress, current: Boolean(current) };
  });
  view.forecast.tick(cx, repo, trunk, branches, visible);
}

export function forecastBranch(cx, panel) {
  const { repo, status } = panel;
  if (!status?.branch || !status.head || status.branch === status.trunk?.name) return;
  const landed = panel.pullRequest.hasLanded(status);
  panel.forecast.tick(cx, repo, status.trunk, [{ ...status, landed, progress: landed ? "merged" : "open" }],
    () => panel.repo === repo && active(repo) && panelShows("git"), panel.worktrees);
}

const label = (t, row) => div().min_w(0).truncate().text_size(11).text_color(t.blocked).tooltip(row.tip).child(row.text);

export function warnings(t, view, tree) {
  if (tree && view.prs.get(tree).merged) return [];
  return view.forecast.forTree(tree, view.trunk).map(row => label(t, row));
}

export function forecastRow(t, panel, status) {
  if (!status.trunk || panel.merging || panel.operation || status.branch === status.trunk.name || panel.pullRequest.hasLanded(status)) return [];
  const rows = panel.forecast.forTree(status, status.trunk);
  const peers = rows.filter(r => !r.trunk).map(r => statusLine(t.blocked, r.text, { tooltip: r.tip }));
  const row = rows.find(r => r.trunk);
  if (!row) return peers;
  const { branch, trunk } = status;
  const to = agentOn(panel.repo, branch)?.address ?? null;
  const who = to || isDemo() ? "its agent" : "a new agent";
  const ask = (_e, cx) => panel.send(cx, "Asking", to, async (repo, last) => {
    if (isDemo() || isDemoRoot(repo.main)) throw new Error("The simulation doesn't message agents.");
    await assign(repo, branch, "Bring in " + trunk.name, forecastTask(status, row.files), {
      to, last, check: () => checkTips(repo, status),
    });
  }, ["forecast", branch, trunk.name]);
  const button = lineButton(t, "git-forecast-ask", `Ask ${who}`, ask, { disabled: Boolean(panel.busy) }).tooltip(`Have ${trunk.name} brought in, and the conflicts settled`);
  return [statusLine(t.blocked, row.text, { tooltip: row.tip, buttons: [button] }), ...peers];
}
