// Read the trunk first so a commit shared by several branches appears once.
// Exclude published history in Git even when the request predates the range.

import { READ, git, trunkOf } from "./repo.js";
import { eachOf } from "./worktreestate.js";

const lines = (text) => text.split("\n").filter(Boolean);
const oid = (hash) => /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(hash);

async function branches(repo, trees, range) {
  const trunk = await trunkOf(repo);
  const refs = trees.filter((t) => t.head).map(({ branch, head }) => ({ branch: branch ?? "Detached checkout", head }));
  const checked = new Set(refs.map((r) => r.branch));
  const format = "%(refname:strip=2)%09%(objectname)%09%(committerdate:unix)";
  for (const line of lines(await git(repo, [...READ, "for-each-ref", "--format=" + format, "refs/heads"]))) {
    const [branch, head, seconds] = line.split("\t");
    if (!checked.has(branch) && Number(seconds) * 1000 >= range.from) refs.push({ branch, head });
  }
  if (trunk) refs.unshift({ branch: trunk.name, head: trunk.ref });
  return { trunk, refs };
}

export async function branchLog(repo, trees, range, requests = [], missing = new Set()) {
  const { trunk, refs } = await branches(repo, trees, range);
  const logs = await eachOf(refs, async ({ branch, head }) => {
    const revisions = [head];
    if (trunk && head !== trunk.ref) revisions.push("^" + trunk.ref);
    for (const request of requests.filter((p) => p.branch === branch)) {
      const known = oid(request.head) && await git(repo, [...READ, "cat-file", "-e", request.head + "^{commit}"]).then(() => true, () => false);
      if (!known) {
        missing.add("pull request heads (matching branches omitted)");
        return [];
      }
      revisions.push("^" + request.head);
    }
    // Keep newer merge parents until matching is done, even for Yesterday.
    const args = [...READ, "log", "--format=%H%x09%P%x09%ct%x09%an%x09%s",
      "--since=@" + range.from / 1000, ...revisions, "--"];
    return lines(await git(repo, args)).map((line) => {
      const [hash, parents, seconds, author, ...subject] = line.split("\t");
      return { branch, hash, parents: parents.split(" ").filter(Boolean), at: Number(seconds) * 1000, author, subject: subject.join(" ") };
    });
  });
  const unique = new Map();
  for (const commit of logs.flat()) if (!unique.has(commit.hash)) unique.set(commit.hash, commit);
  return [...unique.values()];
}
