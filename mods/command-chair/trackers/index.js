// Which tracker a repository's issues live in. A tracker is an object with:
//
//   id, name          what it's called
//   fields            what a person fills in: [{ key, label, placeholder, optional }]
//   markup            what its descriptions are written in
//   limit             how many issues list() gives at most. Optional
//   suggest(remote)   its settings for a remote it recognizes, else null
//   clean(config)     the settings tidied up; throws what's wrong with them
//   token(config)     { account, page }: the token it needs, or null
//   idForKey(config, key) optional, issue id for a branch key or null. Defaults to #number
//   client(config, token)
//     list(mine, words)  open issues, latest change first; only those matching `words`, if any
//     read(id)        one issue, with author, body and comments
//     create(title, body), comment(id, body), setOpen(id, open)
//   command(config, id)  how an agent reads an issue itself, if a tool can
//
// Issues all have one shape: { id, key, title, labels, people, updated, url, open },
// and when read also { author, body, comments: [{ author, body }] }, in Markdown.

import { setShared, shared } from "herdr";
import { readSetting, saveSetting } from "../reposettings.js";
import { DEMO_REMOTE } from "../demorepo.js";
import { demo } from "./demo.js";
import { github } from "./github.js";
import { gitlab } from "./gitlab.js";
import { jira } from "./jira.js";
import { shortcut } from "./shortcut.js";
import { readToken } from "./secrets.js";

export const TRACKERS = [github, gitlab, jira, shortcut];
const SAVED = "command-chair.trackers";
const GITLAB_HOSTS = "command-chair.gitlabHosts";

const byId = (id) => TRACKERS.find((t) => t.id === id);
const saved = () => shared(SAVED) ?? {};

/** { tracker, config, chosen } for a repository, or null when none is set up. */
export function sourceFor(repo) {
  if (repo.remote?.host === DEMO_REMOTE.host) return { tracker: demo, config: {}, chosen: false };
  const own = readSetting(SAVED, repo);
  if (own && byId(own.tracker)) return { tracker: byId(own.tracker), config: own.config, chosen: true };
  for (const tracker of TRACKERS) {
    const config = tracker.suggest(repo.remote);
    if (config) return { tracker, config, chosen: false };
  }
  return null;
}

/** `null` goes back to following the remote. Holds no tokens. */
export function saveSource(repo, source) {
  saveSetting(SAVED, repo, source && { tracker: source.tracker.id, config: source.config });
}

/** Hosts known to run GitLab: those a token was saved for, or issues are read from. */
export function gitlabHosts() {
  const inUse = Object.values(saved()).filter((s) => s.tracker === gitlab.id).map((s) => s.config.host);
  return [...new Set([...(shared(GITLAB_HOSTS) ?? []), ...inUse])];
}

/** Remembers the host of a GitLab token, for repositories whose issues are elsewhere. */
export function noteToken(tracker, { host }) {
  if (tracker === gitlab && !gitlabHosts().includes(host)) setShared(GITLAB_HOSTS, [...(shared(GITLAB_HOSTS) ?? []), host]);
}

/** What to fill the form with: this repo's settings, its remote's, or the last ones used. */
export function draftFor(repo, tracker) {
  const now = sourceFor(repo);
  if (now?.tracker === tracker) return now.config;
  const last = Object.values(saved()).filter((s) => s.tracker === tracker.id).pop();
  return tracker.suggest(repo.remote) ?? last?.config ?? {};
}

export async function clientFor({ tracker, config }) {
  const need = tracker.token(config);
  return tracker.client(config, need ? await readToken(need.account) : null);
}
