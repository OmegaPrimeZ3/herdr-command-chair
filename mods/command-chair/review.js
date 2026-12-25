// A second agent's review of the checked out branch: starting one, waiting for
// the file it writes its findings to, and sending those picked to the agent on
// the branch.

import { checking, exec, readTextFile, setShared, shared, spaces } from "herdr";
import { post } from "./outbox.js";
import { isDemo } from "./demoswitch.js";
import { assign, refuseInDemo } from "./handoff.js";
import { enqueue, pendingLaunch } from "./launcher.js";
import { identify, markReviewer, reviewerAt } from "./reviewers.js";
import { snapshot } from "./fingerprint.js";
import { forgeKey } from "./prreviewmodel.js";
import { REVIEWS, findingName, findingsTask, isOld, keepReview, parseReview, reviewTask } from "./reviewmodel.js";
import { READ, checkoutKey, git, mustBeOn, readStatus, trunkOf } from "./repo.js";

const LOOK_MS = 5000;
const DEMO_MS = 3000;
// A tab takes a moment to appear, and an agent to start working.
const GRACE_MS = 20000;
const GONE_LOOKS = 3;
const IDLE_LOOKS = 2;
const FILE = "findings.json";
const MAKE_FOLDER = `d=\${TMPDIR:-/tmp}; mktemp -d "\${d%/}/command-chair-review.XXXXXX"`;
// Only what this made: the file, then its folder if nothing else is in it.
const DISCARD = `rm -f -- "$1/${FILE}"; rmdir -- "$1" 2>/dev/null || true`;

// The simulation's are apart, so that none takes the place of a real one.
export const DEMO_REVIEWS = "command-chair.demo-reviews";
const listed = (key) => shared(key) ?? [];
const all = () => listed(isDemo() ? DEMO_REVIEWS : REVIEWS);

/** What a review is kept under: a checkout's own work, or a pull request reviewed from it. */
export const keyFor = (repo, number) => (number === undefined ? checkoutKey(repo) : JSON.stringify([forgeKey(repo), "pr", number]));

/** This checkout's latest, or that of pull request `number`, or null. */
export const reviewFor = (repo, number) => all().find((r) => r.checkout === keyFor(repo, number)) ?? null;

/** False if another review has taken its place. */
function update(id, change) {
  // Whichever is on now: a real one can be read just as the simulation begins.
  const key = [REVIEWS, DEMO_REVIEWS].find((k) => listed(k).some((r) => r.id === id));
  if (!key) return false;
  setShared(key, listed(key).map((r) => (r.id === id ? { ...r, ...change } : r)));
  return true;
}

const at = (repo) => ({ cwd: repo.root, on: repo.on });

async function sh(script, args, options) {
  const r = await exec("sh", ["-c", script, "review", ...args], options);
  if (r.code !== 0) throw new Error(r.stderr.trim() || "A command for the review didn't work.");
  return r.stdout.trim();
}


/** What there is to review: { status, trunk, base, commits, uncommitted }. */
export async function reviewable(repo) {
  const status = await readStatus(repo);
  const trunk = status.hasHead ? await trunkOf(repo) : null;
  const base = trunk && (await exec("git", ["merge-base", trunk.ref, "HEAD"], at(repo))).stdout.trim();
  const commits = base ? Number(await git(repo, [...READ, "rev-list", "--count", `${base}..HEAD`])) : 0;
  const uncommitted = new Set([...status.staged, ...status.unstaged].map((f) => f.path)).size;
  return { status, trunk, base, commits, uncommitted };
}

/** The files the review was about, to link findings to. */
export async function changedPaths(repo, review) {
  if (review.what === "branch") {
    return (await git(repo, [...READ, "diff", "--name-only", "--no-renames", "-z", review.base, review.tip])).split("\0").filter(Boolean);
  }
  const { staged, unstaged } = await readStatus(repo);
  return [...new Set([...staged, ...unstaged].map((f) => f.path))];
}

/** The checkout as it is, to tell whether a review is old. */
export async function readNow(repo, { what }) {
  if (what === "changes") {
    const { tip, branch, dirty } = await snapshot(repo);
    return { tip, branch, print: dirty };
  }
  const { head, branch } = await readStatus(repo);
  return { tip: head, branch, print: null };
}

/**
 * Starts `choice` on a review of `branch`, as it was shown. Returns the launch
 * to wait for, or null in the simulation, where nothing is started. `check`
 * throws if it's no longer wanted: asked as it's queued and as its tab opens.
 */
