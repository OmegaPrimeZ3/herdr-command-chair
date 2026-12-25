import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

const at = (file) => new URL(file, import.meta.url).href;
const stubs = JSON.stringify({ herdr: at("./app-stub.js"), "gpui-kit": at("./gpui-stub.js"), "gpui-base": at("./gpui-stub.js") });
register(`data:text/javascript,const stubs = ${encodeURIComponent(stubs)}; export const resolve = (name, at, next) => stubs[name] ? { url: stubs[name], shortCircuit: true } : next(name, at);`);
const { app } = await import("./app-stub.js");
const { byId, textOf } = await import("./gpui-stub.js");
const { FeedbackRole } = await import("../mods/command-chair/feedbackdialog.js");

test("a comment longer than a page is read to its end", () => {
  const text = [...Array.from({ length: 1200 }, (_, i) => `line ${i}`), `${"a".repeat(2000)}END`].join("\n");
  app.props = { title: "t", kind: "comment", item: { text } };
  const role = new FeedbackRole();
  const cx = { notify() {} };
  role.init(cx);
  assert.match(textOf(role.render()), /Page 1 of 2/);
  byId(role.render(), "feedback-next").press(cx);
  assert.match(textOf(role.render()), /END.*Page 2 of 2/s);
  byId(role.render(), "feedback-prev").press(cx);
  assert.match(textOf(role.render()), /line 0 /);
});
