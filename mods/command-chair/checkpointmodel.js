// Which turns need a checkpoint, which snapshots to forget and when to offer restore.

export const starts = ({ kind, body, previous }) =>
  (kind === "start" || kind === "launch") && previous !== "blocked" && !body.inside && body.status === "working";

export function expired(rows, now) {
  const counts = new Map();
  return rows.filter(({ id, at, gone }) => {
    if (gone || now - at > 7 * 86400000) return true;
    counts.set(id, (counts.get(id) ?? 0) + 1);
    return counts.get(id) > 20;
  });
}

export function refusal(now, saved, agents) {
  if (now.head !== saved.head) return "The commit changed. You can still read the diff.";
  if (now.branch !== saved.branch) return "Another branch is checked out. Switch back first.";
  if (saved.during) return "Saved during a Git operation. You can still read the diff.";
  if (agents.some((a) => ["working", "blocked"].includes(a.status))) return "Wait for the agent to finish first.";
  return "";
}

/** The question before Git gets to see files it ignores now. */
export function uncovering(names) {
  const shown = names.slice(0, 5).join(", ") + (names.length > 5 ? ` and ${names.length - 5} more` : "");
  return `Git ignores ${shown} now and won't after going back, so an agent could commit what's inside. Go back anyway?`;
}

export const when = (at) => new Date(at).toLocaleString();
