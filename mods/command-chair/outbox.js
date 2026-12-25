// The map owns sends. A pane can wait for the result, but closing it can't
// cancel the work or the updates to what was kept.

import { notify } from "herdr";
import { nextSends } from "./messaging.js";
import { isDemo } from "./demoswitch.js";

const queue = new Set();
const LIMIT_MS = 90000; // hc itself can wait a minute for the person to finish typing.
export const UNKNOWN = "We don't know if it was sent. Check the agent before sending again.";

const pending = (key, demo) => key && [...queue].some(job => job.key === key && job.demo === demo);

/** Resolves with an error sentence or null. A reopened dialog can still see the same unsent draft. */
export function post({ owner, to, work, onDone, demo = false, key }) {
  demo ||= isDemo();
  if (pending(key, demo)) {
    const error = "Already sending this. Wait for it to finish.";
    onDone?.(error);
    return Promise.resolve(error);
  }
  return new Promise(resolve => {
    queue.add({ owner, to, work, onDone, demo, key, resolve });
  });
}

/** The pipeline is already on the map. Start now or let it look again later. */
export function runNow(request) {
  const job = { ...request, demo: Boolean(request.demo || isDemo()) };
  if (pending(job.key, job.demo) || !nextSends([...queue, job]).includes(job)) {
    return Promise.reject(Object.assign(new Error("Already sending. Wait for it to finish."), { later: true }));
  }
  return new Promise((resolve, reject) => {
    job.resolve = (error, cause) => error ? reject(cause) : resolve();
    queue.add(job);
    start(job, Date.now());
    execute(job);
  });
}

function finish(job, cause, unknown = false) {
  if (!queue.delete(job)) return; // A late result after the deadline.
  const error = cause == null ? null : String(cause?.message ?? cause);
  job.onDone?.(error, unknown);
  if (unknown || (error && job.owner?.closed)) {
    const who = Array.isArray(job.to) ? job.to[0] : job.to;
    notify({ title: (unknown ? "Delivery unknown for " : "Couldn't send to ") + (who || "the agent"), body: error, level: "error" });
  }
  job.resolve(error, cause);
}

function start(job, now) {
  job.running = true;
  job.deadline = now + LIMIT_MS;
}

async function execute(job) {
  const last = () => {
    if (!queue.has(job)) throw new Error(UNKNOWN);
    if (job.demo || isDemo()) throw new Error("The simulation doesn't message agents.");
  };
  try {
    last();
    await job.work(last);
  } catch (e) {
    finish(job, e);
    return;
  }
  finish(job, null);
}

export function runOutbox(cx, now = Date.now()) {
  if (!queue.size) return;
  // A previous map's task can disappear without running even its finally.
  for (const job of queue) if (job.running && now >= job.deadline) finish(job, new Error(UNKNOWN), true);
  for (const job of nextSends(queue)) {
    start(job, now);
    cx.spawn(() => execute(job));
  }
}
