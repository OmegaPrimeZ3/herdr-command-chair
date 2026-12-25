// Stands in for the app's "gpui-kit" and "gpui-base": elements that only remember
// what was put in them, so a panel can be drawn and pressed in Node.

/** Takes any styling call. `kids` has its children and `press(cx)` clicks it. */
function element() {
  const kids = [];
  const known = {
    kids,
    child: (kid) => (kids.push(kid), self),
    children: (more) => (kids.push(...more), self),
    id: (id) => ((known.name = id), self),
    on_click: (go) => ((known.press = (cx) => go(null, cx)), self),
  };
  const self = new Proxy(known, { get: (target, key) => (key in target ? target[key] : () => self) });
  return self;
}

export const [div, svg, image, h_flex, v_flex] = Array(5).fill(() => element());

const state = ({ value: text = "" } = {}) => {
  const handlers = {};
  return {
    on(event, handler) { handlers[event] = handler; },
    value: () => text,
    set_value: (value) => { text = value; },
    focus() {},
    blur() {},
    /** What a person's typing does. */
    type(value, cx) {
      text = value;
      handlers.change?.(null, cx);
    },
  };
};
export const [InputState, TextareaState] = Array(2).fill({ new: state });
export const [Input, Textarea] = Array(2).fill({ new: element });
export const TextView = { markdown: element };
export class View {}

const all = (el) => (Array.isArray(el) ? el : [el, ...(el.kids ?? [])]).flatMap((kid) => (kid === el ? [el] : all(kid)));
/** Every word in an element or a list of them. */
export const textOf = (el) => all(el).filter((part) => typeof part === "string").join(" ");
export const byId = (el, id) => all(el).find((part) => part.name === id);
