// Shortcut stories.

import { api, query } from "./http.js";

const FINISHED = ["done", "finished"];
const LIMIT = 25;

export const shortcut = {
  id: "shortcut",
  name: "Shortcut",
  markup: "Markdown",
  limit: LIMIT,
  idForKey: (_config, key) => /^sc-(\d+)$/.exec(key)?.[1] ?? null,
  fields: [
    { key: "filter", label: "Only stories matching", placeholder: "e.g. team:payments", optional: true },
    { key: "workflow", label: "Workflow for new stories", placeholder: "The first one", optional: true },
  ],
  suggest: () => null,
  clean: ({ filter, workflow }) => ({ filter: (filter ?? "").trim(), workflow: (workflow ?? "").trim() }),
  token: () => ({ account: "shortcut", page: "https://app.shortcut.com/settings/account/api-tokens", about: "An API token for your workspace." }),
  client({ filter, workflow }, token) {
    if (!token) throw new Error("Shortcut needs a token. Save one in the tracker settings.");
    const call = api("Shortcut", "https://api.app.shortcut.com/api/v3", { "Shortcut-Token": token });
    const names = async () => new Map((await call("GET", "/members")).map((m) => [m.id, m.profile.mention_name]));
    const storyOf = (s, people) => ({
      id: s.id,
      key: `sc-${s.id}`,
      title: s.name,
      labels: [s.story_type, ...s.labels.map((l) => l.name)],
      people: s.owner_ids.map((id) => people.get(id) ?? "unknown"),
      updated: s.updated_at,
      url: s.app_url,
      open: !s.completed,
    });
    return {
      async list(mine, words) {
        const [people, me] = await Promise.all([names(), mine ? call("GET", "/member") : null]);
        const search = ["!is:done", "!is:archived", ...(me ? [`owner:${me.mention_name}`] : []), filter, words].filter(Boolean).join(" ");
        const found = await call("GET", `/search/stories?${query({ query: search, page_size: LIMIT, detail: "slim" })}`);
        return found.data.map((s) => storyOf(s, people)).sort((a, b) => b.updated.localeCompare(a.updated));
      },
      async read(id) {
        const [people, s] = await Promise.all([names(), call("GET", `/stories/${id}`)]);
        const by = (member) => people.get(member) ?? "unknown";
        return {
          ...storyOf(s, people), author: by(s.requested_by_id), body: s.description,
          comments: s.comments.filter((c) => !c.deleted && c.text).map((c) => ({ author: by(c.author_id), body: c.text })),
        };
      },
      async create(name, description) {
        const flows = await call("GET", "/workflows");
        const flow = workflow ? flows.find((w) => w.name.toLowerCase() === workflow.toLowerCase()) : flows[0];
        if (!flow) throw new Error(`No workflow named "${workflow}". There are: ${flows.map((w) => w.name).join(", ")}.`);
        await call("POST", "/stories", { name, description, workflow_state_id: flow.default_state_id });
      },
      comment: (id, text) => call("POST", `/stories/${id}/comments`, { text }),
      async setOpen(id, open) {
        const [flows, story] = await Promise.all([call("GET", "/workflows"), call("GET", `/stories/${id}`)]);
        const flow = flows.find((w) => w.id === story.workflow_id);
        const state = open ? flow?.default_state_id : flow?.states.find((s) => FINISHED.includes(s.type.toLowerCase()))?.id;
        if (!state) throw new Error("This story's workflow has no state for that.");
        await call("PUT", `/stories/${id}`, { workflow_state_id: state });
      },
    };
  },
};
