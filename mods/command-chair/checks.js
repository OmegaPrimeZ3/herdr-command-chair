// Local checks live in labelled terminals. Keep their names before starting them
// so even an app restart between run and its reply leaves a way to find them.
import { checking, hc, notify, panes, setShared, shared, window as win } from "herdr";
import { active, enqueue, finishedIssue, nextRuns, old, output, timedOut } from "./checkmodel.js";
import { demoRoot } from "./demorepo.js";
import { isDemo } from "./demoswitch.js";
import { findRepo, must, place } from "./repo.js";
import { issueKeyOf } from "./issuebranch.js";
import { readSetting } from "./reposettings.js";

export const CHECK_SETTINGS = "command-chair.check-settings";
const SESSION = Math.random().toString(36);
const SHELL = 'exec "${SHELL:-/bin/sh}" -ilc "$1"';
const LABEL = "command-chair.check=1";
const key = () => isDemo() ? "command-chair.demo-checks" : "command-chair.checks";
const runs = () => shared(key()) ?? [];
export const checkFor = (repo) => runs().find(r => r.root === repo.root && r.on == repo.on);
export const settingsFor = (repo) => readSetting(CHECK_SETTINGS, repo) ?? { command: isDemo() ? "npm test" : "", auto: false };

// Include staged blobs and up to 100 small changed files. Never write objects
// or run clean filters to fingerprint a working file.
const STAMP = `
set -eo pipefail
git rev-parse --verify -q HEAD || echo unborn
git symbolic-ref --short -q HEAD || echo
{
  git --no-optional-locks status --porcelain -z -uall
  git diff --cached --raw --no-abbrev --no-ext-diff
  files=()
  while IFS= read -r -d '' file; do
    if [ "\${#files[@]}" -lt 100 ] && [ -f "$file" ] && [ ! -L "$file" ] && [ "$(wc -c < "$file")" -lt 1048576 ]; then
      files+=("$file")
    fi
  done < <(git ls-files -z -mo --exclude-standard)
  if [ "\${#files[@]}" -gt 0 ]; then git hash-object --no-filters -- "\${files[@]}"; fi
} | git hash-object --stdin`;

export async function snapshot({ root, on }) {
  if (on || (isDemo() && root !== demoRoot())) throw new Error("Open a checkout on this computer.");
  const [tip, branch, dirty] = (await must("bash", ["-c", STAMP], { cwd: root })).trim().split("\n");
  return { tip, branch: branch || null, dirty };
}

function update(job, fields) {
  if (job.demo !== isDemo()) return;
  const list = [...runs()];
  const i = list.findIndex(r => r.name === job.name);
  if (i < 0) return;
  list[i] = { ...list[i], ...fields };
  setShared(key(), list);
}

export function requestCheck(repo, branch, auto = false, simulateFix = false) {
  const { command } = settingsFor(repo);
  if (!command || repo.on || isDemo() !== (repo.main === demoRoot())) return;
  const { root, main, on } = repo;
  const previous = checkFor(repo);
  const fixed = isDemo() && (simulateFix || previous?.fixed);
  const baseline = isDemo() && previous?.tip ? { tip: previous.tip, dirty: previous.dirty } : null;
  const name = "check-" + Math.random().toString(36).slice(2, 12);
  const list = runs();
  const next = enqueue(list, { root, main, on, command, branch, name, auto, session: SESSION, demo: isDemo(), fixed, baseline });
  if (list !== next) setShared(key(), next);
  else if (!active(previous)) throw new Error("The checks queue is full. Try again later.");
}

export function stopCheck(job) {
  const current = checkFor(job);
  if (current?.name !== job.name || !active(current)) return;
  if (current.result === "queued") update(job, { result: "stopped", endedAt: Date.now() });
  else update(job, { stop: true });
}

async function core(args) {
  if (isDemo() || checking()) throw new Error("Checks paused.");
  const r = await hc(args);
  if (r.code !== 0) throw new Error(r.stderr.trim() || "Could not read the check terminal.");
  return r.stdout;
}