export async function startReview({ repo, branch, choice, what, look, space, check }) {
  const demo = isDemo(); // As it was when asked for: leaving the simulation meanwhile starts nothing real.
  mayStart();
  await mustBeOn(repo, branch, "Nothing was started.");
  const { status, trunk, base, commits, uncommitted } = await reviewable(repo);
  if (!status.hasHead) throw new Error("Commit something first.");
  if (what === "branch" && !trunk) throw new Error("There's no main branch to compare with. Review the uncommitted changes.");
  if (what === "branch" && !commits) throw new Error(`There are no commits since ${trunk.name} to review.`);
  if (what === "changes" && !uncommitted) throw new Error("Nothing is uncommitted, so there's nothing to review.");
  const review = newReview(choice, {
    checkout: keyFor(repo), on: repo.on, branch, what, trunk, base, tip: status.head,
    print: what === "changes" ? (await snapshot(repo)).dirty : null,
  });
  const task = (path) => reviewTask({ what, branch, trunk: trunk?.name, base, tip: review.tip, look, path });
  return launchReviewer({ repo, branch: branch ?? status.head, choice, space, review, task, check, demo });
}

export function mayStart() {
  if (!isDemo() && pendingLaunch()) throw new Error("Another agent is still starting. Try again in a moment.");
}

export function newReview(choice, about) {
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  return { ...about, id, name: choice.name, tab: `review: ${choice.name} ${id.slice(-4)}`, at: Date.now(), state: "open" };
}

/**
 * Keeps `review` as the latest for its key and starts `choice` on `task(path)`, the file to report to.
 * `branch` is what must still be checked out. null in the simulation, where nothing is started.
 */
export async function launchReviewer({ repo, branch, choice, space, review, task, check, demo }) {
  if (demo) {
    setShared(DEMO_REVIEWS, keepReview(listed(DEMO_REVIEWS), { ...review, demo: true }));
    return null;
  }
  refuseInDemo();
  review.folder = await sh(MAKE_FOLDER, [], { on: repo.on });
  // Another launch can have been asked for while this one was being readied.
  try {
    mayStart();
    check?.();
  } catch (e) {
    await discard(review);
    throw e;
  }
  const before = listed(REVIEWS).find((r) => r.checkout === review.checkout) ?? null;
  setShared(REVIEWS, keepReview(listed(REVIEWS), review));
  markReviewer(review.tab);
  return enqueue({
    repo, branch, choice, task: task(`${review.folder}/${FILE}`), space, next: null, name: review.tab, focus: false, check,
    ended: (error) => {
      if (!error) return;
      const others = listed(REVIEWS).filter((r) => r.id !== review.id);
      setShared(REVIEWS, before ? keepReview(others, before) : others);
      discard(review).catch(() => {}); // An empty folder left behind does no harm.
    },
  }, REVIEWS);
}

const discard = ({ folder, on }) => sh(DISCARD, [folder], { on });

// ---- following one

const looked = new Map(); // By id: when, and how often in a row it was gone, idle or unreadable.
const looking = new Set();
const seen = (id) => looked.get(id) ?? looked.set(id, { at: 0, gone: 0, idle: 0, unread: 0 }).get(id);

/** Call every second or so. Only open reviews are looked at. */
export function followReviews(cx, now = Date.now()) {
  if (checking()) return;
  identify();
  for (const review of all()) {
    if (review.state !== "open") continue;
    if (review.demo) {
      if (now - review.at >= DEMO_MS) update(review.id, { state: "done", ended: now, ...demoFindings(review) });
      continue;
    }
    const memory = seen(review.id);
    if (isDemo() || looking.has(review.id) || now - memory.at < LOOK_MS) continue;
    memory.at = now;
    looking.add(review.id);
    cx.spawn(async () => {
      try {
        await look(review);
      } finally {
        looking.delete(review.id);
      }
    });
  }
}

const fail = (review, problem) => update(review.id, { state: "failed", ended: Date.now(), quiet: false, problem });

/** Reads the findings if they're there, else sees whether the reviewer is still at it. */
export async function look(review) {
  const path = `${review.folder}/${FILE}`;
  const memory = seen(review.id);
  let text;
  try {
    text = await readTextFile(path, { on: review.on });
    memory.unread = 0;
  } catch (e) {
    memory.unread += 1;
    if (memory.unread >= GONE_LOOKS) fail(review, `Couldn't read the findings at ${path}. ${e?.message ?? e}`);
    return;
  }
  if (text === null) return watchTerminal(review, memory);
  let found;
  try {
    found = parseReview(text, review.tip);
  } catch (e) {
    fail(review, `${e.message} They're in ${path}.`);
    return;
  }
  if (update(review.id, { state: "done", ended: Date.now(), quiet: false, ...found })) await discard(review).catch(() => {});
}

