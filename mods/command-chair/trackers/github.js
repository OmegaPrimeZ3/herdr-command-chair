// GitHub Issues, through the person's own `gh` login.

import { gh, ghJson } from "../github.js";

const LIMIT = 50;

const issueOf = (i) => ({
  id: i.number,
  key: `#${i.number}`,
  title: i.title,
  labels: i.labels.map((l) => l.name),
  people: (i.assignees ?? []).map((a) => a.login),
  updated: i.updatedAt,
  url: i.url,
  open: i.state === "OPEN",
});
const LIST = "number,title,labels,assignees,updatedAt,url,state";

export const github = {
  id: "github",
  name: "GitHub",
  markup: "Markdown",
  limit: LIMIT,
  fields: [{ key: "project", label: "Repository", placeholder: "e.g. owner/name" }],
  suggest: (remote) => (remote?.host === "github.com" ? { project: remote.path } : null),
  clean({ project }) {
    const slug = (project ?? "").trim();
    if (!/^[\w.-]+\/[\w.-]+$/.test(slug)) throw new Error("Write the repository as owner/name.");
    return { project: slug };
  },
  token: () => null,
  // With --comments and nobody at the terminal, `gh` prints only the comments.
  command: ({ project }, id) => `gh issue view ${id} --repo ${project} --json title,body,comments`,
  client({ project }) {
    const at = ["--repo", project];
    return {
      list: async (mine, words) => (await ghJson(["issue", "list", ...at, "--limit", String(LIMIT), ...(mine ? ["--assignee", "@me"] : []), ...(words ? [`--search=${words} sort:updated-desc`] : []), "--json", LIST])).map(issueOf),
      async read(id) {
        const i = await ghJson(["issue", "view", String(id), ...at, "--json", `${LIST},body,author,comments`]);
        const by = (x) => x.author?.login ?? "ghost";
        return { ...issueOf(i), author: by(i), body: i.body, comments: i.comments.map((c) => ({ author: by(c), body: c.body })) };
      },
      create: (title, body) => gh(["issue", "create", ...at, "--title", title, "--body", body]),
      comment: (id, body) => gh(["issue", "comment", String(id), ...at, "--body", body]),
      setOpen: (id, open) => gh(["issue", open ? "reopen" : "close", String(id), ...at]),
    };
  },
};
