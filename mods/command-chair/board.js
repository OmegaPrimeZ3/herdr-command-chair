// The board: the repository's issues and worktrees as cards, in columns by what
// comes next for each. boardmodel.js decides where each one goes.

import { div } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { checking, nextCommand, openOverlay, setShared, shared, theme } from "herdr";
import { boardWraps, headerSize } from "./barfit.js";
import { cards, factsText, narrow } from "./boardmodel.js";
import { readBoardTrees } from "./boardread.js";
import { runAwayFromMap } from "./commands.js";
import { isDemoRoot } from "./demorepo.js";
import { isDemo } from "./demoswitch.js";
import { Forecast } from "./forecast.js";
import { forecastTrees, warnings } from "./forecastview.js";
import { forgeFor } from "./forges/index.js";
import { helpersIn, issueAgents, openIssue, startAgent, startedOn, writersOn } from "./handoff.js";
import { noteIssues } from "./known.js";
import { HEADER_PX, MONO, STATUS_LABEL, checkbox, emptyNote, field, lineButton, notice, stateMark, textButton } from "./kit.js";
import { RepoPanel } from "./panel.js";
import { runFor } from "./pipelineruns.js";
import { cardRun, carryNote } from "./pipelineview.js";
import { PrLookup } from "./prlookup.js";
import { changeQueue, pauseQueue, queueFor } from "./queue.js";
import { ordinal } from "./queuemodel.js";
import { repoKey } from "./repo.js";
import { RepoFinder } from "./repofinder.js";
import { boardShown } from "./stage.js";
import { currentFleet, openBody, openReply, openSettings, openWorktree, showIssue } from "./state.js";
import { clientFor, sourceFor } from "./trackers/index.js";
import { viewHeader } from "./viewheader.js";
import { issueWorktrees, removeWorktree } from "./worktrees.js";

const ACTIVE = "command-chair.board-active";
const WATCH_MS = 1000;
const ISSUES_MS = 60000;
const TREES_MS = 15000;
const MOST_CARDS = 100; // Drawn in a column.
const COLUMN_PX = 146; // Six fit the usual width.
const TWO_LINES = 38;
const COLORS = { todo: "idle", working: "working", needs: "blocked", ready: "done", review: "unknown", merged: "dim" };

export class BoardRole extends RepoPanel {
  init(cx) {
    this.find = InputState.new({ placeholder: "Find a card" });
    this.find.on("change", (_e, cx) => cx.notify());
    this.finder = new RepoFinder("board", (repo, cx) => {
      this.show(repo);
      this.tick(cx);
    });
    this.listed = new RepoPanel(); // Reads the issues, on their own clock.
    super.init(cx);
    if (checking()) return;
    cx.spawn(async (cx) => {
      for (;;) {
        runAwayFromMap(await nextCommand(), "board");
        cx.notify();
      }
    });
    this.watch(cx);
    cx.timer.every(WATCH_MS, (cx) => this.watch(cx));
  }

  /** All of a repository's worktrees have the same board. */
  keyOf(repo) {
    return repoKey(repo);
  }

  show(repo) {
    if (repo && this.shows(repo) && JSON.stringify(repo.remote) === JSON.stringify(this.repo.remote)) {
      this.repo = repo;
      return;
    }
    super.show(repo);
    this.find.set_value("");
    this.forecast = new Forecast();
    this.trees = null;
    this.trunk = null;
    this.prs = new PrLookup();
    this.source = null;
    this.listed.show(repo);
    this.listed.issues = null;
  }

  /**
   * Whether the repository belongs to what is on now, the simulation or the real
   * thing. Until the finder has caught up with a switch, it doesn't.
   */
  get inMode() {
    return Boolean(this.repo) && isDemoRoot(this.repo.main) === isDemo();
  }

  watch(cx) {
    // Hidden, nothing is read. In the background only a repository it hasn't shown yet is: see RepoFinder.
    if (!boardShown()) return;
    if (this.finder.watch(cx)) this.tick(cx);
    // A card stops counting as just started by the clock alone.
    const started = this.repo ? [...startedOn(this.repo)].join() : "";
    if (started !== this.started) {
      this.started = started;
      cx.notify();
    }
  }

