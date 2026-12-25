import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { nearlyFull, shownUsage, tokens, usageLine } from "../mods/command-chair/usagemodel.js";
import { CLAUDE_LINES, piece } from "../mods/command-chair/usagescripts.js";

const stub = new URL("./usage-stub.js", import.meta.url).href;
register(`data:text/javascript,export const resolve = (name, at, next) => name === "herdr" ? { url: "${stub}", shortCircuit: true } : next(name, at);`);
const { app, setShared, shared } = await import("./usage-stub.js");
const { forgetUsage, readUsage, refreshUsage, usageOf } = await import("../mods/command-chair/usage.js");
const { demoFleet } = await import("../mods/command-chair/demo.js");

test("tokens are worded shortly", () => {
  assert.deepEqual([0, 812, 1000, 181_600, 999_600, 1_440_000, 23_600_000].map(tokens), ["0", "812", "1k", "182k", "1.0M", "1.4M", "23.6M"]);
});

test("a percentage only with a known window, and nearly full from 80", () => {
  const known = shownUsage({ context: 182_300, window: 258_400, total: 1_441_000 });
  assert.equal(usageLine(known), "70% full · 182k in context · 1.4M used");
  assert.equal(nearlyFull(known), false);
  assert.equal(nearlyFull(shownUsage({ context: 80, window: 100 })), true);
  const unknown = shownUsage({ context: 182_300, total: null });
  assert.equal(usageLine(unknown), "182k in context");
  assert.equal(nearlyFull(unknown), false);
  assert.equal(shownUsage({ context: null, total: null }), null);
});

// ---- real files

function setup(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "command-chair-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  Object.assign(app, { home: dir, terminals: {}, open: {}, active: true, fails: null, ran: [], saved: [], reads: [] });
  setShared("command-chair.usage", null);
  setShared("command-chair.demo", null);
  forgetUsage();
  return dir;
}
const put = (path, text) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
};
const lines = (...objects) => objects.map((o) => `${JSON.stringify(o)}\n`).join("");
const body = (id, key) => ({ id, program: { key } });

/** One line of a reply, as Claude Code writes it. */
const reply = (id, [input, made, read, output], more = {}) => ({
  parentUuid: null,
  isSidechain: false,
  message: {
    model: "m", id: `msg_${id}`, type: "message", role: "assistant",
    content: [{ type: "tool_use", id: "toolu_1", input: { said: 'a "usage":{"input_tokens":5} secret' } }],
    stop_reason: "tool_use",
    usage: { input_tokens: input, cache_creation_input_tokens: made, cache_read_input_tokens: read, output_tokens: output, iterations: [{ input_tokens: 999 }] },
  },
  requestId: `req_${id}`,
  type: "assistant",
  ...more,
});

function claude(dir, pid, log) {
  const session = `0000000${pid}-aaaa`;
  put(join(dir, ".claude/sessions", `${pid}.json`), JSON.stringify({ pid, sessionId: session, name: "x" }));
  return put(join(dir, ".claude/projects/some-folder", `${session}.jsonl`), log);
}

test("Claude: each reply once, sub-agents not in the context, no percentage", async (t) => {
  const dir = setup(t);
  const path = claude(dir, 7, lines(
    { type: "user", message: { role: "user", content: "secret words" } },
    reply(1, [10, 1000, 2000, 50]),
    reply(1, [10, 1000, 2000, 50]),
    reply(2, [5, 500, 40_000, 100]),
    reply(3, [1, 0, 7000, 9], { isSidechain: true }),
  ));
  app.terminals.t1 = { pid: 7 };
  await readUsage([body("t1", "claude")]);
  assert.deepEqual(usageOf("t1"), { context: 41_000, percent: null, total: 51_000 });
  assert.ok(!JSON.stringify(shared("command-chair.usage")).includes("secret"));

  app.ran.length = 0;
  app.saved.length = 0;
  await readUsage([body("t1", "claude")]);
  assert.ok(!app.ran.some((line) => line.startsWith("sh ")), "an unchanged log isn't read");
  assert.deepEqual(app.saved, []);

  // A line still being written is left for next time.
  const next = JSON.stringify(reply(4, [0, 0, 90_000, 1000]));
  appendFileSync(path, next.slice(0, 200));
  await readUsage([body("t1", "claude")]);
  assert.equal(usageOf("t1").total, 51_000);
  appendFileSync(path, `${next.slice(200)}\n`);
  await readUsage([body("t1", "claude")]);
  assert.deepEqual(usageOf("t1"), { context: 90_000, percent: null, total: 142_000 });

  appendFileSync(path, lines({ type: "system", subtype: "compact_boundary" }));
  await readUsage([body("t1", "claude")]);
  assert.deepEqual(usageOf("t1"), { context: null, percent: null, total: 142_000 });
});

