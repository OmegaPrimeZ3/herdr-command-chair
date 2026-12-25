// Checkpoints are private Git commits of a checkout's exact bytes. Only a restore writes the checkout.

import { PERL } from "./checkpointfiles.js";
import { RESTORE } from "./checkpointguard.js";
import { expired, refusal, when } from "./checkpointmodel.js";
import { must } from "./repo.js";

const PREFIX = "refs/command-chair/checkpoints";
const LIMIT = 20000; // In the background, and to look.
const PATIENCE = 600000; // Once someone chose to go back. Cut short, it would leave half of each.
function remaining(deadline) {
  const ms = deadline - Date.now();
  if (ms <= 0) throw new Error("The checkpoint timed out.");
  return ms;
}
const run = (repo, script, args, timeout = LIMIT) =>
  must("bash", ["-c", script, "checkpoint", ...args], { cwd: repo.root, on: repo.on, timeout });

// Lists stay in files and pipes, NUL-separated: no name is too odd and no list too long.
// None of these commands runs a filter, a hook or another program of the person's.
const BASE = `
set -eo pipefail
export LC_ALL=C
export GIT_AUTHOR_NAME="Command Chair" GIT_AUTHOR_EMAIL=checkpoint@example.invalid
export GIT_COMMITTER_NAME="$GIT_AUTHOR_NAME" GIT_COMMITTER_EMAIL="$GIT_AUTHOR_EMAIL"
g() { git --no-optional-locks -c core.hooksPath=/dev/null -c commit.gpgSign=false -c core.fsmonitor=false "$@"; }
fail() { echo "$1" >&2; exit 1; }
`;

