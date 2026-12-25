// Where everything sits on the map. Pure geometry, tested in Node.

const MARGIN = 8;
const HEADER = 22;

/** Splits a box into the grid whose cells best fit `aspect` (width / height). */
export function grid(count, box, aspect) {
  if (count === 0) return [];
  let best = null;
  for (let cols = 1; cols <= count; cols += 1) {
    const rows = Math.ceil(count / cols);
    const fit = Math.min(box.w / cols / aspect, box.h / rows);
    if (!best || fit > best.fit) best = { cols, rows, fit };
  }
  const w = box.w / best.cols;
  const h = box.h / best.rows;
  return Array.from({ length: count }, (_, i) => ({
    x: box.x + (i % best.cols) * w,
    y: box.y + Math.floor(i / best.cols) * h,
    w,
    h,
  }));
}

function inset(box, by) {
  return { x: box.x + by, y: box.y + by, w: Math.max(0, box.w - by * 2), h: Math.max(0, box.h - by * 2) };
}

/** Heights the map can take, and the room an agent needs for its label, and its helpers. */
const HEIGHTS = [160, 240, 320, 400];
const ALONE = { w: 120, h: 110 };
const LEADING = { w: 200, h: 190 };

/** The least of HEIGHTS that shows every agent clearly. */
export function fitHeight(spaces, fleet, width) {
  const roomy = (height) => sectorsOf(spaces, width, height).every(({ space, box }) => {
    const leads = leadsIn(fleet, space);
    return slotsIn(box, leads.length).every((slot, i) => {
      const need = helpersOf(fleet, leads[i]).length ? LEADING : ALONE;
      return slot.w >= need.w && slot.h >= need.h;
    });
  });
  return HEIGHTS.find(roomy) ?? HEIGHTS.at(-1);
}

const leadsIn = (fleet, space) => fleet.filter((b) => b.space === space.id && b.depth === 0);
const helpersOf = (fleet, lead) => fleet.filter((b) => b.root === lead.id && b.depth > 0);

function sectorsOf(spaces, width, height) {
  const cells = grid(spaces.length, { x: 0, y: 0, w: width, h: height }, 1.7);
  return spaces.map((space, i) => ({ space, box: inset(cells[i], MARGIN / 2) }));
}

function slotsIn(box, count) {
  return grid(count, { x: box.x, y: box.y + HEADER, w: box.w, h: Math.max(0, box.h - HEADER) }, 1.3);
}

const FROM = 165;
const TO = 375;
const ARC = ((TO - FROM) * Math.PI) / 180;
/** Where a lead's label starts under it, in radii, and the heights of its name and of each line after. */
export const LABEL_AT = 1.5;
const NAME_PX = 18;
const LINE_PX = 15;

/** Helpers sit on the arc over their lead, leaving the space below for its label. */
function orbit(center, rx, ry, count) {
  return Array.from({ length: count }, (_, i) => {
    const degrees = FROM + ((i + 0.5) * (TO - FROM)) / count;
    const angle = (degrees * Math.PI) / 180;
    // Crowded orbits alternate between two radii so neighbours don't touch.
    const reach = count > 6 && i % 2 ? 0.66 : 1;
    return { x: center.x + Math.cos(angle) * rx * reach, y: center.y + Math.sin(angle) * ry * reach };
  });
}

/**
 * Places every space as a sector, and every body in its space's sector.
 * Returns `sectors` and `places`, a Map of body id to { x, y, r, label }, where
 * `label` is the room for its text: { width, lines }.
 */
export function chart(spaces, fleet, width, height) {
  const places = new Map();
  const sectors = sectorsOf(spaces, width, height);

  for (const { space, box } of sectors) {
    const leads = leadsIn(fleet, space);
    const slots = slotsIn(box, leads.length);
    leads.forEach((lead, i) => {
      const slot = slots[i];
      const scale = Math.min(1.5, Math.max(0.5, Math.min(slot.w / 260, slot.h / 230)));
      const helpers = helpersOf(fleet, lead);
      const center = { x: slot.x + slot.w / 2, y: slot.y + slot.h * (helpers.length ? 0.6 : 0.45) };
      const r = 26 * scale;
      const below = slot.y + slot.h - (center.y + r * LABEL_AT);
      places.set(lead.id, { ...center, r, label: { width: Math.min(200, slot.w - 8), lines: Math.min(3, Math.max(1, Math.floor((below - NAME_PX) / LINE_PX) + 1)) } });
      const rx = Math.min(slot.w * 0.38, slot.h * 0.95);
      const spots = orbit(center, rx, slot.h * 0.42, helpers.length);
      // The arc they share, or less where they'd reach into the next agent's room.
      const share = Math.min((ARC * rx) / helpers.length, 2 * (slot.w / 2 - Math.max(0, ...spots.map((s) => Math.abs(s.x - center.x)))) );
      const label = { width: Math.min(160, Math.max(40, share)), lines: 1 };
      helpers.forEach((helper, k) => places.set(helper.id, { ...spots[k], r: 14 * scale, label }));
    });
  }
  return { sectors, places };
}

/**
 * The body nearest to `from` in a direction, [x, y] with a step on one axis. It
 * stays where it is when there is none that way, and starts at the first body.
 */
export function neighbour(places, from, [dx, dy]) {
  const here = places.get(from);
  if (!here) return places.keys().next().value ?? null;
  let best = { id: from, cost: Infinity };
  for (const [id, { x, y }] of places) {
    const along = (x - here.x) * dx + (y - here.y) * dy;
    const aside = Math.abs((x - here.x) * dy) + Math.abs((y - here.y) * dx);
    // Straight ahead beats near but off to the side.
    const cost = along + aside * 2;
    if (along > 1 && cost < best.cost) best = { id, cost };
  }
  return best.id;
}

const WORDS_PX = 75; // Half of what's usually written under a body.

/**
 * The left edge for a label `width` wide on the line between two bodies in a map `w` wide: centered on
 * it, or beside it when one is below the other, where the upper one's own words are.
 */
export function clashLeft(from, to, width, w) {
  const middle = (from.x + to.x) / 2;
  if (Math.abs(from.x - to.x) >= Math.abs(from.y - to.y)) return middle - width / 2;
  const right = middle + WORDS_PX;
  return right + width <= w ? right : middle - WORDS_PX - width;
}
