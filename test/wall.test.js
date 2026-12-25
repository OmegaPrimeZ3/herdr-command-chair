import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

const at = (file) => new URL(file, import.meta.url).href;
const stubs = JSON.stringify({ herdr: at("./app-stub.js"), "gpui-kit": at("./gpui-stub.js"), "gpui-base": at("./gpui-stub.js") });
register(`data:text/javascript,const stubs = ${encodeURIComponent(stubs)}; export const resolve = (name, at, next) => stubs[name] ? { url: stubs[name], shortCircuit: true } : next(name, at);`);
const { app, setShared, shared } = await import("./app-stub.js");
const { byId, textOf } = await import("./gpui-stub.js");
const { Screens } = await import("../mods/command-chair/wallread.js");
const { WallRole } = await import("../mods/command-chair/wall.js");
const { demoFleet } = await import("../mods/command-chair/demo.js");
const { demoScreen } = await import("../mods/command-chair/demoscreens.js");

const cx = { notify() {} };
const body = (id, status) => ({ id, terminal: id, status, since: 1, activity: "" });

function reading(answer) {
  const asked = [];
  app.launch = {
    hc: async (args) => {
      asked.push(args.join(" "));
      return answer(args[1]);
    },
  };
  return asked;
}

test("screens are read one after another, and not again too soon", async () => {
  let open = 0;
  let most = 0;
  const asked = reading(async (terminal) => {
    most = Math.max(most, (open += 1));
    await null;
    open -= 1;
    return { code: 0, stdout: `screen of ${terminal}` };
  });
  const screens = new Screens();
  const bodies = [body("t1", "working"), body("t2", "idle"), { ...body("t1#a", "working"), terminal: "t1", inside: true }];
  let changes = 0;
  const pass = (now) => screens.read(bodies, () => now, () => true, () => (changes += 1));
  await pass(100000);
  assert.deepEqual(asked, ["read t1", "read t2"], "one that runs inside another has no screen of its own");
  assert.equal(most, 1);
  assert.equal(screens.of("t2").text, "screen of t2");
  await pass(101000);
  assert.equal(asked.length, 2);
  await pass(103000);
  assert.deepEqual(asked.slice(2), ["read t1"]);
  assert.equal(changes, 1, "one redraw for the pass, and none when nothing changed");
});

test("nothing is read once the wall isn't wanted, or while a reading is going", async () => {
  let wanted = true;
  const asked = reading(async () => {
    wanted = false;
    return { code: 0, stdout: "x" };
  });
  const screens = new Screens();
  const bodies = [body("t1", "working"), body("t2", "working")];
  await screens.read(bodies, () => 1000, () => wanted, () => {});
  app.launch = { hc: async (args) => (asked.push(args.join(" ")), { code: 0, stdout: "x" }) };
  assert.deepEqual(asked, ["read t1"]);
  const first = screens.read(bodies, () => 90000, () => true, () => {});
  await screens.read(bodies, () => 90000, () => true, () => {});
  await first;
  assert.equal(asked.length, 3);
});

test("a screen that can't be read says so, and nothing of it is kept", async () => {
  reading(async (terminal) => {
    if (terminal === "t2") throw new Error("unreachable");
    return { code: 1, stdout: "", stderr: "no such terminal" };
  });
  const screens = new Screens();
  await screens.read([body("t1", "working"), body("t2", "working")], () => 1000, () => true, () => {});
  assert.deepEqual([screens.of("t1").text, screens.of("t2").text], [null, null]);
});

test("every one of the simulation's agents has a screen that fits its state", () => {
  for (let step = 0; step < 10; step += 1) {
    for (const b of demoFleet(step, 0)) assert.ok(demoScreen(b.id, b.status).trim(), `${b.id} ${b.status}`);
  }
  assert.match(demoScreen("demo-lead-2", "blocked"), /Do you want/);
  assert.match(demoScreen("demo-lead-4", "working"), /src\/cart\.js/);
  assert.match(demoScreen("demo-links", "working"), /214 links/);
  assert.match(demoScreen("demo-links", "error"), /404/);
});

