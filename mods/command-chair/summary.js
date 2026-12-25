// Read one repository when the dialog opens or its dates change. Preview and
// clipboard share the same text, including anything missing.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, openOverlay, props, terminals, theme } from "herdr";
import { isDemo } from "./demoswitch.js";
import { isDemoRoot } from "./demorepo.js";
import { forgeFor } from "./forges/index.js";
import { agentsOn, worksIn } from "./handoff.js";
import { issueKeyOf } from "./issuebranch.js";
import { MONO, iconButton, textButton } from "./kit.js";
import { findRepo, place } from "./repo.js";
import { currentFleet } from "./state.js";
import { inRange, markdown, period, ranges } from "./summarymodel.js";
import { branchLog } from "./summarygit.js";
import { timelineLog } from "./timelinelog.js";
import { clientFor, sourceFor } from "./trackers/index.js";
import { listWorktrees } from "./worktrees.js";
import { eachOf } from "./worktreestate.js";

export function openSummary() {
  openOverlay({ mod: "command-chair", kind: "dialog", width: 680, height: 540,
    props: { role: "summary", where: place(), demo: isDemo() } });
}

async function activeAgents(repo, trees, missing) {
  const candidates = trees.flatMap(({ path, branch }) => {
    const checkout = { ...repo, root: path };
    return agentsOn(checkout, branch).map((agent) => ({ agent, checkout, branch }));
  });
  const leads = new Map();
  await eachOf(candidates, async (entry) => {
    if (!isDemo() && await worksIn(entry.checkout, entry.agent)) leads.set(entry.agent.address, entry);
  });
  if (isDemo()) return [];
  const fleet = currentFleet();
  const folders = new Map(terminals().map((t) => [t.address, t.cwd]));
  const now = Date.now();
  const spans = timelineLog.history(now);
  const result = [];
  // Parents come first. A helper without a folder inherits only a verified parent.
  for (const body of fleet) {
    const entry = leads.get(body.hasPane ? body.id : body.parent);
    if (!entry || isDemo()) continue;
    const cwd = folders.get(body.terminal);
    if (!body.hasPane && !body.inside && cwd) {
      const machine = body.terminal.includes("/") ? body.terminal.split("/")[0] : null;
      if (machine !== (repo.on ?? null) || !await worksIn(entry.checkout, { address: body.terminal }, cwd)) continue;
    }
    leads.set(body.id, entry);
    if (!["working", "blocked", "error"].includes(body.status)) continue;
    const span = spans.find((s) => s.id === body.id && s.to === null && s.status === body.status);
    if (!span) missing.add("the timeline");
    result.push({ branch: entry.branch ?? "Detached checkout", name: body.name, status: body.status, elapsed: span && now - span.from });
  }
  return result;
}

