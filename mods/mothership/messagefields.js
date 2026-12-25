// A title and a description to edit, as merges and pull requests have.

import { Input, InputState, Textarea, TextareaState, h_flex, v_flex } from "gpui-base";
import { field } from "./kit.js";

export class MessageFields {
  constructor(id, placeholder) {
    this.id = id;
    this.title = InputState.new({ placeholder });
    this.title.on("change", (_e, cx) => cx.notify());
    this.body = TextareaState.new({ placeholder: "Description", rows: 7 });
  }

  set({ title, body }) {
    this.title.set_value(title);
    this.body.set_value(body);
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
