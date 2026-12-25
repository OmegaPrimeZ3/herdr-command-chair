// A pull request's diff in a dialog, to comment on its lines, have an agent read
// it, and finish a review of it. Its title and text are other people's words:
// only ever drawn as plain text.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, theme } from "herdr";
import { DiffRole, MAX_LINES } from "./diff.js";
import { diffKey, twins } from "./diffnotes.js";
import { FinishReview } from "./finishreview.js";
import { forgeFor } from "./forges/index.js";
import { textButton } from "./kit.js";
import { NotesBar } from "./notesbar.js";
import { AgentReview } from "./prreviewview.js";
import { forgeKey, webUrl } from "./prreviewmodel.js";

const WATCH_MS = 1000;

/** Comments for a review on the forge: none are sent from the bar itself. */
class PrNotesBar extends NotesBar {
  /** `sends` is whether the forge takes a review from here. */
  constructor(repo, what, actions, sends) {
    super(repo, what, actions);
    this.sends = sends;
  }

  async around(rows) {
    return { twins: twins(rows), key: { checkout: forgeKey(this.repo), what: diffKey(this.what) } };
  }

  canNote(at) {
    return this.sends && super.canNote(at);
  }

  sendRows() {
    return [];
  }
}

export class PrDiffRole extends DiffRole {
  init(cx) {
    this.mode = "diff"; // Or "finish" or "agent".
    super.init(cx);
    this.finishing = new FinishReview(this);
    this.agent = new AgentReview(this);
    cx.timer.every(WATCH_MS, (cx) => {
      if (this.mode === "agent") this.agent.watch(cx);
      this.finishing.watch(cx);
    });
  }

  get forge() {
    return forgeFor(this.asked.repo);
  }

  get summary() {
    return this.finishing.summary;
  }

  get truncated() {
    return (this.lines?.length ?? 0) > MAX_LINES;
  }

  makeNotes(actions) {
    return new PrNotesBar(this.asked.repo, this.asked.what, actions, Boolean(this.forge.sendReview));
  }

  readText(repo, what) {
    return forgeFor(repo).prDiff(repo, what.pr);
  }

  close() {
    super.close();
    this.finishing.keep();
  }

  dismiss() {
    closeOverlay(this.asked.overlay);
  }

  /** `show` is taken: it reads the diff. */
  show_(mode, cx) {
    this.mode = mode;
    if (mode === "agent") this.agent.open(cx);
    if (mode === "finish") this.finishing.watch(cx);
    cx.notify();
  }

  headerButtons(t) {
    const url = webUrl(this.asked.what.pr.url);
    return url ? [textButton(t, "pr-page", "Open its page", (_e, cx) => cx.open_url(url), { quiet: true })] : [];
  }

  render() {
    if (this.mode === "diff") return super.render().children([this.actions(theme())]);
    const t = theme();
    this.notes.refresh();
    const part = this.mode === "finish" ? this.finishing : this.agent;
    return v_flex().size_full().bg(t.popover).child(this.header(t)).children(part.render(t));
  }

  actions(t) {
    const row = h_flex().flex_none().px(8).py(6).gap(8).items_center().border_t(1).border_color(t.border);
    const { forge } = this;
    if (!forge.sendReview) {
      return row.child(div().px(4).text_size(12).text_color(t.muted).child(`Reviews aren't sent to ${forge.name} from here. Open its page to review it.`));
    }
    // Nobody reviews what they couldn't read.
    const unread = !this.lines || Boolean(this.error) || this.busy;
    const status = this.finishing.status();
    return row
      .children(status ? [div().px(4).text_size(11).text_color(t.muted).child(status)] : [])
      .child(textButton(t, "pr-agent", "Have an agent review it first…", (_e, cx) => this.show_("agent", cx), { disabled: unread }))
      .child(div().flex_1())
      .child(textButton(t, "pr-finish", "Finish the review…", (_e, cx) => {
        Object.assign(this.finishing, { said: null, sent: false });
        this.show_("finish", cx);
      }, { primary: true, disabled: unread }));
  }
}
