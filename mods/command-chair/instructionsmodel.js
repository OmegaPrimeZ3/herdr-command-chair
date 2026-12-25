// The Markdown on disk, the order in Saved and the text added to a draft.

export const starters = [
  ["Run the tests and fix what fails", "Run the project's tests. Fix any failures and run the tests again. Tell me what still fails."],
  ["Write failing tests first", "Write tests for the requested behaviour. Check that they fail for the expected reason before changing the code."],
  ["Explain before changing anything", "Tell me what you found and what you plan to change. Wait for my answer before editing anything."],
  ["Summarise what you changed", "Summarise what changed and why. Say how you checked it and what remains untested."],
  ["Review your own diff", "Read your changes through before finishing. Check for mistakes and missing tests, and fix what you find."],
  ["Keep the change small", "Change only what the task needs. Leave unrelated cleanup for another time."],
];

export function instruction(raw) {
  if (!raw || raw.length > 20480 || raw.includes("\0") || encodeURI(raw).replace(/%../g, ".").length > 20480) return null;
  const heading = /^# ([^\r\n]+)\r?\n/.exec(raw);
  const name = heading?.[1].trim();
  const body = name && raw.slice(heading[0].length).replace(/^(?:\r?\n)+|(?:\r?\n)+$/g, "");
  return body?.trim() ? { name, body } : null;
}

export function slug(name) {
  const simple = name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
  return [...simple].slice(0, 60).join("") || "instruction";
}

export function matches(items, query) {
  const term = query.trim().toLowerCase();
  return items.filter(i => (i.name + "\n" + i.body).toLowerCase().includes(term))
    .sort((a, b) => Boolean(b.repo) - Boolean(a.repo) || a.name.localeCompare(b.name));
}

export function appendInstruction(text, body) {
  const gap = !text || text.endsWith("\n\n") ? "" : text.endsWith("\n") ? "\n" : "\n\n";
  return text + gap + body;
}
