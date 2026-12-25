// Draws the mod's art. Everything but the skies is a mask that Herdr tints with
// a theme color, so one file serves every status. Run with `npm run art`.
import { writeFileSync } from "node:fs";
import { LOOKS } from "../mods/command-chair/looks.js";

const OUT = new URL("../mods/command-chair/art/", import.meta.url);
const save = (name, svg) => writeFileSync(new URL(`${name}.svg`, OUT), `${svg.trim()}\n`);
const mask = (size, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" fill="none">${body}</svg>`;

// A fixed seed keeps the sky the same on every build.
let seed;
const random = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};

// Each look has its own sky: its ground, clouds and two star colors.
function sky(w, h, count, { base, clouds, stars: [tinted, white] }) {
  seed = 20261224;
  const stars = Array.from({ length: count }, () => {
    const bright = random() > 0.93;
    const r = bright ? 1.3 : 0.45 + random() * 0.4;
    const color = random() > 0.75 ? tinted : white;
    return `<circle cx="${(random() * w).toFixed(1)}" cy="${(random() * h).toFixed(1)}" r="${r.toFixed(2)}" fill="${color}" fill-opacity="${(bright ? 0.8 : 0.15 + random() * 0.4).toFixed(2)}"/>`;
  }).join("");
  const spots = [[0.24, 0.3, 620], [0.68, 0.6, 720], [0.48, 0.12, 460]];
  const ids = clouds.map((_, i) => "abc"[i]);
  const gradients = clouds.map(([color, alpha], i) => {
    const [x, y, r] = spots[i];
    return `<radialGradient id="${ids[i]}" gradientUnits="userSpaceOnUse" cx="${w * x}" cy="${h * y}" r="${r}"><stop offset="0" stop-color="${color}" stop-opacity="${alpha}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<defs>${gradients.join("")}</defs>
<rect width="${w}" height="${h}" fill="${base}"/>${ids.map((id) => `<rect width="${w}" height="${h}" fill="url(#${id})"/>`).join("")}
${stars}</svg>`;
}

for (const look of LOOKS) save(look.sky.art, sky(2560, 1440, 620, look.sky));

save("glow", mask(128, `<defs><radialGradient id="g"><stop offset="0" stop-color="#000" stop-opacity="0.75"/><stop offset="0.35" stop-color="#000" stop-opacity="0.32"/><stop offset="0.7" stop-color="#000" stop-opacity="0.08"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient></defs><circle cx="64" cy="64" r="64" fill="url(#g)"/>`));

// Light on one side only, so that turning it reads as a beam going round. It keeps
// off the body in the middle, and inside the circle, where turning can't cut it.
save("beam", mask(128, `<defs><radialGradient id="b" cx="64" cy="37" r="26" gradientTransform="translate(64 37) scale(1.25 1) translate(-64 -37)" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#000" stop-opacity="0.8"/><stop offset="0.4" stop-color="#000" stop-opacity="0.36"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient><mask id="m"><rect width="128" height="128" fill="#fff"/><circle cx="64" cy="64" r="26" fill="#000"/></mask></defs><circle cx="64" cy="64" r="62" fill="url(#b)" mask="url(#m)"/>`));

// Two sweeps and a fine tick ring: reads as machinery when it turns.
save("ring", mask(128, `<circle cx="64" cy="64" r="60" stroke="#000" stroke-opacity="0.45" stroke-width="2" stroke-dasharray="1.5 7.925"/><path d="M64 10a54 54 0 0 1 54 54" stroke="#000" stroke-width="3" stroke-linecap="round"/><path d="M64 118a54 54 0 0 1-46.8-27" stroke="#000" stroke-width="3" stroke-linecap="round"/>`));

save("reticle", mask(128, `<g stroke="#000" stroke-width="3.5" stroke-linecap="round"><path d="M6 28V14a8 8 0 0 1 8-8h14"/><path d="M100 6h14a8 8 0 0 1 8 8v14"/><path d="M122 100v14a8 8 0 0 1-8 8h-14"/><path d="M28 122H14a8 8 0 0 1-8-8v-14"/></g>`));

const icon = (body) => mask(24, `<g stroke="#000" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</g>`);
save("expand", icon(`<path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"/>`));
save("shrink", icon(`<path d="M20 10h-6V4M14 10l7-7M4 14h6v6M10 14l-7 7"/>`));
save("logo", icon(`<circle cx="12" cy="12" r="2.5"/><ellipse cx="12" cy="12" rx="10" ry="4.5" transform="rotate(-30 12 12)"/>`));
save("branch", icon(`<circle cx="6" cy="5" r="2.5"/><circle cx="6" cy="19" r="2.5"/><circle cx="18" cy="8" r="2.5"/><path d="M6 7.5v9M18 10.5c0 4-6 3.5-11 6"/>`));
save("issue", icon(`<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="1.5"/>`));
save("board", icon(`<path d="M5 5v14M12 5v8M19 5v11" stroke-width="4"/>`));
save("map", icon(`<circle cx="12" cy="12" r="2.2" fill="#000"/><circle cx="18.9" cy="6.2" r="1.5" fill="#000"/><circle cx="7.5" cy="19.8" r="1.5" fill="#000"/><path d="M14.6 3.4A9 9 0 0 0 3.4 14.8M20.9 11.2A9 9 0 0 1 12.4 21"/>`));
save("timeline", icon(`<path d="M5 6h8M9 12h10M6 18h7" stroke-width="4"/>`));
save("wall", icon(`<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z"/>`));
save("launch", icon(`<circle cx="12" cy="12" r="9"/><path d="M7 12h10M12 7v10"/>`));
save("message", icon(`<path d="M4 5h16v11H10l-5 4v-4H4z"/>`));
save("refresh", icon(`<path d="M20 12a8 8 0 1 1-2.5-5.8M20 3v5h-5"/>`));
save("tune", icon(`<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>`));
save("gear", icon(`<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="7"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M19.1 4.9 17 7M7 17l-2.1 2.1"/>`));
save("person", icon(`<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.5 3.5-7 8-7s8 2.5 8 7"/>`));
save("down", icon(`<path d="M12 5v14M6 13l6 6 6-6"/>`));
save("up", icon(`<path d="M12 19V5M6 11l6-6 6 6"/>`));
save("more", icon(`<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3"/>`));
save("plus", icon(`<path d="M12 5v14M5 12h14"/>`));
save("minus", icon(`<path d="M5 12h14"/>`));
save("help", icon(`<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7M12 17h.01"/>`));

// An agent's state by shape, for lists and for the mark on its body.
const state = (name, body) => save(`state-${name}`, mask(24, body));
const stroke = 'stroke="#000" stroke-linecap="round" stroke-linejoin="round" fill="none"';
state("working", `<circle cx="12" cy="12" r="12" fill="#000"/>`);
state("blocked", `<rect x="8.5" y="1" width="7" height="14" rx="3.5" fill="#000"/><circle cx="12" cy="20" r="4" fill="#000"/>`);
state("error", `<path d="M4 4l16 16M20 4L4 20" ${stroke} stroke-width="6"/>`);
state("done", `<path d="M3 13l6 6L21 6" ${stroke} stroke-width="6"/>`);
state("idle", `<circle cx="12" cy="12" r="9" ${stroke} stroke-width="5"/>`);
state("unknown", `<rect x="3" y="3" width="18" height="18" rx="3" fill="#000"/>`);
