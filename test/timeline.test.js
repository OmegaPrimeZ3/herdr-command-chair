import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

const at = (file) => new URL(file, import.meta.url).href;
const stubs = JSON.stringify({ herdr: at("./app-stub.js"), "gpui-kit": at("./gpui-stub.js"), "gpui-base": at("./gpui-stub.js") });
register(`data:text/javascript,const stubs = ${encodeURIComponent(stubs)}; export const resolve = (name, at, next) => stubs[name] ? { url: stubs[name], shortCircuit: true } : next(name, at);`);
const { app, setShared } = await import("./app-stub.js");
const { byId, textOf } = await import("./gpui-stub.js");
const { TimelineRole } = await import("../mods/command-chair/timeline.js");

const cx = { notify() {} };

test("the simulation's timeline is full, and reaches nothing", () => {
  setShared("command-chair.demo", 0);
  app.checking = true;
  app.started = [];
  const role = new TimelineRole();
  role.init(cx);
  const drawn = () => role.render();
  assert.match(textOf(drawn()), /Waited for you 14 min in all\. Longest: Refund webhooks, 6 min\./);
  assert.ok(byId(drawn(), "command-chair-timeline-name-demo-migrator"));
  byId(drawn(), "command-chair-timeline-name-demo-lead-1").press(cx);
  assert.equal(role.error, "The simulation doesn't open terminals.");
  assert.deepEqual(app.started, []);

  byId(drawn(), "timeline-range-15m").press(cx);
  drawn();
  assert.equal(role.view.to - role.view.from, 15 * 60000);
});
