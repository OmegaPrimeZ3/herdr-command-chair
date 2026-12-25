// Presses the installed layout's own buttons, to check screens without touching
// the mouse. Works on the copy inside Herdr, and `off` puts the real one back.
//
//   node tools/drill.mjs on                    installs this checkout with the drill in it
//   node tools/drill.mjs ids [text]            controls on screen, by id
//   node tools/drill.mjs press <id>
//   node tools/drill.mjs type <placeholder> <text>
//   node tools/drill.mjs off

import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const home = process.env.HERDR_APP_HOME ?? join(homedir(), ".config/herdr-app");
const mod = join(home, "mods/command-chair");
const orders = join(home, "data/command-chair/drill");
const install = () => execFileSync(join(here, "install.sh"), { stdio: ["ignore", "ignore", "inherit"] });
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });

async function order(what) {
  mkdirSync(orders, { recursive: true });
  const at = Date.now();
  writeFileSync(join(orders, "next.json"), JSON.stringify({ ...what, at }));
  renameSync(join(orders, "next.json"), join(orders, "order.json"));
  const answer = join(orders, `answer-${at}`);
  for (let tries = 0; tries < 30; tries += 1) {
    await wait(100);
    if (!existsSync(answer)) continue;
    await wait(200); // Every copy that knows it has answered by now.
    const said = readFileSync(answer, "utf8");
    rmSync(answer);
    if (said === "refused") throw new Error("Turn the simulation on first: herdr-app do command-chair.demo");
    return said;
  }
  throw new Error(`Nothing on screen answers to ${JSON.stringify(what)}.`);
}

const [what, ...args] = process.argv.slice(2);
if (what === "on") {
  install();
  copyFileSync(join(here, "drill/drill.js"), join(mod, "drill.js"));
  const main = join(mod, "main.js");
  const text = readFileSync(main, "utf8");
  const hooked = text.replace("  init(_props, cx) {\n", "  init(_props, cx) {\n    hook();\n    listen(cx);\n");
  if (hooked === text) throw new Error("main.js has changed: the drill has nowhere to go in.");
  writeFileSync(main, `import { hook, listen } from "./drill.js";\n${hooked}`);
} else if (what === "off") {
  rmSync(join(mod, "drill.js"), { force: true });
  rmSync(orders, { recursive: true, force: true });
  install();
} else if (what === "press") {
  await order({ press: args[0] });
} else if (what === "type") {
  await order({ type: args[0], value: args[1] ?? "" });
} else if (what === "ids") {
  const ids = (await order({ press: "?" })).split("\n");
  console.log(ids.filter((id) => id.includes(args[0] ?? "")).join("\n"));
} else {
  console.error("on, off, ids [text], press <id> or type <placeholder> <text>");
  process.exit(1);
}
