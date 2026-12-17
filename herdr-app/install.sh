#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HERDR_DIR="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"

mkdir -p "$HERDR_DIR/layouts" "$HERDR_DIR/mods"

# Symlink custom layout
rm -f "$HERDR_DIR/layouts/main-multifile.json"
ln -s "$SCRIPT_DIR/layouts/main-multifile.json" "$HERDR_DIR/layouts/main-multifile.json"

# Symlink keys.json (back up existing non-symlink keys.json once)
if [ -f "$HERDR_DIR/keys.json" ] && [ ! -L "$HERDR_DIR/keys.json" ]; then
  cp "$HERDR_DIR/keys.json" "$HERDR_DIR/keys.json.bak-$(date +%Y%m%d%H%M%S)"
fi
rm -f "$HERDR_DIR/keys.json"
ln -s "$SCRIPT_DIR/keys.json" "$HERDR_DIR/keys.json"

# Symlink all custom mods managed by dev-settings
MODS=(
  "multi-files"
  "tabs-ports"
  "over9k-usage"
  "insights"
  "claude-usage"
  "ports"
  "git"
  "swarm"
)

for mod in "${MODS[@]}"; do
  if [ -L "$HERDR_DIR/mods/$mod" ]; then
    rm -f "$HERDR_DIR/mods/$mod"
  elif [ -d "$HERDR_DIR/mods/$mod" ]; then
    rm -rf "$HERDR_DIR/mods/$mod"
  fi
  ln -s "$SCRIPT_DIR/mods/$mod" "$HERDR_DIR/mods/$mod"
done

# Install herdr-swarm agent skills / slash commands (shared across Codex, Claude Code, Antigravity)
SWARM_ADAPTERS="$SCRIPT_DIR/adapters/herdr-swarm"
if [ -d "$SWARM_ADAPTERS" ]; then
  mkdir -p "$HOME/.agents/skills/herdr-swarm" "$HOME/.claude/commands" "$HOME/.gemini/config/skills/herdr-swarm"
  ln -sf "$SWARM_ADAPTERS/skills/herdr-swarm/SKILL.md" "$HOME/.agents/skills/herdr-swarm/SKILL.md"
  ln -sf "$SWARM_ADAPTERS/skills/herdr-swarm/SKILL.md" "$HOME/.gemini/config/skills/herdr-swarm/SKILL.md"
  ln -sf "$SWARM_ADAPTERS/claude/commands/herdr-swarm.md" "$HOME/.claude/commands/herdr-swarm.md"
  if [ -d "$HOME/.pi/agent" ]; then
    mkdir -p "$HOME/.pi/agent/extensions"
    ln -sf "$SWARM_ADAPTERS/pi/extensions/herdr-swarm.ts" "$HOME/.pi/agent/extensions/herdr-swarm.ts"
  fi
fi

echo "Linked Herdr layout, keys.json, ${#MODS[@]} mods, and herdr-swarm adapters into $HERDR_DIR"

if command -v herdr-app >/dev/null 2>&1; then
  for mod in "${MODS[@]}"; do
    herdr-app check "$HERDR_DIR/mods/$mod"
  done
  echo ""
  echo "To switch layout in a running Herdr window:"
  echo "  herdr-app do layout.switch '{\"name\":\"main-multifile\"}'"
fi

if ! command -v terminal-browser >/dev/null 2>&1 && [ ! -x "$HOME/.local/bin/terminal-browser" ]; then
  echo ""
  echo "Optional: install terminal-browser (browser inside Herdr panes):"
  echo "  curl -fsSL https://terminal-browser.sh/install | bash"
fi

if [ -d "$HOME/.gemini/antigravity-cli" ]; then
  echo ""
  echo "To show Antigravity (agy) 5h/weekly quota in the bottom bar:"
  echo "  $SCRIPT_DIR/enable-agy-quota.sh on"
fi

if [ ! -x "$HOME/.local/bin/cockpit" ]; then
  echo ""
  echo "Optional: build & install the Antigravity-enabled cockpit fork (atonovum/cockpit):"
  echo "  $SCRIPT_DIR/install-cockpit.sh"
fi
