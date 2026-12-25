// The "herdr" module for tests of whole panels: `app` is what the person has open, and what was asked of Herdr.
import * as stub from "./herdr-stub.js";

export * from "./herdr-stub.js";
export const app = {
  agents: [], panes: [], spaces: [], focused: null, props: {}, active: true,
  ran: [], // Every program started, as one line each.
  saved: [], // The keys given to setShared().
  notices: [],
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
export const home = () => app.launch?.home ?? "/home/nobody";
export const checking = () => false;
export const closeOverlay = () => {};
export const layout = () => ({});
export const terminals = () => [];
export const theme = () => ({});
const unused = () => { throw new Error("Not in tests."); };
export const hc = (...args) => (app.launch?.hc ?? unused)(...args);
export const knownAgents = (...args) => (app.launch?.knownAgents ?? unused)(...args);
export const run = (...args) => (app.launch?.run ?? unused)(...args);
export const openOverlay = (...args) => (app.launch?.openOverlay ?? unused)(...args);
export { unused as nextCommand, unused as settings, unused as watchFolder };
