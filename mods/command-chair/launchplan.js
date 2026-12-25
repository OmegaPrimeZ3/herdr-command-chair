// The launcher's choices, first message and preview. Pure.

// hc prints a command line. Keep quoted arguments together without invoking a shell.
function argumentsOf(command) {
  const argv = [];
  let quote = "", word = "", started = false;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (!quote && /\s/.test(ch)) {
      if (started) argv.push(word);
      word = "";
      started = false;
      continue;
    }
    started = true;
    if (ch === quote) quote = "";
    else if (!quote && (ch === "'" || ch === '"')) quote = ch;
    else if (ch === "\\" && quote !== "'") {
      if (++i === command.length) return [];
      word += command[i];
    } else word += ch;
  }
  if (started) argv.push(word);
  return quote ? [] : argv;
}

export const missingProgram = program => `${program} isn't installed. Install it or choose another template.`;

export function choices(agents, templates) {
  return [
    ...agents.filter(a => a.installed).map(a => ({ id: `agent-${a.key}`, name: a.name, argv: a.run })),
    ...templates.map(({ name, description, command }) => {
      const argv = argumentsOf(command ?? "");
      const agent = agents.find(a => a.run?.[0] === argv[0]);
      const error = !argv[0] || /[/\\]/.test(name) ? "Check this template's name and command."
        : agent && !agent.installed ? missingProgram(argv[0]) : null;
      return { id: `template-${name}`, name, description, argv, template: true, error };
    }),
  ];
}

export function templateTask(file, task) {
  const body = file?.replace(/\r\n/g, "\n").match(/^\uFEFF?---[ \t]*\n[\s\S]*?\n---[ \t]*\n([\s\S]*)$/)?.[1].trim();
  if (!body) throw new Error("Couldn't read this template's instructions. Check its Markdown file.");
  return `${body}\n\n## Your task\n\n${task}`;
}

export function taskBranch(task, branches) {
  const words = task.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  // Cut between words, unless the first alone is too long.
  const slug = words.length <= 40 ? words : words.slice(0, 41).replace(/-[^-]*$/, "").slice(0, 40);
  const stem = "task/" + (slug || "work");
  let branch = stem;
  for (let n = 2; branches.some(b => b === branch || b.startsWith(branch + "/")); n++) branch = stem + "-" + n;
  return branch;
}

export function plan({ demo, choice, task, repo, branch, tree, branches = [] }) {
  const next = task.trim() ? taskBranch(task, branches) : null;
  const missing = !repo ? "Open a repository first."
    : !choice ? "Choose an agent or template."
    : choice.error ? choice.error
    : !task.trim() ? "Enter a task."
    : tree && branches.includes("task") ? "Rename the existing task branch first." : null;
  const reason = demo ? "The simulation doesn't start agents." : missing;
  const summary = missing ? "" : tree
    ? `Start ${choice.name} in a new space on ${repo.name} at ${next}.`
    : `Start ${choice.name} in a new tab on ${repo.name} at ${branch}.`;
  return { reason, summary, next };
}
