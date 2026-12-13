#!/usr/bin/env bash
set -euo pipefail

# Enables or disables Over9k's Antigravity (agy) statusLine & title hooks
# so over9k-usage displays live Gemini & 3p (Claude/GPT) 5h/weekly quota limits.
# Usage:
#   ./enable-agy-quota.sh on
#   ./enable-agy-quota.sh off

MODE="${1:-on}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
AGY_SCRIPT_DIR="$SCRIPT_DIR/mods/over9k-usage/antigravity"
AGY_DIR="$HOME/.gemini/antigravity-cli"
SETTINGS="$AGY_DIR/settings.json"
BACKUP="$AGY_DIR/.over9k-was.json"

command -v jq >/dev/null 2>&1 || {
  echo "jq is required (e.g. brew install jq or sudo apt install jq)" >&2
  exit 1
}

[ -d "$AGY_DIR" ] || {
  echo "Antigravity directory not found: $AGY_DIR" >&2
  exit 1
}

[ -s "$SETTINGS" ] || echo '{}' > "$SETTINGS"

OURS='((.statusLine.command // "") | test("agy-statusline\\.sh"))'

apply_jq() {
  local tmp
  tmp="$(mktemp)"
  if jq "$@" "$SETTINGS" > "$tmp" && [ -s "$tmp" ]; then
    mv "$tmp" "$SETTINGS"
  else
    rm -f "$tmp"
    echo "Failed to update $SETTINGS" >&2
    exit 1
  fi
}

case "$MODE" in
  on)
    if jq -e "(.statusLine != null or .title != null) and ($OURS | not)" "$SETTINGS" >/dev/null 2>&1; then
      jq '{statusLine, title}' "$SETTINGS" > "$BACKUP"
    fi
    apply_jq \
      --arg s "sh \"$AGY_SCRIPT_DIR/agy-statusline.sh\"" \
      --arg t "sh \"$AGY_SCRIPT_DIR/agy-title.sh\"" \
      '.statusLine = {type: "command", command: $s, stack_with_default: true} | .title = {type: "command", command: $t}'
    echo "Enabled Antigravity (agy) quota reporting in $SETTINGS"
    echo "Restart any running agy session; quota will appear in Herdr's bottom bar after the next reply."
    ;;
  off)
    if [ -s "$BACKUP" ]; then
      apply_jq --slurpfile w "$BACKUP" 'del(.statusLine, .title) + ($w[0] | with_entries(select(.value != null)))'
      rm -f "$BACKUP"
    else
      apply_jq "if $OURS then del(.statusLine, .title) else . end"
    fi
    echo "Disabled Antigravity (agy) quota reporting in $SETTINGS"
    ;;
  *)
    echo "Usage: $0 [on|off]" >&2
    exit 2
    ;;
esac
