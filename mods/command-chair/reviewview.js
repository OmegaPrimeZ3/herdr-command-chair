// The review dialog: choosing who reviews what, then what they found. And the
// line under the branch in the Git panel that opens it.

import { div } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { closeOverlay, openOverlay, props, run, spaces, theme } from "herdr";
import { post } from "./outbox.js";
import { isDemo } from "./demoswitch.js";
import { elapsed } from "./fleet.js";
import { agentOn } from "./handoff.js";
import { MONO, checkbox, choiceRow, dot, emptyNote, field, iconButton, notice, textButton } from "./kit.js";
import { menu } from "./launcher.js";
import { changedPaths, readNow, reviewFor, reviewable, sendFindings, startReview, tabOf } from "./review.js";
import { findingCount, isOld, reviewLine, suggest } from "./reviewmodel.js";
import { reviewerAt } from "./reviewers.js";
import { readStatus } from "./repo.js";
import { heldAmong } from "./staging.js";
import { goToSpace } from "./state.js";

const READ_MS = 5000;
const SHOWN = { path: 200, title: 200, detail: 1500, summary: 1000 };
const cut = (text, what) => (text.length > SHOWN[what] ? `${text.slice(0, SHOWN[what])}…` : text);
const message = (e) => String(e?.message ?? e).slice(0, 600);

/** `fresh` starts with choosing a reviewer, else with the latest review. */
export function openReview(repo, fresh = false) {
  openOverlay({
    // Modal, so a stray click doesn't lose what's ticked.
    mod: "command-chair", kind: "dialog", modal: true, width: 660, height: 560,
    props: { role: "review", repo, fresh, space: spaces().find((s) => s.active)?.id },
  });
}

/** The line under the branch, if this checkout has a review. */
export function reviewRow(t, repo, head) {
  const review = reviewFor(repo);
  if (!review) return [];
  const bad = review.findings?.some((f) => f.severity === "blocker");
  const color = review.state === "open" && !review.quiet ? t.working : bad ? t.blocked : t.muted;
  return [h_flex().id("git-review").flex_none().h(24).mx(8).mb(6).px(8).gap(6).items_center().rounded(6)
    .cursor_pointer().hover((s) => s.bg(t.hover)).tooltip("Open the review").on_click(() => openReview(repo))
    .child(dot(color, 6))
    .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(color).child(reviewLine(review, head, Date.now())))];
}

export class ReviewRole {
  init(cx) {
    const { overlay, repo, fresh, space } = props();
    Object.assign(this, { overlay, repo, space, fresh, id: null, what: null, error: null, said: null });
    this.ticks = null; // For the review shown: { id, at: ticked, full: read in full }, as sets of indexes.
    this.lookFor = InputState.new({ placeholder: "What should it look for? (optional)" });
    this.load(cx);
    cx.timer.every(1000, (cx) => {
      const review = this.review();
      const due = Date.now() - this.readAt >= READ_MS || (review?.state === "done" && this.read?.id !== review.id);
      if (due) this.load(cx);
    });
  }

  close() {
    this.closed = true;
    if (this.job) this.job.closed = true;
  }

  review() {
    return reviewFor(this.repo);
  }