test("Claude: a big log is added up in pieces, and counted once across them", async (t) => {
  const dir = setup(t);
  const filler = { type: "user", message: { role: "user", content: "x".repeat(400_000) } };
  const many = Array.from({ length: 100 }, (_, i) => lines(reply(i, [0, 0, 1000, 0]), filler, reply(i, [0, 0, 1000, 0]))).join("");
  const huge = lines({ type: "user", message: { role: "user", content: "y".repeat(9_000_000) } });
  claude(dir, 7, many + huge + lines(reply("last", [0, 0, 2000, 0])));
  app.terminals.t1 = { pid: 7 };
  await readUsage([body("t1", "claude")]);
  assert.deepEqual(usageOf("t1"), { context: 2000, percent: null, total: null }, "no part of a total");
  await readUsage([body("t1", "claude")]);
  assert.deepEqual(usageOf("t1"), { context: 2000, percent: null, total: 102_000 });
});

test("a read that fails skips nothing", async (t) => {
  const dir = setup(t);
  claude(dir, 7, lines(reply(1, [0, 0, 100, 0])));
  app.terminals.t1 = { pid: 7 };
  app.fails = "sh";
  await readUsage([body("t1", "claude")]);
  assert.equal(usageOf("t1"), null);
  app.fails = null;
  await readUsage([body("t1", "claude")]);
  assert.deepEqual(usageOf("t1"), { context: 100, percent: null, total: 100 });
});

/** A Codex log: how it began, then token counts. */
const rollout = (dir, name, { cwd = "/w", at = Date.now(), child, counts = [] } = {}) => put(
  join(dir, ".codex/sessions/2026/01/01", `rollout-${name}.jsonl`),
  lines(
    { timestamp: new Date(at).toISOString(), type: "session_meta", payload: { ...(child ? { parent_thread_id: "p" } : {}), timestamp: new Date(at).toISOString(), cwd, base_instructions: "secret" } },
    ...counts.map(([total, last, window]) => ({
      timestamp: "x", type: "event_msg",
      payload: { type: "token_count", info: { total_token_usage: { input_tokens: 1, total_tokens: total }, last_token_usage: { input_tokens: last, total_tokens: 2 }, model_context_window: window } },
    })),
    { type: "event_msg", payload: { type: "token_count", info: null } },
  ),
);

test("Codex: the log its process holds open, not a sub-agent's", async (t) => {
  const dir = setup(t);
  app.open[8] = [rollout(dir, "main", { counts: [[100, 90, 200], [421_000, 172_000, 200_000]] }), rollout(dir, "sub", { child: true, counts: [[9, 9, 9]] })];
  app.terminals.t2 = { pid: 8, cwd: "/w" };
  await readUsage([body("t2", "codex")]);
  assert.deepEqual(usageOf("t2"), { context: 172_000, percent: 86, total: 421_000 });
});

test("Codex: only the log its process holds open", async (t) => {
  const dir = setup(t);
  app.terminals.t2 = { pid: 8, cwd: "/w" };
  rollout(dir, "a", { counts: [[5000, 4000, 10_000]] });
  await readUsage([body("t2", "codex")]);
  assert.equal(usageOf("t2"), null);
});

test("Codex: a count is looked for further back, and an old one isn't kept", async (t) => {
  const dir = setup(t);
  const path = rollout(dir, "main", { counts: [[5000, 4000, 10_000]] });
  app.open[8] = [path];
  app.terminals.t2 = { pid: 8 };
  const output = (size) => lines({ type: "response_item", payload: { output: "x".repeat(size) } });
  appendFileSync(path, output(2_000_000));
  await readUsage([body("t2", "codex")]);
  assert.deepEqual(usageOf("t2"), { context: 4000, percent: 40, total: 5000 });
  appendFileSync(path, output(5_000_000));
  await readUsage([body("t2", "codex")]);
  assert.equal(usageOf("t2"), null);
});

