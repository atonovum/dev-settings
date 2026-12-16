---
name: herdr-swarm
description: Orchestrate a heterogeneous multi-agent swarm (Claude Code, Codex, Pi, Antigravity/agy, Cursor, Grok, oh-my-pi) inside Herdr with Antigravity-style Overview/Board/Members/Hive Graph UI, Herdr git worktree isolation, and KV-cache-friendly Markdown document handoffs (.herdr-swarm/). Activate when the user asks for a Herdr swarm, heterogeneous multi-agent collaboration across CLI agents, or invokes /herdr-swarm.
---

# Herdr Heterogeneous Multi-Agent Swarm (`herdr-swarm`)

Run a coordinated team of **different CLI coding agents** (`claude`, `codex`, `pi`, `agy`, `cursor`, `omp`, `grok`) in persistent `herdr-core` (`hc`) terminals with:
- **Antigravity-style Swarm UI** (`Overview`, `Board`, `Members`, `Graph` with `Hive` honeycomb & `Mentions` views + live timeline replay),
- **Herdr Git Worktree Isolation** (`~/.herdr/worktrees/<repo>/swarm-...`), and
- **KV-Cache-Friendly Document Handoffs (`.herdr-swarm/`)** so heterogeneous models never lose context or blow prefix caches when collaborating or hot-swapping engines.

---

## Coordinator Workflow

### 1. Initialize the Swarm & Write Shared Context (`CONTEXT.md`)

Unlike single-model subagents, heterogeneous CLI models cannot share internal KV caches. Keep prompts lean and put architectural background, file boundaries, and interface contracts into `.herdr-swarm/CONTEXT.md` (automatically mirrored into every member's worktree and excluded via `.git/info/exclude` so `git status` stays clean):

```sh
SWARM_CLI="${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods/swarm/swarm.py"

SWARM_ID=$(python3 "$SWARM_CLI" init \
  --bind-self \
  --title "<Short Swarm Title>" \
  --goal "<Clear overall goal and verification gate>" \
  --cwd "$(pwd)" | python3 -c 'import json,sys; print(json.load(sys.stdin)["data"]["swarm"]["swarm_id"])')

# Populate shared context for progressive on-demand reading by subagents
python3 "$SWARM_CLI" context --swarm "$SWARM_ID" --set "# Architecture & Contracts
- Owned modules, shared types/APIs, and verification commands..."

# Open the Swarm UI panel in Herdr
herdr-app do layout.select --stack panel-body --child swarm && herdr-app do layout.show --id panel || herdr-app do mod.open --name swarm
```

### 2. Define Threads & Spawn Worktree-Isolated Heterogeneous Workers + `@verifier`

- Prefer `--workspace worktree` (or `--workspace auto`) when workers edit or build code so each gets its own Herdr worktree branch and `.herdr-swarm/` context mirror.
- Group related slices with `--thread "<Thread Title>"` so `Overview` and the `Hive` honeycomb graph organize workstreams cleanly.
- Add a `@verifier` (`--role verifier`) on a **different CLI engine** for independent cross-checking.

```sh
python3 "$SWARM_CLI" add --swarm "$SWARM_ID" \
  --name auth-api --agent claude --workspace worktree \
  --thread "Auth & Session Pipeline" \
  --brief "Implement token refresh validation in src/auth/*.ts. Read .herdr-swarm/CONTEXT.md first, commit on your branch, update .herdr-swarm/handoffs/auth-api.md, and notify @verifier."

python3 "$SWARM_CLI" add --swarm "$SWARM_ID" \
  --name verifier --role verifier --agent agy --workspace inherit \
  --thread "Final release verification gate" \
  --brief "Read worker handoffs in .herdr-swarm/handoffs/*.md, inspect branches (`swarm.py diff`), run full test suite, and post [verified] sign-off to @coordinator."
```

### 3. Wait Idle at Zero Cost & Hot-Swap Engines Seamlessly When Rate-Limited

- Summarize the roster to the user and **end your turn** (do NOT poll in a `sleep` loop). Idle members sleep at zero token cost and wake automatically when `@mentioned`.
- If any worker hits a rate limit (e.g. `424`) or model quota exhaustion, hot-swap its CLI engine in-place—`switch` automatically snapshots `git status` / `git diff --stat` into `.herdr-swarm/handoffs/<member>.md` and boots the replacement engine in the **exact same worktree**:

```sh
python3 "$SWARM_CLI" switch --swarm "$SWARM_ID" --member auth-api --agent grok
```

### 4. Inspect Handoffs, Merge Worktrees, and Mark Complete

```sh
python3 "$SWARM_CLI" board --swarm "$SWARM_ID" --text
python3 "$SWARM_CLI" diff --swarm "$SWARM_ID" --member auth-api
# `kill` alone stops the member and keeps its worktree; `--cleanup-worktree` also removes the checkout (branch is kept)
# and is refused while the worktree has uncommitted changes (merge/commit first; `--force` discards them)
python3 "$SWARM_CLI" kill --swarm "$SWARM_ID" --member auth-api --cleanup-worktree
python3 "$SWARM_CLI" complete --swarm "$SWARM_ID" --summary "All slices verified, merged, and tests passing."
```

---

## Worker / Verifier Rules

1. **Progressive Context Reading**: Read `.herdr-swarm/INDEX.md` and `.herdr-swarm/CONTEXT.md` (plus peer `.herdr-swarm/handoffs/<peer>.md` when integrating or verifying) instead of asking for full chat history dumps.
2. **Document-First Handoff**: Before ending your turn, update `.herdr-swarm/handoffs/<your-name>.md` (either by editing the file directly or running `swarm.py handoff --done "..." --next "..."`) with modified files, test results, and any interface notes.
3. **Board Notification**: Always post a concise summary to the shared board with an explicit `@mention` (`@verifier`, `@coordinator`, or `@all`) before ending your turn.
