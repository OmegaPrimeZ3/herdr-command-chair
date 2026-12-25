// The selected agent, up close: what it is doing, where, and with whom.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { home, panes, theme } from "herdr";
import { collisions } from "./collisions.js";
import { isFolded, toggleFold } from "./folding.js";
import { collisionLabel, elapsed } from "./fleet.js";
import { STATUS_LABEL, dot, emptyNote, panel, programIcon, statusColor } from "./kit.js";
import { currentFleet, focusedId } from "./state.js";
import { usageOf } from "./usage.js";
import { usageRow } from "./usageview.js";

const CLOCK_MS = 30000;

function shortFolder(cwd) {
  const h = home();
  return cwd === h || cwd?.startsWith(`${h}/`) ? `~${cwd.slice(h.length)}` : cwd;
}

export class VitalsRole {
  init(cx) {
    cx.timer.every(CLOCK_MS, (cx) => cx.notify());
  }

  render() {
    const t = theme();
    const fleet = currentFleet();
    const here = focusedId(fleet);
    const b = fleet.find((x) => x.id === here);
    const fold = { folded: isFolded("vitals"), toggle: () => toggleFold("vitals") };
    if (!b) return panel("Selected agent", "", emptyNote("The focused terminal isn't running an agent."), fold);

    const pane = panes().find((p) => p.terminal === b.id);
    const helpers = fleet.filter((x) => x.parent === b.id);
    const busy = helpers.filter((x) => x.status === "working").length;
    const facts = [
      ["Folder", shortFolder(pane?.cwd)],
      ["Branch", pane?.branch],
      ["Helpers", helpers.length ? `${helpers.length}, ${busy} working` : null],
      ...collisions().filter((c) => c.a === b.id || c.b === b.id).map((c) => {
        const other = fleet.find((x) => x.id === (c.a === b.id ? c.b : c.a));
        return ["Clash", other && `${collisionLabel(c)}, with ${other.name}`, t.blocked];
      }),
    ].filter(([, value]) => value);

    return panel("Selected agent", elapsed(b.since, Date.now()),
      v_flex().p(12).gap(9)
        .child(
          h_flex().gap(10).items_center()
            .child(programIcon(b.program, 24, statusColor(t, b.status)))
            .child(
              v_flex().flex_1().min_w(0)
                .child(div().truncate().text_size(14).font_semibold().text_color(t.foreground).child(b.name))
                .child(
                  h_flex().gap(6).items_center().text_size(12).text_color(statusColor(t, b.status))
                    .child(dot(statusColor(t, b.status)))
                    .child(STATUS_LABEL[b.status]),
                ),
            ),
        )
        .children(b.activity ? [div().max_h(40).overflow_hidden().text_size(12).text_color(t.muted).child(b.activity)] : [])
        .children(usageRow(t, usageOf(b.id)))
        .children(facts.map(([label, value, color]) =>
          h_flex().gap(8).text_size(12)
            .child(div().flex_none().w(52).text_color(t.dim).child(label))
            .child(div().flex_1().min_w(0).truncate().text_color(color ?? t.muted).child(value)))), fold);
  }
}