async function read(repo, range) {
  const missing = new Set();
  const attempt = async (name, work) => {
    try { return await work(); } catch { missing.add(name); return []; }
  };
  const forge = forgeFor(repo);
  const requestsFor = (since) => attempt(since ? "merged requests" : "open requests", async () => {
    if (!forge?.requests) {
      missing.add("pull requests");
      return [];
    }
    const { items, cut } = await forge.requests(repo, since);
    if (cut) missing.add("pull requests beyond the first 100");
    return items.map((p) => ({ ...p, mark: forge.mark }));
  });
  const [trees, open, merged] = await Promise.all([
    attempt("worktrees", () => listWorktrees(repo)), requestsFor(null), requestsFor(new Date(range.from).toISOString()),
  ]);
  if (isDemo()) return sample(range);
  const requests = [...merged, ...open];
  const agents = await activeAgents(repo, trees, missing);
  if (isDemo()) return sample(range);
  const commits = await attempt("Git history", () => branchLog(repo, trees, range, requests, missing));
  const items = [...requests.filter((p) => inRange(p, range)), ...agents, ...commits.filter((c) => c.at < range.to)];
  const keys = [...new Set(items.map((item) => issueKeyOf(item.branch)).filter(Boolean))];
  const issues = await attempt("issues", async () => {
    if (!keys.length) return [];
    const source = sourceFor(repo);
    if (!source) {
      missing.add("issues");
      return [];
    }
    if (isDemo()) return [];
    const client = await clientFor(source);
    const limit = source.tracker.limit ?? 50;
    if (keys.length > limit) missing.add("issues beyond the first " + limit);
    const idForKey = source.tracker.idForKey ?? ((_config, key) => /^#(\d+)$/.exec(key)?.[1]);
    const found = await eachOf(keys.slice(0, limit), (key) => attempt("issues", async () => {
      const id = idForKey(source.config, key);
      if (!id || isDemo()) {
        missing.add("issues");
        return [];
      }
      const issue = await client.read(id);
      if (issue.key === key) return issue;
      missing.add("issues");
      return [];
    }));
    return found.flat();
  });
  return { name: repo.name, range, issues, requests, agents, commits, missing: [...missing] };
}

export function sample(range) {
  const url = "https://example.com/";
  return { name: "Storefront (simulation)", range,
    issues: ["Refund to the cent", "Show tax before the last step", "Redesign checkout", "Handle refund retries"]
      .map((title, i) => ({ key: "#" + [117, 126, 128, 131][i], title, url })),
    requests: [
      { branch: "issue/117/refund", merged: range.from, number: 139, url },
      { branch: "issue/126/tax", number: 141, url },
    ],
    agents: [
      { branch: "issue/128/checkout", name: "Checkout redesign", status: "working", elapsed: 1800000 },
      { branch: "issue/131/webhooks", name: "Refund webhooks", status: "blocked", elapsed: 300000 },
    ],
    commits: [{ branch: "main", hash: "ac24fe31", author: "Dana", subject: "Add receipt numbers" }],
  };
}

export class SummaryRole {
  init(cx) {
    this.options = props();
    this.load("today", cx);
  }

  load(id, cx) {
    if (id === this.id) return;
    this.id = id;
    this.data = null;
    this.copied = false;
    this.text = "Reading the work…";
    const range = this.range = period(id);
    cx.notify();
    cx.spawn(async (cx) => {
      const { where, demo } = this.options;
      let data;
      try {
        if (demo) data = sample(range);
        else if (where && !isDemo()) {
          const repo = await findRepo(where);
          if (repo && !isDemoRoot(repo.main) && !isDemo()) data = await read(repo, range);
        }
      } catch {
        data = { range, missing: ["the repository"] };
      }
      if (range !== this.range) return;
      if (isDemo()) data = sample(range);
      this.data = data;
      this.text = data ? markdown(data, this.detailed) : "Open a terminal in a repository and try again.";
      cx.notify();
    });
  }

  render() {
    const t = theme();
    if (isDemo() && !this.options.demo) return div().p(12).text_color(t.foreground).child("Reopen the summary in the simulation.");
    return v_flex().size_full().bg(t.popover)
      .child(h_flex().flex_none().h(40).px(12).items_center()
        .child(div().flex_1().text_size(13).font_semibold().text_color(t.foreground).child("Work summary"))
        .child(iconButton("summary-close", "mods/workspace-chrome/x.svg", "Close", false, () => closeOverlay(this.options.overlay))))
      .child(h_flex().flex_none().px(12).pb(10).gap(4)
        .children(Object.entries(ranges).map(([id, label]) => textButton(t, "summary-" + id, label,
          (_e, cx) => this.load(id, cx), { quiet: true, active: id === this.id })))
        .child(div().flex_1())
        .children(["Short", "Detailed"].map((label) => textButton(t, "summary-" + label.toLowerCase(), label, (_e, cx) => {
          this.detailed = label === "Detailed";
          if (this.data) this.text = markdown(this.data, this.detailed);
          this.copied = false;
          cx.notify();
        }, { quiet: true, active: Boolean(this.detailed) === (label === "Detailed") }))))
      .child(v_flex().id("summary-text").flex_1().min_h(0).overflow_y_scrollbar().px(14)
        .children(this.text.split("\n").map((line) => div().flex_none().text_size(12).font_family(MONO)
          .text_color(t.foreground).child(line || " "))))
      .child(h_flex().flex_none().p(12).items_center()
        .child(div().flex_1().text_size(11).text_color(t.muted).child("Reviews and agents show the current state."))
        .child(textButton(t, "summary-copy", this.copied ? "Copied" : "Copy", (_e, cx) => {
          cx.write_to_clipboard(this.text);
          this.copied = true;
          cx.notify();
        }, { primary: true, disabled: !this.data })));
  }
}
