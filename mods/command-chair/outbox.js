// The map owns sends. A pane can wait for the result, but closing it can't
// cancel the work or the updates to what was kept.

import { notify } from "herdr";
import { nextSends } from "./messaging.js";
import { isDemo } from "./demoswitch.js";

const queue = new Set();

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

export function runOutbox(cx) {
  if (!queue.size) return;
  for (const job of nextSends(queue)) {
    job.running = true;
    cx.spawn(async () => {
      let error = null;
      try {
        if (job.demo || isDemo()) throw new Error("The simulation doesn't message agents.");
        await job.work();
      } catch (e) {
        error = String(e?.message ?? e);
      }
      queue.delete(job);
      job.onDone?.(error);
      if (error && job.owner?.closed) {
        const who = typeof job.to === "string" ? job.to : "the agent";
        notify({ title: `Couldn't send to ${who}`, body: error, level: "error" });
      }
      job.resolve(error);
    });
  }
}