async function start(job) {
  let launching = false;
  try {
    if (isDemo() !== job.demo) return;
    const stamp = await snapshot(job);
    const setting = settingsFor(job);
    if (job.demo !== isDemo() || checkFor(job)?.result !== "queued" || checkFor(job).name !== job.name) return;
    if (setting.command !== job.command || (job.auto && !setting.auto) || (!job.demo && job.branch && job.branch !== stamp.branch)) {
      stopCheck(job);
      return;
    }
    const fixed = job.fixed || Boolean(job.baseline && old(job.baseline, stamp));
    update(job, { ...stamp, fixed, startedAt: Date.now(), result: "running" });
    if (job.demo) return;
    launching = true;
    const reply = await core(["run", "--json", "--bg", "--no-notify", "--no-parent", "--name", job.name,
      "--cwd", job.root, "--label", LABEL, "--", "sh", "-c", SHELL, "check", job.command]);
    update(job, { address: JSON.parse(reply).address });
  } catch (e) {
    // A lost reply does not mean the terminal never started. Reserve its slot until ls answers.
    if (launching) {
      update(job, { launchError: String(e.message) });
      return false;
    }
    update(job, { result: "failed", endedAt: Date.now(), tail: String(e.message) });
  }
}

async function finish(job, code, text, reason, endedAt = Date.now()) {
  const result = reason ? "stopped" : code === 0 ? "passed" : "failed";
  // Compare a second finish request with the start, but age the result from the end.
  const stamp = !reason && job.tip ? await snapshot(job).catch(() => null) : null;
  if (job.demo !== isDemo()) return;
  const current = checkFor(job);
  if (current?.name !== job.name) return;
  update(job, { ...stamp, result, reason, code, tail: output(text), endedAt, again: false });
  if (current.again && !current.stop && stamp && old(job, stamp) && settingsFor(job).auto)
    requestCheck(job, stamp.branch, true);
}

async function follow(job, terminals) {
  if (job.demo !== isDemo()) return;
  if (job.demo) {
    if (job.stop) return finish(job, null, "", "Stopped");
    else if (Date.now() - job.startedAt >= 3000) {
      if (job.fixed) return finish(job, 0, "Cart total passed.");
      return finish(job, 1, "Cart total failed. Expected 20, got 10.\nStage a file and run again.");
    }
    return;
  }
  const terminal = terminals.find(t => t.name === job.name);
  if (!terminal && job.launchError) return finish(job, null, job.launchError);
  if (!terminal) return finish(job, null, "The check terminal is gone.", "Stopped");
  const { address, state, exit_code } = terminal;
  if (state === "live") {
    if (job.stop || timedOut(job, Date.now())) {
      update(job, { reason: job.stop ? "Stopped" : "Timed out after 30 minutes" });
      await core(["kill", address]);
    }
    return;
  }
  const text = await core(["read", address, "--lines", "400"]);
  if (isDemo()) return;
  await finish(job, exit_code, text, job.reason, terminal.finished_ms ?? Date.now());
  if (isDemo()) return;
  await core(["rm", address]);
}

async function labelled(recover) {
  const { terminals } = JSON.parse(await core(["ls", "--json", "--all", "--label", LABEL]));
  return Promise.all(terminals.map(async t => {
    const known = runs().find(r => r.address === t.address && r.result === "running");
    return known && !recover ? { ...t, name: known.name } : JSON.parse(await core(["get", "--json", t.address]));
  }));
}

// The core can outlive even the last write of the app's shared settings.
async function recoverRuns(terminals) {
  for (const t of terminals) {
    if (isDemo()) return;
    if (!/^check-[a-z0-9]+$/.test(t.name) || t.argv?.[0] !== "sh" || t.argv[1] !== "-c") continue;
    const list = runs();
    const known = list.find(r => r.name === t.name);
    if (known && !active(known) && t.state === "finished") {
      await core(["rm", t.address]);
      continue;
    }
    const fields = { address: t.address, startedAt: t.created_ms, endedAt: null, launchError: null, result: "running" };
    if (known) update(known, fields);
    else {
      const previous = list.find(r => r.root === t.cwd);
      if (previous && previous.startedAt > t.created_ms) continue;
      const next = enqueue(list.filter(r => r !== previous), { name: t.name, root: t.cwd, on: null,
        command: t.argv[2] === SHELL ? t.argv[4] : t.argv[2], demo: false, old: true });
      if (next[0]?.name !== t.name) continue;
      Object.assign(next[0], fields);
      setShared(key(), next);
    }
    if (t.state === "live") notify({ title: "Checks still running", body: "Open Git in this checkout to stop them." });
  }
}