test("Claude: only a line's own top level counts, and no id is printed", async (t) => {
  const dir = setup(t);
  const fake = reply("evil", [0, 0, 999_000, 0]);
  const path = claude(dir, 7, lines(
    reply(1, [0, 0, 100, 0]),
    { type: "user", message: { role: "user", content: [{ type: "tool_result", content: JSON.stringify(fake) }] } },
    { type: "user", message: { role: "user", content: "a" }, toolUseResult: fake },
    { type: "progress", data: { message: fake } },
    { type: "assistant", message: { role: "assistant", id: "msg_2", content: [{ input: fake }] } },
    // Some versions write the type inside the message first, and end content with a backslash.
    { message: { type: "message", usage: { input_tokens: 0, cache_read_input_tokens: 200, output_tokens: 0 }, id: "msg_3", role: "assistant", content: [{ text: 'a \\" } {' }, { text: "\\" }] }, type: "assistant" },
  ));
  app.terminals.t1 = { pid: 7 };
  await readUsage([body("t1", "claude")]);
  assert.deepEqual(usageOf("t1"), { context: 200, percent: null, total: 300 });
  const printed = execFileSync("sh", piece(CLAUDE_LINES, path, 0, statSync(path).size, false), { encoding: "utf8" });
  assert.match(printed, /^R \d+-\d+ 0 100 100\nR \d+-\d+ 0 200 200\nN \d+\n$/);
});

test("Claude: what follows a line too long for one piece isn't read as a line", async (t) => {
  const dir = setup(t);
  const start = '{"type":"user","pad":"';
  const join = '","toolUseResult":';
  const pad = "x".repeat(4 * 1024 * 1024 - start.length - join.length);
  claude(dir, 7, `${start}${pad}${join}${JSON.stringify(reply("evil", [0, 0, 999_000, 0]))}}\n${lines(reply(1, [0, 0, 100, 0]))}`);
  app.terminals.t1 = { pid: 7 };
  await readUsage([body("t1", "claude")]);
  assert.deepEqual(usageOf("t1"), { context: 100, percent: null, total: 100 });
});

test("every context shows before any adding up, which reads at most 32 MB a round", async (t) => {
  const dir = setup(t);
  const filler = lines({ type: "user", message: { role: "user", content: "x".repeat(1_000_000) } });
  for (const pid of [7, 9]) claude(dir, pid, filler.repeat(25) + lines(reply(pid, [0, 0, pid * 1000, 0])));
  app.terminals = { t1: { pid: 7 }, t2: { pid: 9 } };
  const agents = [body("t1", "claude"), body("t2", "claude")];
  await readUsage(agents);
  assert.deepEqual(app.saved.find((save) => save.value).value, { t1: { context: 7000, percent: null, total: null }, t2: { context: 9000, percent: null, total: null } });
  const added = app.reads.filter((count) => count > 256 * 1024);
  assert.ok(added.reduce((sum, count) => sum + count, 0) <= 32 * 1024 * 1024);
  assert.equal([usageOf("t1"), usageOf("t2")].filter((u) => u.total != null).length, 1);
  await readUsage(agents);
  assert.deepEqual([usageOf("t1").total, usageOf("t2").total], [7000, 9000]);
});

test("nothing for other programs, other computers, or an agent that left", async (t) => {
  const dir = setup(t);
  claude(dir, 7, lines(reply(1, [0, 0, 10, 0])));
  app.terminals = { t1: { pid: 7 }, "far/t1": { pid: 7 }, t3: { pid: 7 } };
  await readUsage([body("t1", "claude"), body("far/t1", "claude"), body("t3", "nvim"), { ...body("t1#x", "claude"), inside: true }]);
  assert.deepEqual(Object.keys(shared("command-chair.usage")), ["t1"]);
  assert.deepEqual(app.ran.filter((line) => line.startsWith("hc")), ["hc get t1"]);
  app.terminals.t1 = { pid: 99 };
  await readUsage([body("t1", "claude")]);
  assert.equal(usageOf("t1"), null);
});

test("refreshing waits for the window, and the simulation reaches nothing", async (t) => {
  setup(t);
  app.terminals.t1 = { pid: 7 };
  const tasks = [];
  const cx = { spawn: (work) => tasks.push(work(cx)) };
  app.active = false;
  refreshUsage(cx, [body("t1", "claude")]);
  app.active = true;
  setShared("command-chair.demo", 0);
  refreshUsage(cx, [body("demo-lead-1", "claude")]);
  assert.ok(usageOf("demo-lead-1").context > 0);
  for (const { id, program } of demoFleet(9, 0)) {
    assert.equal(usageOf(id).percent != null, program.name === "Codex", id);
  }
  assert.ok(nearlyFull(usageOf("demo-implementer")));
  assert.equal(tasks.length, 0);
  setShared("command-chair.demo", null);
  refreshUsage(cx, [body("t1", "claude")]);
  refreshUsage(cx, [body("t1", "claude")]);
  await Promise.all(tasks);
  assert.equal(tasks.length, 1);
});

