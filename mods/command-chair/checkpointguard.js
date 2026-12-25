// Shell checks shared by capture, preview and restore. Keep filenames in Git's NUL format.

export const GUARDS = `
# A worktree name, path and even its Git directory name can all be reused.
marker="$dir/command-chair-id"
if [ ! -f "$marker" ]; then
  candidate=$(mktemp "$dir/command-chair.XXXXXXXXXXXX")
  echo "\${candidate##*.}" > "$candidate"
  ln "$candidate" "$marker" 2>/dev/null || [ -f "$marker" ]
  rm -f "$candidate"
fi
identity=$(cat "$marker")
[[ "$identity" =~ ^[a-zA-Z0-9]{12}$ ]] || fail "Cannot identify this checkout."
id=main-$identity
if [ "$dir" != "$common" ]; then id=linked-$(basename "$dir")-$identity; fi

branch() { g symbolic-ref -q HEAD || echo detached; }

# Hash the rules without writing any objects. Check before adding even one new file.
rules() {
  local path global
  global=$(g config --path core.excludesFile || echo "\${XDG_CONFIG_HOME:-$HOME/.config}/git/ignore")
  {
    printf '%s\\0' "$common/info/exclude" "$global"
    git --no-optional-locks -c core.hooksPath=/dev/null -c core.fsmonitor=false ls-files --cached --others -z -- .gitignore '*/.gitignore'
  } | while IFS= read -r -d '' path; do
    case "$path" in
      */.gitignore)
        [ ! -L "$path" ] || continue
        if git --no-optional-locks check-ignore --quiet -- "\${path%/*}/"; then continue; fi ;;
      .gitignore) [ ! -L "$path" ] || continue ;;
    esac
    if [ -f "$path" ]; then
      printf '%s\\0' "$path"
      g hash-object --no-filters -- "$path"
    fi
  done | g hash-object --stdin
}

# Only paths with conversions need a byte comparison. Ask Git to smudge the
# actual staged blobs and keep a fingerprint to check the conversion again later.
converted_paths() {
  local path attr value last=
  if [ "$(g config --get core.autocrlf || echo false)" != false ]; then
    g ls-files -z
    return
  fi
  g ls-files -z | g check-attr -z --stdin --all |
  while IFS= read -r -d '' path && IFS= read -r -d '' attr && IFS= read -r -d '' value; do
    case "$attr" in
      text|crlf|eol|filter|ident|working-tree-encoding)
        if [ "$path" != "$last" ]; then printf '%s\\0' "$path"; last=$path; fi ;;
    esac
  done
}

conversion() {
  local path clean blob lossy=no
  converted_paths > "$tmp/converted"
  while IFS= read -r -d '' path; do
    printf '%s\\0' "$path"
    g cat-file --filters --path="$path" ":$path" > "$tmp/smudged"
    if [ "$1" = current ] && { [ -L "$path" ] || ! cmp -s "$tmp/smudged" "$path"; }; then
      lossy=yes
      break
    fi
    # Git can reuse an index entry after the configured clean filter changed.
    clean=$(g hash-object --path="$path" "$tmp/smudged")
    blob=$(g rev-parse --verify ":$path")
    if [ "$clean" != "$blob" ]; then
      lossy=yes
      break
    fi
    g hash-object --no-filters "$tmp/smudged"
  done < "$tmp/converted" > "$tmp/bytes"
  if [ "$lossy" = yes ]; then echo lossy; else g hash-object --no-filters "$tmp/bytes"; fi
}
`;
