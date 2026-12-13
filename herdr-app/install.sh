#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HERDR_DIR="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"

mkdir -p "$HERDR_DIR/layouts" "$HERDR_DIR/mods"

# Symlink custom layout
rm -f "$HERDR_DIR/layouts/main-multifile.json"
ln -s "$SCRIPT_DIR/layouts/main-multifile.json" "$HERDR_DIR/layouts/main-multifile.json"

# Symlink custom multi-files mod (remove existing directory or symlink cleanly)
if [ -L "$HERDR_DIR/mods/multi-files" ]; then
  rm -f "$HERDR_DIR/mods/multi-files"
elif [ -d "$HERDR_DIR/mods/multi-files" ]; then
  rm -rf "$HERDR_DIR/mods/multi-files"
fi
ln -s "$SCRIPT_DIR/mods/multi-files" "$HERDR_DIR/mods/multi-files"

echo "Linked Herdr multi-files layout & mod into $HERDR_DIR"
echo "  - $HERDR_DIR/layouts/main-multifile.json -> $SCRIPT_DIR/layouts/main-multifile.json"
echo "  - $HERDR_DIR/mods/multi-files -> $SCRIPT_DIR/mods/multi-files"

if command -v herdr-app >/dev/null 2>&1; then
  herdr-app check "$HERDR_DIR/mods/multi-files" || true
  echo "To switch layout in a running Herdr window:"
  echo "  herdr-app do layout.switch '{\"name\":\"main-multifile\"}'"
fi
