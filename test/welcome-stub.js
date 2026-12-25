// app-stub.js, with what was run or opened, and on which machine tools were looked for.
import { app, exec as appExec } from "./app-stub.js";

export * from "./app-stub.js";
export const known = { agents: [], ran: [], opened: [], asked: [], keys: [] };
export const exec = async (command, args, options) => {
  known.asked.push(options?.on ?? null);
  if (options?.on === "unreachable") throw new Error("Can't reach it.");
  return appExec(command, args);
};
export const knownAgents = async ({ on } = {}) => {
  known.asked.push(on ?? null);
  return known.agents;
};
export const run = (name, args) => { known.ran.push([name, args]); };
export const openOverlay = (spec) => { known.opened.push(spec); return "o1"; };
export const keys = () => known.keys;
export const appHome = () => "/home/nobody/.config/herdr-app";
export { app };
