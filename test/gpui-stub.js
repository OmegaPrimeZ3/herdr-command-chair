// Stands in for "gpui-kit" and "gpui-base", so what a panel does can be tested in Node.
// Nothing is drawn: an element only notes what pressing it would do.

/** What each element drawn does when pressed, by its id. */
export const presses = new Map();

function element() {
  let id = null;
  const el = new Proxy({}, {
    get: (_t, key) => (...args) => {
      if (key === "id") [id] = args;
      if (key === "on_click") presses.set(id, args[0]);
      return el;
    },
  });
  return el;
}
const drawn = { new: element, markdown: element };

class TextState {
  constructor({ value = "" } = {}) {
    this.text = value;
    this.handlers = {};
  }
  static new(options) { return new TextState(options); }
  on(event, handler) { this.handlers[event] = handler; }
  value() { return this.text; }
  set_value(text) { this.text = text; }
  focus() {}
  /** What a person typing does. */
  type(text, cx) {
    this.text = text;
    this.handlers.change?.({}, cx);
  }
}
export class View {}
export { TextState as InputState, TextState as TextareaState };
export { element as PathBuilder, element as div, element as h_flex, element as image, element as list, element as svg, element as v_flex };
export { drawn as Background, drawn as Input, drawn as TextView, drawn as Textarea };
