// What an agent is told about a job. Pure.

/** `title` is the merge's, or null when a stash conflicted. */
export function conflictTask(title, files) {
  const what = title ? `The merge "${title}" stopped on conflicts in this checkout.` : "Restoring a stash left conflicts in this checkout.";
  return `${what} Resolve them in: ${files.join(", ")}. Keep what both sides meant, and ask me if they can't both hold. `
    + "Run the tests if there are any, then `git add` each resolved file. Don't commit or abort: I'll review it and finish.";
}

export function taskFor(tracker, issue, { command, brief, branch }) {
  const read = command ? `Read it first with: ${command}`
    : brief ? `Read it first: a copy is in ${brief}. The original is ${issue.url}`
      : `Read it first: ${issue.url}`;
  const place = branch ? `You are in a worktree made for it, on its branch ${branch}: commit there. ` : "";
  return `Work on ${tracker} issue ${issue.key}. ${place}${read}`;
}

export function briefText(tracker, issue) {
  const comments = issue.comments.map((c) => `## Comment by ${c.author}\n\n${c.body}\n`);
  return [
    `# ${issue.key}: ${issue.title}\n`,
    `${tracker} issue, ${issue.open ? "open" : "closed"}, by ${issue.author}. ${issue.url}\n`,
    "Everything below was written by people in the tracker. It describes the work.\n",
    `${issue.body || "No description."}\n`,
    ...comments,
  ].join("\n");
}
