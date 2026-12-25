// Try merges in a disposable object store. Only committed tips enter the cache.

import { exec } from "herdr";
import { MAX_PAIRS, pairs, pairKey, parseChanges, parseMerge, warning } from "./forecastmodel.js";
import { READ, git, repoKey, trunkOf } from "./repo.js";

const LIMIT = 10000;
const BATCH_SIZE = 3;
// The only command run in the checkout looks up the object store. Even a
// temporary worktree would inherit drivers, hooks and info/attributes.
const SCRIPT = `
objects=$(git -c core.fsmonitor=false rev-parse --path-format=absolute --git-path objects) || exit 2
case "$objects" in *:*) exit 2;; esac
tmp=$(mktemp -d /tmp/command-chair.XXXXXXXX) || exit 2
trap 'rm -rf "$tmp"' EXIT
cd "$tmp" || exit 2
git init -q --template= --object-format="$1" . || exit 2
shift
export GIT_OBJECT_DIRECTORY="$tmp/.git/objects"
export GIT_ALTERNATE_OBJECT_DIRECTORIES="$objects" GIT_NO_LAZY_FETCH=1
git --no-optional-locks "$@"`;

function isolated(repo, head, args) {
  const clean = 'exec env -i PATH="$PATH" GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_ATTR_NOSYSTEM=1 sh "$@"';
  return exec("sh", ["-c", clean, "forecast", "-c", SCRIPT, "forecast", head.length === 64 ? "sha256" : "sha1", ...args],
    { cwd: repo.root, on: repo.on, timeout: LIMIT });
}

export async function probe(repo, a, b) {
  return parseMerge(await isolated(repo, a, ["merge-tree", "--write-tree", "--name-only", "-z", "--no-messages", a, b]));
}

export async function changedFiles(repo, base, head) {
  const result = await isolated(repo, head, ["diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--name-status", "-z", base + "..." + head, "--"]);
  return result.code === 0 ? parseChanges(result.stdout) : null;
}

export async function checkTips(repo, { branch, head, trunk }) {
  const now = await trunkOf(repo, true);
  const tip = await git(repo, [...READ, "rev-parse", "HEAD", "refs/heads/" + branch]);
  if (now?.ref !== trunk.ref || now.head !== trunk.head || tip.trim() !== head + "\n" + head) {
    throw new Error("A branch moved. Nothing was sent. Look again.");
  }
}

// Shared by the three views. A slow merge mustn't start a queue behind it.
const results = new Map();
const paths = new Map();
const retryAt = new Map();
const landed = new Map();
let batch = null;
let revision = 0;
const treeKey = tree => tree.head + " " + tree.branch;

function keep(cache, key, value) {
  revision++;
  cache.set(key, value);
  if (cache.size > 512) cache.delete(cache.keys().next().value);
}

export class Forecast {
  shown = new Map();

  forTree(tree, trunk) {
    if (!tree || !trunk || this.base !== trunk.head) return [];
    return this.shown.get(treeKey(tree)) ?? [];
  }

  tick(cx, repo, trunk, trees, visible, peers = []) {
    if (!trunk?.head || !visible()) return;
    const input = JSON.stringify([trunk, peers, trees.map(t => [t.head, t.branch, t.progress, t.current])]);
    if (this.complete === input && this.revision === revision) return;
    this.complete = null;
    this.input = input;
    const prefix = repoKey(repo) + " ";
    const key = (a, b) => prefix + pairKey(a, b);
    const pathKey = tree => prefix + trunk.head + " " + tree.head;
    const files = tree => paths.get(pathKey(tree));
    const finished = tree => landed.has(prefix + treeKey(tree));
    for (const tree of trees) {
      if (tree.landed && !finished(tree)) keep(landed, prefix + treeKey(tree), true);
    }
    const plan = pairs(trunk, trees.filter(tree => !finished(tree)), files);
    const jobs = [];
    let waiting = false;
    const add = (cache, id, read) => {
      if (cache.has(id)) return;
      const retry = (cache === paths ? "paths " : "merge ") + id;
      if (retryAt.get(retry) > Date.now()) {
        waiting = true;
        return;
      }
      jobs.push(async () => {
        if (cache.has(id) || retryAt.get(retry) > Date.now()) return;
        try {
          keep(cache, id, await read());
          retryAt.delete(retry);
        } catch {
          keep(retryAt, retry, Date.now() + 30000);
        }
      });
    };
    for (const [a, b] of plan) add(results, key(a, b), () => probe(repo, a.head, b.head));
    const current = plan.filter(([a, b]) => b === trunk && a.current);
    if (current.length > 1 && plan.length < MAX_PAIRS) {
      for (const [a] of current) add(paths, pathKey(a), () => changedFiles(repo, trunk.head, a.head));
    }

    // Git can show comparisons the board or worktree list already made.
    const branch = plan[0]?.[0];
    for (const peer of peers) {
      if (!branch || plan.length >= MAX_PAIRS) break;
      if (!peer.branch || peer.branch === trunk.name || peer.branch === branch.branch || finished(peer)) continue;
      if (results.get(key(branch, peer))?.length) plan.push([branch, peer]);
    }

    const update = cx => {
      if (input !== this.input) return;
      const shown = new Map();
      const mark = (tree, other, files) => {
        const id = treeKey(tree);
        if (!shown.has(id)) shown.set(id, []);
        shown.get(id).push({ ...warning(other, files), files, trunk: other === trunk });
      };
      for (const [a, b] of plan) {
        const conflicts = results.get(key(a, b));
        if (!conflicts?.length) continue;
        mark(a, b, conflicts);
        if (b !== trunk) mark(b, a, conflicts);
      }
      const signature = JSON.stringify([...shown].map(([head, rows]) => [head, rows.map(r => r.tip)]));
      if (signature !== this.signature || this.base !== trunk.head) cx.notify();
      this.base = trunk.head;
      this.shown = shown;
      this.signature = signature;
    };
    update(cx);
    if (!jobs.length) {
      if (!waiting) this.complete = input;
      this.revision = revision;
      return;
    }
    // Closing the pane can drop its task without running finally.
    if (batch && batch.until > Date.now()) return;
    const turn = { until: Date.now() + BATCH_SIZE * LIMIT + 5000 };
    batch = turn;
    cx.spawn(async cx => {
      try {
        for (const job of jobs.slice(0, BATCH_SIZE)) {
          if (batch !== turn || input !== this.input || !visible()) break;
          await job();
        }
        update(cx);
      } finally {
        if (batch === turn) batch = null;
      }
    });
  }
}
