// The list of commands and keys: what each one does, which keys the person has
// for it, and the line that would give it one. Pure.

const SECTION = "layout:command-chair";

// `offer` is the key suggested when the person has none for it.
export const GROUPS = [
  { name: "Agents", commands: [
    { command: "command-chair.launch", does: "Start an agent on a task", offer: "cmd-shift-l" },
    { command: "command-chair.reply", does: "Answer the agent that has waited longest", offer: "cmd-shift-a" },
    { command: "command-chair.message", does: "Message one agent or several", offer: "cmd-shift-e" },
  ] },
  { name: "Map", commands: [
    { command: "command-chair.expand", does: "Fill the window with the map, or bring the terminals back", offer: "cmd-shift-m" },
    { command: "command-chair.board", does: "Show the board of issues in place of the map", offer: "cmd-shift-b" },
    { command: "command-chair.timeline", does: "Show the timeline of agents in place of the map", offer: "cmd-shift-t" },
    { command: "command-chair.summary", does: "Copy a summary of the work", offer: "cmd-shift-j" },
    { command: "command-chair.wall", does: "Show every agent's screen in place of the map", offer: "cmd-shift-w" },
    { command: "command-chair.keys", does: "Move around the map with the keyboard", offer: "cmd-shift-k" },
    { command: "command-chair.half", does: "Split the height evenly between map and terminals", offer: "cmd-shift-h" },
    { command: "command-chair.fit", does: "Keep the map only as tall as its agents need", offer: "cmd-shift-f" },
    { command: "command-chair.motion", does: "Turn animation off or on", offer: "cmd-shift-o" },
    { command: "command-chair.looks", does: "Choose how Command Chair looks", offer: "cmd-shift-y" },
  ] },
  { name: "Panels", commands: [
    { command: "command-chair.git", does: "Show or hide Git", offer: "cmd-shift-g" },
    { command: "command-chair.issues", does: "Show or hide issues", offer: "cmd-shift-i" },
  ] },
  { name: "Help", commands: [
    { command: "command-chair.settings", does: "Change settings", offer: "cmd-shift-n" },
    { command: "command-chair.find", does: "Find anything: agents, issues, branches, commands", offer: "cmd-k" },
    { command: "command-chair.help", does: "Open this list", offer: "cmd-shift-u" },
    { command: "command-chair.demo", does: "Start or stop the simulation", offer: "cmd-shift-s" },
  ] },
];

/** What mapkeys.js answers to. They can't be changed. */
const ON_MAP = [
  ["↑ ↓ ← →", "Move between agents"],
  ["↵", "Open the selected agent"],
  ["R", "Answer it, when it's waiting"],
  ["M", "Message it"],
  ["esc", "Give the keyboard back to the terminal"],
];

const MODIFIERS = ["ctrl", "alt", "shift", "cmd"]; // The order macOS writes them in.
const SYMBOLS = { ctrl: "⌃", alt: "⌥", shift: "⇧", cmd: "⌘" };
const ALIASES = { control: "ctrl", option: "alt", super: "cmd", win: "cmd", platform: "cmd" };

function parse(stroke) {
  const parts = stroke.split("-");
  // "cmd--" is cmd and the minus key.
  const key = stroke.endsWith("-") ? "-" : parts.at(-1);
  const held = parts.slice(0, stroke.endsWith("-") ? -2 : -1).map((p) => ALIASES[p.toLowerCase()] ?? p.toLowerCase());
  return { held: MODIFIERS.filter((m) => held.includes(m)), key: key.toLowerCase() };
}

const same = (stroke) => {
  const { held, key } = parse(stroke);
  return [...held, key].join("-");
};

export function keyText(stroke, mac) {
  const { held, key } = parse(stroke);
  const title = (word) => word.charAt(0).toUpperCase() + word.slice(1);
  return mac ? held.map((m) => SYMBOLS[m]).join("") + title(key) : [...held, key].map(title).join(" ");
}

/** A key no binding uses: the one suggested, else a letter that's free, else none. */
function free(taken, wanted) {
  const letters = "abcdefghijklmnopqrstuvwxyz";
  const found = [wanted, ...[...letters].map((l) => `ctrl-cmd-${l}`)].find((k) => !taken.has(same(k)));
  if (found) taken.add(same(found));
  return found;
}

/** What to copy into keys.json, and where to put it. `bindings` is keys(). */
export function snippet(bindings, stroke, command) {
  const line = `"${stroke}": "${command}"`;
  return bindings.some((b) => b.section === SECTION)
    ? { text: `${line},`, where: `Paste it on a new line just inside "${SECTION}": {` }
    : { text: `"${SECTION}": { ${line} },`, where: "Paste it on a new line just after the first {" };
}

/** The bindings that press() in this layout: its own section wins over the global one. */
function working(bindings) {
  const overridden = new Set(bindings.filter((b) => b.section === SECTION).map((b) => same(b.keys)));
  return bindings.filter((b) => b.section === SECTION || (b.section === "global" && !overridden.has(same(b.keys))));
}

/** The groups to show for `query`: [{ name, rows: [{ command?, does, keys, offer? }] }]. */
export function listed(bindings, query, mac) {
  const here = working(bindings);
  const taken = new Set(bindings.map((b) => same(b.keys)));
  const words = query.trim().toLowerCase();
  const found = (row, strokes) => [row.does, row.command ?? "", ...row.keys, ...strokes].join(" ").toLowerCase().includes(words);
  const groups = GROUPS.map(({ name, commands }) => ({
    name,
    rows: commands.map(({ command, does, offer }) => {
      const strokes = here.filter((b) => b.action === command).map((b) => b.keys);
      // Worked out for every row, so a search doesn't change what's offered.
      return { row: { command, does, keys: strokes.map((k) => keyText(k, mac)), ...(strokes.length ? {} : { offer: free(taken, offer) }) }, strokes };
    }),
  }));
  groups.push({ name: "On the map, with the keyboard", rows: ON_MAP.map(([key, does]) => ({ row: { does, keys: [key] }, strokes: [] })) });
  return groups
    .map(({ name, rows }) => ({ name, rows: rows.filter(({ row, strokes }) => found(row, strokes)).map(({ row }) => row) }))
    .filter(({ rows }) => rows.length);
}
