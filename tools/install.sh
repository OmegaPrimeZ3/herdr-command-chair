#!/bin/sh
# Copies the layout and its mod into the Herdr home. Herdr only reloads real
# files inside its home, so this copies instead of linking. Safe to run again.
set -eu
repo=$(cd "$(dirname "$0")/.." && pwd)
target=${HERDR_APP_HOME:-$HOME/.config/herdr-app}
[ -d "$target" ] || { echo "No Herdr home at $target. Start the Herdr app once first." >&2; exit 1; }
mkdir -p "$target/mods/command-chair"
cp -R "$repo/mods/command-chair/." "$target/mods/command-chair/"
cp "$repo"/layouts/command-chair.* "$target/layouts/"
herdr-app check "$target/mods/command-chair"
echo "Installed. Show it with: herdr-app do layout.switch --name command-chair"
