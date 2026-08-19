# =====================================================
# NOTE
# =====================================================
# macOS / Linux(Ubuntu) 공용 .zshrc
# - macOS 설정은 활성화되어 있습니다.
# - Linux 전용 설정은 "[linux]" 주석으로 표시되어 있으며 주석 처리되어 있습니다.
#   Linux 에서 사용할 때는 [linux] 블록을 해제하고 [macos] 블록을 주석 처리하세요.

# Enable Powerlevel10k instant prompt. Should stay close to the top of ~/.zshrc.
# Initialization code that may require console input (password prompts, [y/n]
# confirmations, etc.) must go above this block; everything else may go below.
if [[ -r "${XDG_CACHE_HOME:-$HOME/.cache}/p10k-instant-prompt-${(%):-%n}.zsh" ]]; then
  source "${XDG_CACHE_HOME:-$HOME/.cache}/p10k-instant-prompt-${(%):-%n}.zsh"
fi

# If you come from bash you might have to change your $PATH.
# export PATH=$HOME/bin:$HOME/.local/bin:/usr/local/bin:$PATH

# =====================================================
# oh-my-zsh
# =====================================================
# Path to your Oh My Zsh installation.
export ZSH="$HOME/.oh-my-zsh"

# Set name of the theme to load --- if set to "random", it will
# load a random theme each time Oh My Zsh is loaded, in which case,
# to know which specific one was loaded, run: echo $RANDOM_THEME
# See https://github.com/ohmyzsh/ohmyzsh/wiki/Themes
ZSH_THEME="powerlevel10k/powerlevel10k"
DEFAULT_USER=$USER

# Set list of themes to pick from when loading at random
# Setting this variable when ZSH_THEME=random will cause zsh to load
# a theme from this variable instead of looking in $ZSH/themes/
# If set to an empty array, this variable will have no effect.
# ZSH_THEME_RANDOM_CANDIDATES=( "robbyrussell" "agnoster" )

# Uncomment the following line to use case-sensitive completion.
# CASE_SENSITIVE="true"

# Uncomment the following line to use hyphen-insensitive completion.
# Case-sensitive completion must be off. _ and - will be interchangeable.
# HYPHEN_INSENSITIVE="true"

# Uncomment one of the following lines to change the auto-update behavior
# zstyle ':omz:update' mode disabled  # disable automatic updates
# zstyle ':omz:update' mode auto      # update automatically without asking
# zstyle ':omz:update' mode reminder  # just remind me to update when it's time

# Uncomment the following line to change how often to auto-update (in days).
# zstyle ':omz:update' frequency 13

# Uncomment the following line if pasting URLs and other text is messed up.
# DISABLE_MAGIC_FUNCTIONS="true"

# Uncomment the following line to disable colors in ls.
# DISABLE_LS_COLORS="true"

# Uncomment the following line to disable auto-setting terminal title.
# DISABLE_AUTO_TITLE="true"

# Uncomment the following line to enable command auto-correction.
# ENABLE_CORRECTION="true"

# Uncomment the following line to display red dots whilst waiting for completion.
# You can also set it to another string to have that shown instead of the default red dots.
# e.g. COMPLETION_WAITING_DOTS="%F{yellow}waiting...%f"
# Caution: this setting can cause issues with multiline prompts in zsh < 5.7.1 (see #5765)
# COMPLETION_WAITING_DOTS="true"

# Uncomment the following line if you want to disable marking untracked files
# under VCS as dirty. This makes repository status check for large repositories
# much, much faster.
# DISABLE_UNTRACKED_FILES_DIRTY="true"

# Uncomment the following line if you want to change the command execution time
# stamp shown in the history command output.
# You can set one of the optional three formats:
# "mm/dd/yyyy"|"dd.mm.yyyy"|"yyyy-mm-dd"
# or set a custom format using the strftime function format specifications,
# see 'man strftime' for details.
# HIST_STAMPS="mm/dd/yyyy"

# Would you like to use another custom folder than $ZSH/custom?
# ZSH_CUSTOM=/path/to/new-custom-folder