function watchTerminal(review, memory) {
  // A machine that can't be reached says nothing about its terminals.
  if (review.on && !spaces().some((s) => s.machine === review.on)) return;
  if (!tabOf(review)) {
    memory.gone += 1;
    if (memory.gone >= GONE_LOOKS && Date.now() - review.at >= GRACE_MS) fail(review, "Its terminal closed before it wrote any findings.");
    return;
  }
  memory.gone = 0;
  const status = reviewerAt(review.tab).agent?.status;
  memory.idle = status === "idle" || status === "done" ? memory.idle + 1 : 0;
  const quiet = memory.idle >= IDLE_LOOKS;
  if (quiet !== Boolean(review.quiet)) update(review.id, { quiet });
}

/** The reviewer's tab as { space, id }, or null once it's closed. */
export const tabOf = (review) => reviewerAt(review.tab).tab;

// ---- its findings

// The pipeline can ask for the same findings while a manual send waits in hc.
const sending = new Map();

export function postFindings(owner, repo, review, picked, shown, to) {
  const options = {};
  return post({
    owner, to, demo: review.demo, key: review.id,
    work(last) {
      options.last = last;
      return sendFindings(repo, review, picked, shown, to, options);
    },
    onDone(_error, unknown) {
      if (!unknown) return;
      if (sending.get(review.id) === options) sending.delete(review.id);
      update(review.id, { deliveryUnknown: true });
    },
  });
}

/**
 * Gives `picked` to the agent on the branch. `shown` is readNow() as the button was
 * drawn over, and `to` the address it named, or null for a new agent. `more`
 * is assign()'s other options, its `check` asked along with this one's.
 */
export async function sendFindings(repo, review, picked, shown, to, more = {}) {
  refuseInDemo();
  identify();
  const check = async () => {
    const now = await readNow(repo, review);
    if (now.branch !== review.branch) throw new Error(`Another branch is checked out now, so nothing was sent. This review was of ${review.branch ?? "a detached commit"}.`);
    if (now.tip !== shown.tip || now.print !== shown.print) throw new Error("The work has changed since you read this, so nothing was sent. Look again, then send.");
    await more.check?.();
  };
  const latest = reviewFor(repo);
  if (sending.has(review.id)) throw Object.assign(new Error("Already sending these findings."), { later: true });
  if (latest?.id !== review.id || latest.sent !== review.sent) throw new Error("The review changed. Look again before sending.");
  if (more.ifIdle && latest.deliveryUnknown) throw new Error("Delivery unknown. Check the agent before sending these findings again.");
  sending.set(review.id, more);
  try {
    await assign(repo, review.branch, "review findings", findingsTask(review, picked, isOld(review, shown)), { ...more, to, check });
    if (sending.get(review.id) !== more) return;
    update(review.id, { sent: Date.now(), deliveryUnknown: false, sentFindings: [...(review.sentFindings ?? []), ...picked.map(findingName)] });
  } finally {
    if (sending.get(review.id) === more) sending.delete(review.id);
  }
}

// ---- the simulation

const DEMO_FINDINGS = {
  branch: [
    { path: "src/pay.js", line: 2, severity: "blocker", title: "A failed save looks like a payment", detail: "`order.save()` can reject and nothing handles it. Catch it and say the payment didn't go through." },
    { path: "src/pay.js", line: 1, severity: "should-fix", title: "Pressing twice saves twice", detail: "Nothing stops a second call while the first is still saving." },
    { path: "src/pay.test.js", line: 1, severity: "nit", title: "The test tests nothing", detail: "It imports `pay` and never calls it." },
  ],
  changes: [
    { path: "src/cart.js", line: 2, severity: "blocker", title: "A missing count makes the total NaN", detail: "Items without `count` multiply to NaN. Treat it as 1." },
    { path: "src/receipt.js", line: 1, severity: "should-fix", title: "The receipt is only a number", detail: "It leaves out what was bought and the total." },
    { path: "notes.txt", line: 1, severity: "nit", title: "Note left in the checkout", detail: "Move it to an issue, or ignore the file." },
  ],
  pr152: [
    { path: "src/cart.js", line: 6, severity: "should-fix", title: "A cart that was never saved loads as null", detail: "Return an empty list instead." },
  ],
  pr149: [
    { path: "src/receipt.js", line: 3, severity: "nit", title: "The currency is fixed", detail: "Take it from the order." },
  ],
};

// The simulation's pull requests have their number at the start of their commit.
const demoFindings = ({ what, tip }) => ({ summary: "A sample review. Nothing was started.", findings: DEMO_FINDINGS[what === "pr" ? `pr${parseInt(tip, 10)}` : what] });
