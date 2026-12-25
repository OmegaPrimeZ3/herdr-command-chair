import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

const at = (file) => new URL(file, import.meta.url).href;
const stubs = JSON.stringify({ herdr: at("./app-stub.js"), "gpui-kit": at("./gpui-stub.js"), "gpui-base": at("./gpui-stub.js") });
register(`data:text/javascript,const stubs = ${encodeURIComponent(stubs)}; export const resolve = (name, at, next) => stubs[name] ? { url: stubs[name], shortCircuit: true } : next(name, at);`);
const { app } = await import("./app-stub.js");
const { byId } = await import("./gpui-stub.js");
const { BarRole } = await import("../mods/command-chair/bar.js");

test("the window's buttons are drawn where the system draws none", (t) => {
  t.after(() => { app.window = {}; });
  app.window = { platform: "macos", buttons: false };
  assert.equal(byId(new BarRole().render(), "command-chair-window-close"), undefined);
  app.window = { platform: "windows", buttons: true, maximized: false };
  app.started = [];
  for (const id of ["minimize", "maximize", "close"]) byId(new BarRole().render(), `command-chair-window-${id}`).press({ stop_propagation() {} });
  assert.deepEqual(app.started.map(([command]) => command), ["window.minimize", "window.maximize", "window.close"]);
});
