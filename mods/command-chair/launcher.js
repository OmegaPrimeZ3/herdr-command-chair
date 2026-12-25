// Read the launch menu and open a fresh terminal for the chosen task.

import { checking, exec, hc, home, knownAgents, notify, readTextFile, run, setShared, shared } from "herdr";
import { isDemo } from "./demoswitch.js";
import { parseStatus } from "./gitmodel.js";
import { refuseInDemo } from "./handoff.js";
import { choices, missingProgram, templateTask } from "./launchplan.js";
import { READ, findRepo, git, readBranches } from "./repo.js";
import { withSetup } from "./setupscript.js";
import { newSpace, taskWorktree } from "./worktrees.js";
import { setupFor } from "./worktreesetup.js";

async function checkout(repo) {
  const { branch, head } = parseStatus(await git(repo, [...READ, "status", "--porcelain=v2", "--branch", "-z", "-uno"]));
  return branch ?? head;
}

export async function menu(where) {
  if (isDemo() || checking()) return {
    demo: true, repo: { name: "Sample" }, branch: "main",
    list: choices([{ key: "pilot", name: "Pilot", installed: true, run: [] }],
      [{ name: "reviewer", description: "Review the changes.", command: "pilot" }]),
  };
  const warnings = [];
  const agents = await knownAgents({ on: where?.on }).catch(() => {
    warnings.push("Couldn't check installed agents.");
    return [];
  });
  let templates = [];
  refuseInDemo();
  try {
    const result = await hc(["templates", "--json"]);
    if (result.code !== 0) throw new Error();
    templates = JSON.parse(result.stdout).templates;
  } catch {
    warnings.push("Couldn't list templates. Check hc templates.");
  }
  refuseInDemo();
  const repo = where && await findRepo(where);
  const list = choices(agents, templates);
  const programs = new Map(agents.map(a => [a.run[0], a.installed]));
  for (const choice of list) {
    if (!choice.template || choice.error) continue;
    const program = choice.argv[0];
    if (!programs.has(program)) {
      refuseInDemo();
      const found = await exec("sh", ["-c", 'command -v -- "$1"', "check", program], { on: where?.on }).catch(() => null);
      programs.set(program, found?.code === 0);
    }
    if (!programs.get(program)) choice.error = missingProgram(program);
  }
  const branch = repo && await checkout(repo);
  const branches = repo && (await readBranches(repo)).map(b => b.remote ? b.name.replace(/^[^/]+\//, "") : b.name);
  return { list, warnings, repo, branch, branches: branches ?? [] };
}

export async function launch({ repo, branch, choice, task, next, space, name: tab, focus, check }) {
  refuseInDemo();
  if (choice.error) throw new Error(choice.error);
  let argv = choice.argv;
  if (choice.template) {
    const file = await readTextFile(`${home()}/.config/herdr-core/templates/${choice.name}.md`).catch(() => null);
    task = templateTask(file, task);
  }
  refuseInDemo();
  if (await checkout(repo) !== branch) throw new Error("The checkout changed. Reopen Start an agent.");
  refuseInDemo();
  check?.(); // Whoever queued it may no longer want it.
  const name = tab ?? choice.name;
  if (!next) return run("tab.new", { space, folder: repo.root, name, argv, task, ...(focus === false ? { focus } : {}) });
  const { command, copy } = setupFor(repo);
  const { path } = await taskWorktree(repo, next, copy);
  refuseInDemo();
  if (command) argv = withSetup(command, argv);
  newSpace(path, repo.on, { name: next, tab: name, argv, task });
}

// One launch can outlive its dialog. Only the map starts work, on its next watch.
let pending;

export function enqueue(args, key) {
  let finish;
  const done = new Promise(resolve => { finish = resolve; });
  pending = { args, key, done, finish };
  return pending;
}

export const pendingLaunch = () => pending;

export function runPending(cx) {
  const job = pending;
  if (!job || job.running) return;
  job.running = true;
  cx.spawn(async () => {
    let error = null;
    try {
      await launch(job.args);
      const saved = shared(job.key);
      if (saved?.task === job.args.task) setShared(job.key, { ...saved, task: "" });
    } catch (e) {
      error = String(e?.message ?? e);
      if (job.closed) notify({ title: "Couldn't start the agent", body: error, level: "error" });
    }
    pending = null;
    job.args.ended?.(error);
    job.finish(error);
  });
}
