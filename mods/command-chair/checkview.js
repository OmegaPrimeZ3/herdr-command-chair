// The check command, its controls in Git and the last screenfuls of output.
import { div, svg } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { closeOverlay, openOverlay, props, theme } from "herdr";
import { active, checkLabel, fixTask, old } from "./checkmodel.js";
import { CHECK_SETTINGS, agentCheck, checkFor, requestCheck, settingsFor, snapshot, stopCheck } from "./checks.js";
import { isDemo } from "./demoswitch.js";
import { agentOn, send } from "./handoff.js";
import { MONO, art, checkbox, field, iconButton, lineButton, statusLine, textButton } from "./kit.js";
import { runFor } from "./pipelineruns.js";
import { readSetting, saveSetting } from "./reposettings.js";
import { openSettings } from "./state.js";

export class CheckSetup {
  constructor() {
    this.input = InputState.new({ placeholder: "e.g. npm test" });
    this.input.on("change", (_e, cx) => this.changed(cx));
    this.input.on("submit", (_e, cx) => this.save(cx));
  }

  show(repo) {
    this.repo = repo;
    const { command, auto } = settingsFor(repo);
    this.input.set_value(command);
    this.auto = auto;
    this.stored = { command, auto };
    this.saved = false;
  }

  draft() {
    const typed = { command: this.input.value(), auto: this.auto };
    return typed.command === this.stored.command && typed.auto === this.stored.auto ? null : typed;
  }

  restore({ command, auto }) {
    this.input.set_value(command);
    this.auto = auto;
  }

  changed(cx) {
    this.saved = false;
    cx.notify();
  }

  save(cx) {
    const command = this.input.value().trim();
    saveSetting(CHECK_SETTINGS, this.repo, { command, auto: this.auto });
    this.stored = { command: this.input.value(), auto: this.auto };
    this.saved = true;
    cx.notify();
  }

  render(t) {
    const box = v_flex().flex_none().px(12).pb(12).gap(8);
    const note = (s) => div().text_size(12).text_color(t.dim).child(s);
    if (this.repo.on) return box.child(note("Open a checkout on this computer to run checks."));
    return box.child(note(isDemo() ? "Simulated. No command will run." : "Runs on this computer, even if you quit the app. Use only trusted code."))
      .child(h_flex().child(field(t, "checks-command", Input.new(this.input))))
      .child(checkbox(t, "checks-auto", "Run them when an agent finishes an issue", this.auto, (_e, cx) => {
        this.auto = !this.auto;
        this.changed(cx);
      }))
      .child(h_flex().justify_end().items_center().gap(8).children(this.saved ? [note("Saved.")] : [])
        .child(textButton(t, "checks-save", "Save", (_e, cx) => this.save(cx))));
  }
}

const color = (t, r) => r?.old ? t.dim : ({ passed: t.done, failed: t.blocked, running: t.accent }[r?.result] ?? t.muted);

export function checkMark(t, b, motion) {
  const r = agentCheck(b);
  if (!r) return [];
  const mark = div().id(`checks-mark-${b.id}`).flex_none().tooltip(`Checks: ${checkLabel(r)}`).text_color(color(t, r));
  if (r.result !== "running") return [mark.child(({ passed: "✓", failed: "✕", queued: "…", stopped: "■" })[r.result])];
  const beam = svg(art("beam")).size(14).text_color(color(t, r));
  return [mark.child(motion ? beam.spin(1500) : beam)];
}

const DISMISSED = "command-chair.checks-dismissed";

/** Where there's no command: a quiet way to set one, until it's dismissed for the repository. */
function setUpRows(t, repo) {
  if (readSetting(DISMISSED, repo)) return [];
  return [statusLine(t.dim, "No checks set up", { buttons: [
    lineButton(t, "checks-set-up", "Set up checks", () => openSettings("checks", repo)),
    lineButton(t, "checks-set-up-dismiss", "✕", (_e, cx) => {
      saveSetting(DISMISSED, repo, true);
      cx.notify();
    }).tooltip("Don't offer this for this repository"),
  ] })];
}

export function checkRows(t, panel, s) {
  const { repo } = panel;
  const r = checkFor(repo);
  const { command } = settingsFor(repo);
  if (repo.on) return [];
  if (!command && !active(r)) return setUpRows(t, repo);
  const shown = r && r.command !== command && !active(r) ? null : r;
  const tone = color(t, shown);
  const small = (id, label, go, options) => lineButton(t, id, label, go, options);
  const row = (...buttons) => statusLine(tone, shown ? `Checks ${checkLabel(shown).toLowerCase()}` : "Checks not run yet",
    { dotColor: shown ? tone : t.dim, tooltip: shown?.command ?? command, buttons });
  const run = active(r) ? small("checks-stop", "Stop", () => stopCheck(r), { disabled: r.stop })
    : small("checks-run", shown ? "Run again" : "Run", (_e, cx) => panel.act(cx, "Running checks", () => requestCheck(repo, s.branch)), { disabled: Boolean(panel.busy) });
  if (!shown || active(r)) return [row(run)];
  const output = small("checks-output", "Output", () => openOverlay({
    mod: "command-chair", kind: "dialog", width: 0.7, height: 0.8, props: { role: "checks", run: r },
  }));
  // The pipeline asks by itself.
  if (r.result !== "failed" || r.old || r.code == null || (!isDemo() && runFor({ root: repo.root })?.state === "going")) return [row(output, run)];
  const askRow = (go, options) => h_flex().flex_none().pl(14).pb(6).child(small("checks-ask", "Ask its agent to fix", go, options));
  if (isDemo()) return [row(output, run), askRow(() => requestCheck(repo, s.branch, false, true))];
  const agent = agentOn(repo, s.branch);
  const ask = (_e, cx) => panel.send(cx, "Asking", agent.address, async (_repo, last) => {
    const now = await snapshot(repo);
    if (isDemo() || old(r, now) || now.branch !== s.branch || checkFor(repo)?.name !== r.name)
      throw new Error("The checkout changed. Run checks again.");
    if (agentOn(repo, s.branch)?.address !== agent.address)
      throw new Error("The agent changed. Choose its checkout again.");
    last?.();
    await send(agent.address, fixTask(r));
  }, r.name);
  return [row(output, run), askRow(ask, { disabled: !agent || Boolean(panel.busy) })];
}

export class ChecksRole {
  init() {
    this.asked = props();
  }

  render() {
    const t = theme();
    const { run, overlay } = this.asked;
    return v_flex().size_full().bg(t.popover)
      .child(h_flex().flex_none().h(40).px(12).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(t.foreground)
          .child([run.command, checkLabel(run), run.code != null && `Exit code ${run.code}`].filter(Boolean).join(" · ")))
        .child(iconButton("checks-close", "mods/workspace-chrome/x.svg", "Close", false, () => closeOverlay(overlay))))
      .child(v_flex().id("checks-lines").flex_1().min_h(0).overflow_y_scrollbar().px(14).font_family(MONO).text_size(12).text_color(t.foreground)
        .children((run.tail || "No output.").split("\n").map(line => div().flex_none().child(line || " "))));
  }
}
