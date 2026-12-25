// How full each agent's context is and what it has used: finds Claude Code's and
// Codex's logs on this computer, reads only what's new, and keeps the numbers shown.

import { checking, exec, hc, home, setShared, shared, window as win } from "herdr";
import { demoUsage } from "./demo.js";
import { isDemo } from "./demoswitch.js";
import { addSpent, claudeRead, codexRead, lastContext, shownUsage } from "./usagemodel.js";
import { CLAUDE_LINES, CODEX_LINES, CODEX_OWN, piece } from "./usagescripts.js";

const SAVED = "command-chair.usage";
export const EVERY_MS = 15000;
const TAIL = 256 * 1024;
const LONG_TAIL = 4 * 1024 * 1024; // For a log that ends in something long.
const PIECE = 4 * 1024 * 1024;
const EACH_ROUND = 8 * PIECE; // Added up for all agents together.
const LONGEST = EACH_ROUND / 2; // The longest line that's read, leaving room for other logs.

/** { context, percent, total } for one agent, each possibly null, or null when nothing is known. */
export const usageOf = (id) => (isDemo() ? demoUsage(id) : shared(SAVED)?.[id] ?? null);

let logs = new Map(); // By path: what has been read of it.
let reading = false;
let readAt = 0;

export function forgetUsage() {
  logs = new Map();
  readAt = 0;
}

/** Reads again if it's time and someone is looking. */
export function refreshUsage(cx, fleet) {
  if (isDemo() || checking() || reading || win()?.active === false || Date.now() - readAt < EVERY_MS - 1000) return;
  reading = true;
  readAt = Date.now();
  cx.spawn(async () => {
    await readUsage(fleet).catch(() => {}); // Tried again next time.
    reading = false;
  });
}

async function output(command, args) {
  const r = await exec(command, args);
  return r.code === 0 ? r.stdout : "";
}

/** The process in front in an agent's terminal. */
async function frontPid(id) {
  const r = await hc(["get", id]);
  const pid = r.code === 0 ? JSON.parse(r.stdout).foreground?.pid : null;
  return Number.isInteger(pid) ? pid : null;
}

async function claudeLog(pid) {
  // Only this one file: the folder also holds keys.
  const session = (await output("sed", ["-n", 's/.*"sessionId":"\\([0-9a-f-]*\\)".*/\\1/p', `${home()}/.claude/sessions/${pid}.json`])).trim();
  if (!/^[0-9a-f-]+$/.test(session)) return null;
  const found = await output("find", [`${home()}/.claude/projects`, "-mindepth", "2", "-maxdepth", "2", "-name", `${session}.jsonl`]);
  return found.split("\n")[0] || null;
}

/** The one log its process holds open, leaving out sub-agents'. */
async function codexLog(pid) {
  const open = (await exec("lsof", ["-a", "-p", String(pid), "-Fn"])).stdout.split("\n")
    .filter((line) => /^n.*\/rollout-[^/]*\.jsonl$/.test(line)).map((line) => line.slice(1));
  if (!open.length) return null;
  const own = (await output("awk", [CODEX_OWN, ...open])).split("\n").filter(Boolean);
  return own.length === 1 ? own[0] : null;
}

/** For reading a log: a failure taken for an empty answer would pass over part of it. */
async function must(command, args) {
  const r = await exec(command, args);
  if (r.code !== 0) throw new Error(r.stderr || `${command} failed`);
  return r.stdout;
}

/** Which file is at `path` and how big: another one there has another inode. */
async function fileAt(path) {
  const [ino, , , , , size] = (await must("ls", ["-lni", path])).trim().split(/\s+/);
  return { ino, size: Number(size) };
}
const readPiece = (program, path, from, count, skip) => must("sh", piece(program, path, from, count, skip));
const readEnd = (program, path, size, count) => readPiece(program, path, Math.max(0, size - count), Math.min(size, count), size > count);

/** What `find` makes of the log's end, looking further back until there's something. */
async function fromEnd(program, path, size, find) {
  for (let count = TAIL; ; count *= 4) {
    const found = find(await readEnd(program, path, size, count));
    if (found !== undefined || count >= Math.min(size, LONG_TAIL)) return found;
  }
}

/** The context, from the log's end. The total is added up afterwards. */
async function readClaude(path, before) {
  const { ino, size } = await fileAt(path);
  const same = before?.ino === ino && size >= before.size;
  if (same && size === before.size) return before;
  const context = await fromEnd(CLAUDE_LINES, path, size, (out) => lastContext(claudeRead(out).events));
  const log = same ? before : { ino, offset: 0, total: 0, spent: new Map(), piece: PIECE, whole: false, gap: false };
  return Object.assign(log, { size, context: context ?? null, behind: !log.gap });
}

/** Adds up what hasn't been, while it fits in `budget`, and returns what's left of it. */
async function addUp(path, log, budget) {
  while (log.behind) {
    const count = Math.min(log.piece, log.size - log.offset);
    if (count > budget) break;
    budget -= count;
    const { events, consumed } = claudeRead(await readPiece(CLAUDE_LINES, path, log.offset, count, false));
    addSpent(log, events);
    log.offset += consumed;
    // Not one whole line: a longer piece next, unless the line is still being written.
    const long = !consumed && log.offset + count < log.size;
    log.gap = long && count >= LONGEST; // What it says is missing from the total, so there is none.
    log.piece = long ? Math.min(count * 2, LONGEST) : PIECE;
    log.behind = (consumed > 0 && log.offset < log.size) || (long && !log.gap);
  }
  log.whole ||= !log.behind;
  return budget;
}

/** Codex counts for itself, so its log's end says it all. */
async function readCodex(path, before) {
  const { ino, size } = await fileAt(path);
  if (before?.ino === ino && size === before.size) return before;
  const counts = await fromEnd(CODEX_LINES, path, size, (out) => codexRead(out) ?? undefined);
  return { ino, size, counts };
}

const shownClaude = (log) => shownUsage({ context: log.context, total: log.whole && !log.gap && log.spent.size ? log.total : null });
const shownCodex = (log) => (log.counts ? shownUsage(log.counts) : null);

function publish(agents) {
  const found = {};
  for (const { id, log, shown } of agents) {
    const usage = shown(log);
    if (usage) found[id] = usage;
  }
  if (!isDemo() && JSON.stringify(found) !== JSON.stringify(shared(SAVED) ?? {})) setShared(SAVED, found);
}

/** Shows every context of this computer's agents first, then adds up what they've used. */
export async function readUsage(fleet) {
  const agents = [];
  const read = new Map();
  for (const { id, program, inside } of fleet) {
    if (inside || id.includes("/") || !["claude", "codex"].includes(program?.key)) continue;
    const claude = program.key === "claude";
    const pid = await frontPid(id).catch(() => null);
    const path = pid && await (claude ? claudeLog : codexLog)(pid).catch(() => null);
    if (!path) continue;
    const log = await (claude ? readClaude : readCodex)(path, logs.get(path)).catch(() => logs.get(path));
    if (!log) continue;
    read.set(path, log);
    agents.push({ id, log, shown: claude ? shownClaude : shownCodex });
  }
  logs = read;
  publish(agents);
  // The least behind first, so one old log doesn't hold up the rest.
  const behind = [...read].filter(([, log]) => log.behind).sort(([, a], [, b]) => (a.size - a.offset) - (b.size - b.offset));
  let budget = EACH_ROUND;
  for (const [path, log] of behind) budget = await addUp(path, log, budget).catch(() => budget);
  publish(agents);
}
