// The bar over a waiting agent's terminal: who is next, and where the keyboard is after an answer.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

const at = (file) => new URL(file, import.meta.url).href;
const stubs = JSON.stringify({ herdr: at("./app-stub.js"), "gpui-kit": at("./gpui-stub.js"), "gpui-base": at("./gpui-stub.js") });
register(`data:text/javascript,const stubs = ${encodeURIComponent(stubs)}; export const resolve = (name, at, next) => stubs[name] ? { url: stubs[name], shortCircuit: true } : next(name, at);`);
const { app } = await import("./app-stub.js");
const { byId, textOf } = await import("./gpui-stub.js");
const { ReplyRole } = await import("../mods/command-chair/reply.js");

/** The bar over t1, with each of these waiting since its place in the list. */
function bar(t, ...asking) {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const wait = (...ids) => {
    app.agents = ["t1", "t2", "t3"].map((address) => ({ address, title: address, space: "s1", since: asking.indexOf(address), status: ids.includes(address) ? "blocked" : "working" }));
    app.terminals = app.agents.map(({ address, status }) => ({ address, status, parent: null, state: "live" }));
  };
  wait(...asking);
  Object.assign(app, { props: { body: "t1", overlay: "o1" }, closed: [] });
  const opened = [];
  app.launch = { openOverlay: (spec) => opened.push(spec.layout.children[0].content.props.body) };
  t.after(() => Object.assign(app, { launch: null, closed: null, terminals: [], agents: [], props: {} }));
  const keyboard = { taken: 0, here: false };
  let tick;
  let redraws = 0;
  const keys = { focus: () => { keyboard.taken += 1; keyboard.here = true; }, is_focused: () => keyboard.here };
  const cx = { notify() { redraws += 1; }, timer: { every: (_ms, work) => { tick = work; } }, focus_handle: () => keys };
  const view = new ReplyRole();
  view.init(cx);
  return {
    wait, opened, keyboard,
    pass(ms) {
      for (let gone = 0; gone < ms; gone += 100) {
        t.mock.timers.tick(100);
        tick(cx);
      }
    },
    redraws: () => redraws,
    clickTerminal: () => { keyboard.here = false; },
    words: () => textOf(view.render()),
    press: (id) => byId(view.render(), id).press(cx),
  };
}

test("it says how many others wait, and Next goes to the one after", (t) => {
  const b = bar(t, "t1", "t2", "t3");
  assert.match(b.words(), /2 more waiting.*Next/);
  b.press("reply-next");
  assert.deepEqual([app.closed, b.opened], [["o1"], ["t2"]]);
});

test("after an answer with others waiting, it says so, takes the keyboard, then closes", (t) => {
  const b = bar(t, "t1", "t2", "t3");
  b.wait("t2", "t3");
  b.pass(500);
  assert.equal(b.keyboard.taken, 0, "the terminal keeps it while the agent may ask again");
  b.pass(100);
  assert.match(b.words(), /Answered\. 2 more waiting\..*Next/);
  assert.equal(b.keyboard.taken, 1);
  b.pass(3900);
  assert.deepEqual(app.closed, []);
  b.pass(100);
  assert.deepEqual([app.closed, b.opened], [["o1"], []], "it never moves on by itself");
});

test("a new question after that says where to answer it, and it stays open", (t) => {
  const b = bar(t, "t1", "t2");
  b.wait("t2");
  b.pass(600);
  b.wait("t1", "t2");
  b.pass(5000);
  assert.match(b.words(), /Click the terminal to answer\..*1 more waiting/);
  assert.deepEqual(app.closed, []);
  b.wait("t2");
  b.pass(600);
  assert.match(b.words(), /Answered\. 1 more waiting\./);
});

test("the words go once the terminal is clicked", (t) => {
  const b = bar(t, "t1", "t2");
  b.wait("t2");
  b.pass(600);
  b.wait("t1", "t2");
  b.pass(100);
  assert.match(b.words(), /Click the terminal to answer\./);
  const before = b.redraws();
  b.clickTerminal();
  b.pass(500);
  assert.doesNotMatch(b.words(), /Click the terminal/);
  assert.equal(b.redraws(), before + 1, "drawn again once, not on every tick");
  assert.deepEqual(app.closed, []);
  b.wait("t2");
  b.pass(600);
  assert.equal(b.keyboard.taken, 2, "the next offer takes the keyboard again");
});

test("they never show if the terminal was clicked before the new question", (t) => {
  const b = bar(t, "t1", "t2");
  b.wait("t2");
  b.pass(600);
  b.clickTerminal();
  b.pass(100);
  b.wait("t1", "t2");
  assert.doesNotMatch(b.words(), /Click the terminal/);
});

test("with no others it closes as soon as the answer is in", (t) => {
  const b = bar(t, "t1");
  assert.doesNotMatch(b.words(), /waiting|Next/);
  b.wait();
  b.pass(600);
  assert.deepEqual([app.closed, b.keyboard.taken], [["o1"], 0]);
});

test("it closes when the others stop waiting too", (t) => {
  const b = bar(t, "t1", "t2");
  b.wait("t2");
  b.pass(600);
  b.wait();
  b.pass(100);
  assert.deepEqual(app.closed, ["o1"]);
});