# Which plugins would you like to load?
# Standard plugins can be found in $ZSH/plugins/
# Custom plugins may be added to $ZSH_CUSTOM/plugins/
# Example format: plugins=(rails git textmate ruby lighthouse)
# Add wisely, as too many plugins slow down shell startup.
plugins=(
    git
    fzf
    zsh-autosuggestions
    zsh-syntax-highlighting
)

source $ZSH/oh-my-zsh.sh

# zsh-syntax-highlighting
# [macos]
source $HOME/dev/zsh-syntax-highlighting/zsh-syntax-highlighting.zsh
# [linux]
# source /usr/share/zsh-syntax-highlighting/zsh-syntax-highlighting.zsh

# =====================================================
# User configuration
# =====================================================

# export MANPATH="/usr/local/man:$MANPATH"

# You may need to manually set your language environment
# export LANG=en_US.UTF-8

# Preferred editor for local and remote sessions
# if [[ -n $SSH_CONNECTION ]]; then
#   export EDITOR='vim'
# else
#   export EDITOR='nvim'
# fi

# Compilation flags
# export ARCHFLAGS="-arch $(uname -m)"

# Set personal aliases, overriding those provided by Oh My Zsh libs,
# plugins, and themes. Aliases can be placed here, though Oh My Zsh
# users are encouraged to define aliases within a top-level file in
# the $ZSH_CUSTOM folder, with .zsh extension. Examples:
# - $ZSH_CUSTOM/aliases.zsh
# - $ZSH_CUSTOM/macos.zsh
# For a full list of active aliases, run `alias`.
#
# Example aliases
# alias zshconfig="mate ~/.zshrc"
# alias ohmyzsh="mate ~/.oh-my-zsh"

# =====================================================
# powerlevel10k
# =====================================================
# [macos] homebrew 로 설치한 powerlevel10k
source /opt/homebrew/share/powerlevel10k/powerlevel10k.zsh-theme

# To customize prompt, run `p10k configure` or edit ~/.p10k.zsh.
[[ ! -f ~/.p10k.zsh ]] || source ~/.p10k.zsh

# =====================================================
# fzf
# =====================================================
# export FZF_DEFAULT_OPTS='--height 40% --layout=reverse --border --inline-info'
export FZF_DEFAULT_OPTS='--height 40% --layout=reverse --inline-info'
[ -f ~/.fzf.zsh ] && source ~/.fzf.zsh

# =====================================================
# pyenv
# =====================================================
export PYENV_ROOT="$HOME/.pyenv"
[[ -d $PYENV_ROOT/bin ]] && export PATH="$PYENV_ROOT/bin:$PATH"

if command -v pyenv >/dev/null 2>&1; then
    eval "$(pyenv init - zsh)"
    eval "$(pyenv init --path)"
    eval "$(pyenv init -)"
    eval "$(pyenv virtualenv-init -)"
fi

# =====================================================
# [linux] uv (Astral)
# =====================================================
# [ -f "$HOME/.local/bin/env" ] && . "$HOME/.local/bin/env"

# =====================================================
# [linux] Go
# =====================================================
# export GOPATH="$HOME/go"
# export PATH="$PATH:/usr/local/go/bin:$GOPATH/bin"

# =====================================================
# Java
# =====================================================
# [linux] Java 17 (OpenJDK)
# export JAVA_HOME="/usr/lib/jvm/java-17-openjdk-amd64"
# export PATH="$JAVA_HOME/bin:$PATH"

# [macos] 시스템에 설치된 java 기준
# export JAVA_HOME=$(/usr/libexec/java_home)
# export PATH="$JAVA_HOME/bin:$PATH"

# =====================================================
# [macos] Key binding
# =====================================================
#bindkey "[D" backward-word
#bindkey "[C" forward-word
#bindkey "^[a" beginning-of-line
#bindkey "^[e" end-of-line

