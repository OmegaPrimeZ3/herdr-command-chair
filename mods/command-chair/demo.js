// A scripted fleet for trying the map without running agents. Always labelled
// as a simulation on screen. Every STEP_MS the script moves one frame on.

export const STEP_MS = 2600;

const CLAUDE = { name: "Claude Code", icon: "icons/claude.svg", tint: false };
const CODEX = { name: "Codex", icon: "icons/codex.svg", tint: false };
const SPACES = [
  { id: "demo-s1", name: "storefront", active: true },
  { id: "demo-s2", name: "payments-api", active: false },
  { id: "demo-s3", name: "docs", active: false },
];

// Each body: where it belongs, and its status per frame ("" = not launched).
const CAST = [
  ["lead-1", "Checkout redesign", 0, null, CLAUDE, "Coordinating the team", "w w w w w w w w d d"],
  ["designer", "designer", 0, "lead-1", CLAUDE, "Drafting the payment step", " w w w d d d d d d"],
  ["implementer", "implementer", 0, "lead-1", CODEX, "Editing cart.tsx", "  w w w w d d d d"],
  ["reviewer", "reviewer", 0, "lead-1", CLAUDE, "Reading the diff", "     w w d d d"],
  ["qa", "qa", 0, "lead-1", CODEX, "Running the test suite", "      w w d d"],
  ["lead-4", "Cart sign-in", 0, null, CLAUDE, "Editing src/cart.js", "  w w w w w d d d"],
  ["lead-2", "Refund webhooks", 1, null, CODEX, "Tracing a failed refund", "w w w b b b w w w d"],
  ["migrator", "db migrator", 1, "lead-2", CLAUDE, "Writing a migration", " w w w w w d d d d"],
  ["lead-3", "API reference", 2, null, CLAUDE, "", "i i i i w w w w d d"],
  ["links", "link checker", 2, "lead-3", CODEX, "Following 214 links", "    w e e w d d"],
];
const ISSUES = { "lead-1": "#128", "lead-2": "#131" };
const WORDS = { w: "working", b: "blocked", e: "error", d: "done", i: "idle" };
const FRAMES = 10;
// The two that change the same file, and the frames in which both have.
const CLASH = { a: "demo-lead-1", b: "demo-lead-4", files: ["src/cart.js"], from: 3, to: 6 };
// As with real agents, only Codex's say how full they are.
const USAGE = {
  "lead-1": { context: 142000, percent: null, total: 2400000 },
  designer: { context: 38000, percent: null, total: 310000 },
  implementer: { context: 222000, percent: 86, total: 3100000 },
  reviewer: { context: 64000, percent: null, total: 520000 },
  qa: { context: 91000, percent: 35, total: 870000 },
  "lead-2": { context: 118000, percent: 45, total: 1400000 },
  migrator: { context: 57000, percent: null, total: 430000 },
  "lead-4": { context: 46000, percent: null, total: 380000 },
  links: { context: 31000, percent: 12, total: 120000 },
  "lead-3": { context: 23000, percent: null, total: 96000 },
};

/** One status letter per frame; a leading gap means not launched yet. */
function letterAt(track, frame) {
  const letters = track.trim().split(" ");
  const late = FRAMES - letters.length;
  return frame < late ? "" : letters[frame - late];
}

export const demoUsage = (id) => USAGE[id.replace("demo-", "")] ?? null;

export function demoSpaces() {
  return SPACES;
}

export function demoCollisions(step) {
  const { from, to, ...clash } = CLASH;
  const frame = step % FRAMES;
  return frame >= from && frame <= to ? [clash] : [];
}

export function demoFleet(step, now) {
  const frame = step % FRAMES;
  return CAST.flatMap(([id, name, space, parent, program, activity, track]) => {
    const status = WORDS[letterAt(track, frame)];
    if (!status) return [];
    return [{
      id: `demo-${id}`,
      name,
      status,
      since: now - (frame + 1) * 60000,
      activity: status === "working" ? activity : status === "blocked" ? "Asking for permission" : status === "error" ? "Hit its usage limit" : "",
      program,
      issue: ISSUES[id] ?? null,
      space: SPACES[space].id,
      parent: parent && `demo-${parent}`,
      root: `demo-${parent ?? id}`,
      depth: parent ? 1 : 0,
      hasPane: false,
    }];
  });
}
