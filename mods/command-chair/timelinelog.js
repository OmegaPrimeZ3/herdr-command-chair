// The timeline as it's recorded. The map's watch tells it what the fleet is, the
// timeline reads it from here, and a file in the mod's data folder keeps it over
// restarts. A file rather than shared state: setShared redraws every pane, and
// rewrites all shared state, for up to 124 KB that only one pane reads.

import { appHome, exec, readTextFile, writeTextFile } from "herdr";
import { isDemo } from "./demoswitch.js";
import { demoHistory } from "./demotimeline.js";
import { merge, observe, pack, prune, resume, unpack } from "./timelinemodel.js";

const WRITE_MS = 5000; // Changes are written together, this often at most.
const SEEN_MS = 60000; // With none, how often it's noted that it was still watching.
const AWAY_MS = 120000; // Longer between two looks means it slept.

const folder = () => `${appHome()}/data/command-chair`;
const path = () => `${folder()}/timeline.json`;

export class TimelineLog {
  spans = null; // Until the file has been read.
  seen = null; // The last look.
  demo = null; // The simulation's, never written.
  dirty = false;
  busy = false;
  wroteAt = 0;
  written = null; // What the file holds.

  watch(cx, fleet, now) {
    if (isDemo()) {
      this.pause(); // The real agents aren't recorded meanwhile.
      this.demo = observe(this.history(now), fleet, now);
      return;
    }
    this.demo = null;
    if (this.spans === null) {
      if (!this.busy) cx.spawn(() => this.load());
      return;
    }
    if (this.seen !== null && now - this.seen > AWAY_MS) this.spans = resume(this.spans, this.seen);
    const next = observe(this.spans, fleet, now);
    this.dirty ||= next !== this.spans;
    this.spans = next;
    this.seen = now;
    const due = now - this.wroteAt >= (this.dirty ? WRITE_MS : SEEN_MS);
    if (due && !this.busy && (this.dirty || next.length)) cx.spawn(() => this.write(now));
  }

  /** What's going on ends at the last look: the time until the next one is a gap, however short. */
  pause() {
    if (!this.spans || this.seen === null) return;
    this.spans = resume(this.spans, this.seen);
    this.seen = null;
    this.dirty = true;
  }

  history(now) {
    if (!isDemo()) return this.spans ?? [];
    this.demo ??= demoHistory(now);
    return this.demo;
  }

  async load() {
    this.busy = true;
    const text = await readTextFile(path()).catch(() => null);
    const { spans, seen } = unpack(text);
    this.spans = resume(spans, seen ?? 0);
    this.written = text;
    this.busy = false;
  }

  async write(now) {
    this.busy = true;
    this.wroteAt = now;
    this.dirty = false;
    this.spans = prune(this.spans, now);
    const text = pack(this.spans, now);
    try {
      if (this.written === null) await exec("mkdir", ["-p", folder()]);
      await writeTextFile(path(), text, this.written);
      this.written = text;
    } catch {
      // Another copy wrote it, as after a reload, or the disk refused. What it
      // holds now is taken in, and the two are written next time.
      const text = await readTextFile(path()).catch(() => this.written);
      const other = unpack(text);
      this.spans = merge(this.spans, resume(other.spans, other.seen ?? 0));
      this.written = text;
      this.dirty = true;
    }
    this.busy = false;
  }

  /** As the app quits, so the gap after it starts where it should. */
  async flush(now) {
    if (!this.spans || this.busy || isDemo()) return;
    await this.write(now);
    if (this.dirty) await this.write(now); // The file had changed: now with both.
  }
}

export const timelineLog = new TimelineLog();