const SNAPSHOT = BASE + `
dirs=$(g rev-parse --path-format=absolute --absolute-git-dir --git-common-dir)
dir=\${dirs%%$'\\n'*}
common=\${dirs#*$'\\n'}
cd "$(g rev-parse --show-toplevel)"

# A worktree name, path and even its Git directory name can all be reused.
marker="$dir/command-chair-id"
if [ ! -f "$marker" ]; then
  candidate=$(mktemp "$dir/command-chair.XXXXXXXXXXXX")
  echo "\${candidate##*.}" > "$candidate"
  ln "$candidate" "$marker" 2>/dev/null || [ -f "$marker" ]
  rm -f "$candidate"
fi
identity=$(<"$marker")
[[ "$identity" =~ ^[a-zA-Z0-9]{12}$ ]] || fail "Cannot identify this checkout."
id=main-$identity
if [ "$dir" != "$common" ]; then id=linked-$(basename "$dir")-$identity; fi
prefix=${PREFIX}/$id

tmp=$(mktemp -d)
locked=
trap 'rm -rf "$tmp"; if [ -n "$locked" ]; then rm -f "$dir/index.lock"; fi' EXIT
lines() { tr '\\n\\0' '\\001\\n'; }
nuls() { tr '\\001\\n' '\\n\\0'; }
# Each folder above the listed names, once.
folders() { awk '{ while (sub(/\\/[^\\/]*$/, "")) if (!seen[$0]++) print }'; }
if stat -f %m . >/dev/null 2>&1; then BSD=1; else BSD=; fi
command -v perl >/dev/null || fail "Checkpoints need Perl."
# Names a line each, with newlines as \\001, the way Git reads them back.
quoted() {
  awk '{ if ($0 !~ /[\\001\\r]/ && substr($0, 1, 1) != "\\"") { print; next }
    gsub(/\\\\/, "&&"); gsub(/"/, "\\\\\\""); gsub(/\\001/, "\\\\n"); gsub(/\\r/, "\\\\r")
    print "\\"" $0 "\\"" }'
}
operation() {
  local file
  for file in MERGE_HEAD CHERRY_PICK_HEAD REVERT_HEAD BISECT_START rebase-apply rebase-merge sequencer index.lock; do
    if [ "$file" = index.lock ] && [ -n "$locked" ]; then continue; fi
    if [ -e "$dir/$file" ]; then echo "Finish the Git operation first."; return; fi
  done
  if [ -n "$(g ls-files -u | head -c 1)" ]; then echo "Finish the Git operation first."; fi
}

# The present checkout: its files as a tree of raw bytes, and what Git would not tell us later.
snapshot() {
  base=$(g rev-parse --verify -q HEAD || echo unborn)
  refname=$(g symbolic-ref -q HEAD || echo detached)
  g ls-files -s -z > "$tmp/staged" & local a=$!
  g ls-files --others --exclude-standard -z > "$tmp/others" & local b=$!
  g ls-files --others --ignored --exclude-standard -z > "$tmp/ignored" & local c=$!
  wait $a; wait $b; wait $c
  cp "$tmp/ignored" "$tmp/hidden"
  # What others can't read is left out, and like an ignored file never touched.
  perl "$tmp/files.pl" private "$tmp"
  cat "$tmp/private" >> "$tmp/ignored"

  : > "$tmp/info"; : > "$tmp/big"; cp "$tmp/private" "$tmp/skipped"
  local record path last= hash size perm mode
  # Each output is opened once: reopening it for every name is what takes the time.
  exec 4> "$tmp/regular" 5> "$tmp/links"
  while IFS= read -r -d '' record; do
    path=\${record#*$'\\t'}
    if [ "$path" = "$last" ]; then continue; fi
    last=$path
    if [ -L "$path" ]; then printf '%s\\0' "$path" >&5
    elif [ -f "$path" ]; then printf '%s\\0' "$path" >&4
    elif [[ "$record" == 160000* ]] && [ -d "$path" ]; then
      hash=\${record#* }; hash=\${hash%% *}
      if [ -e "$path/.git" ]; then hash=$(env -u GIT_OBJECT_DIRECTORY git -C "$path" rev-parse --verify -q HEAD || echo "$hash"); fi
      printf '160000 %s\\t%s\\0' "$hash" "$path" >> "$tmp/info"
    fi
  done < "$tmp/staged"
  exec 6>> "$tmp/ignored"
  while IFS= read -r -d '' path; do
    # Another repository is left as it is.
    if [[ "$path" == */ ]]; then printf '%s\\0' "$path" >&6
    elif [ -L "$path" ]; then printf '%s\\0' "$path" >&5
    elif [ -f "$path" ]; then printf '%s\\0' "$path" >&4
    fi
  done < "$tmp/open"
  exec 4>&- 5>&- 6>&-

  # A name reached through a symlinked folder is not a file of this checkout.
  cat "$tmp/regular" "$tmp/links" | lines | folders | nuls > "$tmp/folders"
  : > "$tmp/through"
  while IFS= read -r -d '' path; do
    if [ -L "$path" ]; then printf '%s/\\0' "$path" >> "$tmp/through"; fi
  done < "$tmp/folders"
  if [ -s "$tmp/through" ]; then
    lines < "$tmp/through" > "$tmp/through-lines"
    local list
    for list in regular links; do
      lines < "$tmp/$list" | awk 'FILENAME == ARGV[1] { link[$0]=1; next }
        { p=$0; while (sub(/[^\\/]*\\/?$/, "", p) && p != "") { if (p in link) next; sub(/\\/$/, "", p) } print }' \\
        "$tmp/through-lines" - | nuls > "$tmp/kept"
      mv "$tmp/kept" "$tmp/$list"
    done
  fi

  perl "$tmp/files.pl" look "$tmp"
  : > "$tmp/plain"; : > "$tmp/stored"; : > "$tmp/large-lines"
  lines < "$tmp/regular" > "$tmp/regular-lines"
  # Sorts each file into the large ones and those to store, with its mode and permissions.
  awk -v names="$tmp/plain" -v stored="$tmp/stored" -v large="$tmp/large-lines" -v sizes="$tmp/sizes" '
    { getline entry < sizes; split(entry, at, " "); perm = at[1]
      mode = (length(perm) > 2 && substr(perm, length(perm) - 2, 1) % 2) ? "100755" : "100644"
      if (at[2] + 0 > 20000000) { print mode " " perm " " $0 > large; next }
      print mode " " perm " " $0 > stored
      print > names }' "$tmp/regular-lines"
  nuls < "$tmp/large-lines" > "$tmp/large"
  touch "$tmp/plain"
  quoted < "$tmp/plain" | g hash-object -w --no-filters --stdin-paths > "$tmp/hashes"
  paste -d ' ' "$tmp/hashes" "$tmp/stored" | awk -v modes="$tmp/mode-lines" '
    { hash = $1; mode = $2; rest = substr($0, length(hash) + length(mode) + 3)
      print rest > modes
      print mode " " hash "\\t" substr(rest, index(rest, " ") + 1) }' | nuls >> "$tmp/info"
  touch "$tmp/mode-lines"
  nuls < "$tmp/mode-lines" > "$tmp/modes"
  cat "$tmp/link-modes" >> "$tmp/modes"
  # A large file is only held when HEAD already has these bytes.
  while IFS= read -r -d '' record; do
    mode=\${record%% *}; record=\${record#* }; path=\${record#* }
    hash=$(g hash-object --no-filters -- "$path")
    if [ "$hash" = "$(g rev-parse -q --verify "$base:$path" || :)" ]; then
      printf '%s %s\\t%s\\0' "$mode" "$hash" "$path" >> "$tmp/info"
      printf '%s\\0' "$record" >> "$tmp/modes"
    else
      printf '%s %s\\0' "$hash" "$path" >> "$tmp/big"
      printf '%s\\0' "$path" >> "$tmp/skipped"
    fi
  done < "$tmp/large"

  rm -f "$tmp/files"
  GIT_INDEX_FILE="$tmp/files" g update-index -z --index-info < "$tmp/info"
  if [ -s "$tmp/links" ]; then GIT_INDEX_FILE="$tmp/files" g update-index --add -z --stdin < "$tmp/links"; fi
  files=$(GIT_INDEX_FILE="$tmp/files" g write-tree)

  stamp=0; saved_index=
  if [ -f "$dir/index" ]; then
    if [ -n "$BSD" ]; then stamp=$(stat -f %m "$dir/index"); else stamp=$(stat -c %Y "$dir/index"); fi
    cp "$dir/index" "$tmp/index"
    # A shared index can expire. Keep a whole one.
    if compgen -G "$dir/sharedindex.*" >/dev/null; then GIT_INDEX_FILE="$tmp/index" g update-index --no-split-index; fi
    saved_index=$(g hash-object -w --no-filters "$tmp/index")
  fi
  staged=$(g hash-object --stdin < "$tmp/staged")
  ignored=$(g hash-object -w --no-filters "$tmp/ignored")
  big=$(g hash-object -w --no-filters "$tmp/big")
  modes=$(g hash-object -w --no-filters "$tmp/modes")
  dirs_saved=$(g hash-object -w --no-filters "$tmp/folders")
  seen=$(g hash-object -w --no-filters "$tmp/seen")
  # The saved index only names what is staged. This tree keeps those objects from being cleaned up.
  g hash-object -w --stdin < /dev/null > /dev/null
  rm -f "$tmp/held-index"
  lines < "$tmp/staged" | awk '{ tab = index($0, "\\t"); split(substr($0, 1, tab - 1), at, " ")
    print at[1] " " at[2] "\\t" at[3] "/" substr($0, tab + 1) }' | nuls | GIT_INDEX_FILE="$tmp/held-index" g update-index -z --index-info
  held=$(GIT_INDEX_FILE="$tmp/held-index" g write-tree)
  key=$(echo "$base $refname $files $staged $big $modes $dirs_saved" | g hash-object --stdin)
}
whole() {
  {
    printf '040000 tree %s\\tfiles\\n040000 tree %s\\tstaged\\n' "$files" "$held"
    printf '100644 blob %s\\tignored\\n' "$ignored"
    printf '100644 blob %s\\tbig\\n100644 blob %s\\tmodes\\n' "$big" "$modes"
    printf '100644 blob %s\\tfolders\\n100644 blob %s\\tseen\\n' "$dirs_saved" "$seen"
    if [ -n "$saved_index" ]; then printf '100644 blob %s\\tindex\\n' "$saved_index"; fi
  } | g mktree
}
`;

