// Text typed and not sent yet, kept under what it's for, so it's there again
// when the person comes back.

export class Drafts {
  constructor(...inputs) {
    this.inputs = inputs;
    this.kept = new Map(); // By key: what each input held.
    this.key = null;
  }

  /** Shows what was typed for `key`, a string. null is for nowhere: nothing typed there is kept. */
  show(key) {
    if (key === this.key) return;
    if (this.key !== null) this.kept.set(this.key, this.typed());
    this.key = key;
    this.fill(this.kept.get(key) ?? this.inputs.map(() => ""));
  }

  typed() {
    return this.inputs.map((input) => input.value());
  }

  fill(texts) {
    this.inputs.forEach((input, i) => input.set_value(texts[i]));
  }

  /**
   * Call this when sending, and what it returns once that worked: it drops what
   * was sent, wherever the person is by then. Text changed since stays, and it returns false.
   */
  sending() {
    const { key } = this;
    const sent = this.typed();
    return () => {
      const here = key === this.key;
      if (!same(here ? this.typed() : this.kept.get(key), sent)) return false;
      this.kept.delete(key);
      if (here) this.fill(sent.map(() => ""));
      return true;
    };
  }
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const listed = (text) => text.split("\n").filter((line) => line.startsWith("- "));

/**
 * `typed`, a message that began as `was`, for the commits listed in `now`. What
 * the person wrote stays; the commits still listed in it are brought up to date.
 */
export function redraft(typed, was, now) {
  const title = typed.title === was.title ? now.title : typed.title;
  if (typed.body === was.body) return { title, body: now.body };
  const before = listed(was.body);
  const after = listed(now.body);
  const lines = typed.body.split("\n");
  const last = Math.max(-1, ...before.map((line) => lines.lastIndexOf(line)));
  if (last < 0) return { title, body: typed.body }; // They took the list out.
  lines.splice(last + 1, 0, ...after.filter((line) => !before.includes(line)));
  return { title, body: lines.filter((line) => after.includes(line) || !before.includes(line)).join("\n") };
}
