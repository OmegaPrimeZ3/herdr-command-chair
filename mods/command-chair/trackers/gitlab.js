// GitLab issues, on gitlab.com or a company's own host.

import { api, cleanHost, query } from "./http.js";

const LIMIT = 50;

const issueOf = (i) => ({
  id: i.iid,
  key: `#${i.iid}`,
  title: i.title,
  labels: i.labels,
  people: i.assignees.map((a) => a.username),
  updated: i.updated_at,
  url: i.web_url,
  open: i.state === "opened",
});

/** `call(method, path, body, as)` on one project, with that host's token or none. */
export const projectApi = ({ host, project }, token) =>
  api("GitLab", `https://${host}/api/v4/projects/${encodeURIComponent(project)}`, token ? { Authorization: `Bearer ${token}` } : {});

export const gitlab = {
  id: "gitlab",
  name: "GitLab",
  markup: "Markdown",
  limit: LIMIT,
  fields: [
    { key: "host", label: "Host", placeholder: "gitlab.com" },
    { key: "project", label: "Project", placeholder: "e.g. group/project" },
  ],
  suggest: (remote) => (/(^|\.)gitlab\./.test(remote?.host ?? "") ? { host: remote.host, project: remote.path } : null),
  clean({ host, project }) {
    const path = (project ?? "").trim().replace(/^\/+|\/+$/g, "");
    if (!/^[^/\s]+(\/[^/\s]+)+$/.test(path)) throw new Error("Write the project as group/project.");
    return { host: cleanHost(host || "gitlab.com"), project: path };
  },
  // Kept per host, so a repository's remote can't draw another host's token out.
  token: ({ host }) => ({ account: `gitlab:${host}`, page: `https://${host}/-/user_settings/personal_access_tokens`, about: "A personal access token with the api scope." }),
  client(config, token) {
    const call = projectApi(config, token);
    return {
      list: async (mine, words) => (await call("GET", `/issues?${query({ state: "opened", scope: mine ? "assigned_to_me" : "all", order_by: "updated_at", per_page: LIMIT, ...(words && { search: words }) })}`)).map(issueOf),
      async read(id) {
        // Notes need a login even on public projects: show the issue without them.
        const [i, notes] = await Promise.all([
          call("GET", `/issues/${id}`),
          token ? call("GET", `/issues/${id}/notes?${query({ sort: "asc", per_page: 100 })}`) : [],
        ]);
        return {
          ...issueOf(i), author: i.author.username, body: i.description,
          comments: notes.filter((n) => !n.system).map((n) => ({ author: n.author.username, body: n.body })),
        };
      },
      create: (title, description) => call("POST", "/issues", { title, description }),
      comment: (id, body) => call("POST", `/issues/${id}/notes`, { body }),
      setOpen: (id, open) => call("PUT", `/issues/${id}`, { state_event: open ? "reopen" : "close" }),
    };
  },
};
