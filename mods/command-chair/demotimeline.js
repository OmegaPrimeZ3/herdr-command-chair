// The simulation's past hour, made up to fit its agents: it ends in the states
// the script begins with. Pure.

import { demoFleet } from "./demo.js";

const WORDS = { w: "working", b: "blocked", e: "error", d: "done", i: "idle" };
// Oldest first, a state and its minutes, ending now. "-" is time it wasn't running.
const PAST = {
  "lead-1": "i4 w17 b5 w12 d6 i8 w8",
  designer: "-10 w14 d5 -31",
  implementer: "-16 w19 e3 w8 d4 -10",
  reviewer: "-44 w9 d3 -4",
  qa: "-47 w7 e2 w2 d1 -1",
  "lead-2": "w11 d4 w9 b6 w21 i3 w6",
  migrator: "-6 w8 b3 w16 d7 -20",
  "lead-4": "-36 w14 d2 i6 -2",
  links: "-38 w6 e4 w7 d3 -2",
  "lead-3": "-9 w22 d12 i17",
};

export function demoHistory(now) {
  // Its last frame has everyone in it.
  return demoFleet(9, now).flatMap(({ id, name, parent, program }) => {
    const parts = PAST[id.replace("demo-", "")].split(" ").map((p) => [p[0], Number(p.slice(1)) * 60000]);
    let at = now - parts.reduce((sum, [, ms]) => sum + ms, 0);
    return parts.flatMap(([letter, ms], i) => {
      const from = at;
      at += ms;
      if (letter === "-") return [];
      return [{ id, name, parent, program, status: WORDS[letter], from, to: i === parts.length - 1 ? null : at }];
    });
  });
}
