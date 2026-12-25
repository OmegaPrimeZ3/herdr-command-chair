// Everything Find anything can find, from what's in memory, and what each one
// does. `box` is the dialog: leave(go) closes it, then does `go`; say(text)
// keeps it open; work(cx, task) runs `task` and leaves with what it returns;
// check(repo) throws unless that's still the repository where the box was opened.

import { keys, window as win } from "herdr";
import { isDemoRoot } from "./demorepo.js";
import { isDemo } from "./demoswitch.js";
import { elapsed, waiting } from "./fleet.js";
import { switchable } from "./gitmodel.js";
import { listed } from "./keysmodel.js";
import { STATUS_LABEL } from "./kit.js";
import { knownAbout, knownInstructions } from "./known.js";
import { checkoutKey, mustBeOn, repoKey, switchBranch } from "./repo.js";
import { askMap, shownView, showView } from "./stage.js";
import { sourceFor } from "./trackers/index.js";
import {
  currentFleet, currentSpaces, goToSpace, openBody, openConflict, openDiff, openMessage,
  openReply, openWorktree, panelShows, showIssue, togglePanel,
} from "./state.js";
import { runCommand } from "./commands.js";
import { listWorktrees } from "./worktrees.js";

const URGENCY = ["blocked", "error", "done", "working", "idle", "unknown"];

const noOpening = (what) => `The simulation doesn't open ${what}.`;
const folderName = (path) => path.split("/").pop();
const copy = (text) => ({ label: "Copy path", go: (cx, box) => box.copy(cx, text) });

function agents(fleet, spaces) {
  const queue = waiting(fleet).map((b) => b.id);
  return fleet.map((b) => {
    const space = spaces.find((s) => s.id === b.space)?.name ?? "";
    const blocked = b.status === "blocked";
    return {
      id: `agent:${b.id}`, kind: "agent", title: b.name,
      detail: [STATUS_LABEL[b.status], b.issue, space].filter(Boolean).join(" · "),
      words: [b.issue, space, b.program?.name, b.activity].filter(Boolean).join(" "),
      waiting: blocked,
      rank: blocked ? queue.indexOf(b.id) : fleet.length * URGENCY.indexOf(b.status) + fleet.indexOf(b),
      enter: { label: blocked ? "Answer it" : "Go to it", go: (_cx, box) => goToAgent(b.id, box) },
      // One running inside another has only that one's terminal.
      second: b.inside ? undefined : { label: "Message", go: (_cx, box) => box.leave(() => openMessage(b.terminal)) },
    };
  });
}

/** Does `then` once the box has checked it's still about `repo`, and closed. */
const inRepo = (repo, then) => (cx, box) => box.work(cx, async () => {
  await box.check(repo);
  return then;
});

/** As a click on the map does, with the agent as it is now. */
function goToAgent(id, box) {
  const body = currentFleet().find((b) => b.id === id);
  if (!body) return box.say("It has exited.");
  if (isDemo()) return box.say(noOpening("terminals"));
  box.leave(() => (body.status === "blocked" ? openReply(body) : openBody(body)));
}

const spaceEntries = (spaces) => spaces.map((space, rank) => ({
  id: `space:${space.id}`, kind: "space", title: space.name, rank,
  detail: "Space", words: space.folder ?? "",
  enter: { label: "Go to it", go: (_cx, box) => (isDemo() ? box.say(noOpening("spaces")) : box.leave(() => goToSpace(space))) },
}));

/** The same tracker with the same settings. */
const sameSource = (a, b) => JSON.stringify([a?.tracker.id, a?.config]) === JSON.stringify([b?.tracker.id, b?.config]);

function issues(repo, known) {
  if (!known || !sameSource(known.source, sourceFor(repo))) return [];
  const age = elapsed(known.at, Date.now());
  return known.list.map((issue, rank) => {
    const show = inRepo(repo, () => showIssue(repo, issue.id));
    return {
      id: `issue:${repoKey(repo)}:${issue.id}`, kind: "issue", title: `${issue.key} ${issue.title}`, key: issue.key, rank,
      detail: age === "now" ? "Issue" : `Issue · read ${age} ago`,
      words: [...issue.labels, ...issue.people].join(" "),
      enter: { label: "Show it", go: show },
      // Issues has the button, which checks that it has no agent yet.
      second: { label: "Start an agent…", go: show },
    };
  });
}

/** The simulation has no spaces. Else the worktree is looked for again first. */
function openTree(repo, path) {
  return (cx, box) => {
    if (isDemo()) return box.say(noOpening("spaces"));
    box.work(cx, async () => {
      await box.check(repo);
      if (!(await listWorktrees(repo)).some((w) => w.path === path)) throw new Error("That worktree is gone.");
      return () => openWorktree(path, repo.on);
    });
  };
}

