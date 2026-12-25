// A title and a description to edit, as merges and pull requests have.

import { Input, InputState, Textarea, TextareaState, h_flex, v_flex } from "gpui-base";
import { Drafts, redraft } from "./drafts.js";
import { field } from "./kit.js";

export class MessageFields {
  constructor(id, placeholder) {
    this.id = id;
    this.title = InputState.new({ placeholder });
    this.title.on("change", (_e, cx) => cx.notify());
    this.body = TextareaState.new({ placeholder: "Description", rows: 7 });
    this.drafts = new Drafts(this.title, this.body);
    this.written = new Map(); // By key: the message its draft began as.
  }

  /** Starts from `written`, or from what was typed for `key` before, about the commits `written` lists. */
  show(key, written) {
    this.drafts.show(key);
    const was = this.written.get(key);
    const [title, body] = this.drafts.typed();
    this.set(was ? redraft({ title, body }, was, written) : written, written);
  }

  /** Replaces what's typed. */
  set({ title, body }, written = { title, body }) {
    this.drafts.fill([title, body]);
    this.written.set(this.drafts.key, written);
  }

  /** See Drafts.sending(). */
  sending() {
    const { key } = this.drafts;
    const sent = this.drafts.sending();
    return () => {
      if (sent()) this.written.delete(key);
    };
  }

  /** The person doesn't want it any more. */
  drop() {
    this.sending()();
  }

  value() {
    return { title: this.title.value().trim(), body: this.body.value().trim() };
  }

  render(t) {
    return v_flex().gap(8)
      .child(h_flex().child(field(t, `${this.id}-title`, Input.new(this.title))))
      .child(field(t, `${this.id}-body`, Textarea.new(this.body), 150));
  }
}
