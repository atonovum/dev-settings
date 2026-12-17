# Usage

## Install Neovim 0.9.x

https://github.com/neovim/neovim/wiki/Building-Neovim

## Install node (>=17), yarn

### MacOS

``` bash
brew install neovim node
brew install yarn --ignore-dependencies
brew update
brew upgrade node yarn
```

### Linux

```bash
sudo apt-get update
sudo apt-get install build-essential
sudo apt-get install curl
curl -sL https://deb.nodesource.com/setup_18.x | sudo -E bash -- 
sudo apt-get install nodejs
sudo npm install -g yarn
```

## Neovim Plugins

```bash
git clone https://github.com/atonovum/dev-settings
mv dev-settings/nvim ~/.config

# install vim-plug
curl -fLo ~/.local/share/nvim/site/autoload/plug.vim --create-dirs \
    https://raw.githubusercontent.com/junegunn/vim-plug/master/plug.vim

vi -c "PlugInstall"

# build coc.nvim if got error
cd ~/.config/nvim/plugged/coc.nvim
yarn install
yarn build
```

## Herdr (Multi-Files + Dev Mods Suite)

`herdr-app/` contains a custom Herdr layout (`Herdr (Multi-Files)`), merged `keys.json`, 8 synced mods, and agent adapters:

- **`multi-files`**: Multi-file tabs, top/bottom & side-by-side split view, read-only/edit mode with safe local & remote saving, and opening files beside terminals.
- **`tabs-ports`**: Modern `sheet-tabs` bar extended with **`Ports`** (with unseen-port badge), **`Swarm`**, and **`Insights`** buttons.
- **`swarm`** (`shentry/herdr-swarm`): Antigravity-inspired heterogeneous multi-agent swarm board (`Claude Code`, `Codex`, `Antigravity (agy)`, `Pi`, etc.) with shared `@mention` board, isolated Git worktrees, Hive/Mentions graph, and `Peek`/`Steer` controls. Also links `/herdr-swarm` skills & commands for `agy`, `claude`, and `codex`.
- **`over9k-usage`** (`herunan/herdr-over9k` + live sync): 30px bottom strip showing live Claude, Codex (`codex app-server`), and Antigravity/Gemini 5-hour/weekly/3P quota limits with 3-minute auto-sync, a manual **`↻ Sync`** button, and click-to-cycle limit windows.
- **`insights`** (`GaganSD/coding-agent-toolkit`): Native token usage & model ranking dashboard across Claude Code, Codex, OpenCode, Antigravity, and Pi (requires Node.js 22.15+).
- **`claude-usage`** (`cunderw/herdr-claude-usage`): Detailed Claude Code 5-hour/weekly limits, forecast, 7-day cost chart, and per-agent breakdown.
- **`ports`** (`ship-it-mind/herdr-ports`): VS Code-style Ports panel detecting listening ports on SSH machines (e.g. `ubuntu-2504`) with 1-click forwarding.
- **`git`** (`JeHwanYoo/herdr-git-mods`): Full Git client overlay/pane with working changes, side-by-side diff, commit graph, and branch/rebase actions.
- **Browser (`zenbu-labs/terminal-browser`)**: Real Chromium rendering inside Herdr panes via Kitty graphics + CDP agent integration.

### Install / Sync on Another Machine (macOS & Linux Remote Hosts)

```bash
# First time:
git clone git@github.com:atonovum/dev-settings.git ~/Workspace/dev-settings
# Or update existing repo:
cd ~/Workspace/dev-settings && git pull

# Link layout, keys.json, all 8 mods, and herdr-swarm skills/commands (hot-reloads automatically)
./herdr-app/install.sh

# Switch to the custom layout in a running Herdr window (or press Ctrl+Shift+L)
herdr-app do layout.switch '{"name":"main-multifile"}'

# Install terminal-browser (browser inside Herdr terminal panes)
curl -fsSL https://terminal-browser.sh/install | bash

# Enable Antigravity (agy) 5h/weekly quota reporting for Over9k bottom bar
./herdr-app/enable-agy-quota.sh on

# Optional: build & install the Antigravity-enabled cockpit fork (atonovum/cockpit)
./herdr-app/install-cockpit.sh
```

### Shortcuts & Usage

| Feature | How to Open / Use |
| :--- | :--- |
| **Multi-File Viewer & Editor** | Top bar **`Files`** button (click to open tabs, right-click / `Shift+click` to split, **`Edit`** + **`⌘S`** to edit/save, split icon to open beside terminal) |
| **Ports (SSH Port Forwarding)** | Top bar **`Ports`** button or **`Ctrl+Shift+R`** |
| **Herdr Swarm (Multi-Agent Board)** | Top bar **`Swarm`** button / **`⌘⌥S`** (side panel), **`⌘⇧S`** (full board overlay), or `/herdr-swarm <task>` inside `agy` / `claude` |
| **Cockpit (Antigravity Fork)** | Switch layout with **`⌘⇧L`** (`cockpit` / `cockpit-chat`); **`⌘⇧P`** palette, **`⌘⌥0`** Home ↔ Work, **`⌘⌥B`** right panel (`atonovum/cockpit`) |
| **Insights Dashboard** | Top bar **`Insights`** button |
| **Over9k Usage Strip (Live Sync)** | Always docked at the bottom (30px); auto-syncs every 3m, click **`↻ Sync`** (or Palette `Usage: Sync Quotas Now`) for instant refresh, click a service to cycle `5h`/`7d`/`3P` |
| **Claude Usage Popup / Pane** | **`Ctrl+B u`** (popup) or **`Ctrl+B y`** (right split pane) |
| **Git Client** | **`⌘G`** (`Cmd+G`) |
| **Terminal Browser** | Run `terminal-browser open http://localhost:3000` inside any Herdr pane |
| **Switch Back to Default Layout** | **`Ctrl+Shift+L`** (or `Settings → Look`) |