test("Codex: only a line's own count, in any key order", async (t) => {
  const dir = setup(t);
  const count = (total, last) => ({ info: { model_context_window: 10_000, last_token_usage: { input_tokens: last }, total_token_usage: { total_tokens: total } }, type: "token_count" });
  const fake = { type: "event_msg", payload: count(9_000_000, 9000) };
  const path = put(join(dir, ".codex/sessions/2026/01/01/rollout-main.jsonl"), lines(
    { payload: count(5000, 4000), type: "event_msg", timestamp: "x" },
    { type: "event_msg", payload: { type: "mcp_tool_call_end", result: fake, payload: count(8_000_000, 8000) } },
    { type: "response_item", payload: count(7_000_000, 7000) },
  ));
  app.open[8] = [path];
  app.terminals.t2 = { pid: 8 };
  await readUsage([body("t2", "codex")]);
  assert.deepEqual(usageOf("t2"), { context: 4000, percent: 40, total: 5000 });
});

test("a replaced log is read from the start", async (t) => {
  const dir = setup(t);
  const path = claude(dir, 7, lines(reply(1, [0, 0, 1000, 0]), reply(2, [0, 0, 2000, 0])));
  app.terminals.t1 = { pid: 7 };
  const replace = (text) => renameSync(put(`${path}.new`, text), path);
  await readUsage([body("t1", "claude")]);
  replace(lines(reply(3, [0, 0, 4000, 0]), reply(4, [0, 0, 5000, 0])));
  await readUsage([body("t1", "claude")]);
  assert.deepEqual(usageOf("t1"), { context: 5000, percent: null, total: 9000 });
  replace(lines(reply(5, [0, 0, 1000, 0]), reply(6, [0, 0, 1000, 0]), reply(7, [0, 0, 1000, 0])));
  await readUsage([body("t1", "claude")]);
  assert.deepEqual(usageOf("t1"), { context: 1000, percent: null, total: 3000 });
});

const longReply = (id, size) => reply(id, [0, 0, 500, 0], { toolUseResult: "x".repeat(size) });

test("Claude: a reply longer than a piece is still counted", async (t) => {
  const dir = setup(t);
  claude(dir, 7, lines(reply(1, [0, 0, 100, 0]), longReply(2, 9_000_000), reply(3, [0, 0, 200, 0])));
  app.terminals.t1 = { pid: 7 };
  await readUsage([body("t1", "claude")]);
  assert.deepEqual(usageOf("t1"), { context: 200, percent: null, total: 800 });
});

test("Claude: no total for a log with a line too long to read", async (t) => {
  const dir = setup(t);
  const path = claude(dir, 7, lines(reply(1, [0, 0, 100, 0]), longReply(2, 17_000_000), reply(3, [0, 0, 200, 0])));
  app.terminals.t1 = { pid: 7 };
  await readUsage([body("t1", "claude")]);
  assert.deepEqual(usageOf("t1"), { context: 200, percent: null, total: null });
  appendFileSync(path, lines(reply(4, [0, 0, 300, 0])));
  app.reads.length = 0;
  await readUsage([body("t1", "claude")]);
  assert.deepEqual(usageOf("t1"), { context: 300, percent: null, total: null });
  assert.deepEqual(app.reads.filter((count) => count > 256 * 1024), []);
});

test("Claude: a long line full of quotes and number lists is read quickly", async (t) => {
  const dir = setup(t);
  const content = [{ type: "tool_use", input: { text: 'say "hi" \\\n'.repeat(200_000), numbers: Array(200_000).fill(1) } }];
  const line = reply(1, [0, 0, 100, 0]);
  claude(dir, 7, lines({ ...line, message: { ...line.message, content } }));
  app.terminals.t1 = { pid: 7 };
  const began = Date.now();
  await readUsage([body("t1", "claude")]);
  assert.deepEqual(usageOf("t1"), { context: 100, percent: null, total: 100 });
  assert.ok(Date.now() - began < 30000, // It took minutes once. A busy computer takes seconds.
    `${Date.now() - began} ms`);
});
