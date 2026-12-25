// GitHub through the person's own `gh` login: how every call to it is made.

import { must } from "./repo.js";

export const gh = (args) => must("gh", args, { timeout: 60000 });
export const ghJson = async (args) => JSON.parse(await gh(args));
