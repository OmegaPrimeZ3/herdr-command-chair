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

/** First in line for all its possible recipients, unless already running. */
export function nextSends(queue) {
  const ready = [];
  const busy = new Set();
  for (const job of queue) {
    // A branch can have several candidates until Git rules out nested checkouts.
    const addresses = Array.isArray(job.to) ? job.to : [job.to];
    const wait = addresses.some(id => busy.has(id));
    for (const id of addresses) busy.add(id);
    if (!wait && !job.running) ready.push(job);
  }
  return ready;
}

/** Recipient order can change as agents move in the list. */
export const messageKey = (text, ids) => JSON.stringify([text, [...ids].sort()]);

/** Each recipient gets a job. The last one keeps the result for the whole message. */
export function deliver(bodies, send, post, keep) {
  const results = [];
  let left = bodies.length;
  const jobs = bodies.map((body, i) => post({
    to: body.id,
    work() {
      const refused = whyNot(body);
      if (refused) throw new Error(refused);
      return send(body.id);
    },
    onDone(error, unknown = false) {
      results[i] = { body, error, unknown };
      if (--left === 0) keep(results);
    },
  }));
  return Promise.all(jobs).then(() => results);
}

export const missed = (results) => results.filter((r) => r.error !== null);

export function summary(results) {
  if (results.some(r => r.unknown)) return "Check the agent before sending again.";
  return `${results.length - missed(results).length} of ${results.length} got it. Send again tries only the ones still ticked.`;
}

/** Who to list: the one the box was opened for first, and any that exited since it was sent to. */
export function listed(everyone, first, results) {
  const fleet = everyone.filter((b) => !b.inside);
  const here = new Set(fleet.map((b) => b.id));
  const gone = results.map((r) => r.body).filter((b) => !here.has(b.id));
  return [...fleet.filter((b) => b.id === first), ...fleet.filter((b) => b.id !== first), ...gone];
}
