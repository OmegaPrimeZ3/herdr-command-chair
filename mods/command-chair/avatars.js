// Commit authors' pictures. GitHub says which account wrote a commit, so nobody's
// email is sent anywhere to look one up. Pictures are kept in Herdr's data folder.

import { appHome } from "herdr";
import { avatarOf } from "./gitmodel.js";
import { ghJson } from "./github.js";
import { must } from "./repo.js";

const RETRY_MS = 600000;
const FOLDER = "data/command-chair/avatars";
// Pairs of a file and its address. A picture that can't be had is skipped.
const FETCH = `
mkdir -p "$1" && cd "$1" || exit 1
shift
while [ $# -gt 1 ]; do
  [ -s "$1" ] || { curl -fsSL --proto =https --max-time 10 -o "$1.part" "$2" && mv "$1.part" "$1"; }
  shift 2
done
ls`;

const paths = new Map(); // By email.
const triedAt = new Map(); // By repository.

/** Where this author's picture is, or null. */
export const avatarFor = (email) => paths.get(email.toLowerCase()) ?? null;

/** Looks up authors in `log` not known yet. */
export function readAvatars(cx, repo, log) {
  if (repo.remote?.host !== "github.com" || log.every((c) => avatarFor(c.email))) return;
  const slug = repo.remote.path;
  if (Date.now() - (triedAt.get(slug) ?? 0) < RETRY_MS) return;
  triedAt.set(slug, Date.now());
  cx.spawn(async (cx) => {
    const found = (await ghJson(["api", `repos/${slug}/commits?per_page=100`]).catch(() => [])).map(avatarOf).filter(Boolean);
    if (!found.length) return;
    const files = new Map(found.map((a) => [a.file, a.url]));
    const have = (await must("sh", ["-c", FETCH, "avatars", `${appHome()}/${FOLDER}`, ...[...files].flat()], { timeout: RETRY_MS })).split("\n");
    for (const { email, file } of found) if (have.includes(file)) paths.set(email, `${FOLDER}/${file}`);
    cx.notify();
  });
}
