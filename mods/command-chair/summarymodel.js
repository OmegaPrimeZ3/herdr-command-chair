// Local calendar ranges and the pasteable version of a repository's work. Pure.

import { issueKeyOf } from "./issuebranch.js";
import { duration } from "./timelinemodel.js";
import { plural } from "./words.js";

export const ranges = { today: "Today", yesterday: "Yesterday", week: "7 days" };

export function period(id, now = Date.now()) {
  const date = new Date(now);
  const midnight = (offset) => +new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);
  return { label: ranges[id], from: midnight(id === "week" ? -6 : id === "yesterday" ? -1 : 0),
    to: id === "yesterday" ? midnight(0) : now + 1 };
}

const plain = (text) => String(text).replace(/\s+/g, " ").trim().replace(/[\\`*_{}[\]()<>#+!|~&$]/g, "\\$&");
const link = (label, url) => /^https?:\/\/[^\s<>\\]+$/.test(url)
  ? `[${label}](${url.replace(/\(/g, "%28").replace(/\)/g, "%29")})` : label;

export function inRange(item, range) {
  return item.merged == null || (item.merged >= range.from && item.merged < range.to);
}

// At a merge, only ancestors of the second parent absent from the first
// came in with the request. Never hide the shared base.
function ancestors(graph, head, stop = new Set()) {
  const seen = new Set();
  const pending = [head];
  while (pending.length) {
    const hash = pending.pop();
    if (seen.has(hash) || stop.has(hash)) continue;
    seen.add(hash);
    pending.push(...(graph.get(hash) ?? []));
  }
  return seen;
}

function sections({ range, requests = [], issues = [], agents = [], commits = [] }, detailed) {
  const merged = [], review = [], working = [], waiting = [], other = [];
  const describe = (branch, fallback) => {
    const key = issueKeyOf(branch);
    const issue = key && issues.find((i) => i.key === key);
    const title = plain(issue?.title ?? fallback ?? branch);
    return key ? `${link(key, issue?.url)} ${title}` : title;
  };
  const graph = new Map(commits.map((c) => [c.hash, c.parents]));
  const hashes = new Set();
  for (const item of requests) {
    const { branch, title, url, number, mark, mergeHash, head } = item;
    if (graph.has(head)) {
      const sent = ancestors(graph, head);
      for (const c of commits) if (c.branch === branch && sent.has(c.hash)) hashes.add(c.hash);
    }
    const parents = graph.get(mergeHash);
    if (parents?.length === 2) {
      const base = ancestors(graph, parents[0]);
      for (const hash of ancestors(graph, parents[1], base)) hashes.add(hash);
    }
    hashes.add(mergeHash);
    hashes.add(head);
    if (!inRange(item, range)) continue;
    const label = number ? " " + link(`${mark ?? "#"}${number}`, url) : "";
    const extra = detailed && (title || issueKeyOf(branch)) ? ` — ${plain(branch)}` : "";
    (item.merged == null ? review : merged).push(describe(branch, title) + label + extra);
  }
  for (const { branch, name, status, elapsed } of agents) {
    const time = detailed && elapsed ? ` for ${duration(elapsed)}` : "";
    const error = status === "error" ? " (hit an error)" : "";
    const line = `${describe(branch)} — ${plain(name)}${error}${time}`;
    if (status === "working") working.push(line);
    if (status === "blocked" || status === "error") waiting.push(line);
  }

  const groups = new Map();
  const authors = new Set();
  for (const commit of commits) {
    if (commit.at < range.from || commit.at >= range.to || hashes.has(commit.hash)) continue;
    if (!groups.has(commit.branch)) groups.set(commit.branch, []);
    groups.get(commit.branch).push(commit);
    authors.add(commit.author);
  }
  for (const [branch, list] of groups) {
    const names = [...new Set(list.map((c) => plain(c.author)))];
    const who = authors.size > 1 ? " by " + names.join(", ") : "";
    const key = issueKeyOf(branch);
    const what = key && issues.some((i) => i.key === key) ? describe(branch) + " — " : "";
    const lines = detailed ? list.map((c) =>
      `\n  - ${c.hash.slice(0, 8)} ${plain(c.subject)}${names.length > 1 ? " — " + plain(c.author) : ""}`).join("") : "";
    other.push(`${what}${plain(branch)} — ${plural(list.length, "commit")}${who}${lines}`);
  }
  return [["Merged", merged], ["In review", review], ["Being worked on", working],
    ["Waiting for you", waiting], ["Other commits", other]];
}

export function markdown(data, detailed = false) {
  const parts = [`## ${data.name ? plain(data.name) + " — " : ""}${data.range.label}`];
  for (const [heading, items] of sections(data, detailed)) {
    if (items.length) parts.push(`### ${heading}\n- ${items.join("\n- ")}`);
  }
  if (parts.length === 1) parts.push("No work found.");
  if (data.missing?.length) parts.push(`Couldn’t read everything from ${data.missing.join(", ")}.`);
  return parts.join("\n\n");
}