# =====================================================
# [macos] Set up C++ for coc.nvim
# =====================================================
#export PATH=/Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin:$PATH
#export CPLUS_INCLUDE_PATH=/usr/local/Cellar/llvm/11.0.0/include/c++/v1:/Library/Developer/CommandLineTools/SDKs/MacOSX10.15.sdk/usr/include
#export PATH=/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk/usr/include:$PATH

# =====================================================
# Editor
# =====================================================
alias vi="nvim"
alias vim="nvim"

export EDITOR=vim
export K9S_EDITOR=vim

# =====================================================
# Docker aliases
# =====================================================
alias dp='docker ps -a'
alias dv='docker volume'
alias dn='docker network'
alias di='docker images'
alias dr='docker rm'
alias ds='docker start'
alias dst='docker stop'
alias dl='docker logs -f'
alias drs='docker restart'
alias da='docker stats'
alias dsr='docker start'
alias dstats="docker stats --format 'table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}\t{{.NetIO}}\t{{.BlockIO}}'"

# =====================================================
# Git aliases
# =====================================================
alias gs="git status"
alias gc="git commit -m"
alias gca="git commit --amend"
alias gl="git log"
alias gck="git checkout"
alias gp="git push"
alias gpl="git pull"
alias gm="git merge"
alias gr="git rebase"
alias gb="git branch"
alias gd="git diff"

# =====================================================
# Kubernetes
# =====================================================
alias k=kubectl

export KUBE_HOME="$HOME/.kube"
export KUBECONFIG="$KUBE_HOME/config"
# export KUBECONFIG="$KUBECONFIG:$KUBE_HOME/dev-kubeconfig.yaml"

# cluster alias
# alias set-k8s-new="kubectl config use-context NAMESPACE@CONTEXT"

# =====================================================
# Local commands / utils
# =====================================================
# 지정한 키워드를 git 추적 파일 전체에서 치환
# 사용법: replaceAll [old-keyword] [new-keyword] [root-dir]
# NOTE: `sed -i .bak` 는 BSD sed(macOS) 문법입니다.
#       Linux(GNU sed) 에서는 `sed -i.bak` 로 바꿔서 사용하세요.
replaceAll() {
    oldKeyword=$1
    newKeyword=$2
    rootDir=$3

    if [ -z $oldKeyword ] || [ -z $newKeyword ]; then
        echo "Usage: replaceAll [old-keyword] [new-keyword] [root-dir]"
        return
    fi

    if [ -z $rootDir ]; then
        rootDir="."
    fi

    fileList=$(git grep -l "$oldKeyword" $rootDir)
    while read -r filePath
    do
        cmd="s/$oldKeyword/$newKeyword/g"
        sed -i .bak -e "$cmd" $filePath
        echo "Replaced all keywords at $filePath"
    done <<< "$fileList"

    rm -rf */**/*.bak;
}

alias re="replaceAll"

# 현재 네임스페이스에서 지정된 상태(phase)의 모든 파드를 삭제하는 함수
# 사용법: clear_pods <PHASE>
clear_pods() {
  # 1. 인자로 phase가 입력되었는지 확인
  local phase="$1"
  if [[ -z "$phase" ]]; then
    echo "오류: 파드 상태(phase)를 입력해야 합니다."
    echo "사용법: clear_pods <상태> (예: Completed, Failed, Pending)"
    return 1
  fi

  # 2. 삭제될 파드 목록을 사용자에게 미리 보여주기 (Dry-run)
  echo "현재 네임스페이스에서 '$phase' 상태를 가진 아래 파드들이 삭제될 예정입니다:"
  kubectl get pods --field-selector="status.phase=$phase"
  echo "----------------------------------------------------------------"

  # get 명령어의 결과가 없을 경우를 대비해 한 번 더 확인
  # 이 부분은 kubectl이 "No resources found" 메시지를 출력해주므로 생략 가능
  #
  kubectl delete pods --field-selector="status.phase=$phase"
  echo "삭제가 완료되었습니다."
}

# =====================================================
# Locale
# =====================================================
export LC_ALL=ko_KR.UTF-8