// $1: list, save, check, apply or diff. $2: the checkpoint. $3: the present as it was shown, or lines of context.
// $4: the question about uncovered files that was agreed to.
const READ = SNAPSHOT + PERL + RESTORE + `
# Only saving stores anything. The rest makes its objects in a folder that goes away.
real=$(g rev-parse --path-format=absolute --git-path objects)
if [ "$1" != save ]; then
  mkdir -p "$tmp/objects/info"
  printf '%s\\n' "$real" > "$tmp/objects/info/alternates"
  export GIT_OBJECT_DIRECTORY="$tmp/objects"
fi
snapshot
if [ "$1" = diff ]; then
  g -c core.quotePath=false diff --stat --patch --no-color --no-ext-diff --no-textconv --src-prefix=a/ --dst-prefix=b/ "--unified=$3" "$2" "$files" --
  exit 0
fi
if [ "$1" = check ] || [ "$1" = apply ]; then
  [ "$key" = "$3" ] || fail "The checkout changed. Open Checkpoints again."
  [ -z "$(operation)" ] || fail "Finish the Git operation first."
  plan "$2"
  if [ -n "$uncovered" ] && [ "$uncovered" != "$4" ]; then
    [ "$1" = check ] || fail "The checkout changed. Open Checkpoints again."
    cat "$tmp/uncovered-names"
    printf '\\0uncovers %s\\n' "$uncovered"
    exit 0
  fi
  if [ "$1" = apply ]; then apply "$2"; exit 0; fi
  # It can be done: now keep the present.
  unset GIT_OBJECT_DIRECTORY
  snapshot
  [ "$key" = "$3" ] || fail "The checkout changed. Open Checkpoints again."
fi
cat "$tmp/skipped"
printf '\\0%s\\t' "$id"
printf '%s\\t%s\\t%s\\t%s\\t%s\\t%s\\t%s\\n' "$base" "$files" "$refname" "$key" "$ignored" "$stamp $(whole)" "$(operation)"
g for-each-ref --sort=-refname --format='%(refname)%09%(objectname)%09%(subject)' ${PREFIX} |
while IFS=$'\\t' read -r ref hash subject; do
  folder=\${ref%/*}
  owner=\${folder##*/}
  state=other
  if [ "$folder" = "$prefix" ]; then
    state=0
    if [ "$1" = list ]; then
      read -r _ saved _ <<< "$subject"
      state=$(g diff-tree -r -z --no-renames --name-only "$saved" "$files" | tr -cd '\\000' | wc -c)
    fi
  elif [[ "$owner" == linked-* ]]; then
    linked=\${owner#linked-}
    file="$common/worktrees/\${linked%-*}/command-chair-id"
    if [ ! -f "$file" ] || [ "$(cat "$file")" != "\${linked##*-}" ]; then state=gone; fi
  fi
  printf '%s\\t%s\\t%s\\t%s\\n' "$ref" "$hash" "$state" "$subject"
done
`;