test("an agent without a screen of its own still gets one that fits its state", () => {
  for (const id of ["demo-nobody", "demo-constructor"]) {
    assert.match(demoScreen(id, "working"), /Working/);
    assert.match(demoScreen(id, "unknown"), /Working/);
    assert.match(demoScreen(id, "error"), /error/);
  }
});

test("the simulation's wall has a tile for each agent, and reaches nothing", () => {
  setShared("command-chair.demo", 3); // One waits for an answer.
  app.checking = true;
  app.started = [];
  app.ran = [];
  const asked = reading(async () => ({ code: 0, stdout: "real" }));
  const role = new WallRole();
  role.init(cx);
  role.size = { w: 1200, h: 700 };
  const fleet = demoFleet(3, Date.now());
  const drawn = () => role.render();
  for (const b of fleet) assert.ok(byId(drawn(), `wall-tile-${b.id}`), b.id);
  assert.match(textOf(drawn()), /Do you want/);
  byId(drawn(), "wall-tile-demo-lead-2").press(cx);
  assert.equal(role.error, "The simulation doesn't open terminals.");

  byId(drawn(), "wall-hide-finished").press(cx);
  assert.equal(shared("command-chair.wall-hide-finished"), true);
  for (const b of fleet) assert.equal(Boolean(byId(drawn(), `wall-tile-${b.id}`)), !["done", "idle"].includes(b.status), b.id);
  byId(drawn(), "wall-hide-finished").press(cx);
  assert.deepEqual([app.started, app.ran, asked], [[], [], []]);
});

test("what's on a real agent's screen never goes into shared state", async () => {
  setShared("command-chair.demo", null);
  app.checking = true;
  app.saved = [];
  app.agents = [{ address: "t1", pane_name: "one", status: "working", since: 1, space: "s" }];
  reading(async () => ({ code: 0, stdout: "SECRET words" }));
  const role = new WallRole();
  role.init(cx);
  role.size = { w: 600, h: 300 };
  await role.screens.read(role.tiles(), () => 1, () => true, () => {});
  assert.match(textOf(role.render()), /SECRET words/);
  assert.deepEqual(app.saved, []);
});

/** A wall on a real fleet, with its timers to set off by hand. */
function onTheWall() {
  setShared("command-chair.demo", null);
  Object.assign(app, { checking: false, active: true, visible: true, layout: { id: "stage", active: "wall" } });
  app.agents = [{ address: "t1", pane_name: "one", status: "working", since: 1, space: "s" }];
  const asked = reading(async () => ({ code: 0, stdout: "words" }));
  const timers = [];
  const role = new WallRole();
  role.init({ spawn() {}, timer: { every: (ms, go) => timers.push(go) } });
  role.size = { w: 600, h: 300 };
  const fire = async () => {
    let redraws = 0;
    const jobs = [];
    const cx = { notify: () => (redraws += 1), spawn: (job) => jobs.push(job(cx)) };
    for (const go of timers) go(cx);
    await Promise.all(jobs);
    return redraws;
  };
  return { asked, fire };
}

test("nothing is read or redrawn while the wall can't be seen", async () => {
  const row = (id) => ({ id: "root", children: [{ id, hidden: true, children: [{ id: "stage", active: "wall" }] }] });
  const unseen = [{ visible: false }, { layout: row("strip") }, { layout: row("center") }, { layout: { id: "stage", active: "map" } }];
  for (const state of unseen) {
    const { asked, fire } = onTheWall();
    Object.assign(app, state);
    assert.equal(await fire(), 0, JSON.stringify(state));
    assert.deepEqual(asked, [], JSON.stringify(state));
  }
  const { asked, fire } = onTheWall();
  assert.ok((await fire()) > 0);
  assert.deepEqual(asked, ["read t1"]);
  Object.assign(app, { visible: true, layout: {} });
});

test("a reading that ends after the wall is gone redraws nothing", async () => {
  const { fire } = onTheWall();
  app.launch = { hc: async () => ((app.visible = false), { code: 0, stdout: "late" }) };
  const redraws = await fire();
  assert.equal(redraws, 0);
  app.visible = true;
});
