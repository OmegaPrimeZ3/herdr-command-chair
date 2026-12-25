// Finding out which of the tools are there, on the machine asked about.

import { exec, knownAgents } from "herdr";

/**
 * { git, gh, login, agent }, for missing(). `on` is a space's machine, null for
 * this one. What Herdr can't tell is left out.
 */
export async function readReadiness(on) {
  /** Whether it runs and succeeds; false too when it isn't installed. */
  const works = (command, args) => exec(command, args, { on }).then((r) => r.code === 0, () => false);
  // Out of reach, everything fails to start, which isn't the same as not installed.
  if (on && !(await works("sh", ["-c", "exit 0"]))) return {};
  const [git, gh, agent] = await Promise.all([
    works("git", ["--version"]),
    works("gh", ["--version"]),
    knownAgents({ on }).then((all) => all.some((a) => a.installed), () => undefined),
  ]);
  const login = gh ? await works("gh", ["auth", "status", "--hostname", "github.com"]) : undefined;
  return { git, gh, login, agent };
}