export function agentCheck(b) {
  if (isDemo()) return b.id === "demo-lead-1" ? checkFor({ root: demoRoot() }) : null;
  if (!b.hasPane || b.id.includes("/")) return null;
  const pane = panes().find(p => p.terminal === b.id);
  if (!pane?.cwd) return;
  return runs().filter(r => r.branch === pane.branch && `${pane.cwd}/`.startsWith(`${r.root}/`)).sort((a, b) => b.root.length - a.root.length)[0];
}

export function onFinished(cx, before, fleet) {
  if (checking() || !shared(CHECK_SETTINGS)) return;
  for (const b of fleet) {
    if (!finishedIssue(before.find(a => a.id === b.id)?.status, b) || b.id.includes("/")) continue;
    const demo = isDemo();
    if (demo && b.id !== "demo-lead-1") continue;
    const pane = demo ? { cwd: demoRoot() } : panes().find(p => p.terminal === b.id);
    if (!pane?.cwd || (!demo && issueKeyOf(pane.branch) !== b.issue)) continue;
    cx.spawn(async () => {
      if (demo !== isDemo()) return;
      try {
        const repo = await findRepo({ tries: [pane.cwd], on: null });
        if (repo && demo === isDemo() && settingsFor(repo).auto) requestCheck(repo, pane.branch, true);
      } catch (e) {
        if (!demo && !isDemo()) notify({ title: "Could not start checks", body: String(e.message) });
      }
    });
  }
}

export class CheckWatcher {
  turn = 0;

  async refresh(fleet, gitShown = true) {
    const awake = () => win()?.active && win()?.visible !== false;
    if (checking() || !awake() || this.reading || !runs().length) return;
    this.reading = true;
    try {
      const list = runs();
      const seen = new Set(fleet.map(b => agentCheck(b)?.root));
      const at = gitShown && place();
      if (at && !at.on && at.tries.some(path => list.some(r => `${path}/`.startsWith(`${r.root}/`)))) {
        const repo = await findRepo(at).catch(() => null);
        if (repo) seen.add(repo.root);
      }
      const visible = list.filter(r => !active(r) && r.tip && seen.has(r.root));
      for (let n = 0; n < Math.min(4, visible.length); n++) {
        const r = visible[this.turn++ % visible.length];
        if (!awake() || isDemo() !== r.demo) return;
        const changed = await snapshot(r).then(now => old(r, now), () => true);
        if (changed !== Boolean(r.old)) update(r, { old: changed });
      }
    } finally {
      this.reading = false;
    }
  }

  async poll() {
    if (checking() || this.busy) return;
    this.busy = true;
    const demo = isDemo();
    try {
      if (demo) this.recovered = false;
      const running = runs().some(r => r.result === "running");
      const terminals = !demo && (running || !this.recovered) ? await labelled(!this.recovered) : [];
      if (demo !== isDemo()) return;
      if (!demo && !this.recovered) {
        await recoverRuns(terminals);
        for (const r of runs()) {
          if (r.result === "queued" && r.session !== SESSION) stopCheck(r);
        }
        this.recovered = true;
      }
      const following = runs().filter(r => r.result === "running");
      await Promise.all(following.map(job => follow(job, terminals)));
      if (demo !== isDemo()) return;
      for (const job of nextRuns(runs())) {
        if (await start(job) === false) this.recovered = false;
      }
      this.warned = false;
    } catch (e) {
      if (!this.warned && !isDemo()) notify({ title: "Could not follow checks", body: String(e.message) });
      this.warned = true;
    } finally {
      this.busy = false;
    }
  }
}
