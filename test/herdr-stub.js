// Stands in for the app's "herdr" module, so code that runs git can be tested in Node.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

export async function exec(command, args, { cwd } = {}) {
  const r = spawnSync(command, args, { cwd, encoding: "utf8" });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}
export const readTextFile = async (path) => readFileSync(path, "utf8");
export const appHome = () => process.env.HERDR_APP_HOME;
const unused = () => { throw new Error("Not in tests."); };
export { unused as focused, unused as home, unused as openOverlay, unused as panes, unused as run, unused as setShared, unused as shared, unused as spaces };
