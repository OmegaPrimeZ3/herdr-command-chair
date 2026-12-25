// Reviews on their way to the forge, in shared state, so every dialog knows one
// is being sent and none sends it twice.

import { setShared, shared } from "herdr";

const KEPT = "command-chair.prsending"; // By pull request: { id, at, status, said, pr, review, body, items }.
const MAX_KEPT = 20;
// Longer than a send can take. One still "sending" after it was cut off, as by the app quitting.
const SEND_MS = 120000;

export const sendingFor = (key) => shared(KEPT)?.[key] ?? null;

export function keepSending(key, entry) {
  const others = Object.entries(shared(KEPT) ?? {}).filter(([k]) => k !== key);
  setShared(KEPT, Object.fromEntries([...others, [key, entry]].slice(-MAX_KEPT)));
}

/**
 * "sending", "lost" (nobody knows whether it arrived), "sent", "refused", or null for
 * none. Only after the last three, or none, may one be sent.
 */
export function phaseOf(entry, now = Date.now()) {
  if (!entry) return null;
  return entry.status === "sending" && now - entry.at >= SEND_MS ? "lost" : entry.status;
}
