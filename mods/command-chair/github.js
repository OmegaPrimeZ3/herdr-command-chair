// GitHub through the person's own `gh` login: how every call to it is made.

import { exec } from "herdr";
import { must } from "./repo.js";

// Cut by the shell: what a program prints past 8 MiB never gets here.
const TAIL = `set -o pipefail; n=$1; shift; gh "$@" | tail -n "$n"`;

/** With `tail`, only that many of the last lines it prints. */
export async function gh(args, { tail, timeout = 60000 } = {}) {
  const [program, all] = tail ? ["bash", ["-c", TAIL, "bash", String(tail), ...args]] : ["gh", args];
  try {
    return await must(program, all, { timeout });
  } catch (e) {
    if (/gh auth login/.test(e.message)) throw new Error("You aren't logged in to GitHub. Run `gh auth login` in a terminal.");
    await exec("gh", ["--version"]).catch(() => {
      throw new Error("GitHub's command line, `gh`, isn't installed. Get it from cli.github.com, then run `gh auth login`.");
    });
    throw e;
  }
}
export const ghJson = async (args, options) => JSON.parse(await gh(args, options));
