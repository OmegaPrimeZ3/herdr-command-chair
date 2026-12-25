// The "herdr" module for tests of reading agents' logs: a home folder and processes a test makes up.
import * as stub from "./herdr-stub.js";

export * from "./herdr-stub.js";
export const app = { home: "", terminals: {}, open: {}, active: true, fails: null, ran: [], saved: [], reads: [] };
export const home = () => app.home;
export const window = () => ({ active: app.active });
export const checking = () => false;
export async function hc(args) {
  app.ran.push(`hc ${args.join(" ")}`);
  const foreground = app.terminals[args[1]];
  return foreground ? { code: 0, stdout: JSON.stringify({ foreground }), stderr: "" } : { code: 1, stdout: "", stderr: "no such terminal" };
}
export async function exec(command, args, options) {
  app.ran.push([command, ...args].join(" "));
  if (command === "sh") app.reads.push(Number(args[5]));
  if (command === app.fails) return { code: 1, stdout: "", stderr: "failed" };
  if (command === "lsof") return { code: 0, stdout: (app.open[args[args.indexOf("-p") + 1]] ?? []).map((path) => `n${path}\n`).join(""), stderr: "" };
  return stub.exec(command, args, options);
}
export const setShared = (key, value) => {
  app.saved.push({ key, value });
  stub.setShared(key, value);
};