  tick(cx) {
    const { repo, listed } = this;
    if (!this.inMode) return;
    const source = sourceFor(repo);
    // The tracker settings can change while the board is up.
    if (JSON.stringify(source) !== JSON.stringify(this.source)) {
      this.source = source;
      listed.restart();
      listed.issues = null;
    }
    if (source) {
      listed.refresh(cx, ISSUES_MS, async () => {
        const issues = await (await clientFor(source)).list(false, "");
        noteIssues(repo, source, issues);
        return { issues };
      });
    }
    this.refresh(cx, TREES_MS, readBoardTrees);
    this.prs.ask(cx, repo, this.trees ?? []);
    forecastTrees(cx, this, true);
  }

  // ---- what's on it

  /** The fleet, each with the worktree it's in. The simulation's have no folder, only an issue. */
  agents() {
    const fleet = currentFleet();
    if (isDemo()) return fleet.filter((b) => b.issue).map((b) => ({ ...b, key: b.issue }));
    return this.trees.flatMap((tree) => this.at(tree).flatMap(({ address }) => {
      const body = fleet.find((b) => b.id === address);
      return body ? [{ ...body, tree: tree.path }] : [];
    }));
  }

  /** Those in a worktree, the ones with a pane first. A helper is known by the folder it was started in. */
  at(tree) {
    const checkout = { ...this.repo, root: tree.path };
    return [...writersOn(checkout, tree.branch), ...helpersIn(checkout)];
  }

  /** null while there's still something to read. */
  columns(queue = queueFor(this.repo)) {
    const { issues } = this.listed;
    if (!this.trees || (this.source && !issues && !this.listed.readError)) return null;
    const prs = new Map(this.trees.flatMap((tree) => {
      const { pr, merged } = this.prs.get(tree);
      return pr ? [[tree.path, { pr, landed: merged }]] : [];
    }));
    const runOf = (key, tree) => runFor({ root: tree?.path, key });
    const started = queue.sample ? new Set(queue.sample) : startedOn(this.repo);
    return cards(issues ?? [], this.trees, this.agents(), prs, started, runOf, queue.items);
  }

  // ---- what a card leads to

  /** { label, go } for the next thing to do with a card, or null while there is nothing. */
  next(card) {
    const { agent, tree, issue } = card;
    const toAgent = agent && { label: "Go to agent", go: (cx) => this.reach(cx, "terminals", () => openBody(agent)) };
    const open = tree && { label: "Open worktree", go: (cx) => this.reach(cx, "spaces", () => this.openSpace(tree)) };
    switch (card.column) {
      case "todo": return toAgent ?? (issue ? { label: "Start an agent", go: (cx) => this.start(cx, issue), starts: true } : open);
      case "working": return toAgent;
      case "needs": return { label: "Reply", go: (cx) => this.reach(cx, "terminals", () => openReply(agent)) };
      case "ready": return tree ? { label: "Review diff", go: () => this.review(card) } : toAgent;
      case "review": return { label: "Open page", go: (cx) => cx.open_url(card.pr.pr.url) };
      default: return tree && !tree.main && !tree.locked
        ? { label: "Remove…", go: () => removeWorktree(tree.path, this.repo.on) }
        : open;
    }
  }

  /** The simulation has no terminals or spaces of its own to go to. */
  reach(cx, what, go) {
    this.error = isDemo() ? `The simulation doesn't open ${what}.` : null;
    if (!isDemo()) go();
    cx.notify();
  }

  openSpace({ path }) {
    openWorktree(path, this.repo.on);
  }

  start(cx, { id, key }) {
    const { source } = this;
    this.act(cx, `Starting ${key}`, async (repo) => {
      // The card can be seconds old.
      if (issueAgents(repo, await issueWorktrees(repo)).some((a) => a.key === key)) throw new Error("It already has an agent.");
      await startAgent(source, repo, await openIssue(source, id));
    });
  }

