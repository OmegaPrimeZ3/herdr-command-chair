// An issue's branch carries its key, `issue/<key>/<title>`, and that name is the
// only record of which worktree and which agent belong to which issue. Pure.

export function branchFor(issue) {
  const key = String(issue.key).replace(/[^\w-]/g, "");
  const words = issue.title.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40).replace(/^-+|-+$/g, "");
  return `issue/${key}/${words || "work"}`;
}

/** The key as its tracker writes it ("#12", "PROJ-7"), or null for any other branch. */
export function issueKeyOf(branch) {
  const key = /^issue\/([\w-]+)\/./.exec(branch ?? "")?.[1];
  if (!key) return null;
  return /^\d+$/.test(key) ? `#${key}` : key;
}
