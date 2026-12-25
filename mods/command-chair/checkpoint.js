// Private Git commits. Only the final restore step writes the checkout or its index.

import { GUARDS } from "./checkpointguard.js";
import { expired, refusal, when } from "./checkpointmodel.js";
import { must } from "./repo.js";

const PREFIX = "refs/command-chair/checkpoints";
const LIMIT = 20000;
function remaining(deadline) {
  const ms = deadline - Date.now();
  if (ms <= 0) throw new Error("Checkpoint stopped after 20 seconds.");
  return ms;
}
const run = (repo, script, args, timeout = LIMIT) =>
  must("bash", ["-c", script, "checkpoint", ...args], { cwd: repo.root, on: repo.on, timeout });

// Keep paths NUL-separated and inside the process, including names QuickJS can't decode.
const BASE = `
set -eo pipefail
export GIT_AUTHOR_NAME="Command Chair" GIT_AUTHOR_EMAIL=checkpoint@example.invalid
export GIT_COMMITTER_NAME="$GIT_AUTHOR_NAME" GIT_COMMITTER_EMAIL="$GIT_AUTHOR_EMAIL"
g() { git --literal-pathspecs --no-optional-locks -c core.hooksPath=/dev/null -c commit.gpgSign=false -c core.fsmonitor=false "$@"; }
fail() { echo "$1" >&2; exit 1; }
dir=$(g rev-parse --absolute-git-dir)
common=$(g rev-parse --path-format=absolute --git-common-dir)
${GUARDS}
prefix=${PREFIX}/$id
head() { g rev-parse --verify -q HEAD || echo unborn; }
operation() {
  for file in MERGE_HEAD CHERRY_PICK_HEAD REVERT_HEAD BISECT_START rebase-apply rebase-merge sequencer index.lock; do
    if [ -e "$dir/$file" ]; then echo "Finish the Git operation first."; return; fi
  done
}
`;

const SNAPSHOT = BASE + `
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
base=$(head)
refname=$(branch)
export GIT_INDEX_FILE="$tmp/index"
if [ -f "$dir/index" ]; then
  cp -p "$dir/index" "$tmp/original"
  cp -p "$tmp/original" "$GIT_INDEX_FILE"
fi
g ls-files -u > "$tmp/unmerged"
[ ! -s "$tmp/unmerged" ] || fail "Finish the Git operation first."
g ls-files -v > "$tmp/flags"
if grep -Eq '^[a-zS] ' "$tmp/flags"; then
  fail "Git skips files here. Check for sparse checkout or files marked unchanged."
fi
rules_now=$(rules)
latest=$(g for-each-ref --count=1 --sort=-refname --format='%(refname) %(subject)' "$prefix")
if [ -n "$latest" ]; then
  read -r previous _ _ prior_rules _ <<< "$latest"
  if [[ "\${previous##*/}" > "$(( ($(date +%s) - 604800) * 1000 ))" ]] && [ "$prior_rules" != "$rules_now" ]; then
    fail "Ignore rules changed. Restore the previous ignore rules first."
  fi
fi
staged=$(g write-tree)
# write-tree omits intent-to-add entries, including ones no longer on disk.
g ls-files -z > "$tmp/index-paths"
g ls-tree -rz --name-only "$staged" > "$tmp/tree-paths"
cmp -s "$tmp/index-paths" "$tmp/tree-paths" || fail "Stage or unstage files marked with git add -N first."
: > "$tmp/skipped"
g ls-files --others --exclude-standard -z > "$tmp/new"
: > "$tmp/include"
while IFS= read -r -d '' path; do
  if [ -L "$path" ] || [ -f "$path" ]; then
    if [ ! -L "$path" ] && [ "$(wc -c < "$path")" -gt 20000000 ]; then
      printf '%s\\0' "$path" >> "$tmp/skipped"
    else
      printf '%s\\0' "$path" >> "$tmp/include"
    fi
  fi
done < "$tmp/new"
omitted=$(g hash-object --no-filters "$tmp/skipped")
[ "$(rules)" = "$rules_now" ] || fail "Ignore rules changed. Open Checkpoints again."
g add -u
if [ -s "$tmp/include" ]; then g add -A --pathspec-from-file="$tmp/include" --pathspec-file-nul; fi
tree=$(g write-tree)
bytes=$(conversion current)
[ "$refname" = "$(branch)" ] && [ "$base" = "$(head)" ] || fail "The commit changed. Open Checkpoints again."
`;

