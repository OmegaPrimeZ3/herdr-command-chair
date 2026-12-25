// The four looks: every color Command Chair names, and how one is put on the
// layout. Pure.

/** No color at all, for a frame or a fill that isn't there. */
export const CLEAR = "#00000000";

/** `color` with this alpha, two hex digits. */
export const tint = (color, alpha) => color && `${color.slice(0, 7)}${alpha}`;

// `colors` and `theme` go on the layout; the rest is what the map draws itself.
// `sky` is also what tools/build-art.mjs draws the background from.
export const LOOKS = [
  {
    id: "deep", name: "Deep space", theme: "graphite", border: 1,
    colors: {
      background: "#080d18", canvas: "#050914", chrome: "#050914", surface: "#0a101e", popover: "#0e1628",
      raised: "#131d33", hover: "#9cc3ff12", selected: "#16233f", border: "#1a2742", input: "#2a3b5e",
      foreground: "#e6eeff", terminal_foreground: "#dbe5f7", muted: "#9fb0cf", dim: "#8091b3",
      accent: "#4cc9ff", solid: "#4cc9ff", solid_foreground: "#04121f", selection: "#1f4a78",
      working: "#4cc9ff", blocked: "#ff5470", done: "#5ff0b0", idle: "#7f8fb5", unknown: "#8d7bd8",
    },
    sky: { art: "sky", base: "#050914", clouds: [["#1b4b8f", 0.34], ["#3b2a86", 0.3], ["#0c6b7d", 0.24]], stars: ["#8fd8ff", "#dfe8ff"] },
    map: {
      sector: "#9cc3ff14", sectorHover: "#9cc3ff08", orb: "#070d1cf2", orbHover: "#14213df2",
      glow: { live: 0.8, quiet: 0.35 }, beam: 1, ring: { live: 1, quiet: 0.4 }, link: { live: 0.55, quiet: 0.22 },
    },
  },
  {
    id: "ember", name: "Ember", theme: "graphite", border: 1,
    colors: {
      background: "#140d09", canvas: "#0f0906", chrome: "#0f0906", surface: "#19100b", popover: "#20150e",
      raised: "#291b11", hover: "#ffc98a12", selected: "#35220f", border: "#3a2718", input: "#543820",
      foreground: "#fbeee0", terminal_foreground: "#f2e3d3", muted: "#cdb49c", dim: "#a9917a",
      accent: "#ffb347", solid: "#ffb347", solid_foreground: "#1c0f03", selection: "#62390f",
      working: "#ffb347", blocked: "#ff6b61", done: "#d4f59a", idle: "#9b8c80", unknown: "#c39be8",
    },
    sky: { art: "sky-ember", base: "#0f0906", clouds: [["#7a3310", 0.28], ["#5c1f1a", 0.28], ["#6b4a0c", 0.2]], stars: ["#ffd9a0", "#fff1e0"] },
    map: {
      sector: "#ffc98a1c", sectorHover: "#ffc98a0a", orb: "#120b07f2", orbHover: "#2e1d10f2",
      glow: { live: 0.75, quiet: 0.3 }, beam: 1, ring: { live: 1, quiet: 0.45 }, link: { live: 0.55, quiet: 0.25 },
    },
  },
  {
    id: "daylight", name: "Daylight", theme: "paper", border: 1,
    colors: {
      background: "#fbfcfe", canvas: "#edf1f7", chrome: "#e6ebf3", surface: "#f7f9fc", popover: "#ffffff",
      raised: "#eaeff6", hover: "#1b3a6b0f", selected: "#dbe6f4", border: "#c3cedd", input: "#cdd8e8",
      foreground: "#101a2b", terminal_foreground: "#15202f", muted: "#35435a", dim: "#4c5a72",
      accent: "#0a558f", solid: "#0a558f", solid_foreground: "#ffffff", selection: "#c4dbf7",
      working: "#073f6e", blocked: "#8f140e", done: "#06331f", idle: "#596275", unknown: "#5d3fa3",
    },
    sky: { art: "sky-daylight", base: "#edf1f7", clouds: [["#b9d0ee", 0.3], ["#cfc6ec", 0.25], ["#bfe0e2", 0.25]], stars: ["#5b7299", "#8a9bb8"] },
    map: {
      sector: "#33507a55", sectorHover: "#1b3a6b0a", orb: "#fffffff2", orbHover: "#dbe6f4f2",
      glow: { live: 0.3, quiet: 0.14 }, beam: 0.55, ring: { live: 1, quiet: 0.65 }, link: { live: 0.8, quiet: 0.45 },
    },
  },
  {
    id: "contrast", name: "High contrast", theme: "ink", border: 2,
    colors: {
      background: "#000000", canvas: "#000000", chrome: "#000000", surface: "#000000", popover: "#000000",
      raised: "#121212", hover: "#ffffff1c", selected: "#002b5c", border: "#8c8c8c", input: "#4d4d4d",
      foreground: "#ffffff", terminal_foreground: "#ffffff", muted: "#ffffff", dim: "#cfcfcf",
      accent: "#5ad7ff", solid: "#ffffff", solid_foreground: "#000000", selection: "#0050a8",
      working: "#5cd6ff", blocked: "#ff7066", done: "#a8ffa8", idle: "#989898", unknown: "#d9a3ff",
    },
    sky: { art: "sky-contrast", base: "#000000", clouds: [], stars: ["#5a5a5a", "#404040"] },
    map: {
      sector: "#ffffff80", sectorHover: "#ffffff14", orb: "#000000f2", orbHover: "#262626f2",
      glow: { live: 0.45, quiet: 0.2 }, beam: 1, ring: { live: 1, quiet: 0.85 }, link: { live: 1, quiet: 0.7 },
    },
  },
];

const isLight = (color = "") => [1, 3, 5].reduce((sum, i) => sum + parseInt(color.slice(i, i + 2), 16), 0) > 382;

/** The look these theme colors come from. A theme of the person's own gets the closest in lightness. */
export function currentLook(colors) {
  const canvas = colors.canvas?.slice(0, 7).toLowerCase();
  return LOOKS.find((look) => look.colors.canvas === canvas) ?? LOOKS.find((look) => look.id === (isLight(canvas) ? "daylight" : "deep"));
}

const sized = (border, width) => border && { ...border, width };

function framed(node, width) {
  const pane = node.content?.pane;
  return {
    ...node,
    ...(node.border && { border: sized(node.border, width) }),
    ...(pane && { content: { ...node.content, pane: { ...pane, border: sized(pane.border, width), focus: sized(pane.focus, width) } } }),
    ...(node.children && { children: node.children.map((child) => framed(child, width)) }),
  };
}

/** Whether the tree holds this mod's map: a look goes on no other layout. */
export function hasMap(node) {
  const { mod, props } = node?.content ?? {};
  return (mod === "command-chair" && props?.role === "map") || Boolean(node?.children?.some(hasMap));
}

/** A copy of the layout tree in this look. */
export function restyled(tree, { theme, colors, border }) {
  return { ...framed(tree, border), theme, colors: { ...colors } };
}
