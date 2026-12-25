// A repository's setup command, run in the terminal its agent then starts in. Pure.

// It reports to Herdr as an agent does, so a failure turns red on the map and
// waits there for an answer.
const SCRIPT = `
report() { printf '\\033]7501;state=%s:app=setup\\033\\\\' "$1"; }
printf 'Setting up this worktree: %s\\n\\n' "$1"
report working
if ! sh -c "$1"; then
  report blocked
  printf '\\nSetup failed. Press Enter to start the agent anyway, or Ctrl+C to stop. '
  read -r _ || exit 1
fi
shift
exec "$@"`;

export const withSetup = (command, argv) => ["sh", "-c", SCRIPT, "setup", command, ...argv];

/** "a, b/c" as paths. Throws on one that could reach outside the repository. */
export function parsePaths(text) {
  const paths = text.split(",").map((p) => p.trim().replace(/\/+$/, "")).filter(Boolean);
  const outside = paths.find((p) => p.startsWith("/") || p.startsWith("~") || p.split("/").some((part) => part === ".." || part === ".git"));
  if (outside) throw new Error(`${outside} isn't a file of this repository.`);
  return paths;
}