const PREFLIGHT = `
preflight() {
  local target_bytes path
  GIT_INDEX_FILE="$tmp/target" g read-tree "$1"
  target_bytes=$(GIT_INDEX_FILE="$tmp/target" conversion target)
  [ "$target_bytes" = "$2" ] || fail "Git filters changed. Check the conversion first."
  # read-tree can overwrite an ignored file, even one blocking a parent folder.
  g diff --no-ext-diff --no-renames --name-only --diff-filter=A -z "$tree" "$1" > "$tmp/added"
  while IFS= read -r -d '' path; do
    if [ ! -L "$path" ] && [ -d "$path" ]; then
      g ls-files --others -z -- "$path" > "$tmp/outside"
      [ ! -s "$tmp/outside" ] || fail "Move the files left out of $path aside first."
    fi
    while [ "$path" != . ]; do
      if [ -L "$path" ] || [ -f "$path" ]; then
        g ls-files --error-unmatch -- "$path" >/dev/null 2>&1 || fail "Move $path aside first."
      fi
      case "$path" in
        */*) path=\${path%/*} ;;
        *) break ;;
      esac
    done
  done < "$tmp/added"
  g diff --no-ext-diff --raw --no-renames "$tree" "$1" > "$tmp/modes"
  if grep -Eq '^:160000 |^:[0-9]+ 160000 ' "$tmp/modes"; then fail "Restore the submodule separately first."; fi
}
`;

const READ = SNAPSHOT + PREFLIGHT + `
if [ "$1" = restore ]; then
  if [ "$bytes" = lossy ] || [ "$3" = lossy ]; then fail "A Git filter or conversion changes file bytes. Restore manually."; fi
  [ "$refname" = "$4" ] && [ "$base" = "$5" ] && [ "$tree" = "$7" ] && [ "$staged" = "$8" ] ||
    fail "The checkout changed. Open Checkpoints again."
  [ "$omitted" = "$6" ] || fail "Files left out for exceeding 20 MB changed. Move them back first."
  preflight "$2" "$3"
fi
cat "$tmp/skipped"
printf '\\0%s\\t%s\\t%s\\t%s\\t%s\\t%s\\t%s\\t%s\\t%s\\n' "$id" "$base" "$tree" "$staged" "$refname" "$rules_now" "$omitted" "$bytes" "$(operation)"
g for-each-ref --sort=-refname --format='%(refname)%09%(objectname)%09%(tree)%09%(subject)' ${PREFIX} |
while IFS=$'\\t' read -r ref hash saved subject; do
  folder=\${ref%/*}
  owner=\${folder##*/}
  state=other
  if [ "$folder" = "$prefix" ]; then
    state=0
    if [ "$1" = list ]; then state=$(g diff --no-ext-diff --no-renames --name-only -z "$saved" "$tree" | tr -cd '\\000' | wc -c); fi
  elif [[ "$owner" == linked-* ]]; then
    linked=\${owner#linked-}
    file="$common/worktrees/\${linked%-*}/command-chair-id"
    if [ ! -f "$file" ] || [ "$(cat "$file")" != "\${linked##*-}" ]; then state=gone; fi
  fi
  printf '%s\\t%s\\t%s\\t%s\\t%s\\n' "$ref" "$hash" "$saved" "$state" "$subject"
done
`;

const SAVE = BASE + `
[ "$(branch)" = "$7" ] && [ "$prefix" = "$1" ] && [ "$(head)" = "$2" ] || fail "The checkout changed. Open Checkpoints again."
parents=()
if [ "$2" != unborn ]; then parents=(-p "$2"); fi
if [ "$3" != "$4" ]; then
  index=$(g commit-tree "$4" -m "Staged files")
  parents+=(-p "$index")
fi
commit=$(g commit-tree "$3" "\${parents[@]}" -m "$2 $4 $8 $9 \${10} $5")
g update-ref --no-deref "$prefix/$6" "$commit" ""
`;

async function read(repo, args, deadline) {
  const parts = (await run(repo, READ, args, remaining(deadline))).split("\0");
  const output = parts.pop();
  if (!output.endsWith("\n")) throw new Error("The checkpoint list was cut short. Try again.");
  const [header, ...lines] = output.trimEnd().split("\n");
  const [id, head, tree, staged, branch, rules, omitted, bytes, operation] = header.split("\t");
  const rows = [];
  for (const line of lines) {
    const [ref, hash, tree, state, subject] = line.split("\t");
    const match = /^refs\/command-chair\/checkpoints\/((?:main|linked)-[^/]+)\/(\d{13})$/.exec(ref);
    const fields = /^(unborn|[a-f0-9]+) ([a-f0-9]+) ([a-f0-9]+) ([a-f0-9]+) (lossy|[a-f0-9]+) (.+)$/.exec(subject);
    if (!match || !fields) continue;
    rows.push({ ref, hash, tree, id: match[1], at: Number(match[2]), gone: state === "gone",
      count: Number(state), head: fields[1], staged: fields[2], rules: fields[3], omitted: fields[4], bytes: fields[5], agent: fields[6] });
  }
  const remove = new Set(expired(rows, Date.now()));
  if (remove.size) {
    await run(repo, BASE + 'while [ "$#" -gt 0 ]; do g update-ref --no-deref -d "$1" "$2" || :; shift 2; done',
      [...remove].flatMap(({ ref, hash }) => [ref, hash]), remaining(deadline));
  }
  return { id, head, tree, staged, branch, rules, omitted, bytes, operation, skipped: parts.filter(Boolean), rows: rows.filter((r) => r.id === id && !remove.has(r)) };
}

