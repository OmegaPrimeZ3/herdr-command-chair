// The map owns sends. A pane can wait for the result, but closing it can't
// cancel the work or the updates to what was kept.

import { notify } from "herdr";
import { nextSends } from "./messaging.js";
import { isDemo } from "./demoswitch.js";

const queue = new Set();
const LIMIT_MS = 90000; // hc itself can wait a minute for the person to finish typing.
export const UNKNOWN = "We don't know if it was sent. Check the agent before sending again.";

/** Resolves with an error sentence or null. A reopened dialog can still see the same unsent draft. */
export function post({ owner, to, work, onDone, demo = false, key }) {
  demo ||= isDemo();
  if (key && [...queue].some(job => job.key === key && job.demo === demo)) {
    const error = "Already sending this. Wait for it to finish.";
    onDone?.(error);
    return Promise.resolve(error);
  }
  return new Promise(resolve => {
    queue.add({ owner, to, work, onDone, demo, key, resolve });
  });
}

function finish(job, error, unknown = false) {
  if (!queue.delete(job)) return; // A late result after the deadline.
  job.onDone?.(error, unknown);
  if (unknown || (error && job.owner?.closed)) {
    const who = Array.isArray(job.to) ? job.to[0] : job.to;
    notify({ title: (unknown ? "Delivery unknown for " : "Couldn't send to ") + (who || "the agent"), body: error, level: "error" });
  }
  job.resolve(error);
}

export function runOutbox(cx, now = Date.now()) {
  if (!queue.size) return;
  // A previous map's task can disappear without running even its finally.
  for (const job of queue) if (job.running && now >= job.deadline) finish(job, UNKNOWN, true);
  for (const job of nextSends(queue)) {
    job.running = true;
    job.deadline = now + LIMIT_MS;
    const last = () => {
      if (!queue.has(job)) throw new Error(UNKNOWN);
      if (job.demo || isDemo()) throw new Error("The simulation doesn't message agents.");
    };
    cx.spawn(async () => {
      let error = null;
      try {
        last();
        await job.work(last);
      } catch (e) {
        error = String(e?.message ?? e);
      }
      finish(job, error);
    });
  }
}
