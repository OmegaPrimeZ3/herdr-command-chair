// Handing an issue to an agent: started on it in a new tab, or told about it.
// An issue's words are other people's, so the agent is never sent them as its
// orders. It's told how to read the issue, or where a copy of it is.

import { agents, appHome, exec, focused, hc, knownAgents, readTextFile, run, writeTextFile } from "herdr";
import { briefText, taskFor } from "./handofftext.js";

/** Trackers no command line reads get a copy of the issue in a file. */
async function writeBrief(tracker, issue) {
  const folder = `${appHome()}/data/mothership/issues`;
  await exec("mkdir", ["-p", folder]);
  const path = `${folder}/${tracker.id}-${String(issue.key).replace(/[^\w-]/g, "")}.md`;
  await writeTextFile(path, briefText(tracker.name, issue), await readTextFile(path));
  return path;
}

async function taskOf({ tracker, config }, repo, issue) {
  const command = tracker.command?.(config, issue.id);
  // The copy is on this computer, so an agent elsewhere gets only the address.
  const brief = command || repo.on ? null : await writeBrief(tracker, issue);
  return taskFor(tracker.name, issue, { command, brief });
}

export function selectedAgent() {
  const at = focused()?.terminal;
  return agents().find((a) => a.address === at) ?? null;
}

/** A new tab with the agent picked most often, in this repository. */
export async function startAgent(source, repo, issue) {
  const agent = (await knownAgents({ on: repo.on })).find((a) => a.installed);
  if (!agent) throw new Error("No coding agent is installed.");
  const task = await taskOf(source, repo, issue);
  run("tab.new", { name: `${issue.key} ${issue.title}`.slice(0, 40), folder: repo.root, argv: agent.run, task });
}

export async function sendToAgent(agent, source, repo, issue) {
  const r = await hc(["send", agent.address, await taskOf(source, repo, issue)]);
  if (r.code !== 0) throw new Error(r.stderr.trim());
}
