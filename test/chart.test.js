import test from "node:test";
import assert from "node:assert/strict";
import { LABEL_AT, chart, clashLeft, grid, neighbour } from "../mods/command-chair/chart.js";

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

test("arrows go to the nearest body that way, and stop at the edge", () => {
  const places = new Map([["lead", { x: 100, y: 100 }], ["left", { x: 40, y: 60 }], ["right", { x: 160, y: 60 }], ["far", { x: 400, y: 100 }]]);
  const go = (from, direction) => neighbour(places, from, direction);
  assert.equal(go("lead", [-1, 0]), "left");
  assert.equal(go("lead", [1, 0]), "right");
  assert.equal(go("right", [1, 0]), "far");
  assert.equal(go("far", [1, 0]), "far");
  assert.equal(go("lead", [0, 1]), "lead");
  assert.equal(go("left", [0, 1]), "lead");
  assert.equal(go("gone", [1, 0]), "lead");
  assert.equal(neighbour(new Map(), null, [1, 0]), null);
});

test("labels keep to their own agent's room, however crowded", () => {
  for (const [w, h] of [[600, 140], [900, 400], [1000, 700]]) {
    for (const count of [1, 4, 30]) {
      const fleet = Array.from({ length: count }, (_, i) => lead(`l${i}`, "s"));
      const { places } = chart([{ id: "s" }], fleet, w, h);
      const boxes = [...places.values()].map(({ x, y, r, label }) => ({ left: x - label.width / 2, right: x + label.width / 2, top: y + r * LABEL_AT, bottom: y + r * LABEL_AT + 18 + (label.lines - 1) * 15 }));
      boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) =>
        assert.ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, `${count} at ${w}x${h}`)));
      if (count < 30) for (const b of boxes) assert.ok(b.bottom <= h, `${count} at ${w}x${h} fits`);
    }
  }
});

test("a helper's label is as wide as its share of the orbit", () => {
  const width = (n) => chart([{ id: "s" }], [lead("l", "s"), ...Array.from({ length: n }, (_, i) => helper(`h${i}`, "l", "s"))], 900, 400).places.get("h0").label.width;
  assert.equal(width(2), 160);
  assert.ok(width(12) < 110);
});

test("the label of a clash stays off the words under the upper body", () => {
  assert.equal(clashLeft({ x: 100, y: 200 }, { x: 500, y: 220 }, 130, 900), 235);
  assert.equal(clashLeft({ x: 300, y: 100 }, { x: 300, y: 300 }, 130, 900), 375);
  assert.equal(clashLeft({ x: 850, y: 100 }, { x: 850, y: 300 }, 130, 900), 645, "on the other side at the edge");
});
