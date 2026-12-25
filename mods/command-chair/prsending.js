// Reviews on their way to the forge, in shared state, so every dialog knows one is
// being sent, or may have been, and none sends it again unasked.

import { setShared, shared } from "herdr";

const KEPT = "command-chair.prsending"; // By pull request: { id, at, status, said, body, items, lastSent }.
const MAX_KEPT = 20;
// Longer than a send can take. One still "sending" after it was cut off, as by the app quitting.
export const SEND_MS = 120000;

export const sendingFor = (key) => shared(KEPT)?.[key] ?? null;

export function keepSending(key, entry) {
  const others = Object.entries(shared(KEPT) ?? {}).filter(([k]) => k !== key);
  const open = ([, e]) => e.status === "sending" || e.status === "unknown";
  // Those still open are never dropped to make room.
  const settled = others.filter((o) => !open(o)).slice(-MAX_KEPT);
  // The last one that arrived is remembered through later tries.
  const lastSent = entry.status === "sent" ? entry.id : entry.lastSent ?? sendingFor(key)?.lastSent;
  setShared(KEPT, Object.fromEntries([...others.filter(open), ...settled, [key, { ...entry, lastSent }]]));
}

/**
 * "sending", "unknown" (nobody here knows whether it arrived), "sent", "refused", or
 * null for none. Only after the last two, or none, may one be sent.
 */
export function phaseOf(entry, now = Date.now()) {
  if (!entry) return null;
  return entry.status === "sending" && now - entry.at >= SEND_MS ? "unknown" : entry.status;
}