export const inspect = (repo) => read(repo, ["list"], Date.now() + LIMIT);

async function save(repo, view, agent, deadline) {
  const { id, head, tree, staged, branch, rules, omitted, bytes } = view;
  const at = Math.max(Date.now(), (view.rows[0]?.at ?? 0) + 1);
  await run(repo, SAVE, [PREFIX + "/" + id, head, tree, staged, (agent ?? "Before restore").replace(/\s+/g, " ").trim() || "Agent", String(at), branch, rules, omitted, bytes], remaining(deadline));
  if (view.rows.length >= 20 && agent !== null) {
    const oldest = view.rows[view.rows.length - 1];
    await run(repo, BASE + 'g update-ref --no-deref -d "$1" "$2" || :', [oldest.ref, oldest.hash], remaining(deadline));
  }
  return at;
}

export async function checkpoint(repo, agent) {
  const end = Date.now() + LIMIT;
  const view = await read(repo, ["save"], end);
  const last = view.rows[0];
  if (last?.tree !== view.tree || last.staged !== view.staged || last.head !== view.head || last.omitted !== view.omitted || last.bytes !== view.bytes) {
    await save(repo, view, agent, end);
  }
  return view;
}

const APPLY = SNAPSHOT + PREFLIGHT + `
[ "$refname" = "$9" ] && [ "$rules_now" = "\${10}" ] && [ "$omitted" = "\${11}" ] && [ "$bytes" = "\${12}" ] &&
  [ "$id" = "$1" ] && [ "$base" = "$2" ] && [ "$tree" = "$3" ] && [ "$staged" = "$4" ] &&
  [ "$(g rev-parse --verify "$5")" = "$6" ] || fail "The checkout changed. Open Checkpoints again."
[ -z "$(operation)" ] || fail "Finish the Git operation first."
preflight "$7" "\${13}"
[ "$base" = "$(head)" ] && [ -z "$(operation)" ] || fail "The checkout changed. Open Checkpoints again."
same_index() {
  if [ -f "$tmp/original" ]; then cmp -s "$tmp/original" "$dir/index"
  else [ ! -e "$dir/index" ]; fi
}
same_index || fail "The staged files changed. Open Checkpoints again."
[ "$(rules)" = "$rules_now" ] && [ "$(head)" = "$base" ] && [ "$(branch)" = "$9" ] ||
  fail "The checkout changed. Open Checkpoints again."
g read-tree -m -u "$tree" "$7"
same_index || fail "The staged files changed. Check them before continuing."
[ "$(head)" = "$base" ] && [ "$(branch)" = "$9" ] || fail "The branch changed. Check staged files before continuing."
unset GIT_INDEX_FILE
g read-tree "$8"
g update-index -q --refresh || :
`;

export async function restore(repo, view, row, agents) {
  const check = () => {
    const reason = refusal(view.head, row.head, agents()) || view.operation;
    if (reason) throw new Error(reason);
  };
  check();
  const now = await read(repo, ["restore", row.tree, row.bytes, view.branch, view.head, row.omitted, view.tree, view.staged], Date.now() + LIMIT);
  check();
  if (now.branch !== view.branch || now.omitted !== view.omitted || now.bytes !== view.bytes ||
      now.id !== view.id || now.head !== view.head || now.tree !== view.tree || now.staged !== view.staged ||
      !now.rows.some((r) => r.ref === row.ref && r.hash === row.hash)) {
    throw new Error("The checkout changed. Open Checkpoints again.");
  }
  if (row.rules !== now.rules) throw new Error("Ignore rules changed. Restore the previous ignore rules first.");
  if (now.operation) throw new Error(now.operation);
  const at = await save(repo, now, null, Date.now() + LIMIT);
  check();
  try {
    await run(repo, APPLY, [view.id, view.head, view.tree, view.staged, row.ref, row.hash, row.tree, row.staged, view.branch, view.rules, view.omitted, view.bytes, row.bytes]);
  } catch (e) {
    throw new Error(`Before restore at ${when(at)} holds your files. ${e.message}`);
  }
}