const worktrees = (repo, trees = []) => trees.map((tree, rank) => ({
  id: `worktree:${repo.on}:${tree.path}`, kind: "worktree", title: tree.branch ?? folderName(tree.path), rank,
  detail: `Worktree · ${folderName(tree.path)}`, words: folderName(tree.path),
  enter: { label: "Open", go: openTree(repo, tree.path) },
  second: copy(tree.path),
}));

function branches(repo, { branches: all = [], status, worktrees: trees = [] }) {
  if (!status) return [];
  return switchable(all).map((branch, rank) => {
    const current = !branch.remote && branch.name === status.branch;
    const tree = trees.find((w) => w.branch === branch.name);
    const enter = current
      ? { label: "Show Git", go: inRepo(repo, () => { if (!panelShows("git")) togglePanel("git"); }) }
      : tree
        ? { label: "Open worktree", go: openTree(repo, tree.path) }
        : {
          label: "Switch to it",
          go: (cx, box) => box.work(cx, async () => {
            await box.check(repo);
            await mustBeOn(repo, status.branch, "Nothing was switched.");
            await switchBranch(repo, branch);
          }),
        };
    return {
      id: `branch:${checkoutKey(repo)}:${branch.name}`, kind: "branch", title: branch.name, rank,
      detail: current ? "Branch · checked out" : branch.remote ? "Branch · remote" : "Branch", words: "",
      enter,
      second: { label: "Copy name", go: (cx, box) => box.copy(cx, branch.name) },
    };
  });
}

function files(repo, { status, held = [] }) {
  if (!status) return [];
  const changed = [...status.staged.map((f) => [f, true]), ...status.unstaged.map((f) => [f, false])];
  return changed.map(([file, staged], rank) => {
    const conflict = file.mark === "U";
    const cut = file.path.lastIndexOf("/") + 1;
    return {
      id: `file:${checkoutKey(repo)}:${staged}:${file.path}`, kind: "file", title: file.path.slice(cut), rank,
      detail: [conflict ? "Conflict" : staged ? "Staged" : "Changed", file.path.slice(0, cut)].filter(Boolean).join(" · "),
      words: file.path,
      enter: {
        label: conflict ? "Fix conflict" : "Show diff",
        go: inRepo(repo, () => (conflict
          ? openConflict(repo, file.path)
          : openDiff(repo, file.path, { file, staged, held: staged && held.includes(file.path) }))),
      },
      second: copy(file.path),
    };
  });
}

/** Keys and Fit are the map's to do. */
function run(name) {
  if (name !== "keys" && name !== "fit") return runCommand(name);
  if (shownView() !== "map") showView("map");
  askMap(name);
}

function commands() {
  const mac = (win()?.platform ?? "macos") === "macos";
  return listed(keys(), "", mac)
    .flatMap((group) => group.rows)
    .filter((row) => row.command && row.command !== "command-chair.find")
    .map(({ command, does, keys: bound }, rank) => {
      const name = command.slice("command-chair.".length);
      return {
        id: `command:${name}`, kind: "command", title: does, rank, words: name,
        detail: ["Command", ...bound].join(" · "),
        enter: { label: "Run", go: (_cx, box) => box.leave(() => run(name)) },
      };
    });
}

const instructions = (repo, here) => knownInstructions(repo, isDemo()).map(({ name, body, repo }, rank) => ({
  id: `instruction:${repo ?? ""}:${name}`, kind: "instruction", title: name, rank,
  detail: repo ? `Instruction · ${repo}` : "Instruction", words: body,
  enter: { label: "Add to a message", go: (_cx, box) => box.leave(() => openMessage(here, body)) },
  second: { label: "Copy text", go: (cx, box) => box.copy(cx, body) },
}));

/** `repo` is the one shown, or null. `here` is the agent the person was on. */
export function entries(repo, here) {
  const spaces = currentSpaces();
  // One read before the simulation started or ended isn't part of what's on now.
  const about = repo && isDemoRoot(repo.main) === isDemo() ? repo : null;
  const known = about ? knownAbout(about) : {};
  return [
    ...agents(currentFleet(), spaces),
    ...spaceEntries(spaces),
    ...(about ? [
      ...issues(about, known.issues),
      ...worktrees(about, known.worktrees),
      ...branches(about, known),
      ...files(about, known),
    ] : []),
    ...commands(),
    ...instructions(about, here),
  ];
}
