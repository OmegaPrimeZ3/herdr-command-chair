// The "herdr" module for tests of whole panels: `app` is what the person has open, and what was asked of Herdr.
import * as stub from "./herdr-stub.js";

export * from "./herdr-stub.js";
export const app = {
  agents: [], panes: [], spaces: [], focused: null, props: {}, active: true, visible: true, layout: {}, checking: false,
  ran: [], // Every program started, as one line each.
  saved: [], // The keys given to setShared().
  notices: [],
  sent: [], // What was typed at agents, as [address, text].
  sendFails: null, // What `hc send` says, to refuse.
  started: [], // What run() was asked to do.
  gh: null, // (args) => what `gh` answers, as { code, stdout, stderr }.
  before: null, // (line) => a promise to wait for before that program runs.
};
export async function exec(command, args, options) {
  const line = [command, ...args].join(" ");
  app.ran.push(line);
  await app.before?.(line);
  if (command === "hc") return hc(args); // Never the real one: it types at live agents.
  if (command === "security") return { code: 44, stdout: "", stderr: "" }; // Never the real Keychain.
  if (command === "gh") return app.gh?.(args, options) ?? { code: 1, stdout: "", stderr: "no gh in tests" };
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
export const window = () => ({ active: app.active, visible: app.visible, ...app.window });
export const notify = (notice) => { app.notices.push(notice); };
export const home = () => app.launch?.home ?? "/home/nobody";
export const checking = () => app.checking;
export const closeOverlay = (id) => { app.closed?.push(id); app.launch?.closeOverlay?.(id); };
export const keys = () => app.keys ?? [];
export const layout = () => app.layout;
export const terminals = () => app.terminals ?? [];
export const theme = () => ({});
export const settings = () => ({});
const unused = () => { throw new Error("Not in tests."); };
/** A test can put its own in place in `app.launch`. */
const own = (name, usual) => (...args) => (app.launch?.[name] ?? usual)(...args);
export const knownAgents = own("knownAgents", async () => [{ installed: true, run: ["agent"] }]);
export const run = own("run", (command, args) => { app.started.push([command, args]); });
export const hc = own("hc", async (args) => {
  if (app.sendFails) return { code: 1, stdout: "", stderr: app.sendFails };
  app.sent.push(args.slice(args.indexOf("--") + 1));
  return { code: 0, stdout: "", stderr: "" };
});
export const openOverlay = own("openOverlay", unused);
export { unused as nextCommand, unused as watchFolder };
