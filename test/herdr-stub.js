// Stands in for the app's "herdr" module, so code that runs git can be tested in Node.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

export const asked = []; // The options of every command, to see its time limit.
export async function exec(command, args, { cwd, timeout } = {}) {
  asked.push({ args, timeout });
  const r = spawnSync(command, args, { cwd, encoding: "utf8" });
  if (r.error) throw r.error; // The app rejects too when a program isn't installed.
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}
// Like the app, refuses what isn't UTF-8, and keeps a byte order mark.
export const readTextFile = async (path) => (existsSync(path) ? new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(path)) : null);
export async function writeTextFile(path, text, expected) {
  if ((await readTextFile(path)) !== expected) throw new Error("stale");
  writeFileSync(path, text);
}
export const appHome = () => process.env.HERDR_APP_HOME;
const kept = new Map();
export const shared = (key) => kept.get(key);
export const setShared = (key, value) => { kept.set(key, value); };
export const theme = () => ({});
const unused = () => { throw new Error("Not in tests."); };
export { unused as agents, unused as closeOverlay, unused as focused, unused as hc, unused as home, unused as knownAgents, unused as layout, unused as notify, unused as openOverlay, unused as panes, unused as run, unused as spaces, unused as terminals };
