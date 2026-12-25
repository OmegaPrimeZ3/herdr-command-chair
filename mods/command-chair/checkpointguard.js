// Going back: what may be written and deleted, checked whole before anything is, and then doing it.
// Only names that differ between the checkpoint and the present are ever touched.

export const RESTORE = `
# Lines of $1 that are (or, with mode=out, are not) listed in $2, itself or under a listed folder.
among() {
  awk -v out="$3" 'FILENAME == ARGV[1] { set[$0]=1; next }
    { found = ($0 in set); p=$0
      while (!found && sub(/\\/[^\\/]*$/, "", p)) found = ((p "/") in set)
      if (found != (out == "out")) print }' "$2" "$1"
}
# True when what is at $1 goes before anything is written. Also for a name that differs only in case.
leaving() {
  local name=$1 match
  name=\${name//$'\\n'/$'\\001'}
  if grep -qxF -e "$name" "$tmp/delete-lines"; then return 0; fi
  match=$(grep -ixF -m1 -e "$name" "$tmp/delete-lines") || return 1
  [ "./\${match//$'\\001'/$'\\n'}" -ef "./$1" ]
}
inside() {
  local above=$1
  while [[ "$above" == */* ]]; do
    above=\${above%/*}
    if [ -e "$above/.git" ]; then fail "$above is another repository. Move it aside first."; fi
  done
}

plan() {
  local target=$1 record path new is status then now above
  local head_then tree_then branch_then during
  read -r head_then tree_then branch_then _ _ _ during _ <<< "$(g log -1 --format=%s "$target")"
  [ "$head_then" = "$base" ] || fail "The commit changed. You can still read the diff."
  [ "$branch_then" = "$refname" ] || fail "Another branch is checked out. Switch back first."
  [ "$during" = 0 ] || fail "Saved during a Git operation. You can still read the diff."
  g cat-file blob "$target:ignored" | lines > "$tmp/then-ignored"
  g cat-file blob "$target:big" > "$tmp/then-big"
  g cat-file blob "$target:modes" > "$tmp/then-modes"
  g cat-file blob "$target:folders" > "$tmp/then-folders"
  g cat-file blob "$target:seen" > "$tmp/then-seen"
  g ls-tree -r -z --name-only "$target:staged" > "$tmp/then-staged"

  g diff-tree -r -z --no-renames "$files" "$tree_then" | lines > "$tmp/diff-lines"
  : > "$tmp/delete-all"; : > "$tmp/write-all"; : > "$tmp/about"; : > "$tmp/submodule"
  # A line of modes and hashes, then a line naming the file.
  awk -v gone="$tmp/delete-all" -v written="$tmp/write-all" -v about="$tmp/about" -v submodule="$tmp/submodule" '
    NR % 2 { split(substr($0, 2), at, " "); next }
    at[1] == "160000" || at[2] == "160000" { print > submodule; next }
    at[5] == "D" { print > gone; next }
    { print > written; print at[2] " " at[4] " " at[5] > about }' "$tmp/diff-lines"
  if [ -s "$tmp/submodule" ]; then fail "Restore the submodule $(head -n 1 "$tmp/submodule") separately first."; fi
  nuls < "$tmp/delete-all" > "$tmp/delete"
  nuls < "$tmp/write-all" > "$tmp/write-first"

  # A large file is in neither tree. It may stay as it is, never change.
  : > "$tmp/same"
  local kept=() other
  while IFS= read -r -d '' record; do printf '%s\\0' "\${record#* }"; done < <(cat "$tmp/then-big" "$tmp/big") > "$tmp/large-names"
  while IFS= read -r -d '' path; do
    if git check-ignore -q --no-index -- "$path"; then continue; fi
    then=; now=
    while IFS= read -r -d '' record; do
      if [ "\${record#* }" = "$path" ]; then then=\${record%% *}; fi
    done < "$tmp/then-big"
    while IFS= read -r -d '' record; do
      if [ "\${record#* }" = "$path" ]; then now=\${record%% *}; fi
    done < "$tmp/big"
    if [ -z "$then" ]; then
      then=$(g rev-parse -q --verify "$tree_then:$path" || :)
      printf '%s\\n' "$path" | lines | sed 's/\\x01$//' > "$tmp/one"
      if [ -z "$then" ] && [ -n "$(among "$tmp/one" "$tmp/then-ignored")" ]; then continue; fi
    fi
    if [ -z "$now" ]; then now=$(g rev-parse -q --verify "$files:$path" || :); fi
    [ "$then" = "$now" ] || fail "$path is over 20 MB. Move it aside first."
    printf '%s\\0' "$path" >> "$tmp/same"
    kept+=("$path")
  done < "$tmp/large-names"

  # Delete only what the present checkpoint holds, and nothing ignored then or now.
  lines < "$tmp/same" > "$tmp/same-lines"
  lines < "$tmp/delete" > "$tmp/all"
  among "$tmp/all" "$tmp/then-ignored" out > "$tmp/visible"
  among "$tmp/visible" "$tmp/same-lines" out | nuls > "$tmp/delete"
  if git check-ignore --no-index -z --stdin < "$tmp/delete" > "$tmp/matched"; then
    lines < "$tmp/matched" > "$tmp/matched-lines"
    lines < "$tmp/delete" > "$tmp/all"
    among "$tmp/all" "$tmp/matched-lines" out | nuls > "$tmp/delete"
  elif [ "$?" != 1 ]; then fail "Cannot check ignore rules. Check the files first."; fi
  lines < "$tmp/delete" > "$tmp/delete-lines"
  while IFS= read -r -d '' path; do inside "$path"; done < "$tmp/delete"

  # Nothing that isn't saved or leaving may be in the way of a write.
  local clear
  exec 4> "$tmp/write" 5> "$tmp/entries" 6> "$tmp/unsaved"
  : > "$tmp/ignored-writes"
  # Git refuses to be asked about a name behind a symlink: nothing there is a file of its own.
  while IFS= read -r -d '' path; do
    above=$path
    while [[ "$above" == */* ]]; do
      above=\${above%/*}
      if [ -L "$above" ]; then continue 2; fi
    done
    printf '%s\\0' "$path"
  done < "$tmp/write-first" > "$tmp/askable"
  if git check-ignore --no-index -z --stdin < "$tmp/askable" > "$tmp/matched"; then
    lines < "$tmp/matched" > "$tmp/ignored-writes"
  elif [ "$?" != 1 ]; then fail "Cannot check ignore rules. Check the files first."; fi
  awk 'FILENAME == ARGV[1] { set[$0]=1; next } { print ($0 in set) ? 1 : 0 }' "$tmp/ignored-writes" "$tmp/write-all" |
    paste -d ' ' "$tmp/about" - > "$tmp/flagged"
  exec 3< "$tmp/flagged"
  local ignored_now
  while IFS= read -r -d '' path; do
    read -r new is status ignored_now <&3
    for other in "\${kept[@]}"; do
      if [ "$other" = "$path" ]; then continue 2; fi
    done
    # Ignored now and not saved: left as it is, unread.
    if [ "$status" = A ] && [ "$ignored_now" = 1 ] && [ ! -d "$path" ] && { [ -e "$path" ] || [ -L "$path" ]; } && ! leaving "$path"; then continue; fi
    inside "$path"
    above=$path clear=
    while [[ "$above" == */* ]]; do
      above=\${above%/*}
      if [ -L "$above" ] || [ -f "$above" ]; then
        leaving "$above" || fail "Move $above aside first."
        clear=1
      fi
    done
    if [ -z "$clear" ] && [ -d "$path" ] && [ ! -L "$path" ]; then
      find "./$path" ! -type d -print0 | while IFS= read -r -d '' above; do printf '%s\\0' "\${above#./}"; done | lines > "$tmp/under"
      [ -z "$(among "$tmp/under" "$tmp/delete-lines" out | head -n 1)" ] || fail "Move the files left out of $path aside first."
    elif [ -z "$clear" ] && [ "$status" = A ] && { [ -e "$path" ] || [ -L "$path" ]; } && ! leaving "$path"; then
      if [ -L "$path" ] || [ "$new" = 120000 ]; then fail "Move $path aside first. It is not saved."; fi
      # Perhaps it already is what the checkpoint holds: compared below, all at once.
      printf '%s %s\\0' "$is" "$path" >&6
      continue
    fi
    printf '%s\\0' "$path" >&4
    printf '%s %s\\t%s\\0' "$new" "$is" "$path" >&5
  done < "$tmp/write-first"
  exec 3<&- 4>&- 5>&- 6>&-
  if [ -s "$tmp/unsaved" ]; then
    lines < "$tmp/unsaved" > "$tmp/unsaved-lines"
    sed 's/^[^ ]* //' "$tmp/unsaved-lines" > "$tmp/unsaved-names"
    quoted < "$tmp/unsaved-names" | g hash-object --no-filters --stdin-paths > "$tmp/unsaved-hashes"
    path=$(paste -d ' ' "$tmp/unsaved-hashes" "$tmp/unsaved-lines" |
      awk '$1 != $2 && !found { print substr($0, length($1) + length($2) + 3); found = 1 }')
    path=\${path//$'\\001'/$'\\n'}
    [ -z "$path" ] || fail "Move $path aside first. It is not saved."
  fi

  g ls-tree -r -z "$tree_then" > "$tmp/then-tree"
  g ls-tree -r -z "$files" > "$tmp/now-tree"
  perl "$tmp/files.pl" modes "$tmp"
  cat "$tmp/more" >> "$tmp/entries"
  perl "$tmp/files.pl" tracked "$tmp"
  uncover
}

# Files ignored now that older ignore rules would show to Git: a hash of them all in $uncovered.
uncover() {
  uncovered=
  local shared rules=()
  shared=$(g config --path core.excludesFile || :)
  cp "$tmp/delete-lines" "$tmp/touched"
  lines < "$tmp/entries" | awk '{ print substr($0, index($0, "\\t") + 1) }' >> "$tmp/touched"
  if [ -n "$shared" ]; then
    shared=\${shared#"$PWD/"}
    if grep -qxF -e "$shared" "$tmp/touched"; then rules=(-c "core.excludesFile=$tmp/rules/$shared")
    else
      if [[ "$shared" != /* ]]; then rules=(-c "core.excludesFile=$PWD/$shared"); fi
      shared=
    fi
  fi
  if [ -z "$shared" ] && ! grep -qiE '(^|/)\\.gitignore$' "$tmp/touched"; then return 0; fi

  # Git judges the names in a folder that has only the ignore files there will be.
  perl "$tmp/files.pl" rules "$tmp" "$shared"
  if ! (cd "$tmp/rules" && GIT_DIR="$dir" GIT_WORK_TREE="$tmp/rules" GIT_INDEX_FILE="$tmp/no-index" \\
    g "\${rules[@]}" check-ignore --no-index -z --stdin < "$tmp/hidden" > "$tmp/still"); then
    [ ! -s "$tmp/still" ] || fail "Cannot check ignore rules. Check the files first."
  fi
  lines < "$tmp/hidden" | folders | nuls > "$tmp/hidden-in"
  g check-ignore --no-index -z --stdin < "$tmp/hidden-in" > "$tmp/hidden-folders" || [ "$?" = 1 ] ||
    fail "Cannot check ignore rules. Check the files first."
  perl "$tmp/files.pl" uncovered "$tmp"
  if [ -s "$tmp/uncovered" ]; then uncovered=$(g hash-object --no-filters "$tmp/uncovered"); fi
}

apply() {
  local target=$1 then_stamp
  # Git's own lock: nothing else stages while files change.
  (set -C; : > "$dir/index.lock") 2>/dev/null || fail "Finish the Git operation first."
  locked=1
  # Until the lock, anything could still be staged, committed or switched.
  [ -z "$(operation)" ] || fail "Finish the Git operation first."
  g ls-files -s -z | cmp -s - "$tmp/staged" &&
    [ "$base" = "$(g rev-parse --verify -q HEAD || echo unborn)" ] &&
    [ "$refname" = "$(g symbolic-ref -q HEAD || echo detached)" ] || fail "The checkout changed. Open Checkpoints again."
  perl "$tmp/files.pl" tracked "$tmp"

  # The bytes as stored: no filter or line ending setting has a say.
  lines < "$tmp/entries" | awk '{ print $2 }' | g cat-file --batch > "$tmp/blobs"
  perl "$tmp/files.pl" write "$tmp"

  if g cat-file -e "$target:index" 2>/dev/null; then
    g cat-file blob "$target:index" > "$dir/index.lock"
    read -r _ _ _ _ _ then_stamp _ <<< "$(g log -1 --format=%s "$target")"
    # An index no newer than it was, so Git rereads what it would have reread.
    if [ -n "$BSD" ]; then touch -t "$(date -r "$then_stamp" +%Y%m%d%H%M.%S)" "$dir/index.lock"
    else touch -d "@$then_stamp" "$dir/index.lock"; fi
    mv "$dir/index.lock" "$dir/index"
  else
    rm -f "$dir/index" "$dir/index.lock"
  fi
  locked=
}
`;
