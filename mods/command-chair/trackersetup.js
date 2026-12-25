// The tracker settings for one repository: which tracker, where, and its token.

import { div } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { MONO, field, notice, textButton } from "./kit.js";
import { TRACKERS, draftFor, noteToken, saveSource, sourceFor } from "./trackers/index.js";
import { askForToken, readToken } from "./trackers/secrets.js";

const TOKEN_MS = 4000;

export class TrackerSetup {
  /** `onSaved(cx)` runs once the settings are saved or reset. */
  constructor(onSaved) {
    this.onSaved = onSaved;
    this.asking = false; // Whether the Keychain is being asked for a token.
    this.inputs = new Map(TRACKERS.map((tracker) => [tracker, tracker.fields.map(({ key, placeholder }) => {
      const input = InputState.new({ placeholder });
      input.on("change", (_e, cx) => cx.notify());
      input.on("submit", (_e, cx) => this.save(cx));
      return { key, input };
    })]));
  }

  show(repo) {
    this.repo = repo;
    this.source = sourceFor(repo);
    this.choose(this.source?.tracker ?? TRACKERS[0]);
    for (const [tracker, inputs] of this.inputs) {
      const draft = draftFor(repo, tracker);
      for (const { key, input } of inputs) input.set_value(draft[key] ?? "");
    }
  }

  choose(tracker) {
    this.tracker = tracker;
    this.error = null;
    this.hasToken = undefined;
    this.asked = null; // The account last asked about, and when.
  }

  /** What's typed, tidied up. Throws what's wrong with it. */
  config() {
    return this.tracker.clean(Object.fromEntries(this.inputs.get(this.tracker).map(({ key, input }) => [key, input.value()])));
  }

  /** The token these settings need; null while they aren't complete. */
  token() {
    try {
      return this.tracker.token(this.config());
    } catch {
      return null;
    }
  }

  /** Notices a token saved in the terminal. */
  tick(cx) {
    const account = this.token()?.account;
    if (!account || this.asking) return;
    if (this.asked?.account === account && Date.now() - this.asked.at < TOKEN_MS) return;
    this.asking = true;
    this.asked = { account, at: Date.now() };
    cx.spawn(async (cx) => {
      const has = (await readToken(account)) !== null;
      this.asking = false;
      if (this.token()?.account !== account || this.hasToken === has) return;
      this.hasToken = has;
      if (has) noteToken(this.tracker, this.config());
      cx.notify();
    });
  }

  save(cx) {
    try {
      saveSource(this.repo, { tracker: this.tracker, config: this.config() });
    } catch (e) {
      this.error = e.message;
      cx.notify();
      return;
    }
    this.onSaved(cx);
  }

  render(t) {
    return v_flex().px(12).pb(12).gap(12)
      .child(v_flex().gap(4)
        .child(div().text_size(14).font_semibold().text_color(t.foreground).child("Issue tracker"))
        .child(div().text_size(12).text_color(t.dim).child(`Where ${this.repo.name} keeps its issues.`)))
      .child(h_flex().flex_wrap().gap(4).children(TRACKERS.map((tracker) =>
        textButton(t, `tracker-${tracker.id}`, tracker.name, (_e, cx) => {
          this.choose(tracker);
          this.tick(cx);
          cx.notify();
        }, { quiet: true, active: tracker === this.tracker }))))
      .children(this.tracker.fields.map((f, i) => v_flex().gap(4)
        .child(div().text_size(11).text_color(t.muted).child(f.optional ? `${f.label} (optional)` : f.label))
        .child(h_flex().child(field(t, `tracker-${this.tracker.id}-${f.key}`, Input.new(this.inputs.get(this.tracker)[i].input))))))
      .children(this.tokenRow(t))
      .children(this.error ? [notice(t, this.error, "blocked")] : [])
      .child(h_flex().gap(6).justify_end()
        .children(this.source?.chosen ? [textButton(t, "tracker-reset", "Follow the remote", (_e, cx) => {
          saveSource(this.repo, null);
          this.onSaved(cx);
        })] : [])
        .child(textButton(t, "tracker-save", "Save", (_e, cx) => this.save(cx), { primary: true })));
  }

  tokenRow(t) {
    if (this.tracker.id === "github") return [div().text_size(12).text_color(t.dim).child("Uses your gh login. No token needed.")];
    const need = this.token();
    if (!need) return [div().text_size(12).text_color(t.dim).child("Fill these in to add a token.")];
    return [v_flex().gap(6)
      .child(h_flex().gap(8).text_size(12)
        .child(div().text_color(this.hasToken ? t.done : t.muted).child(this.hasToken ? "Token saved in your Keychain" : "No token saved"))
        .child(div().flex_1().min_w(0).truncate().font_family(MONO).text_size(11).text_color(t.dim).child(need.account)))
      .child(div().text_size(12).text_color(t.dim).child(need.about))
      .child(h_flex().gap(6)
        .child(textButton(t, "tracker-token", this.hasToken ? "Replace token" : "Save token", () => askForToken(need.account)))
        .child(textButton(t, "tracker-page", "Create one", (_e, cx) => cx.open_url(need.page))))];
  }
}
