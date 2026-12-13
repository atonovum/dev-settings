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

## Herdr (Multi-Files Layout & Mod)

`herdr-app/` contains a custom Herdr layout (`Herdr (Multi-Files)`) and `multi-files` mod adding multi-file tabs, split view, read-only/edit mode with local & remote saving, and opening files beside terminals.

### Install / Sync on Another Machine

```bash
# First time:
git clone git@github.com:atonovum/dev-settings.git ~/Workspace/dev-settings
# Or update existing repo:
cd ~/Workspace/dev-settings && git pull

# Link layout and mod into ~/.config/herdr-app (hot-reloads automatically)
./herdr-app/install.sh

# Switch to the custom layout in a running Herdr window (or press Ctrl+Shift+L)
herdr-app do layout.switch '{"name":"main-multifile"}'
```

### Usage

- **Multi-File Tabs**
  - Click files in the tree to open them in tabs at the top of the `Files` panel.
  - Close a tab with its `×` button or **middle-click**; close all tabs with the `×` button in the panel header.
  - When the panel width is `560px` or wider, the file tree stays visible on the left alongside the editor. Toggle the tree anytime with the left-panel icon in the header.
- **Split View (2 Files Side-by-Side or Top/Bottom)**
  - Use the **Split Top/Bottom** or **Split Left/Right** buttons in the header to view two open files simultaneously.
  - **Right-click** or **Shift+click** any file in the tree or tab bar to open it directly in the second split slot.
  - Click a split slot to target it for subsequent file clicks; use `⇄` to swap slots or `×` to close the split.
- **Edit & Save (Local & Remote Machines)**
  - Files open in **read-only** mode by default. Click **`Edit`** in the editor header to enable editing (`Editing` badge + accent border when focused).
  - Unsaved changes show an orange dot (`●`) on the tab and header.
  - Save with **`Save`** or **`⌘S`** (`Ctrl+S`), discard changes with **`↺`**, or press **`Esc`** to release editor focus.
  - Conflict check prevents silently overwriting files modified externally on disk (offers **Overwrite** or reload `↻`). Files over 400 KB remain read-only.
- **Open Files Beside Terminals (Independent Panes)**
  - Click the split icon (`split-right`) on any file tree row or editor header (or the layers icon in the panel header) to open that file as an independent Herdr pane beside your terminal.
- **Switch Back to Default Layout**
  - Press `Ctrl+Shift+L` (or `Settings → Look`) to switch between `Herdr (Multi-Files)` and the default `Herdr` (`main`) layout anytime.
