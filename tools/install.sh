#!/bin/sh
# Copies the layout and its mod into the Herdr home. Herdr only reloads real
# files inside its home, so this copies instead of linking. Safe to run again,
# to update. `--remove` takes them out again, and keeps your settings.
set -eu
repo=$(cd "$(dirname "$0")/.." && pwd)
target=${HERDR_APP_HOME:-$HOME/.config/herdr-app}
[ -d "$target" ] || { echo "No Herdr home at $target. Start the Herdr app once first." >&2; exit 1; }
if [ "${1:-}" = "--remove" ]; then
  rm -rf "$target/mods/command-chair"
  rm -f "$target/layouts/command-chair.json" "$target/layouts/command-chair.png"
  echo "Removed. If its layout is still shown, pick another with ctrl-shift-l."
  exit
fi
mkdir -p "$target/mods/command-chair" "$target/layouts"
cp -R "$repo/mods/command-chair/." "$target/mods/command-chair/"
cp "$repo"/layouts/command-chair.* "$target/layouts/"
command -v herdr-app >/dev/null || { echo "Installed. Pick Command Chair in the app's layouts."; exit; }
herdr-app check "$target/mods/command-chair"
echo "Installed. Show it with: herdr-app do layout.switch --name command-chair"
