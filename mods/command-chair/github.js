// GitHub through the person's own `gh` login: how every call to it is made.

import { exec } from "herdr";
import { must } from "./repo.js";

export async function gh(args) {
  try {
    return await must("gh", args, { timeout: 60000 });
  } catch (e) {
    if (/gh auth login/.test(e.message)) throw new Error("You aren't logged in to GitHub. Run `gh auth login` in a terminal.");
    await exec("gh", ["--version"]).catch(() => {
      throw new Error("GitHub's command line, `gh`, isn't installed. Get it from cli.github.com, then run `gh auth login`.");
    });
    throw e;
  }
}
export const ghJson = async (args) => JSON.parse(await gh(args));