  review({ key, title, tree }) {
    const from = this.trunk?.name ?? "the last commit";
    openOverlay({
      mod: "command-chair", kind: "dialog", width: 0.7, height: 0.8,
      props: {
        role: "diff", title: `${key ?? title}, since ${from}`,
        repo: { ...this.repo, root: tree.path }, what: { since: this.trunk?.ref ?? "HEAD", work: true },
      },
    });
  }

  // ---- drawing

  render() {
    const t = theme();
    const root = v_flex().id("command-chair-board").size_full().overflow_hidden();
    // Without the switcher there's no way off the board.
    if (!this.repo) return root.child(this.header(t)).child(this.finder.noRepo(t));
    if (!this.inMode) return root.child(this.header(t)).child(emptyNote("Looking for a repository…"));
    const queue = queueFor(this.repo);
    const problem = this.error ?? this.readError ?? this.listed.readError;
    const all = this.columns(queue);
    const active = Boolean(shared(ACTIVE));
    const { columns, hidden } = all ? narrow(all, { words: this.find.value(), active }) : {};
    return root
      .child(this.header(t, { active, hidden }))
      .children(queue.paused && queue.items.length ? [notice(t, "Queue paused. Press Resume in To do to start again.")] : [])
      .children(problem ? [notice(t, problem, "blocked")] : [])
      .children(this.prs.problem ? [notice(t, `Can't read ${forgeFor(this.repo)?.noun ?? "pull request"}s. ${this.prs.problem}`)] : [])
      .children(this.source ? [] : [notice(t, "No tracker is set up."), h_flex().flex_none().px(8).pb(6)
        .child(textButton(t, "board-set-up", "Set up a tracker", () => openSettings("tracker", this.repo)))])
      .child(columns
        ? div().id("board-columns").flex().flex_row().flex_1().min_h(0).gap(8).px(8).pb(8).overflow_x_scrollbar()
          .children(columns.map((column) => this.column(t, column, queue)))
        : this.readError ? div() : emptyNote("Reading…"));
  }

  /** `cards` is { active, hidden }, or nothing while there are none to narrow. */
  header(t, cards) {
    const onWidth = (width) => { this.width = width; };
    const wraps = boardWraps(this.width);
    const filters = cards ? this.filters(t, cards, wraps) : [];
    const busy = this.busy ? [div().min_w(0).truncate().text_size(11).text_color(t.working).child(`${this.busy}…`)] : [];
    const tools = [...(wraps ? [] : filters), div().flex_1(), ...busy];
    return v_flex().flex_none()
      .child(viewHeader(t, { view: "board", width: this.width, onWidth, tools }))
      .children(wraps && filters.length ? [h_flex().h(HEADER_PX).px(8).gap(6).items_center().children(filters)] : []);
  }

  /** What needs you comes first, so it's never what runs out of room. */
  filters(t, { active, hidden }, wraps) {
    const tight = headerSize(this.width) === "menu"; // Git says which repository it is too.
    const find = h_flex().min_w(0).child(field(t, "board-find", Input.new(this.find)));
    return [
      ...(hidden ? [lineButton(t, "board-show-needs", `${hidden}${tight ? "" : " more"} need${hidden === 1 ? "s" : ""} you`, (_e, cx) => {
        this.find.set_value("");
        cx.notify();
      }).text_color(t.blocked)] : []),
      ...(tight ? [] : [this.finder.name(t).min_w(0)]),
      wraps ? find.flex_1() : find.w(tight ? 90 : 180).min_w(40),
      checkbox(t, "board-active", "Only with work", active, () => setShared(ACTIVE, !active)),
    ];
  }

