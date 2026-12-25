// What the Git and Issues panels share: running one action at a time in each
// repository, saying what went wrong, and dropping answers about one no longer shown.

import { notify } from "herdr";
import { post, UNKNOWN } from "./outbox.js";
import { isDemoRoot } from "./demorepo.js";
import { checkoutKey } from "./repo.js";

export class RepoPanel {
  running = new Map(); // By keyOf(): the label of the action under way there.

  init(_cx) {
    this.show(null);
  }

  /** Starts over on another repository. Panels add their own state. */
  show(repo) {
    this.repo = repo;
    this.error = null;
    this.restart();
  }

  /** What tells the repositories it shows apart. Actions with the same key wait for each other. */
  keyOf(repo) {
    return checkoutKey(repo);
  }

  /** Whether `repo` is on screen, also after leaving it and coming back. */
  shows(repo) {
    return this.repo !== null && this.keyOf(this.repo) === this.keyOf(repo);
  }

  /** The label of the action under way in the repository shown, or null. */
  get busy() {
    return (this.repo && this.running.get(this.keyOf(this.repo))) ?? null;
  }

  /** Forgets the last read, and drops the answer of one still under way. */
  restart() {
    this.turn = {};
    this.reading = false;
    this.readAt = 0;
    this.seen = null;
    this.readError = null;
  }

  /**
   * Reads again once `every` ms have passed. Redraws only if something changed.
   * An action holds this up, unless there is nothing to show yet.
   */
  refresh(cx, every, read) {
    if (this.reading || (this.busy && this.seen !== null) || Date.now() - this.readAt < every) return;
    const { repo, turn } = this;
    this.reading = true;
    cx.spawn(async (cx) => {
      let problem = null;
      let fresh = null;
      try {
        fresh = await read(repo);
      } catch (e) {
        problem = message(e);
      }
      if (turn !== this.turn) return;
      this.reading = false;
      this.readAt = Date.now();
      const seen = JSON.stringify([fresh, problem]);
      if (seen === this.seen) return;
      this.seen = seen;
      if (fresh) Object.assign(this, fresh);
      this.readError = problem;
      cx.notify();
    });
  }

  /**
   * Runs one action, then reads again. It goes on when the person leaves the
   * repository, so what must follow belongs in `action`. `done` and `failed` are
   * for the screen: one of them runs if the repository is shown.
   */
  act(cx, label, action, done, failed) {
    if (this.busy) return;
    const { repo } = this;
    this.running.set(this.keyOf(repo), label);
    this.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      let problem = null;
      try {
        await action(repo);
      } catch (e) {
        problem = message(e);
      }
      if (this.closed) return;
      this.running.delete(this.keyOf(repo));
      if (!this.shows(repo)) {
        if (problem && problem !== UNKNOWN) notify({ title: `${repo.name}: ${label} didn't work`, body: problem, level: "error" });
        return;
      }
      this.error = problem;
      if (problem) failed?.(cx);
      else done?.(cx);
      this.reload(cx);
      cx.notify();
    });
  }

  /** Queue before act spawns the panel's (cancellable) wait for the result. */
  send(cx, label, to, action, request = label, onDone) {
    if (this.busy) return;
    const { repo } = this;
    const key = JSON.stringify([this.keyOf(repo), Array.isArray(to) ? to[0] : to, request]);
    const result = post({ owner: this, to, key, onDone, demo: isDemoRoot(repo.main), work: last => action(repo, last) });
    this.act(cx, label, async () => {
      const error = await result;
      if (error) throw new Error(error);
    });
  }

  /** Reads now, whatever was read before. */
  reload(cx) {
    this.restart();
    this.tick(cx);
  }
}

const message = (e) => String(e?.message ?? e).slice(0, 600);
