// The map starts one background snapshot per checkout. The switch belongs to the repository.

import { agents, panes, terminals } from "herdr";
import { checkpoint } from "./checkpoint.js";
import { starts } from "./checkpointmodel.js";
import { isDemo } from "./demoswitch.js";
import { checkoutKey, findRepo } from "./repo.js";
import { readSetting, saveSetting } from "./reposettings.js";
import { record } from "./state.js";

const ON = "command-chair.checkpoints.on";
export const enabled = (repo) => !!readSetting(ON, repo);
export const toggle = (repo) => saveSetting(ON, repo, !enabled(repo) || null);

const busy = new Set();
const warned = new Set();

export async function exclusive(repo, action) {
  const key = checkoutKey(repo);
  if (busy.has(key)) throw new Error("A checkpoint is in progress. Try again shortly.");
  busy.add(key);
  try {
    return await action();
  } finally {
    busy.delete(key);
  }
}

const machine = (address) => address.includes("/") ? address.split("/")[0] : null;

// Helpers have no pane. When their folder is unknown we cannot rule this checkout out.
export function checkoutAgents(repo) {
  const live = terminals().filter((t) => !t.state || t.state === "live");
  const folders = new Map(panes().map((p) => [p.terminal, p.cwd]));
  const found = new Map(agents().map((a) => [a.address, a]));
  for (const terminal of live) {
    const agent = found.get(terminal.address);
    if (agent || terminal.parent) found.set(terminal.address, {
      address: terminal.address, cwd: terminal.cwd,
      status: terminal.status === "error" ? "error" : agent?.status ?? terminal.status,
    });
  }
  return [...found.values()].filter(({ address, cwd }) => {
    const folder = folders.get(address) || cwd;
    return machine(address) === (repo.on ?? null) && (!folder || (folder + "/").startsWith(repo.root + "/"));
  });
}

export function watchStarts(cx, events) {
  if (isDemo()) return;
  for (const { body } of events.filter(starts)) {
    const cwd = panes().find((p) => p.terminal === body.id)?.cwd ||
      terminals().find((t) => t.address === body.id)?.cwd;
    if (!cwd) continue;
    const on = machine(body.id);
    cx.spawn(async () => {
      const repo = await findRepo({ tries: [cwd], on }).catch(() => null);
      if (!repo || isDemo() || !enabled(repo) || busy.has(checkoutKey(repo))) return;
      const key = checkoutKey(repo);
      let message;
      try {
        const { skipped } = await exclusive(repo, () => checkpoint(repo, body.name));
        if (skipped.length) message = "Left out, private or over 20 MB: " + skipped.join(", ");
      } catch (e) {
        if (warned.has(key)) return;
        warned.add(key);
        message = /timed? ?out|timeout|20 seconds/i.test(e.message)
          ? "Checkpoint stopped after 20 seconds." : "Couldn't save a checkpoint. Open Checkpoints in Git.";
      }
      if (message && !isDemo()) record([{ kind: "checkpoint", body, message }], []);
    });
  }
}
