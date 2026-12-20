#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HERDR_DIR="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
mod_source="$SCRIPT_DIR/mods/over9k-usage"
mod_link="$HERDR_DIR/mods/over9k-usage"

# Restore only a hook still pointing at this installation.
restore_hook() {
  local settings="$1" key="$2" script="$3" prior="$4" tmp
  local source_command="sh \"$mod_source/$script\""
  local linked_command="sh \"$mod_link/$script\""
  [ -f "$settings" ] || return 0
  grep -Fq "over9k-usage/$script" "$settings" || return 0
  if ! command -v jq >/dev/null 2>&1; then
    echo "Install jq to remove the retired Over9k hook in $settings." >&2
    return 1
  fi
  local -a backup_args=()
  if [ -s "$prior" ]; then
    backup_args=(--slurpfile previous "$prior")
  else
    backup_args=(--argjson previous '[]')
  fi
  tmp="$(mktemp "$settings.over9k.XXXXXX")"
  if ! jq --arg key "$key" --arg source "$source_command" --arg linked "$linked_command" \
    "${backup_args[@]}" '
      if .[$key].command == $source or .[$key].command == $linked then
        ($previous[0] | if .type == "command" then . else .[$key] end) as $old
        | if $old == null then del(.[$key]) else .[$key] = $old end
      else empty end
    ' "$settings" > "$tmp"; then
    rm -f "$tmp"
    return 1
  fi
  if [ -s "$tmp" ]; then
    mv "$tmp" "$settings"
  else
    rm -f "$tmp"
  fi
}

agy_dir="$HOME/.gemini/antigravity-cli"
restore_hook "$agy_dir/settings.json" statusLine antigravity/agy-statusline.sh "$agy_dir/.over9k-was.json"
restore_hook "$agy_dir/settings.json" title antigravity/agy-title.sh "$agy_dir/.over9k-was.json"
restore_hook "$HOME/.claude/settings.json" statusLine claude-statusline.sh "$HOME/.claude/.over9k-statusline-was.json"

if [ -L "$mod_link" ] && [ "$(readlink "$mod_link")" = "$mod_source" ]; then
  unlink "$mod_link"
fi
