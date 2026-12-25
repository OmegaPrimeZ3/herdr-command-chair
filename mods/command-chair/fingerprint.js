// What a checkout holds right now, to tell whether it has moved since: its
// commit, its branch and one hash of everything uncommitted.

import { must } from "./repo.js";

// Never writes objects or runs clean filters. Anything that can't be read stops
// it: left out, its changes would go unnoticed. A link counts by where it
// points, and a repository inside this one by its commit and its changes.
const STAMP = `
set -eo pipefail
git rev-parse --verify -q HEAD || echo unborn
git symbolic-ref --short -q HEAD || echo
{
  git --no-optional-locks status --porcelain -z -uall
  git diff --cached --raw --no-abbrev --no-ext-diff
  git ls-files -z -mo --exclude-standard | {
    files=()
    while IFS= read -r -d '' file; do
      if [ -L "$file" ]; then
        printf '%s\\0' "$file"
        readlink "$file"
      elif [ -f "$file" ]; then
        files+=("$file")
      elif [ -e "$file/.git" ]; then
        git -C "$file" rev-parse --verify -q HEAD || echo unborn
        git -C "$file" --no-optional-locks status --porcelain -z
      fi
    done
    if [ "\${#files[@]}" -gt 0 ]; then printf '%s\\0' "\${files[@]}" | xargs -0 git hash-object --no-filters --; fi
  }
} | git hash-object --stdin`;

/** { tip, branch, dirty }. `tip` is "unborn" before the first commit, `branch` null when detached. */
export async function snapshot({ root, on }) {
  const [tip, branch, dirty] = (await must("bash", ["-c", STAMP], { cwd: root, on })).trim().split("\n");
  return { tip, branch: branch || null, dirty };
}