  /** Reads the checkout: what there is to review, and whether the review shown still holds. */
  load(cx) {
    if (this.loading) return;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        this.menu ??= await menu({ tries: [this.repo.root], on: this.repo.on });
        this.info = await reviewable(this.repo);
        const review = this.review();
        if (review?.state === "done") {
          const [now, changed] = [await readNow(this.repo, review), await changedPaths(this.repo, review)];
          this.read = { id: review.id, now, old: isOld(review, now), changed: new Set(changed) };
        }
        this.loadError = null;
      } catch (e) {
        this.loadError = message(e);
      }
      this.loading = false;
      this.readAt = Date.now();
      cx.notify();
    });
  }

  /** The agents and templates, the one to suggest first. */
  offered() {
    const list = this.menu?.list ?? [];
    const author = this.info && agentOn(this.repo, this.info.status.branch);
    if (!author) return suggest(list, null);
    const { key, name } = author.program;
    return suggest(list, { name, command: list.find((c) => c.id === `agent-${key}`)?.argv[0] ?? key });
  }

  start(choice, what, cx) {
    if (this.starting) return;
    this.starting = true;
    this.error = null;
    const branch = this.info.status.branch;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const job = await startReview({ repo: this.repo, branch, choice, what, look: this.lookFor.value(), space: this.space });
        Object.assign(this, { job, fresh: false, read: null, said: null });
        cx.notify();
        const error = job && await job.done;
        if (error) Object.assign(this, { fresh: true, error });
      } catch (e) {
        this.error = message(e);
      }
      this.job = null;
      this.starting = false;
      cx.notify();
    });
  }

  send(review, picked, to, cx) {
    if (this.sending) return;
    this.sending = true;
    this.said = null;
    this.error = null;
    const shown = this.read.now; // Before a reload can change it.
    cx.notify();
    const { repo } = this;
    const done = post({ owner: this, to, demo: review.demo, key: review.id,
      work: () => sendFindings(repo, review, picked, shown, to) });
    cx.spawn(async (cx) => {
      const error = await done;
      if (this.closed) return;
      this.error = error;
      if (!error) this.said = "Sent.";
      this.sending = false;
      this.load(cx);
      cx.notify();
    });
  }

  openFinding(review, path, cx) {
    cx.spawn(async (cx) => {
      try {
        const what = review.what === "branch" ? { since: review.trunk.ref, path } : await this.changedFile(path);
        openOverlay({ mod: "command-chair", kind: "dialog", width: 0.7, height: 0.8, props: { role: "diff", title: path, repo: this.repo, what } });
      } catch (e) {
        this.error = message(e);
        cx.notify();
      }
    });
  }

  /** As the Git panel opens it, unstaged changes before staged ones. */
  async changedFile(path) {
    const { staged, unstaged } = await readStatus(this.repo);
    const loose = unstaged.find((f) => f.path === path);
    const file = loose ?? staged.find((f) => f.path === path);
    if (!file) throw new Error(`${path} has no uncommitted changes now.`);
    return { file, staged: !loose, held: !loose && (await heldAmong(this.repo, [path])).length > 0 };
  }

  openTerminal(review) {
    const tab = tabOf(review);
    if (!tab) return;
    closeOverlay(this.overlay);
    goToSpace(tab.space);
    const { agent } = reviewerAt(review.tab);
    if (agent) run("agent.focus", { terminal: agent.address });
    else run("tab.select", { id: tab.id });
  }

  render() {
    const t = theme();
    const review = this.review();
    const starting = this.fresh || !review;
    const [body, said, ...buttons] = starting ? this.form(t, review) : this.result(t, review);
    return v_flex().size_full().bg(t.popover)
      .child(h_flex().flex_none().h(40).pl(14).pr(8).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().flex_1().min_w(0).truncate().text_size(13).font_semibold().text_color(t.foreground)
          .child(starting ? `Have ${this.info?.status.branch ?? "this work"} reviewed` : "Review"))
        .child(iconButton("review-close", "mods/workspace-chrome/x.svg", "Close", false, () => closeOverlay(this.overlay))))
      .child(body)
      .child(h_flex().flex_none().p(12).gap(8).items_center().border_t(1).border_color(t.border)
        .child(div().flex_1().min_w(0).max_h(48).overflow_hidden().text_size(11).text_color(this.error || this.loadError ? t.blocked : t.muted)
          .child(this.error ?? this.loadError ?? said))
        .children(buttons));
  }

  /** [body, what the footer says, ...buttons] for choosing a reviewer. */
  form(t, review) {
    const { list, why } = this.offered();
    const choice = list.find((c) => c.id === this.id) ?? list.find((c) => !c.error);
    const { commits = 0, uncommitted = 0, trunk } = this.info ?? {};
    const what = this.what ?? (commits ? "branch" : "changes");
    const count = what === "branch" ? commits : uncommitted;
    const note = (text) => div().flex_none().text_size(11).text_color(t.muted).child(text);
    const heading = (text) => div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child(text);
    const pick = (change) => (_e, cx) => {
      Object.assign(this, change, { error: null });
      cx.notify();
    };
    const option = (id, label, detail, on, change, disabled) =>
      choiceRow(t, `review-${id}`, label, detail, on, pick(change), { disabled: disabled || this.starting });
    const body = v_flex().id("review-form").flex_1().min_h(0).overflow_y_scrollbar().p(12).gap(6)
      .child(heading("Who reviews it?"))
      .children(why ? [note(why)] : [])
      .children(list.map((c) => option(c.id, c.name, c.error ?? c.description, c === choice, { id: c.id }, Boolean(c.error))))
      .children(this.menu && !list.length ? [note("No agents or templates found.")] : [])
      .children((this.menu?.warnings ?? []).map(note))
      .child(heading("What to look at"))
      .child(option("branch", trunk ? `The branch since ${trunk.name}` : "The branch",
        !trunk ? "There's no main branch to compare with." : howMany(commits, "commit"), what === "branch", { what: "branch" }, !commits))
      .child(option("changes", "The uncommitted changes", howMany(uncommitted, "file"), what === "changes", { what: "changes" }, !uncommitted))
      .child(h_flex().flex_none().child(field(t, "review-look", Input.new(this.lookFor))));
    const said = this.starting ? "Starting…" : !this.info || !this.menu ? "Loading…"
      : isDemo() ? "A sample review: nothing is started."
      : review?.state === "open" ? `Starting another stops waiting for ${review.name}.` : "It starts in a new tab here.";
    return [body, said,
      ...(review ? [textButton(t, "review-back", "Back", pick({ fresh: false }), { quiet: true })] : []),
      textButton(t, "review-start", "Start", (_e, cx) => this.start(choice, what, cx),
        { primary: true, disabled: this.starting || !this.info || !choice || !count })];
  }

  /** The same, for a review under way or finished. */
  result(t, review) {
    const read = this.read?.id === review.id ? this.read : null;
    const at = review.tip.slice(0, 7);
    const about = review.what === "branch"
      ? `Commits of ${review.branch ?? "a detached commit"} since ${review.trunk.name}, at ${at}`
      : `Uncommitted changes on ${at}`;
    const line = (text, color = t.muted) => div().flex_none().px(14).py(2).text_size(12).whitespace_normal().text_color(color).child(text);
    const findings = review.state === "done" ? review.findings : [];
    if (this.ticks?.id !== review.id && review.state === "done") {
      this.ticks = { id: review.id, at: new Set(findings.flatMap((f, i) => (f.severity === "blocker" ? [i] : []))), full: new Set() };
    }
    const picked = findings.filter((_f, i) => this.ticks.at.has(i));
    const open = review.quiet
      ? `${review.name} has stopped without writing findings. Open its terminal to see why.`
      : `Being reviewed by ${review.name}. This fills in when it's done.`;
    const body = v_flex().id("review-result").flex_1().min_h(0).overflow_y_scrollbar().py(8).gap(2)
      .child(line(`${review.name} · ${about} · ${elapsed(review.ended ?? review.at, Date.now())}`))
      .children(read?.old ? [line(review.what === "branch" ? "Old: the branch has moved since this review." : "Old: the work has changed since this review.", t.blocked)] : [])
      .children(review.state === "open" ? [emptyNote(open)] : [])
      .children(review.state === "failed" ? [notice(t, review.problem, "blocked")] : [])
      .children(review.state === "done" && review.summary ? [line(cut(review.summary, "summary"), t.foreground)] : [])
      .children(review.state === "done" && !findings.length ? [emptyNote("Nothing found.")] : [])
      .children(findings.map((f, i) => this.finding(t, review, f, i, read)));
    const to = (this.info && agentOn(this.repo, review.branch)?.address) ?? null;
    const whom = to ? "its agent" : "a new agent";
    const again = textButton(t, "review-again", "Review again", (_e, cx) => {
      Object.assign(this, { fresh: true, error: null, said: null });
      cx.notify();
    }, { quiet: true });
    const said = this.said ?? (review.sent ? "Already sent once." : findings.length ? `${findingCount(findings.length)}. Tick those to send.` : "");
    return [body, said, again,
      ...(tabOf(review) ? [textButton(t, "review-terminal", "Open its terminal", () => this.openTerminal(review))] : []),
      ...(findings.length ? [textButton(t, "review-send", this.sending ? "Sending…" : `Send ${picked.length} to ${whom}`,
        (_e, cx) => this.send(review, picked, to, cx), { primary: true, disabled: this.sending || !read || !picked.length })] : [])];
  }

  finding(t, review, f, i, read) {
    const color = { blocker: t.blocked, "should-fix": t.working, nit: t.dim }[f.severity];
    const full = this.ticks.full.has(i);
    const long = ["path", "title", "detail"].some((part) => f[part].length > SHOWN[part]);
    const shown = (part) => (full ? f[part] : cut(f[part], part));
    const place = `${shown("path")}${f.line ? `:${f.line}` : ""}`;
    // Only a file the review was about has a diff to show.
    const linked = read?.changed.has(f.path);
    const where = div().min_w(0).whitespace_normal().text_size(11).font_family(MONO).text_color(linked ? t.accent : t.dim).child(place);
    return h_flex().flex_none().px(10).py(5).gap(6).items_start()
      .child(checkbox(t, `review-tick-${i}`, "", this.ticks.at.has(i), (_e, cx) => {
        if (!this.ticks.at.delete(i)) this.ticks.at.add(i);
        cx.notify();
      }))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(h_flex().gap(8).items_center()
          .child(div().flex_none().text_size(11).font_semibold().text_color(color).child(f.severity))
          .child(linked
            ? where.id(`review-place-${i}`).cursor_pointer().tooltip("Show this file's diff").on_click((_e, cx) => this.openFinding(review, f.path, cx))
            : where))
        .child(div().text_size(12).whitespace_normal().text_color(t.foreground).child(shown("title")))
        .children(f.detail ? [div().text_size(12).whitespace_normal().text_color(t.muted).child(shown("detail"))] : [])
        .children(long ? [h_flex().child(textButton(t, `review-more-${i}`, full ? "Show less" : "Show all of it", (_e, cx) => {
          if (!this.ticks.full.delete(i)) this.ticks.full.add(i);
          cx.notify();
        }, { quiet: true }))] : []));
  }
}

const howMany = (n, what) => (n ? `${n} ${what}${n === 1 ? "" : "s"}` : `No ${what}s to review.`);
