// Who can be sent a message, and what came of sending it.
// Pure functions with no Herdr imports, so `npm test` can run them in Node.

const ASKING = "Needs an answer first";

/** Why this one can't be sent anything, or null. Text typed at a question would answer it. */
export function whyNot(body) {
  if (body.inside) return "Runs inside its agent: message that one";
  if (body.status === "blocked") return ASKING;
  // A helper that reports nothing may be asking something, and hc couldn't tell.
  if (!body.hasPane && body.status === "unknown") return "Doesn't say whether it's waiting for an answer";
  return null;
}

/** What `hc` said went wrong, from the JSON it prints. */
export function hcError(stderr) {
  try {
    const { kind, message } = JSON.parse(stderr).error;
    return kind === "blocked" ? ASKING : message;
  } catch {
    return stderr.trim() || "Herdr didn't say what went wrong.";
  }
}

/** Sends to all at once with `send(id)`. Resolves with [{ body, error }], where null means it got it. */
export function deliver(bodies, send) {
  return Promise.all(bodies.map(async (body) => {
    try {
      const refused = whyNot(body);
      if (refused) throw new Error(refused);
      await send(body.id);
      return { body, error: null };
    } catch (e) {
      return { body, error: String(e?.message ?? e) };
    }
  }));
}

export const missed = (results) => results.filter((r) => r.error !== null);

export function summary(results) {
  return `${results.length - missed(results).length} of ${results.length} got it. Send again tries only the ones still ticked.`;
}

/** Who to list: the one the box was opened for first, and any that exited since it was sent to. */
export function listed(everyone, first, results) {
  const fleet = everyone.filter((b) => !b.inside);
  const here = new Set(fleet.map((b) => b.id));
  const gone = results.map((r) => r.body).filter((b) => !here.has(b.id));
  return [...fleet.filter((b) => b.id === first), ...fleet.filter((b) => b.id !== first), ...gone];
}
