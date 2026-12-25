#!/bin/sh
# Copies the layout and its mod into the Herdr home. Herdr only reloads real
# files inside its home, so this copies instead of linking. Safe to run again.
set -eu
repo=$(cd "$(dirname "$0")/.." && pwd)
target=${HERDR_APP_HOME:-$HOME/.config/herdr-app}
[ -d "$target" ] || { echo "No Herdr home at $target. Start the Herdr app once first." >&2; exit 1; }
mkdir -p "$target/mods/mothership"
cp -R "$repo/mods/mothership/." "$target/mods/mothership/"
cp "$repo"/layouts/mothership.* "$target/layouts/"
herdr-app check "$target/mods/mothership"
echo "Installed. Show it with: herdr-app do layout.switch --name mothership"
