// Reads agents' screens for the wall, one after another. What's on them is other
// people's and programs' text: it stays here, never in shared state or the log.

import { hc } from "herdr";
import { dueForRead } from "./wallmodel.js";

const KEPT_CHARS = 20000; // The end of a screen: more than any tile shows.

export class Screens {
  kept = new Map(); // By terminal: { at, stamp, text, failed }.
  busy = false;

  /** { text, failed } as last read, or undefined. `text` is null when it couldn't be. */
  of(terminal) {
    return this.kept.get(terminal);
  }

  /**
   * Reads those of `bodies` that are due. `now` is a clock; `wanted` is asked
   * before each, and `changed` called once at the end if any screen isn't as it
   * was: every redraw draws the whole window.
   */
  async read(bodies, now, wanted, changed) {
    if (this.busy) return;
    this.busy = true;
    let news = false;
    try {
      for (const body of bodies) {
        if (body.inside) continue; // It has no screen of its own.
        if (!wanted()) break;
        const at = now();
        const last = this.kept.get(body.terminal);
        const { due, stamp } = dueForRead(body, last, at);
        if (!due) continue;
        const text = await hc(["read", body.terminal]).then((r) => (r.code === 0 ? r.stdout.slice(-KEPT_CHARS) : null), () => null);
        this.kept.set(body.terminal, { at, stamp, text, failed: text === null });
        news ||= !last || last.text !== text;
      }
    } finally {
      this.busy = false;
    }
    if (news) changed();
  }

  /** Forgets the screens of terminals not among `bodies`. */
  keep(bodies) {
    const here = new Set(bodies.map((b) => b.terminal));
    for (const terminal of this.kept.keys()) if (!here.has(terminal)) this.kept.delete(terminal);
  }
}
