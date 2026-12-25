// Stands in for the app's "gpui-kit" and "gpui-base": elements that only remember
// what was put in them, so a panel can be drawn and pressed in Node.

/** Takes any styling call. `kids` has its children and `press(cx)` clicks it. */
function element() {
  const kids = [];
  const known = {
    kids,
    // Set ones only; without these the proxy would answer with a function.
    minWidth: undefined,
    maxWidth: undefined,
    fixed: undefined,
    child: (kid) => (kids.push(kid), self),
    children: (more) => (kids.push(...more), self),
    id: (id) => ((known.name = id), self),
    hover: (style) => ((known.hovered = style), self),
    min_w: (width) => ((known.minWidth = width), self),
    max_w: (width) => ((known.maxWidth = width), self),
    flex_none: () => ((known.fixed = true), self),
    tooltip: (text) => ((known.hint = text), self),
    on_size_change: (go) => ((known.resize = (size, cx) => go(size, cx)), self),
    on_click: (go) => ((known.press = (cx) => go(null, cx)), self),
    on_key_down: (go) => ((known.pressKey = (key, cx) => go({ key }, cx)), self),
    on_item_click: (go) => ((known.clickRow = (row, cx) => go(String(row), cx)), self),
  };
  const self = new Proxy(known, { get: (target, key) => (key in target ? target[key] : () => self) });
  return self;
}

export const [div, svg, image, h_flex, v_flex] = Array(5).fill(() => element());

/** A virtual list draws all its rows here. */
export const v_virtual_list = (name, count, _height, _key, rows) => element().id(name).children(rows({ start: 0, end: count }));
export const uniform_list = (name, count, _key, rows) => element().id(name).children(rows({ start: 0, end: count }));
export const ScrollHandle = {
  new: () => ({ offset: () => ({ x: 0, y: 0 }), viewport_size: () => ({ width: 0, height: 0 }), scroll_to_item(at) { this.at = at; } }),
};
export const VirtualListScrollHandle = { new: () => ({ scroll_to_item(at) { this.at = at; } }) };

const state = ({ value: text = "" } = {}) => {
  const handlers = {};
  return {
    on(event, handler) { handlers[event] = handler; },
    value: () => text,
    set_value: (value) => { text = value; },
    focus() {},
    blur() {},
    /** What Enter does. */
    submit: (cx) => handlers.submit?.({}, cx),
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
/** The map's lines. Nothing draws them in a test. */
export const Background = { solid: () => element() };
export const PathBuilder = { stroke: () => element() };