const SAVE = BASE + `
parents=()
if [ "$3" != unborn ]; then parents=(-p "$3"); fi
commit=$(g commit-tree "$2" "\${parents[@]}" -m "$3 $4")
g update-ref --no-deref "$1" "$commit" ""
`;
const DROP = BASE + 'while [ "$#" -gt 0 ]; do g update-ref --no-deref -d "$1" "$2" || :; shift 2; done';

// A commit's one line: head, files, branch, key, ignored names, index time, in an operation, agent.
const SUBJECT = /^(unborn|[a-f0-9]+) ([a-f0-9]+) (\S+) ([a-f0-9]+) ([a-f0-9]+) (\d+) ([01]) (.+)$/;

async function read(repo, args, deadline) {
  const parts = (await run(repo, READ, args, remaining(deadline))).split("\0");
  const output = parts.pop();
  if (!output.endsWith("\n")) throw new Error("The checkpoint list was cut short. Try again.");
  if (output.startsWith("uncovers ")) return { uncovers: { names: parts.filter(Boolean), token: output.slice(9).trim() } };
  const [header, ...lines] = output.trimEnd().split("\n");
  const [id, head, tree, branch, key, ignored, stampAndWhole, operation] = header.split("\t");
  const [stamp, whole] = stampAndWhole.split(" ");
  const rows = [];
  for (const line of lines) {
    const [ref, hash, state, subject] = line.split("\t");
    const match = /^refs\/command-chair\/checkpoints\/((?:main|linked)-[^/]+)\/(\d{13})$/.exec(ref);
    const fields = SUBJECT.exec(subject);
    if (!match || !fields) continue;
    rows.push({ ref, hash, id: match[1], at: Number(match[2]), gone: state === "gone", count: Number(state),
      head: fields[1], tree: fields[2], branch: fields[3], key: fields[4], ignored: fields[5], during: fields[7] === "1", agent: fields[8] });
  }
  const remove = new Set(expired(rows, Date.now()));
  if (remove.size) await run(repo, DROP, [...remove].flatMap(({ ref, hash }) => [ref, hash]), remaining(deadline));
  return { id, head, tree, branch, key, ignored, stamp, whole, operation, skipped: parts.filter(Boolean),
    rows: rows.filter((r) => r.id === id && !remove.has(r)) };
}