  column(t, { id, title, count, cards: all }, { paused, items }) {
    const color = t[COLORS[id]];
    const repo = this.repo;
    const toggle = paused ? "resume" : "pause";
    const more = all.length - MOST_CARDS;
    // Laid over its place, so that long words in it don't make it wider than its share.
    return div().relative().flex_1().min_w(COLUMN_PX).h_full()
      .child(v_flex().absolute().left(0).top(0).size_full().overflow_hidden().rounded(10).bg(t.surface).border(1).border_color(t.border)
        .child(div().flex_none().h(2).bg(color))
        .child(h_flex().flex_none().h(HEADER_PX).px(6).gap(4).items_center()
          .child(div().flex_1().min_w(0).truncate().text_size(12).font_semibold().text_color(t.muted).child(title))
          .children(id === "todo" && items.length ? [
            lineButton(t, "queue-" + toggle, paused ? "Resume" : "Pause", () => pauseQueue(repo, !paused)).px(3),
          ] : [])
          .child(div().flex_none().text_size(11).font_family(MONO).text_color(all.length ? color : t.dim).child(count)))
        .child(v_flex().id(`board-column-${id}`).flex_1().min_h(0).overflow_y_scrollbar().px(6).pb(6).gap(6)
          .children(all.slice(0, MOST_CARDS).map((card) => this.card(t, card)))
          .children(more > 0 ? [emptyNote(`${more} more not shown.`)] : [])
          .children(id === "todo" ? this.cut() : [])));
  }

  /** Trackers list only so many. */
  cut() {
    const limit = this.source?.tracker.limit;
    return this.listed.issues?.length >= limit ? [emptyNote(`The newest ${limit} are shown. Search in Issues for others.`)] : [];
  }

  card(t, card) {
    const { id, key, issue, agent, pr } = card;
    const next = card.position ? null : this.next(card);
    const facts = factsText(card.tree);
    const title = div().id(`board-title-${id}`).max_h(TWO_LINES).overflow_hidden().whitespace_normal().text_size(12).text_color(t.foreground).child(card.title);
    const press = (go) => (_e, cx) => {
      cx.stop_propagation(); // The card under it can be pressed too.
      if (this.inMode) go(cx); // It can have been drawn before a switch.
    };
    const box = v_flex().id(`board-card-${id}`).flex_none().p(8).gap(4).rounded(6).bg(t.raised)
      .children(key || card.labels.length ? [h_flex().gap(6).items_center().text_size(11)
        .children(key ? [div().flex_none().font_family(MONO).text_color(t.accent).child(key)] : [])
        .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(card.labels.join("  ")))] : [])
      .child(issue
        ? title.cursor_pointer().hover((s) => s.text_color(t.accent)).tooltip("Show it in Issues").on_click(press(() => showIssue(this.repo, issue.id)))
        : title)
      .children(agent ? [v_flex().text_size(11)
        .child(h_flex().gap(6).items_center()
          .child(stateMark(t, agent.status, { size: 6 }))
          .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(agent.name)))
        .child(div().truncate().text_color(t.muted).child(agent.activity || STATUS_LABEL[agent.status]))] : [])
      .children(warnings(t, this, card.tree))
      .children(facts ? [div().truncate().text_size(11).text_color(t.dim).child(facts)] : [])
      .children(pr ? [h_flex().gap(6).items_center().text_size(11)
        .child(div().flex_none().font_family(MONO).text_color(t.dim).child(`${forgeFor(this.repo).mark}${pr.pr.number}`))
        .child(div().flex_1().min_w(0).truncate().text_color(t[pr.state.color]).child(pr.state.text))] : [])
      .children(cardRun(t, card))
      .children(next?.starts && !card.tree ? carryNote(t, this.repo) : []);
    if (card.queued) {
      const repo = this.repo;
      const button = (action, label, by, disabled) => lineButton(t, `queue-${action}-${issue.id}`, label,
        press(() => changeQueue(repo, key, by)), { disabled }).px(4);
      if (card.position) return box.child(div().text_size(11).text_color(t.accent).child("Queued, " + ordinal(card.position)))
        .child(h_flex().children([button("up", "Up", -1, card.position === 1), button("down", "Down", 1, card.last), button("out", "Out", 0)]));
      box.child(h_flex().items_center().child(div().flex_1().text_size(11).text_color(t.accent).child("Queued")).child(button("out", "Out", 0)));
    }
    if (!next) return box;
    return box.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(press(next.go))
      // As wide as the card and no wider, however narrow that is.
      .child(textButton(t, `board-go-${id}`, next.label, press(next.go), { disabled: next.starts && Boolean(this.busy) }).justify_center().max_w_full());
  }
}
