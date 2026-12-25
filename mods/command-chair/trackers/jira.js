// Jira Cloud. Version 2 of its API, because it takes and gives plain text.

import { api, cleanHost, query } from "./http.js";

const FIELDS = "summary,labels,assignee,updated,status";
const LIMIT = 50;

/** Enough of Jira's markup for a description to read well as Markdown. */
export function toMarkdown(text) {
  return (text ?? "").split(/(\{(?:code|noformat)[^}]*\}[\s\S]*?\{(?:code|noformat)\})/).map((part, i) => {
    if (i % 2) return `\n\`\`\`\n${part.replace(/^\{[^}]*\}\n?|\n?\{[^}]*\}$/g, "")}\n\`\`\`\n`;
    return part
      .replace(/^(#+) /gm, (_, marks) => `${"   ".repeat(marks.length - 1)}1. `)
      .replace(/^(\*+) /gm, (_, marks) => `${"  ".repeat(marks.length - 1)}- `)
      .replace(/^h([1-6])\. /gm, (_, level) => `${"#".repeat(Number(level))} `)
      .replace(/\{\{(.+?)\}\}/g, "`$1`")
      .replace(/\{quote\}/g, "")
      .replace(/(^|[\s(])\*(\S(?:[^*\n]*\S)?)\*(?=$|[\s).,:;!?])/gm, "$1**$2**")
      .replace(/\[([^|\]\n]+)\|([^|\]\s]+)(?:\|[^\]]*)?\]/g, "[$1]($2)");
  }).join("");
}

const DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Base64 of text as UTF-8: Herdr's scripts have no btoa. */
export function base64(text) {
  const bytes = encodeURIComponent(text).match(/%..|./g)?.map((c) => (c.length === 3 ? parseInt(c.slice(1), 16) : c.charCodeAt(0))) ?? [];
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const three = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    for (let n = 0; n < 4; n += 1) out += i + n > bytes.length ? "=" : DIGITS[(three >> (18 - 6 * n)) & 63];
  }
  return out;
}

/** The rest of a JQL query, without the characters its text search gives a meaning. */
function matching(words) {
  const plain = (words ?? "").replace(/[^\p{L}\p{N}\s]+/gu, " ").trim();
  return plain && ` AND text ~ "${plain}"`;
}

export const jira = {
  id: "jira",
  name: "Jira",
  markup: "Jira markup",
  limit: LIMIT,
  idForKey: ({ project }, key) => /^([A-Z][A-Z0-9_]*)-\d+$/.exec(key)?.[1] === project ? key : null,
  fields: [
    { key: "host", label: "Site", placeholder: "e.g. company.atlassian.net" },
    { key: "email", label: "Email", placeholder: "The email you log in with" },
    { key: "project", label: "Project key", placeholder: "e.g. PROJ" },
    { key: "type", label: "New issues are", placeholder: "Task", optional: true },
  ],
  suggest: () => null,
  clean({ host, email, project, type }) {
    const key = (project ?? "").trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9_]*$/.test(key)) throw new Error("The project key is the part before the dash, like PROJ in PROJ-12.");
    if (!(email ?? "").includes("@")) throw new Error("Jira needs the email you log in with.");
    return { host: cleanHost(host), email: email.trim(), project: key, type: (type ?? "").trim() || "Task" };
  },
  token: ({ host }) => ({ account: `jira:${host}`, page: "https://id.atlassian.com/manage-profile/security/api-tokens", about: "An API token without scopes." }),
  client({ host, email, project, type }, token) {
    // Without one, Jira answers as if a private project were empty.
    if (!token) throw new Error("Jira needs a token. Save one in the tracker settings.");
    const call = api("Jira", `https://${host}/rest/api/2`, { Authorization: `Basic ${base64(`${email}:${token}`)}` });
    const issueOf = ({ key, fields: f }) => ({
      id: key,
      key,
      title: f.summary,
      labels: [f.status.name, ...(f.labels ?? [])],
      people: f.assignee ? [f.assignee.displayName] : [],
      updated: f.updated.replace(/([+-]\d\d)(\d\d)$/, "$1:$2"), // "-0600" isn't a zone every engine reads.
      url: `https://${host}/browse/${key}`,
      open: f.status.statusCategory.key !== "done",
    });
    return {
      async list(mine, words) {
        const jql = `project = "${project}" AND statusCategory != Done${mine ? " AND assignee = currentUser()" : ""}${matching(words)} ORDER BY updated DESC`;
        const { issues } = await call("GET", `/search/jql?${query({ jql, maxResults: LIMIT, fields: FIELDS })}`);
        // A wrong or expired token gets an empty list too; only this call refuses it.
        if (!issues.length) await call("GET", "/myself");
        return issues.map(issueOf);
      },
      async read(id) {
        const i = await call("GET", `/issue/${id}?${query({ fields: `${FIELDS},description,reporter,comment` })}`);
        return {
          ...issueOf(i), author: i.fields.reporter?.displayName ?? "Unknown", body: toMarkdown(i.fields.description),
          comments: (i.fields.comment?.comments ?? []).map((c) => ({ author: c.author?.displayName ?? "Unknown", body: toMarkdown(c.body) })),
        };
      },
      create: (summary, description) => call("POST", "/issue", { fields: { project: { key: project }, issuetype: { name: type }, summary, description } }),
      comment: (id, body) => call("POST", `/issue/${id}/comment`, { body }),
      /** Each project has its own workflow: take the first step that ends (or restarts) the work. */
      async setOpen(id, open) {
        const { transitions } = await call("GET", `/issue/${id}/transitions`);
        const step = transitions.find((s) => (s.to.statusCategory.key === "done") !== open);
        if (!step) throw new Error(`This project's workflow has no step that ${open ? "reopens" : "closes"} ${id} from here.`);
        await call("POST", `/issue/${id}/transitions`, { transition: { id: step.id } });
      },
    };
  },
};