export const inspect = (repo) => read(repo, ["list"], Date.now() + LIMIT);

/** A checkpoint's files against the present ones. */
export const compare = (repo, tree, context = 3) => run(repo, READ, ["diff", tree, String(context)]);

async function save(repo, view, agent, deadline) {
  const { id, head, tree, branch, key, ignored, stamp, whole, operation } = view;
  const at = Math.max(Date.now(), (view.rows[0]?.at ?? 0) + 1);
  const name = (agent ?? "Before restore").replace(/\s+/g, " ").trim() || "Agent";
  const rest = [tree, branch, key, ignored, stamp, operation ? 1 : 0, name].join(" ");
  await run(repo, SAVE, [`${PREFIX}/${id}/${at}`, whole, head, rest], remaining(deadline));
  if (view.rows.length >= 20 && agent !== null) {
    const oldest = view.rows[view.rows.length - 1];
    await run(repo, DROP, [oldest.ref, oldest.hash], remaining(deadline));
  }
  return at;
}

export async function checkpoint(repo, agent) {
  const end = Date.now() + LIMIT;
  const view = await read(repo, ["save"], end);
  const last = view.rows[0];
  if (last?.key !== view.key || last.ignored !== view.ignored) await save(repo, view, agent, end);
  return view;
}

/**
 * Goes back to `row`. When that would show Git files it ignores now, nothing is done and their
 * `names` are returned with a `token`: pass it as `agreed` to go ahead with exactly those.
 */
export async function restore(repo, view, row, agents, agreed = "") {
  const check = async () => {
    const reason = view.operation || refusal(view, row, await agents());
    if (reason) throw new Error(reason);
  };
  await check();
  const end = Date.now() + PATIENCE;
  // A dry run first: a refusal leaves no new checkpoint behind.
  const now = await read(repo, ["check", row.hash, view.key, agreed], end);
  if (now.uncovers) return now.uncovers;
  await check();
  if (now.id !== view.id || !now.rows.some((r) => r.ref === row.ref && r.hash === row.hash)) {
    throw new Error("The checkout changed. Open Checkpoints again.");
  }
  const at = await save(repo, now, null, end);
  await check();
  try {
    await run(repo, READ, ["apply", row.hash, now.key, agreed], PATIENCE);
  } catch (e) {
    throw new Error(`Before restore at ${when(at)} holds your files. ${e.message}`);
  }
}
