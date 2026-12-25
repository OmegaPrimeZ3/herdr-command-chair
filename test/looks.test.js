import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { CLEAR, LOOKS, currentLook, restyled, tint } from "../mods/command-chair/looks.js";

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const linear = (v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const contrast = (a, b) => {
  const [hi, lo] = [a, b].map((c) => luminance(rgb(c).map(linear))).sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
/** `top` at `alpha` over `under`. */
const over = (top, alpha, under) => `#${rgb(top).map((v, i) => Math.round(v * alpha + rgb(under)[i] * (1 - alpha)).toString(16).padStart(2, "0")).join("")}`;
/** A color with alpha, as #rrggbbaa, over another. */
const veiled = (color, under) => over(color.slice(0, 7), parseInt(color.slice(7), 16) / 255, under);

/** Every background text is drawn on, by name. */
function backgrounds({ colors, sky, map }) {
  const flat = Object.fromEntries(["background", "canvas", "chrome", "surface", "popover", "raised"].map((n) => [n, colors[n]]));
  for (const name of Object.keys(flat)) flat[`hover on ${name}`] = veiled(colors.hover, colors[name]);
  sky.clouds.forEach(([color, alpha], i) => { flat[`cloud ${i}`] = over(color, alpha, sky.base); });
  flat.orb = veiled(map.orb, colors.canvas);
  flat["simulation key hint"] = veiled(tint(colors.canvas, "cc"), sky.base);
  return flat;
}

for (const look of LOOKS) {
  const c = look.colors;

  test(`${look.name}: text meets 4.5:1 wherever it's drawn`, () => {
    const low = [];
    const check = (text, where, under) => {
      const ratio = contrast(c[text], under);
      if (ratio < 4.5) low.push(`${text} on ${where}: ${ratio.toFixed(2)}`);
    };
    for (const [where, under] of Object.entries(backgrounds(look))) {
      for (const text of ["foreground", "muted", "dim", "accent", "working", "blocked", "done"]) check(text, where, under);
      // Status words aren't written on a row under the pointer in a raised card, nor on a selected one.
      if (where !== "hover on raised") for (const text of ["idle", "unknown"]) check(text, where, under);
    }
    for (const text of ["foreground", "muted", "dim", "accent", "working", "blocked", "done"]) check(text, "selected", c.selected);
    // A diff's added and removed lines, each in its own color on a tint of it.
    for (const text of ["done", "blocked"]) check(text, `diff ${text}`, veiled(tint(c[text], "14"), c.popover));
    check("foreground", "input", c.input); // The count badge.
    check("foreground", "selection", c.selection);
    check("solid_foreground", "solid", c.solid);
    check("terminal_foreground", "background", c.background);
    assert.deepEqual(low, []);
  });

  // Machado et al. 2009, deuteranopia at full strength.
  test(`${look.name}: state colors differ in lightness for red-green blindness`, () => {
    const matrix = [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]];
    const lightness = (hex) => {
      const l = rgb(hex).map(linear);
      const y = luminance(matrix.map((row) => Math.min(1, Math.max(0, row[0] * l[0] + row[1] * l[1] + row[2] * l[2]))));
      return 116 * Math.cbrt(y) - 16;
    };
    const states = ["working", "blocked", "done", "idle"];
    const close = states.flatMap((a, i) => states.slice(i + 1)
      .map((b) => [a, b, Math.abs(lightness(c[a]) - lightness(c[b]))])
      .filter(([, , apart]) => apart < 6)
      .map(([x, y, apart]) => `${x}/${y}: ${apart.toFixed(1)}`));
    assert.deepEqual(close, []);
  });
}

const layout = JSON.parse(readFileSync(new URL("../layouts/command-chair.json", import.meta.url), "utf8"));

test("there are four looks, and the first is the layout as it ships", () => {
  assert.deepEqual(LOOKS.map((l) => l.name), ["Deep space", "Ember", "Daylight", "High contrast"]);
  assert.deepEqual(restyled(layout, LOOKS[0]), layout);
  assert.ok(LOOKS.every((l) => Object.keys(l.colors).join() === Object.keys(layout.colors).join()));
});

const borders = (node) => [node.border, node.content?.pane?.border, node.content?.pane?.focus, ...(node.children ?? []).flatMap(borders)].filter(Boolean);

test("a look changes the colors, theme and border widths, and nothing else", () => {
  const before = structuredClone(layout);
  const contrasted = restyled(layout, LOOKS[3]);
  assert.deepEqual(layout, before);
  assert.equal(contrasted.colors.canvas, "#000000");
  assert.ok(borders(contrasted).length > 5 && borders(contrasted).every((b) => b.width === 2));
  assert.deepEqual(restyled(contrasted, LOOKS[0]), layout);
  assert.equal(restyled(layout, LOOKS[2]).theme, "paper");
});

test("the look shown is told from the theme's colors", () => {
  for (const look of LOOKS) assert.equal(currentLook(look.colors), look);
  assert.equal(currentLook({}), LOOKS[0]);
  assert.equal(currentLook({ canvas: "#FAFAFA" }).name, "Daylight"); // Someone's own light theme.
  assert.equal(currentLook({ canvas: "#101010" }).name, "Deep space");
});

test("a tint keeps the color and sets its alpha", () => {
  assert.equal(tint("#4cc9ffff", "55"), "#4cc9ff55");
  assert.equal(tint(undefined, "55"), undefined);
  assert.equal(CLEAR.length, 9);
});

test("no module but looks.js names a color", () => {
  const folder = new URL("../mods/command-chair/", import.meta.url);
  const found = readdirSync(folder, { recursive: true })
    .filter((file) => file.endsWith(".js") && file !== "looks.js")
    .filter((file) => /#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?\b/.test(readFileSync(new URL(file, folder), "utf8")));
  assert.deepEqual(found, []);
});
