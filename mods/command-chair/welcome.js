// What the map says before there's a single agent: what it is, what to do
// first, and which tools are missing. It's gone for good once an agent runs.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { setShared, shared, window as win } from "herdr";
import { isDemo } from "./demoswitch.js";
import { MONO, textButton } from "./kit.js";
import { readReadiness } from "./readiness.js";
import { missing } from "./readinessmodel.js";
import { currentSpaces, openKeys, openLaunch } from "./state.js";

const DONE = "command-chair.welcomed";

export const welcomeDone = () => shared(DONE) === true;
export const setWelcomeDone = (done) => setShared(DONE, done);

/** Where the active space is: null for this computer. */
const machine = () => currentSpaces().find((s) => s.active)?.machine ?? null;

export class Welcome {
  /** `simulate()` starts the simulation. */
  constructor(simulate) {
    this.simulate = simulate;
    this.found = {};
    this.on = null; // The machine that `found` is about.
    this.stale = true; // Whether the tools need looking for.
    this.reading = false;
    this.active = true;
    this.copied = null;
  }

  shows(fleet) {
    return !isDemo() && !welcomeDone() && fleet.length === 0;
  }

  /** Called on each of the map's ticks. */
  watch(cx, fleet) {
    if (!isDemo() && fleet.length && !welcomeDone()) setWelcomeDone(true);
    const active = win()?.active !== false;
    if (active && !this.active) this.stale = true;
    this.active = active;
    if (!this.shows(fleet)) {
      this.stale = true;
      return;
    }
    const on = machine();
    if (on !== this.on) {
      this.on = on;
      this.found = {};
      this.stale = true;
      cx.notify();
    }
    if (!this.stale || this.reading) return;
    this.stale = false;
    this.reading = true;
    cx.spawn(async (cx) => {
      const found = await readReadiness(on);
      if (on === this.on) this.found = found; // Else it's read again on the next tick.
      this.reading = false;
      cx.notify();
    });
  }

  /** `height` is the map's: short ones scroll. */
  render(t, height) {
    // Another machine may not be a Mac.
    const lacking = missing(this.found, this.on ? "elsewhere" : win()?.platform);
    return v_flex().id("command-chair-welcome").absolute().left(0).top(0).size_full().overflow_y_scrollbar()
      .child(v_flex().flex_none().min_h(height).px(24).py(12).gap(12).items_center().justify_center()
        .child(div().max_w(520).text_center().text_size(15).text_color(t.foreground)
          .child("A live map of your coding agents, with the helpers they launch in orbit around them."))
        .child(h_flex().flex_wrap().gap(8).justify_center()
          .child(textButton(t, "welcome-start", "Start an agent", () => openLaunch(),
            { primary: true, disabled: this.found.agent === false }))
          .child(textButton(t, "welcome-demo", "Watch a simulation", () => this.simulate()))
          .child(textButton(t, "welcome-keys", "Commands and keys", () => openKeys())))
        .children(lacking.map((tool) => this.lack(t, tool)))
        .child(textButton(t, "welcome-dismiss", "Don't show again", (_e, cx) => {
          setWelcomeDone(true);
          cx.notify();
        }, { quiet: true })));
  }

  lack(t, { id, text, command }) {
    return h_flex().flex_wrap().gap(8).items_center().justify_center().text_size(12)
      .child(div().text_color(t.muted).child(text))
      .child(div().font_family(MONO).text_color(t.foreground).child(command))
      .child(textButton(t, `welcome-copy-${id}`, this.copied === id ? "Copied" : "Copy", (_e, cx) => {
        cx.write_to_clipboard(command);
        this.copied = id;
        cx.notify();
      }, { quiet: true }));
  }
}
