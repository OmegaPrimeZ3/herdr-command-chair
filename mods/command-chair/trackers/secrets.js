// API tokens, in the macOS Keychain. The app only ever reads them: a person
// types one into a terminal, so it never passes through a file or a command line.

import { exec, run } from "herdr";

const SERVICE = "herdr-command-chair";

/** The token, or null when none is saved (or this isn't a Mac). */
export async function readToken(account) {
  const r = await exec("security", ["find-generic-password", "-s", SERVICE, "-a", account, "-w"]).catch(() => null);
  return r?.code === 0 ? r.stdout.trim() || null : null;
}

// `security` cuts a typed password at 128 characters, and Jira's are longer:
// the shell reads the token and hands it over on stdin.
const ASK = `
printf 'Paste the token for %s, then press Enter. It stays hidden.\\n> ' "$2"
IFS= read -rs token; echo
case "$token" in
  ''|*[!A-Za-z0-9._~+/=:-]*) echo "That doesn't look like a token."; ok=1 ;;
  *) printf 'add-generic-password -U -s "%s" -a "%s" -w "%s"\\n' "$1" "$2" "$token" | security -i
     [ "$(security find-generic-password -s "$1" -a "$2" -w 2>/dev/null)" = "$token" ]; ok=$? ;;
esac
[ "$ok" = 0 ] && echo "Saved in your Keychain." || echo "Not saved."
echo "Press Enter to close."; read -r _
`;

export function askForToken(account) {
  run("tab.new", { name: "Save token", argv: ["/bin/bash", "-c", ASK, "bash", SERVICE, account] });
}
