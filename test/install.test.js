import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../tools/install.sh", import.meta.url));

test("it installs into a home that has nothing yet, and takes out only its own files", (t) => {
  const home = mkdtempSync(join(tmpdir(), "command-chair-"));
  t.after(() => rmSync(home, { recursive: true }));
  // Without herdr-app on the path, so the person's own app isn't asked.
  const run = (...args) => execFileSync("/bin/sh", [script, ...args], { env: { HERDR_APP_HOME: home, PATH: "/usr/bin:/bin" }, encoding: "utf8" });
  assert.match(run(), /Installed/);
  assert.ok(existsSync(join(home, "mods/command-chair/main.js")));
  writeFileSync(join(home, "layouts/mine.json"), "{}");
  run("--remove");
  assert.deepEqual(["mods/command-chair", "layouts/command-chair.json", "layouts/mine.json"].map((f) => existsSync(join(home, f))), [false, false, true]);
});
