// The "herdr" module for tests of whole panels: `app` is what the person has open, and what was asked of Herdr.
import * as stub from "./herdr-stub.js";

export * from "./herdr-stub.js";
export const app = {
  agents: [], panes: [], spaces: [], focused: null, props: {}, active: true, layout: {}, checking: false,
  ran: [], // Every program started, as one line each.
  saved: [], // The keys given to setShared().
  notices: [],
  commands: [], // What Herdr was asked to run, as [name, args].
  before: null, // (line) => a promise to wait for before that program runs.
};
export async function exec(command, args, options) {
  const line = [command, ...args].join(" ");
  app.ran.push(line);
  await app.before?.(line);
  if (command === "security") return { code: 44, stdout: "", stderr: "" }; // Never the real Keychain.
  if (command === "gh") return { code: 1, stdout: "", stderr: "no gh in tests" };
  return stub.exec(command, args, options);
}
export const setShared = (key, value) => {
  app.saved.push(key);
  stub.setShared(key, value);
};
export const agents = () => app.agents;
export const panes = () => app.panes;
export const spaces = () => app.spaces;
export const focused = () => app.focused;
export const props = () => app.props;
export const window = () => ({ active: app.active });
export const notify = (notice) => { app.notices.push(notice); };
export const home = () => "/home/nobody";
export const checking = () => app.checking;
export const closeOverlay = () => {};
export const layout = () => app.layout;
export const terminals = () => [];
export const theme = () => ({});
export const knownAgents = async () => [{ installed: true, run: ["agent"] }];
export const run = (name, args) => { app.commands.push([name, args]); };
const unused = () => { throw new Error("Not in tests."); };
export { unused as hc, unused as nextCommand, unused as openOverlay, unused as settings, unused as watchFolder };
