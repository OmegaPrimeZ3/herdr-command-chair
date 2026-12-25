// What the Git and Issues panels share: running one action at a time, showing
// what went wrong, and dropping answers about a repository no longer shown.

export class RepoPanel {
  init(_cx) {
    this.show(null);
  }

  /** Starts over on another repository. Panels add their own state. */
  show(repo) {
    this.repo = repo;
    this.busy = null;
    this.error = null;
    this.restart();
  }

  /** Forgets the last read, and drops the answer of one still under way. */
  restart() {
    this.turn = {};
    this.reading = false;
    this.readAt = 0;
    this.seen = null;
    this.readError = null;
  }

  /** Reads again once `every` ms have passed. Redraws only if something changed. */
  refresh(cx, every, read) {
    if (this.reading || this.busy || Date.now() - this.readAt < every) return;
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

  /** Runs one action, then reads again. `done` runs only if it worked, `failed` only if not. */
  act(cx, label, action, done, failed) {
    if (this.busy) return;
    const repo = this.repo;
    this.busy = label;
    this.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      let problem = null;
      try {
        await action(repo);
      } catch (e) {
        problem = message(e);
      }
      if (repo !== this.repo) return;
      this.busy = null;
      this.error = problem;
      if (problem) failed?.(cx);
      else done?.(cx);
      this.reload(cx);
      cx.notify();
    });
  }

  /** Reads now, whatever was read before. */
  reload(cx) {
    this.restart();
    this.tick(cx);
  }
}

const message = (e) => String(e?.message ?? e).slice(0, 600);
