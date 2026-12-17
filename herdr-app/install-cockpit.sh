#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HERDR_DIR="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
COCKPIT_SRC="${COCKPIT_SRC:-$HOME/Workspace/cockpit}"
COCKPIT_REPO="${COCKPIT_REPO:-git@github.com:atonovum/cockpit.git}"
COCKPIT_REPO_HTTPS="${COCKPIT_REPO_HTTPS:-https://github.com/atonovum/cockpit.git}"

if ! command -v cargo >/dev/null 2>&1; then
  echo "Error: cargo (Rust) is required to build the Antigravity-enabled cockpit fork." >&2
  echo "Install Rust first: brew install rust  (macOS) or https://rustup.rs (Linux)" >&2
  exit 1
fi

if [ ! -d "$COCKPIT_SRC/.git" ]; then
  mkdir -p "$(dirname "$COCKPIT_SRC")"
  git clone "$COCKPIT_REPO" "$COCKPIT_SRC" || git clone "$COCKPIT_REPO_HTTPS" "$COCKPIT_SRC"
else
  echo "Updating existing checkout in $COCKPIT_SRC..."
  git -C "$COCKPIT_SRC" pull --ff-only || true
fi

if ! git -C "$COCKPIT_SRC" remote get-url upstream >/dev/null 2>&1; then
  git -C "$COCKPIT_SRC" remote add upstream https://github.com/quaresc/cockpit.git
fi

echo "Building release cockpit binary..."
(cd "$COCKPIT_SRC/herdr/tui" && cargo build --release --bin cockpit)

mkdir -p "$HOME/.local/bin" "$HOME/.config/cockpit"
ln -sfn "$COCKPIT_SRC/herdr/tui/target/release/cockpit" "$HOME/.local/bin/cockpit"
ln -sfn "$COCKPIT_SRC/herdr" "$HOME/.config/cockpit/herdr"

echo "Installing cockpit layouts & mod into $HERDR_DIR..."
"$HOME/.local/bin/cockpit" app install --from "$COCKPIT_SRC/app"

# Keep dev-settings keys.json symlink intact (cockpit app install writes a regular file)
if [ -f "$SCRIPT_DIR/keys.json" ]; then
  ln -sfn "$SCRIPT_DIR/keys.json" "$HERDR_DIR/keys.json"
fi

echo "Starting cockpit hub..."
"$HOME/.local/bin/cockpit" hub start >/dev/null || true

echo ""
echo "Done! Antigravity-enabled cockpit is installed."
echo "  Binary:  $HOME/.local/bin/cockpit -> $COCKPIT_SRC/herdr/tui/target/release/cockpit"
echo "  Layouts: cockpit, cockpit-chat (switch layouts with Cmd+Shift+L / Ctrl+Shift+L)"
