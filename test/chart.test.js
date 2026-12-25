import test from "node:test";
import assert from "node:assert/strict";
import { chart, grid } from "../mods/command-chair/chart.js";

const lead = (id, space) => ({ id, space, root: id, depth: 0 });
const helper = (id, root, space) => ({ id, space, root, depth: 1 });

test("grid follows the shape of its box", () => {
  const wide = grid(3, { x: 0, y: 0, w: 1200, h: 300 }, 1.7);
  assert.equal(new Set(wide.map((c) => c.y)).size, 1);
  const tall = grid(3, { x: 0, y: 0, w: 300, h: 1200 }, 1.7);
  assert.equal(new Set(tall.map((c) => c.x)).size, 1);
  assert.deepEqual(grid(0, { x: 0, y: 0, w: 1, h: 1 }, 1), []);
});

for (const [name, w, h] of [["strip", 1300, 300], ["expanded", 1300, 900], ["narrow", 420, 300]]) {
  test(`every body stays inside its sector: ${name}`, () => {
    const spaces = [{ id: "s1" }, { id: "s2" }];
    const fleet = [
      lead("a", "s1"),
      ...Array.from({ length: 9 }, (_, i) => helper(`a${i}`, "a", "s1")),
      lead("b", "s1"),
      lead("c", "s2"),
    ];
    const { sectors, places } = chart(spaces, fleet, w, h);
    assert.equal(places.size, fleet.length);
    for (const body of fleet) {
      const { box } = sectors.find((s) => s.space.id === body.space);
      const p = places.get(body.id);
      assert.ok(p.x - p.r >= box.x && p.x + p.r <= box.x + box.w, `${body.id} x`);
      assert.ok(p.y - p.r >= box.y && p.y + p.r <= box.y + box.h, `${body.id} y`);
    }
  });
}
