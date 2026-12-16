#!/usr/bin/env python3
"""Herdr Swarm core engine: multi-agent message board, heterogeneous CLI spawner, worktrees, and @mention wakeup."""
from __future__ import annotations

import argparse
from contextlib import contextmanager
import fcntl
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
import uuid
from typing import Any

NAME_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,23}$")
MENTION_RE = re.compile(r"(?<![A-Za-z0-9._%+-])@([a-z0-9][a-z0-9_-]{0,23})\b")
RESERVED_NAMES = {"all", "user", "system"}

AGENT_PROFILES: dict[str, dict[str, Any]] = {
    "claude": {
        "key": "claude",
        "label": "Claude Code",
        "icon": "icons/claude.svg",
        "tint": False,
        "argv": ["claude"],
        "model_flag": "--model",
        "prompt_mode": "positional",
    },
    "codex": {
        "key": "codex",
        "label": "Codex",
        "icon": "icons/codex.svg",
        "tint": False,
        "argv": ["codex", "--no-daemon"],
        "model_flag": "--model",
        "prompt_mode": "positional",
    },
    "pi": {
        "key": "pi",
        "label": "Pi",
        "icon": "icons/pi.svg",
        "tint": True,
        "argv": ["pi"],
        "model_flag": "--model",
        "prompt_mode": "positional",
    },
    "antigravity": {
        "key": "antigravity",
        "label": "Antigravity",
        "icon": "icons/antigravity.svg",
        "tint": False,
        "argv": ["agy"],
        "model_flag": "--model",
        "prompt_mode": "flag:-i",
    },
    "omp": {
        "key": "omp",
        "label": "oh-my-pi",
        "icon": "icons/omp.svg",
        "tint": True,
        "argv": ["omp"],
        "model_flag": "--model",
        "prompt_mode": "send",
    },
    "cursor": {
        "key": "cursor",
        "label": "Cursor",
        "icon": "icons/cursor.svg",
        "tint": True,
        "argv": ["agent"],
        "model_flag": "--model",
        "prompt_mode": "positional",
    },
    "grok": {
        "key": "grok",
        "label": "Grok",
        "icon": "icons/grok.svg",
        "tint": True,
        "argv": ["grok"],
        "model_flag": "--model",
        "prompt_mode": "positional",
    },
    "gemini": {
        "key": "gemini",
        "label": "Gemini",
        "icon": "icons/gemini.svg",
        "tint": True,
        "argv": ["gemini"],
        "model_flag": "--model",
        "prompt_mode": "send",
    },
    "opencode": {
        "key": "opencode",
        "label": "OpenCode",
        "icon": "icons/opencode.svg",
        "tint": True,
        "argv": ["opencode"],
        "model_flag": "--model",
        "prompt_mode": "send",
    },
    "human": {
        "key": "human",
        "label": "Human",
        "icon": "icons/shell.svg",
        "tint": True,
        "argv": [],
        "model_flag": None,
        "prompt_mode": "none",
    },
}

AGENT_ALIASES: dict[str, str] = {
    "claude-code": "claude",
    "cc": "claude",
    "openai-codex": "codex",
    "pi-coding-agent": "pi",
    "agy": "antigravity",
    "oh-my-pi": "omp",
    "agent": "cursor",
}


class SwarmError(Exception):
    def __init__(self, message: str, code: str = "swarm_error") -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def data_home() -> Path:
    override = os.environ.get("HERDR_SWARM_HOME")
    root = Path(override).expanduser() if override else (Path.home() / ".config" / "herdr-swarm")
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    try:
        os.chmod(root, 0o700)
    except OSError:
        pass
    return root


def app_home() -> Path:
    override = os.environ.get("HERDR_APP_HOME")
    return Path(override).expanduser() if override else (Path.home() / ".config" / "herdr-app")


def script_path() -> Path:
    override = os.environ.get("HERDR_SWARM_SCRIPT")
    if override:
        return Path(override).expanduser().resolve()
    return Path(__file__).resolve()


def python_cmd() -> str:
    return os.environ.get("HERDR_SWARM_PYTHON") or sys.executable or "python3"


def cli_invocation() -> str:
    return shlex.join([python_cmd(), str(script_path())])


def find_hc() -> str:
    override = os.environ.get("HERDR_SWARM_HC")
    if override:
        return override
    found = shutil.which("hc")
    if found:
        return found
    for candidate in (Path.home() / ".local" / "bin" / "hc", Path("/opt/homebrew/bin/hc"), Path("/usr/local/bin/hc")):
        if candidate.is_file() and os.access(candidate, os.X_OK):
            return str(candidate)
    return "hc"


def augmented_path() -> str:
    extra = [
        str(Path.home() / ".local" / "bin"),
        str(Path.home() / ".pi" / "agent" / "bin"),
        str(Path.home() / ".grok" / "bin"),
        "/opt/homebrew/bin",
        "/usr/local/bin",
    ]
    current = os.environ.get("PATH", "")
    parts = [p for p in current.split(os.pathsep) if p]
    for item in extra:
        if item not in parts and os.path.isdir(item):
            parts.append(item)
    return os.pathsep.join(parts)


def resolve_agent_profile(agent_name: str) -> dict[str, Any]:
    raw = (agent_name or "").strip().lower()
    if not raw:
        raise SwarmError("必须指定 Agent 类型（例如 claude、codex、pi、agy）。", "invalid_agent")
    canonical = AGENT_ALIASES.get(raw, raw)
    if canonical in AGENT_PROFILES:
        return dict(AGENT_PROFILES[canonical])
    if not re.match(r"^[a-z0-9][a-z0-9._-]{0,31}$", canonical):
        raise SwarmError(f"不支持的 Agent 标识: {agent_name}", "invalid_agent")
    return {
        "key": canonical,
        "label": agent_name.strip(),
        "icon": "icons/shell.svg",
        "tint": True,
        "argv": [canonical],
        "model_flag": "--model",
        "prompt_mode": "send",
    }


def installed_agents() -> list[dict[str, Any]]:
    search_path = augmented_path()
    out: list[dict[str, Any]] = []
    for key in ("claude", "codex", "pi", "antigravity", "cursor", "grok", "omp", "gemini", "opencode"):
        prof = AGENT_PROFILES[key]
        exe = prof["argv"][0]
        resolved = shutil.which(exe, path=search_path)
        out.append({
            "key": prof["key"],
            "label": prof["label"],
            "icon": prof["icon"],
            "tint": prof["tint"],
            "argv": prof["argv"],
            "installed": bool(resolved),
            "executable": resolved,
        })
    return out


def atomic_write_private(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    fd, tmp = tempfile.mkstemp(prefix=".swarm-", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(content)
            handle.flush()
            os.fsync(handle.fileno())
        os.chmod(tmp, 0o600)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            try:
                os.unlink(tmp)
            except OSError:
                pass


def touch_pulse(swarm_id: str = "") -> None:
    try:
        pulse = data_home() / "events" / "pulse.json"
        atomic_write_private(pulse, json.dumps({"swarm_id": swarm_id, "at": time.time()}))
    except OSError:
        pass


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS swarms (
    swarm_id TEXT PRIMARY KEY,
    space_id TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL,
    goal TEXT NOT NULL DEFAULT '',
    root_cwd TEXT NOT NULL,
    repo_main TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    coordinator_address TEXT,
    created_at REAL NOT NULL,
    updated_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS members (
    swarm_id TEXT NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'worker',
    agent_key TEXT NOT NULL,
    agent_label TEXT NOT NULL,
    icon TEXT,
    tint INTEGER NOT NULL DEFAULT 0,
    model TEXT NOT NULL DEFAULT '',
    argv_json TEXT NOT NULL DEFAULT '[]',
    terminal_address TEXT,
    parent_address TEXT,
    workspace_mode TEXT NOT NULL DEFAULT 'inherit',
    cwd TEXT NOT NULL,
    branch TEXT,
    brief TEXT NOT NULL DEFAULT '',
    lifecycle TEXT NOT NULL DEFAULT 'active',
    last_read_seq INTEGER NOT NULL DEFAULT 0,
    last_post_seq INTEGER NOT NULL DEFAULT 0,
    last_post_at REAL,
    last_summary TEXT NOT NULL DEFAULT '',
    last_delivery_seq INTEGER NOT NULL DEFAULT 0,
    last_delivery_at REAL NOT NULL DEFAULT 0,
    delivery_error TEXT NOT NULL DEFAULT '',
    created_at REAL NOT NULL,
    killed_at REAL,
    PRIMARY KEY (swarm_id, name),
    FOREIGN KEY (swarm_id) REFERENCES swarms(swarm_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS posts (
    swarm_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    sender TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'post',
    recipients_json TEXT NOT NULL DEFAULT '[]',
    body TEXT NOT NULL,
    created_at REAL NOT NULL,
    PRIMARY KEY (swarm_id, seq),
    FOREIGN KEY (swarm_id) REFERENCES swarms(swarm_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS threads (
    swarm_id TEXT NOT NULL,
    thread_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at REAL NOT NULL,
    PRIMARY KEY (swarm_id, thread_id),
    FOREIGN KEY (swarm_id) REFERENCES swarms(swarm_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS tasks (
    swarm_id TEXT NOT NULL,
    task_id TEXT NOT NULL,
    thread_id TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL,
    member_name TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'in_progress',
    completed_seq INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    updated_at REAL NOT NULL,
    PRIMARY KEY (swarm_id, task_id),
    FOREIGN KEY (swarm_id) REFERENCES swarms(swarm_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_swarms_space ON swarms(space_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_members_terminal ON members(terminal_address);
"""


@contextmanager
def connect_db():
    root = data_home()
    db_path = root / "swarm.sqlite3"
    conn = sqlite3.connect(str(db_path), timeout=15.0)
    conn.row_factory = sqlite3.Row
    try:
        os.chmod(db_path, 0o600)
    except OSError:
        pass
    try:
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA foreign_keys=ON;")
        conn.execute("PRAGMA busy_timeout=10000;")
        conn.executescript(SCHEMA_SQL)
        cols = {r["name"] for r in conn.execute("PRAGMA table_info(members)").fetchall()}
        if "thread_id" not in cols:
            conn.execute("ALTER TABLE members ADD COLUMN thread_id TEXT NOT NULL DEFAULT ''")
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def run_hc(args: list[str], timeout: float = 20.0) -> tuple[int, str, str]:
    env = dict(os.environ)
    env["PATH"] = augmented_path()
    try:
        proc = subprocess.run(
            [find_hc(), *args],
            capture_output=True,
            text=True,
            timeout=timeout,
            env=env,
        )
        return proc.returncode, proc.stdout, proc.stderr
    except FileNotFoundError as exc:
        raise SwarmError("未找到 hc (herdr-core) 可执行文件，请检查 PATH 或 HERDR_SWARM_HC。", "hc_missing") from exc
    except subprocess.TimeoutExpired as exc:
        raise SwarmError(f"hc 命令超时: {' '.join(args[:3])}", "hc_timeout") from exc


def list_hc_terminals() -> dict[str, dict[str, Any]]:
    if os.environ.get("HERDR_SWARM_NO_HC") == "1":
        mock_file = os.environ.get("HERDR_SWARM_MOCK_TERMINALS")
        if mock_file and os.path.exists(mock_file):
            try:
                raw = json.loads(Path(mock_file).read_text(encoding="utf-8"))
                items = raw.get("terminals", raw) if isinstance(raw, dict) else raw
                return {str(t["address"]): t for t in items if isinstance(t, dict) and t.get("address")}
            except Exception:
                return {}
        return {}
    code, stdout, _stderr = run_hc(["ls", "--all", "--json"], timeout=10.0)
    if code != 0 or not stdout.strip():
        return {}
    try:
        payload = json.loads(stdout)
        items = payload.get("terminals", []) if isinstance(payload, dict) else payload
        return {str(item["address"]): item for item in items if isinstance(item, dict) and item.get("address")}
    except json.JSONDecodeError:
        return {}


def get_hc_terminal(address: str) -> dict[str, Any] | None:
    if not address:
        return None
    if os.environ.get("HERDR_SWARM_NO_HC") == "1":
        return list_hc_terminals().get(address)
    code, stdout, _stderr = run_hc(["get", address, "--json"], timeout=8.0)
    if code != 0 or not stdout.strip():
        return None
    try:
        data = json.loads(stdout)
        return data if isinstance(data, dict) else None
    except json.JSONDecodeError:
        return None


def normalize_hc_status(item: dict[str, Any] | None) -> tuple[str, str | None, str | None]:
    """Return (terminal_state, status_word, agent_app)."""
    if not item:
        return "missing", None, None
    t_state = str(item.get("state") or "missing")
    raw_status = item.get("status")
    app_name = item.get("agent")
    if isinstance(raw_status, dict):
        status_word = raw_status.get("state")
        app_name = raw_status.get("app") or app_name
    elif isinstance(raw_status, str):
        status_word = raw_status
    else:
        status_word = None
    return t_state, status_word, app_name


def compute_member_display_state(row: sqlite3.Row | dict[str, Any], live_item: dict[str, Any] | None) -> str:
    lifecycle = row["lifecycle"]
    if lifecycle == "killed":
        return "killed"
    if row["agent_key"] == "human":
        return "waiting"
    if not row["terminal_address"]:
        return "stopped" if lifecycle == "stopped" else "waiting"
    t_state, status_word, _ = normalize_hc_status(live_item)
    if t_state != "live":
        return "stopped"
    if status_word in ("blocked", "error"):
        return "blocked"
    if status_word == "working":
        return "working"
    # If spawned very recently (<8s) and no status reported yet, treat as working/booting
    if status_word is None and (time.time() - float(row["created_at"])) < 8.0:
        return "working"
    return "waiting"


def validate_member_name(name: str, allow_coordinator: bool = False) -> str:
    cleaned = (name or "").strip().lower().lstrip("@")
    if not NAME_RE.match(cleaned):
        raise SwarmError(
            f"成员名称 '{name}' 无效：需为 1-24 位小写字母、数字、- 或 _，且以字母或数字开头。",
            "invalid_name",
        )
    if cleaned in RESERVED_NAMES:
        raise SwarmError(f"成员名称 '{cleaned}' 为系统保留字。", "reserved_name")
    if not allow_coordinator and (cleaned == "coordinator" or cleaned.startswith("coordinator-")):
        raise SwarmError("普通成员不能命名为 coordinator。", "reserved_name")
    return cleaned


def summarize_line(text: str, limit: int = 110) -> str:
    collapsed = " ".join((text or "").strip().split())
    if len(collapsed) <= limit:
        return collapsed
    return collapsed[: limit - 1].rstrip() + "…"


def parse_mentions(body: str, roster_names: list[str], explicit_to: list[str] | None = None) -> list[str]:
    found: list[str] = []
    candidates = [t.strip().lower().lstrip("@") for t in (explicit_to or []) if t.strip()]
    candidates.extend(m.group(1).lower() for m in MENTION_RE.finditer(body or ""))
    roster_set = set(roster_names)
    for token in candidates:
        if token == "all":
            if "all" not in found:
                found.append("all")
            continue
        if token in roster_set:
            if token not in found:
                found.append(token)
            continue
        # Support group prefix mentions like @fix matching fix-1..fix-4 (AGY behavior)
        prefix = token + "-"
        matched_group = [r for r in roster_names if r.startswith(prefix) and r[len(prefix) :].isdigit()]
        for member in matched_group:
            if member not in found:
                found.append(member)
    return found


def expand_recipients(mentions: list[str], roster_names: list[str], sender: str) -> list[str]:
    if "all" in mentions:
        return [name for name in roster_names if name != sender]
    return [name for name in mentions if name in roster_names and name != sender]


def worktrees_base_dir() -> Path:
    settings_path = app_home() / "settings.json"
    directory = "~/.herdr/worktrees"
    if settings_path.is_file():
        try:
            cfg = json.loads(settings_path.read_text(encoding="utf-8"))
            custom = cfg.get("worktrees", {}).get("directory")
            if isinstance(custom, str) and custom.strip():
                directory = custom.strip()
        except Exception:
            pass
    return Path(directory).expanduser().resolve()


def detect_git_repo(folder: str) -> dict[str, str] | None:
    try:
        top = subprocess.run(
            ["git", "rev-parse", "--show-toplevel"],
            cwd=folder,
            capture_output=True,
            text=True,
            timeout=5.0,
        )
        common = subprocess.run(
            ["git", "rev-parse", "--path-format=absolute", "--git-common-dir"],
            cwd=folder,
            capture_output=True,
            text=True,
            timeout=5.0,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    if top.returncode != 0 or common.returncode != 0:
        return None
    top_out = top.stdout.strip()
    common_out = common.stdout.strip()
    main = common_out[:-5] if common_out.endswith("/.git") else common_out
    parts = [p for p in main.split("/") if p]
    repo_name = parts[-2] if len(parts) >= 2 and parts[-1] == ".bare" else (parts[-1] if parts else "repo")
    return {"top": top_out, "main": main, "name": repo_name}


def slugify_branch(branch: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "-", branch).strip("-")
    return cleaned or "worktree"


def create_member_worktree(root_cwd: str, swarm_id: str, member_name: str) -> tuple[str, str]:
    repo = detect_git_repo(root_cwd)
    if not repo:
        raise SwarmError(f"当前目录不在 Git 仓库中，无法为 @{member_name} 创建独立 worktree: {root_cwd}", "not_git_repo")
    short_id = swarm_id.replace("sw-", "")[:8]
    branch = f"swarm/{short_id}/{member_name}"
    wt_dir = worktrees_base_dir() / repo["name"] / slugify_branch(f"swarm-{short_id}-{member_name}")
    wt_dir.parent.mkdir(parents=True, exist_ok=True)

    check = subprocess.run(
        ["git", "show-ref", "--verify", "--quiet", f"refs/heads/{branch}"],
        cwd=repo["main"],
        capture_output=True,
        text=True,
        timeout=8.0,
    )
    if wt_dir.exists():
        return str(wt_dir), branch
    cmd = (
        ["git", "worktree", "add", str(wt_dir), branch]
        if check.returncode == 0
        else ["git", "worktree", "add", "-b", branch, str(wt_dir), "HEAD"]
    )
    res = subprocess.run(cmd, cwd=repo["top"], capture_output=True, text=True, timeout=60.0)
    if res.returncode != 0:
        err = (res.stderr or res.stdout or "").strip()
        raise SwarmError(f"git worktree 创建失败: {err}", "worktree_failed")
    return str(wt_dir), branch


def ensure_git_exclude_swarm_dir(cwd: str) -> bool:
    """Add /.herdr-swarm to git's local info/exclude (never touching tracked .gitignore). Returns True if cwd is a git checkout."""
    res = subprocess.run(
        ["git", "--no-optional-locks", "rev-parse", "--git-path", "info/exclude"],
        cwd=cwd,
        capture_output=True,
        text=True,
        timeout=5.0,
    )
    if res.returncode != 0 or not res.stdout.strip():
        return False
    raw_path = res.stdout.strip()
    excl_path = Path(raw_path) if os.path.isabs(raw_path) else (Path(cwd) / raw_path)
    try:
        excl_path.parent.mkdir(parents=True, exist_ok=True)
        existing = excl_path.read_text(encoding="utf-8") if excl_path.exists() else ""
        marker = "/.herdr-swarm"
        if marker not in [ln.strip() for ln in existing.splitlines()]:
            sep = "" if (not existing or existing.endswith("\n")) else "\n"
            excl_path.write_text(f"{existing}{sep}{marker}\n", encoding="utf-8")
        return True
    except OSError:
        return False


def swarm_docs_root(swarm_id: str) -> Path:
    d = data_home() / "swarms" / swarm_id / "docs"
    (d / "handoffs").mkdir(parents=True, exist_ok=True, mode=0o700)
    return d


def workspace_docs_rel_or_abs(swarm_id: str, cwd: str) -> str:
    """Return `.herdr-swarm` when mirrored inside a git repo/worktree, else canonical path."""
    if os.path.isdir(os.path.join(cwd, ".herdr-swarm")) or ensure_git_exclude_swarm_dir(cwd):
        return ".herdr-swarm"
    return str(swarm_docs_root(swarm_id))


DOC_SHARED_FILES = ("CONTEXT.md", "DECISIONS.md")
WORKTREE_DIRTY_MSG = "该 worktree 仍有未提交修改；请先合并/提交，或使用 --force 强制清理。"


@contextmanager
def docs_lock(swarm_id: str):
    """Serialize read-modify-write of a swarm's canonical docs across concurrent swarm.py processes."""
    lock_path = data_home() / "swarms" / swarm_id / "docs.lock"
    lock_path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    fd = os.open(str(lock_path), os.O_CREAT | os.O_RDWR, 0o600)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        yield
    finally:
        os.close(fd)


def write_text_if_changed(path: Path, content: str) -> None:
    try:
        if path.is_file() and path.read_text(encoding="utf-8") == content:
            return
    except (OSError, UnicodeDecodeError):
        pass
    atomic_write_private(path, content)


def merge_markdown(base: str, ours: str, theirs: str) -> str:
    """3-way union merge so edits made concurrently in different worktrees are all kept."""
    try:
        with tempfile.TemporaryDirectory(prefix="swarm-merge-") as tmp:
            files = {}
            for label, text in (("ours", ours), ("base", base), ("theirs", theirs)):
                files[label] = Path(tmp) / f"{label}.md"
                files[label].write_bytes(text.encode("utf-8"))
            res = subprocess.run(
                ["git", "merge-file", "-p", "--union", str(files["ours"]), str(files["base"]), str(files["theirs"])],
                capture_output=True,
                timeout=10.0,
            )
        if 0 <= res.returncode < 128:
            return res.stdout.decode("utf-8")
    except (OSError, subprocess.TimeoutExpired, UnicodeDecodeError):
        pass
    return ours.rstrip() + "\n\n" + theirs


def mirror_belongs_to_other_swarm(wt_docs: Path, swarm_id: str) -> bool:
    """A `.herdr-swarm/` mirror is per checkout; never harvest one that was last written by a different swarm."""
    try:
        head = (wt_docs / "INDEX.md").read_text(encoding="utf-8").splitlines()[0]
    except (OSError, UnicodeDecodeError, IndexError):
        return False
    found = re.search(r"\((sw-[0-9a-f]+)\)", head)
    return bool(found) and found.group(1) != swarm_id


def _harvest_doc(cand: Path, dest: Path, base: Path) -> None:
    if not cand.is_file() or cand.is_symlink():
        return
    try:
        incoming = cand.read_text(encoding="utf-8")
        if not dest.exists():
            atomic_write_private(dest, incoming)
            return
        current = dest.read_text(encoding="utf-8")
        if incoming == current:
            return
        if not base.is_file():
            # No merge base recorded yet (docs last synced by an older version): fall back to newest-wins
            if cand.stat().st_mtime > dest.stat().st_mtime + 0.05:
                atomic_write_private(dest, incoming)
            return
        base_text = base.read_text(encoding="utf-8")
        if incoming == base_text:
            return
        atomic_write_private(dest, incoming if current == base_text else merge_markdown(base_text, current, incoming))
    except (OSError, UnicodeDecodeError):
        return


def _harvest_worktree_docs(swarm_id: str, cwds: list[str]) -> None:
    canon = swarm_docs_root(swarm_id)
    base = canon / ".base"
    for cwd in dict.fromkeys(c for c in cwds if c and os.path.isdir(c)):
        wt_docs = Path(cwd) / ".herdr-swarm"
        if not wt_docs.is_dir() or wt_docs.is_symlink() or mirror_belongs_to_other_swarm(wt_docs, swarm_id):
            continue
        for shared_name in DOC_SHARED_FILES:
            _harvest_doc(wt_docs / shared_name, canon / shared_name, base / shared_name)
        wt_ho = wt_docs / "handoffs"
        if wt_ho.is_dir() and not wt_ho.is_symlink():
            for hf in wt_ho.glob("*.md"):
                _harvest_doc(hf, canon / "handoffs" / hf.name, base / "handoffs" / hf.name)


def harvest_worktree_handoffs(swarm_id: str, cwds: list[str]) -> None:
    """Pull back handoff/context/decisions Markdown edited directly inside member worktrees.

    Each file is compared against the copy last mirrored out (`docs/.base/`): untouched mirrors are ignored,
    a single edit fast-forwards, and edits from several worktrees are 3-way merged instead of overwriting each other.
    """
    with docs_lock(swarm_id):
        _harvest_worktree_docs(swarm_id, cwds)


def capture_git_checkpoint_block(cwd: str, branch: str | None, header: str) -> str:
    lines = [f"## {header} ({time.strftime('%Y-%m-%d %H:%M:%S')})"]
    lines.append(f"- **Workspace**: `{cwd}`" + (f" (branch `{branch}`)" if branch else ""))
    if os.path.isdir(cwd):
        st = subprocess.run(
            ["git", "--no-optional-locks", "status", "--short"],
            cwd=cwd,
            capture_output=True,
            text=True,
            timeout=5.0,
        )
        if st.returncode == 0:
            body = st.stdout.strip() or "(working tree clean)"
            lines.append(f"- **Uncommitted files**:\n```text\n{body[:1200]}\n```")
        lg = subprocess.run(
            ["git", "--no-optional-locks", "log", "-n", "3", "--oneline"],
            cwd=cwd,
            capture_output=True,
            text=True,
            timeout=5.0,
        )
        if lg.returncode == 0 and lg.stdout.strip():
            lines.append(f"- **Recent commits**:\n```text\n{lg.stdout.strip()}\n```")
        df = subprocess.run(
            ["git", "--no-optional-locks", "diff", "--stat"],
            cwd=cwd,
            capture_output=True,
            text=True,
            timeout=5.0,
        )
        if df.returncode == 0 and df.stdout.strip():
            lines.append(f"- **Diff stat**:\n```text\n{df.stdout.strip()[:1200]}\n```")
    return "\n".join(lines) + "\n"


def read_swarm_docs(swarm_id: str) -> dict[str, Any]:
    """Read-only view of the canonical docs: no harvesting, mirroring, or git calls (safe for UI polling)."""
    canon = swarm_docs_root(swarm_id)

    def read(path: Path) -> str:
        try:
            return path.read_text(encoding="utf-8") if path.is_file() else ""
        except (OSError, UnicodeDecodeError):
            return ""

    handoffs_list = []
    for hf in sorted((canon / "handoffs").glob("*.md")):
        txt = read(hf)
        handoffs_list.append({
            "member": hf.stem,
            "filename": f"handoffs/{hf.name}",
            "updated_at": hf.stat().st_mtime,
            "summary": summarize_line(txt.splitlines()[-1] if txt.splitlines() else "", 96),
            "content": txt,
        })
    return {
        "dir": str(canon),
        "context_md": read(canon / "CONTEXT.md"),
        "decisions_md": read(canon / "DECISIONS.md"),
        "index_md": read(canon / "INDEX.md"),
        "handoffs": handoffs_list,
    }


def sync_swarm_docs(conn: sqlite3.Connection, swarm_id: str) -> dict[str, Any]:
    """Maintain KV-cache-friendly structured Markdown handoff & context docs across all swarm worktrees."""
    with docs_lock(swarm_id):
        if not _sync_swarm_docs_locked(conn, swarm_id):
            return {}
    return read_swarm_docs(swarm_id)


def _sync_swarm_docs_locked(conn: sqlite3.Connection, swarm_id: str) -> bool:
    swarm = conn.execute("SELECT * FROM swarms WHERE swarm_id = ?", (swarm_id,)).fetchone()
    if not swarm:
        return False
    members = conn.execute("SELECT * FROM members WHERE swarm_id = ? ORDER BY created_at ASC", (swarm_id,)).fetchall()
    posts = conn.execute("SELECT * FROM posts WHERE swarm_id = ? ORDER BY seq ASC", (swarm_id,)).fetchall()

    all_cwds = [swarm["root_cwd"], *[m["cwd"] for m in members]]
    _harvest_worktree_docs(swarm_id, all_cwds)

    canon = swarm_docs_root(swarm_id)
    ctx_file = canon / "CONTEXT.md"
    if not ctx_file.exists():
        atomic_write_private(
            ctx_file,
            (
                f"# Swarm Shared Context: {swarm['title']}\n\n"
                f"## Goal\n{swarm['goal'] or swarm['title']}\n\n"
                "## Architecture & Shared Contracts\n"
                "- Coordinator and workers record shared module boundaries, file pointers, and test commands here so every model can read on demand without inflating prompt history.\n"
            ),
        )
    dec_file = canon / "DECISIONS.md"
    if not dec_file.exists():
        atomic_write_private(
            dec_file,
            "# Shared Interface & Design Decisions\n\n- Record cross-slice API/schema/type decisions here so parallel worktrees stay aligned.\n",
        )

    # Seed per-member handoff doc if missing
    for m in members:
        if m["role"] == "coordinator":
            continue
        hf = canon / "handoffs" / f"{m['name']}.md"
        if not hf.exists():
            ws_desc = f"Worktree `{m['cwd']}` (branch `{m['branch']}`)" if m["workspace_mode"] == "worktree" and m["branch"] else f"Shared `{m['cwd']}`"
            atomic_write_private(
                hf,
                (
                    f"# Handoff & Checkpoint: @{m['name']}\n\n"
                    f"- **Role**: `{m['role']}` | **Current Engine**: `{m['agent_label']}`\n"
                    f"- **Workspace**: {ws_desc}\n\n"
                    f"## Assignment Brief\n{m['brief'].strip()}\n\n"
                    "## Progress & Completed\n- (Update as slices complete so @verifier, @coordinator, or a switched model can pick up instantly.)\n\n"
                    "## Key Findings & Remaining Steps\n- (Pending initial turn.)\n"
                ),
            )

    # Render BOARD.md mirror
    board_lines = [f"# Shared Board: {swarm['title']} ({swarm_id})", f"Goal: {swarm['goal'] or swarm['title']}", ""]
    for p in posts[-60:]:
        recips = json.loads(p["recipients_json"] or "[]")
        to_str = " ".join(f"@{r}" for r in recips) if recips else "@board"
        ts = time.strftime("%H:%M:%S", time.localtime(float(p["created_at"])))
        board_lines.append(f"### #{p['seq']} ({ts}) @{p['sender']} → {to_str}")
        board_lines.append(p["body"].strip())
        board_lines.append("")
    write_text_if_changed(canon / "BOARD.md", "\n".join(board_lines).rstrip() + "\n")

    # Render compact INDEX.md table of contents
    roster_md = []
    for m in members:
        if m["lifecycle"] == "killed":
            continue
        br = f" · branch `{m['branch']}`" if m["branch"] else ""
        ho = f" · handoff: `handoffs/{m['name']}.md`" if m["role"] != "coordinator" else ""
        roster_md.append(f"- **@{m['name']}** (`{m['role']}`, `{m['agent_label']}`){br}{ho}")
    write_text_if_changed(
        canon / "INDEX.md",
        (
            f"# Herdr Swarm Context Pack ({swarm_id})\n\n"
            f"**Title**: {swarm['title']}\n"
            f"**Goal**: {swarm['goal'] or swarm['title']}\n\n"
            "## Progressive Context Files (Read on demand — keeps your prompt KV cache lean!)\n"
            "- `CONTEXT.md` — Architecture background, file boundaries, and acceptance criteria from @coordinator\n"
            "- `DECISIONS.md` — Cross-worker API/type contracts and shared decisions\n"
            "- `BOARD.md` — Latest @mention board messages\n"
            "- `handoffs/<member>.md` — Per-worker checkpoint & cross-model handoff notes\n\n"
            "## Active Team & Worktrees\n"
            + ("\n".join(roster_md) if roster_md else "- (No active members)")
            + "\n"
        ),
    )

    # Mirror into every git-backed workspace (excluding $HOME if non-git)
    home_abs = os.path.abspath(str(Path.home()))
    for cwd in dict.fromkeys(c for c in all_cwds if c and os.path.isdir(c)):
        if os.path.abspath(cwd) == home_abs and not os.path.exists(os.path.join(cwd, ".git")):
            continue
        if not ensure_git_exclude_swarm_dir(cwd):
            continue
        wt_docs = Path(cwd) / ".herdr-swarm"
        (wt_docs / "handoffs").mkdir(parents=True, exist_ok=True, mode=0o700)
        for fname in ("INDEX.md", "CONTEXT.md", "DECISIONS.md", "BOARD.md"):
            src = canon / fname
            if src.is_file():
                write_text_if_changed(wt_docs / fname, src.read_text(encoding="utf-8"))
        for hf in (canon / "handoffs").glob("*.md"):
            write_text_if_changed(wt_docs / "handoffs" / hf.name, hf.read_text(encoding="utf-8"))

    # Record what was just mirrored out as the merge base for the next harvest
    base = canon / ".base"
    for fname in DOC_SHARED_FILES:
        write_text_if_changed(base / fname, (canon / fname).read_text(encoding="utf-8"))
    for hf in (canon / "handoffs").glob("*.md"):
        write_text_if_changed(base / "handoffs" / hf.name, hf.read_text(encoding="utf-8"))
    return True


def worktree_is_dirty(wt_path: str) -> bool:
    ensure_git_exclude_swarm_dir(wt_path)
    st = subprocess.run(
        ["git", "--no-optional-locks", "status", "--porcelain"],
        cwd=wt_path,
        capture_output=True,
        text=True,
        timeout=10.0,
    )
    return st.returncode == 0 and bool(st.stdout.strip())


def remove_member_worktree(repo_main: str | None, wt_path: str, force: bool = False, swarm_id: str = "") -> tuple[bool, str]:
    if not repo_main or not wt_path or not os.path.exists(wt_path):
        return True, ""
    if os.path.abspath(repo_main) == os.path.abspath(wt_path):
        return False, "不能移除主仓库检出目录。"
    if not force and worktree_is_dirty(wt_path):
        return False, WORKTREE_DIRTY_MSG
    if swarm_id:
        harvest_worktree_handoffs(swarm_id, [wt_path])
    shutil.rmtree(Path(wt_path) / ".herdr-swarm", ignore_errors=True)
    cmd = ["git", "worktree", "remove", *(["--force"] if force else []), wt_path]
    res = subprocess.run(cmd, cwd=repo_main, capture_output=True, text=True, timeout=30.0)
    if res.returncode != 0:
        return False, (res.stderr or res.stdout or "git worktree remove failed").strip()
    return True, ""


def build_worker_bootstrap_prompt(
    swarm: sqlite3.Row | dict[str, Any],
    member_name: str,
    role: str,
    workspace_mode: str,
    cwd: str,
    branch: str | None,
    brief: str,
    roster: list[dict[str, Any]],
) -> str:
    cli = cli_invocation()
    swarm_id = swarm["swarm_id"]
    docs_ref = workspace_docs_rel_or_abs(swarm_id, cwd)
    handoff_ref = f"{docs_ref}/handoffs/{member_name}.md" if role != "coordinator" else f"{docs_ref}/CONTEXT.md"
    roster_lines = ", ".join(
        f"@{m['name']} ({m['role']} · {m['agent_label']})" for m in roster
    ) or f"@{member_name} ({role})"
    ws_note = (
        f"Isolated Herdr Git worktree `{cwd}` on branch `{branch}` (commit your changes on this branch before reporting done so @verifier or @coordinator can review/merge)."
        if workspace_mode == "worktree" and branch
        else f"Shared workspace `{cwd}` (edit ONLY files within your assigned scope)."
    )
    role_guide = {
        "verifier": (
            "You are a VERIFIER. Read `.herdr-swarm/CONTEXT.md` and worker handoffs in `.herdr-swarm/handoffs/*.md`, inspect diffs/branches, run tests, and do NOT rubber-stamp. "
            "Report issues on the board mentioning the responsible `@worker`, or report `[verified]` sign-off to `@coordinator`."
        ),
        "monitor": (
            "You are the MONITOR. Stay quiet unless woken for a stall check; inspect `board` and `status`, "
            "then post a concise nudge `@mention`ing the one member who should unblock progress."
        ),
        "coordinator": (
            "You are the COORDINATOR. Write shared architecture/contracts into `.herdr-swarm/CONTEXT.md` (`swarm.py context`), split the goal into non-overlapping worktree slices "
            f"(`{cli} add --swarm {swarm_id} --name <worker> --agent <claude|codex|pi|agy|grok> --workspace worktree --thread \"<Group>\" --brief \"...\"`), "
            "and end your turn to wait for `@coordinator` reports. When verified, run "
            f"`{cli} complete --swarm {swarm_id}`."
        ),
    }.get(
        role,
        f"You are a WORKER. Read `{docs_ref}/CONTEXT.md` for shared context, focus strictly on your slice, keep `{handoff_ref}` updated with progress/decisions for zero-loss handoff, and post your summary on the board.",
    )
    return (
        f"[Herdr Swarm: {swarm['title']} ({swarm_id})]\n"
        f"Identity: @{member_name} | Role: {role}\n"
        f"Swarm Goal: {swarm['goal'] or swarm['title']}\n"
        f"Team Roster: {roster_lines}\n"
        f"Workspace: {ws_note}\n\n"
        f"Context & Handoff Docs (Progressive on-demand files — preserves your prompt KV cache):\n"
        f"- Index & Roster: `{docs_ref}/INDEX.md`\n"
        f"- Shared Context & Contracts: `{docs_ref}/CONTEXT.md` & `{docs_ref}/DECISIONS.md`\n"
        f"- Your Handoff Checkpoint: `{handoff_ref}` (update before finishing or handing off!)\n\n"
        f"Role Instructions:\n{role_guide}\n\n"
        f"Shared Board Commands:\n"
        f"- Post update / completion (wakes @mentioned members): {cli} post --swarm {swarm_id} --from {member_name} --body \"@coordinator ...\"\n"
        f"- Update handoff checkpoint via CLI (or edit `{handoff_ref}` directly): {cli} handoff --swarm {swarm_id} --member {member_name} --done \"...\" --next \"...\"\n\n"
        f"CRITICAL RULE: Always update `{handoff_ref}` with key findings/files changed and post to the board with an `@mention` (`@verifier` or `@coordinator`) before ending your turn.\n\n"
        f"=== Assignment Brief ===\n{brief.strip()}\n"
    )


def spawn_member_terminal(
    swarm: sqlite3.Row | dict[str, Any],
    member_name: str,
    role: str,
    profile: dict[str, Any],
    model: str,
    workspace_mode: str,
    cwd: str,
    branch: str | None,
    brief: str,
    parent_address: str | None,
    open_in_space_tab: bool = False,
    roster: list[dict[str, Any]] | None = None,
) -> tuple[str | None, list[str], bool]:
    """Spawn an hc terminal for a member. Returns (terminal_address, argv, prompt_delivered_inline)."""
    if profile["key"] == "human":
        return None, [], True

    bootstrap = build_worker_bootstrap_prompt(
        swarm=swarm,
        member_name=member_name,
        role=role,
        workspace_mode=workspace_mode,
        cwd=cwd,
        branch=branch,
        brief=brief,
        roster=roster or [],
    )
    brief_file = data_home() / "swarms" / swarm["swarm_id"] / "briefs" / f"{member_name}.md"
    atomic_write_private(brief_file, bootstrap)

    argv = list(profile["argv"])
    if argv:
        resolved_exe = shutil.which(argv[0], path=augmented_path())
        if resolved_exe and shutil.which(argv[0]) is None:
            argv[0] = resolved_exe
    if model and profile.get("model_flag"):
        argv.extend([profile["model_flag"], model])

    prompt_mode = profile.get("prompt_mode", "send")
    delivered_inline = False
    launch_argv = list(argv)
    if prompt_mode == "positional":
        launch_argv.append(bootstrap)
        delivered_inline = True
    elif prompt_mode.startswith("flag:"):
        flag = prompt_mode.split(":", 1)[1]
        launch_argv.extend([flag, bootstrap])
        delivered_inline = True

    if os.environ.get("HERDR_SWARM_NO_HC") == "1":
        fake_addr = f"t{uuid.uuid4().hex[:4]}"
        return fake_addr, argv, delivered_inline

    short_id = swarm["swarm_id"].replace("sw-", "")[:6]
    term_name = re.sub(r"[^a-z0-9_-]+", "-", f"sw-{short_id}-{member_name}".lower())[:32].strip("-")
    hc_args = [
        "run",
        "--bg",
        "--json",
        "--no-notify",
        "--outlive-parent",
        "--cwd",
        cwd,
        "--name",
        term_name,
        "--label",
        f"herdr.swarm={swarm['swarm_id']}",
        "--label",
        f"herdr.swarm.member={member_name}",
        "--label",
        f"herdr.swarm.role={role}",
    ]
    if open_in_space_tab and swarm["space_id"]:
        local_space = swarm["space_id"].split("/", 1)[-1]
        hc_args.extend(["--keep", "--label", f"herdr.space={local_space}"])
    if parent_address:
        hc_args.extend(["--parent", parent_address])
    else:
        hc_args.append("--no-parent")
    hc_args.extend(["--", *launch_argv])

    code, stdout, stderr = run_hc(hc_args, timeout=25.0)
    if code != 0:
        # Retry once without --name in case of live terminal name collision
        hc_args_retry = [a for i, a in enumerate(hc_args) if a != "--name" and (i == 0 or hc_args[i - 1] != "--name")]
        code, stdout, stderr = run_hc(hc_args_retry, timeout=25.0)
        if code != 0:
            err_msg = (stderr or stdout or "hc run failed").strip()
            raise SwarmError(f"启动 @{member_name} ({profile['label']}) 失败: {err_msg}", "spawn_failed")

    try:
        info = json.loads(stdout)
        address = info.get("address") or info.get("terminal")
    except json.JSONDecodeError:
        address = None
    if not address:
        raise SwarmError(f"hc run 未返回终端地址: {stdout.strip()}", "spawn_failed")
    return str(address), argv, delivered_inline


def ensure_daemon_running() -> None:
    """Spawn a single background dispatcher process if active swarms exist and daemon isn't running."""
    if os.environ.get("HERDR_SWARM_NO_DAEMON") == "1" or os.environ.get("HERDR_SWARM_NO_HC") == "1":
        return
    runtime_dir = data_home() / "runtime"
    runtime_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
    lock_path = runtime_dir / "daemon.lock"
    try:
        fd = os.open(str(lock_path), os.O_CREAT | os.O_RDWR, 0o600)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            fcntl.flock(fd, fcntl.LOCK_UN)
        except BlockingIOError:
            os.close(fd)
            return
        os.close(fd)
    except OSError:
        return

    env = dict(os.environ)
    env["PATH"] = augmented_path()
    try:
        subprocess.Popen(
            [python_cmd(), str(script_path()), "daemon"],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
            env=env,
        )
    except OSError:
        pass


def format_wake_message(swarm: sqlite3.Row, member_name: str, unread_posts: list[sqlite3.Row], member_cwd: str = "") -> str:
    cli = cli_invocation()
    docs_ref = workspace_docs_rel_or_abs(swarm["swarm_id"], member_cwd or swarm["root_cwd"])
    lines = [f"[Swarm Board · {swarm['title']} ({swarm['swarm_id']}) — {len(unread_posts)} new mention(s) for @{member_name}]"]
    for post in unread_posts[-4:]:
        recips = json.loads(post["recipients_json"] or "[]")
        to_str = " ".join(f"@{r}" for r in recips) if recips else "@board"
        tag = f" [{post['kind'].upper()}]" if post["kind"] not in ("post", "") else ""
        body_txt = post["body"].strip()
        if len(body_txt) > 900:
            body_txt = body_txt[:900] + f" … (full post in `{docs_ref}/BOARD.md`)"
        lines.append(f"\n#{post['seq']}{tag} @{post['sender']} → {to_str}:\n{body_txt}")
    lines.append(
        f"\n---\nContext & peer handoffs synced at `{docs_ref}/` (`CONTEXT.md`, `BOARD.md`, `handoffs/*.md`). "
        f"Reply on board when ready: {cli} post --swarm {swarm['swarm_id']} --from {member_name} --body \"@recipient ...\""
    )
    return "\n".join(lines)


DELIVERY_CLAIM_TTL = 18.0


def terminal_accepts_delivery(live_item: dict[str, Any] | None, created_at: float, now: float) -> bool:
    """Only deliver when terminal is idle/done (or plain shell/unreported after startup settle)."""
    t_state, status_word, _ = normalize_hc_status(live_item)
    if t_state != "live":
        return False
    return status_word in ("idle", "done") or (status_word is None and (now - created_at) >= 4.0)


def dispatch_unread_for_swarm(conn: sqlite3.Connection, swarm_id: str, live_map: dict[str, dict[str, Any]] | None = None) -> list[dict[str, Any]]:
    # `hc send` is slow: flush the caller's pending writes first so no write lock is held while sending
    conn.commit()
    swarm = conn.execute("SELECT * FROM swarms WHERE swarm_id = ?", (swarm_id,)).fetchone()
    if not swarm or swarm["status"] != "active":
        return []
    members = conn.execute("SELECT * FROM members WHERE swarm_id = ? ORDER BY created_at ASC", (swarm_id,)).fetchall()
    if not members:
        return []
    posts = conn.execute("SELECT * FROM posts WHERE swarm_id = ? ORDER BY seq ASC", (swarm_id,)).fetchall()
    if not posts:
        return []

    if live_map is None:
        live_map = list_hc_terminals()

    roster_names = [m["name"] for m in members if m["lifecycle"] != "killed"]
    now = time.time()
    deliveries: list[dict[str, Any]] = []

    for m in members:
        if m["lifecycle"] != "active" or m["agent_key"] == "human" or not m["terminal_address"]:
            continue
        unread_since = int(m["last_read_seq"])
        relevant_mentions: list[sqlite3.Row] = []
        unread_context: list[sqlite3.Row] = []
        for p in posts:
            if int(p["seq"]) <= unread_since:
                continue
            unread_context.append(p)
            if p["sender"] == m["name"]:
                continue
            recips = expand_recipients(json.loads(p["recipients_json"] or "[]"), roster_names, p["sender"])
            if m["name"] in recips:
                relevant_mentions.append(p)

        if not relevant_mentions:
            continue

        max_seq = int(unread_context[-1]["seq"])
        prev_delivery_seq = int(m["last_delivery_seq"])
        prev_delivery_at = float(m["last_delivery_at"])
        # Cooldown so we never double-send before a terminal flips from idle to working
        if prev_delivery_seq >= max_seq and (now - prev_delivery_at) < DELIVERY_CLAIM_TTL:
            continue
        if not terminal_accepts_delivery(live_map.get(m["terminal_address"]), float(m["created_at"]), now):
            continue

        # Claim the delivery atomically (compare-and-set) so the daemon and a concurrent CLI call never both send it;
        # a claim left behind by a crashed sender expires after DELIVERY_CLAIM_TTL
        claim_at = time.time()
        claimed = conn.execute(
            """
            UPDATE members
               SET last_delivery_seq = ?, last_delivery_at = ?
             WHERE swarm_id = ? AND name = ? AND lifecycle = 'active' AND last_read_seq = ?
               AND NOT (last_delivery_seq > last_read_seq AND ? - last_delivery_at < ?)
            """,
            (max_seq, claim_at, swarm_id, m["name"], unread_since, claim_at, DELIVERY_CLAIM_TTL),
        ).rowcount
        conn.commit()
        if claimed != 1:
            continue

        # Re-check right before sending: the `hc ls` snapshot may be stale, and a permission prompt must never be typed into
        if not terminal_accepts_delivery(get_hc_terminal(m["terminal_address"]), float(m["created_at"]), time.time()):
            conn.execute(
                "UPDATE members SET last_delivery_seq = ?, last_delivery_at = ? WHERE swarm_id = ? AND name = ? AND last_delivery_seq = ?",
                (prev_delivery_seq, prev_delivery_at, swarm_id, m["name"], max_seq),
            )
            conn.commit()
            continue

        message = format_wake_message(swarm, m["name"], relevant_mentions, m["cwd"])
        if os.environ.get("HERDR_SWARM_NO_HC") == "1":
            send_ok, err_text = True, ""
        else:
            code, out, err = run_hc(["send", m["terminal_address"], message], timeout=15.0)
            send_ok = code == 0
            err_text = (err or out or "").strip() if not send_ok else ""

        if send_ok:
            conn.execute(
                """
                UPDATE members
                   SET last_read_seq = MAX(last_read_seq, ?), last_delivery_seq = ?, last_delivery_at = ?, delivery_error = ''
                 WHERE swarm_id = ? AND name = ?
                """,
                (max_seq, max_seq, time.time(), swarm_id, m["name"]),
            )
            deliveries.append({"swarm_id": swarm_id, "member": m["name"], "terminal": m["terminal_address"], "seq": max_seq})
        else:
            conn.execute(
                """
                UPDATE members
                   SET last_delivery_seq = ?, last_delivery_at = ?, delivery_error = ?
                 WHERE swarm_id = ? AND name = ?
                """,
                (prev_delivery_seq, time.time(), summarize_line(err_text, 160), swarm_id, m["name"]),
            )
        conn.commit()

    # Optional @monitor stall check: if all active members are waiting, no unread mentions pending, and quiet > 90s
    monitor = next((m for m in members if m["role"] == "monitor" and m["lifecycle"] == "active" and m["terminal_address"]), None)
    if monitor and not deliveries and posts:
        last_activity = max([float(posts[-1]["created_at"]), *(float(m["last_delivery_at"] or 0) for m in members)])
        states = [compute_member_display_state(m, live_map.get(m["terminal_address"])) for m in members if m["lifecycle"] == "active" and m["agent_key"] != "human"]
        has_done_post = any(p["kind"] == "done" for p in posts)
        if states and all(s == "waiting" for s in states) and not has_done_post and (now - last_activity) >= 90.0:
            if (now - float(monitor["last_delivery_at"] or 0)) >= 90.0:
                nudge = (
                    f"[Swarm Stall Check · {swarm['title']}]\n"
                    f"All swarm members are currently idle before swarm completion. "
                    f"Run `{cli_invocation()} board --swarm {swarm_id} --text` and `{cli_invocation()} status --swarm {swarm_id} --text`, "
                    f"then post a brief `@mention` calling on the one member (such as @verifier or @coordinator) who can unblock completion."
                )
                if os.environ.get("HERDR_SWARM_NO_HC") == "1":
                    ok = True
                else:
                    code, _, _ = run_hc(["send", monitor["terminal_address"], nudge], timeout=12.0)
                    ok = code == 0
                if ok:
                    conn.execute(
                        "UPDATE members SET last_delivery_at = ? WHERE swarm_id = ? AND name = ?",
                        (now, swarm_id, monitor["name"]),
                    )
                    conn.commit()
                    deliveries.append({"swarm_id": swarm_id, "member": monitor["name"], "terminal": monitor["terminal_address"], "stall_check": True})

    return deliveries


def resolve_context_swarm_and_sender(
    conn: sqlite3.Connection,
    swarm_id: str | None = None,
    sender: str | None = None,
    space_id: str | None = None,
) -> tuple[sqlite3.Row, str | None]:
    env_term = (os.environ.get("HC_TERMINAL_ID") or "").strip()
    if swarm_id:
        swarm = conn.execute("SELECT * FROM swarms WHERE swarm_id = ?", (swarm_id,)).fetchone()
        if not swarm:
            raise SwarmError(f"找不到蜂群: {swarm_id}", "not_found")
        if not sender and env_term:
            m = conn.execute(
                "SELECT name FROM members WHERE swarm_id = ? AND terminal_address = ? AND lifecycle != 'killed'",
                (swarm_id, env_term),
            ).fetchone()
            if m:
                sender = m["name"]
        return swarm, sender

    if env_term:
        row = conn.execute(
            """
            SELECT s.*, m.name AS member_name
              FROM members m
              JOIN swarms s ON s.swarm_id = m.swarm_id
             WHERE m.terminal_address = ? AND m.lifecycle != 'killed'
             ORDER BY CASE WHEN s.status = 'active' THEN 0 ELSE 1 END, s.updated_at DESC
             LIMIT 1
            """,
            (env_term,),
        ).fetchone()
        if row:
            swarm = conn.execute("SELECT * FROM swarms WHERE swarm_id = ?", (row["swarm_id"],)).fetchone()
            return swarm, (sender or row["member_name"])

    if space_id:
        swarm = conn.execute(
            "SELECT * FROM swarms WHERE space_id = ? AND status != 'archived' ORDER BY updated_at DESC LIMIT 1",
            (space_id,),
        ).fetchone()
        if swarm:
            return swarm, sender

    swarm = conn.execute(
        "SELECT * FROM swarms WHERE status = 'active' ORDER BY updated_at DESC LIMIT 1"
    ).fetchone()
    if not swarm:
        swarm = conn.execute("SELECT * FROM swarms ORDER BY updated_at DESC LIMIT 1").fetchone()
    if not swarm:
        raise SwarmError("当前还没有已创建的蜂群。", "no_swarm")
    return swarm, sender


def insert_post(
    conn: sqlite3.Connection,
    swarm_id: str,
    sender: str,
    body: str,
    kind: str = "post",
    explicit_to: list[str] | None = None,
) -> dict[str, Any]:
    text = (body or "").strip()
    if not text:
        raise SwarmError("看板消息内容不能为空。", "empty_body")
    if not conn.in_transaction:
        # Take the write lock before reading MAX(seq) so concurrent posters can never pick the same number
        conn.execute("BEGIN IMMEDIATE")
    roster_rows = conn.execute(
        "SELECT name FROM members WHERE swarm_id = ? AND lifecycle != 'killed' ORDER BY created_at ASC",
        (swarm_id,),
    ).fetchall()
    roster_names = [r["name"] for r in roster_rows]
    mentions = parse_mentions(text, roster_names, explicit_to)
    next_seq = int(
        conn.execute("SELECT COALESCE(MAX(seq), 0) + 1 FROM posts WHERE swarm_id = ?", (swarm_id,)).fetchone()[0]
    )
    now = time.time()
    conn.execute(
        """
        INSERT INTO posts (swarm_id, seq, sender, kind, recipients_json, body, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (swarm_id, next_seq, sender, kind, json.dumps(mentions, ensure_ascii=False), text, now),
    )
    conn.execute("UPDATE swarms SET updated_at = ? WHERE swarm_id = ?", (now, swarm_id))
    conn.execute(
        """
        UPDATE members
           SET last_post_seq = ?,
               last_post_at = ?,
               last_summary = ?,
               last_read_seq = MAX(last_read_seq, ?)
         WHERE swarm_id = ? AND name = ?
        """,
        (next_seq, now, summarize_line(text), next_seq, swarm_id, sender),
    )
    return {
        "swarm_id": swarm_id,
        "seq": next_seq,
        "sender": sender,
        "kind": kind,
        "recipients": mentions,
        "body": text,
        "created_at": now,
    }


DONE_HINT_RE = re.compile(
    r"(\[done\]|\[verified\]|\[complete\]|\bverified\b|\bsigned off\b|\ball tests pass|签收|验证通过|核验通过|已完成|全部通过)",
    re.IGNORECASE,
)


def slugify_id(text: str, fallback: str = "group") -> str:
    slug = re.sub(r"[^a-z0-9\u4e00-\u9fff]+", "-", (text or "").strip().lower()).strip("-")
    return slug[:36] or fallback


def build_threads_and_tasks(
    conn: sqlite3.Connection,
    swarm: sqlite3.Row,
    members_out: list[dict[str, Any]],
    posts_out: list[dict[str, Any]],
    max_seq: int,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], dict[str, int]]:
    swarm_id = swarm["swarm_id"]
    swarm_done = swarm["status"] == "completed"
    thread_rows = conn.execute(
        "SELECT * FROM threads WHERE swarm_id = ? ORDER BY sort_order ASC, created_at ASC",
        (swarm_id,),
    ).fetchall()
    task_rows = conn.execute(
        "SELECT * FROM tasks WHERE swarm_id = ? ORDER BY sort_order ASC, updated_at ASC",
        (swarm_id,),
    ).fetchall()

    member_by_name = {m["name"]: m for m in members_out}
    posts_by_sender: dict[str, list[dict[str, Any]]] = {}
    done_post_seq = max_seq if swarm_done else 0
    for p in posts_out:
        posts_by_sender.setdefault(p["sender"], []).append(p)
        if p["kind"] == "done" and not done_post_seq:
            done_post_seq = p["seq"]

    # Map explicit threads first
    threads_map: dict[str, dict[str, Any]] = {}
    for tr in thread_rows:
        tid = tr["thread_id"]
        threads_map[tid] = {
            "id": tid,
            "title": tr["title"],
            "description": tr["description"] or "",
            "members": [],
            "tasks": [],
            "explicit": True,
        }

    def infer_member_completion(m: dict[str, Any]) -> tuple[str, int]:
        name = m["name"]
        own_posts = [p for p in posts_by_sender.get(name, []) if p["kind"] != "brief"]
        for p in own_posts:
            if p["kind"] == "done" or DONE_HINT_RE.search(p["body"]):
                return "done", p["seq"]
        if swarm_done:
            seq = own_posts[-1]["seq"] if own_posts else (done_post_seq or max_seq or 1)
            return "done", seq
        if m["lifecycle"] == "killed" and own_posts:
            return "done", own_posts[-1]["seq"]
        if own_posts and m["state"] == "waiting":
            return "done", own_posts[-1]["seq"]
        if m["state"] == "blocked":
            return "blocked", 0
        if m["state"] == "working":
            return "in_progress", 0
        return "pending", 0

    tasks_out: list[dict[str, Any]] = []
    covered_members: set[str] = set()

    for tk in task_rows:
        m_name = tk["member_name"]
        if m_name:
            covered_members.add(m_name)
        st = tk["status"]
        c_seq = int(tk["completed_seq"] or 0)
        if st != "done" and m_name and m_name in member_by_name:
            inf_st, inf_seq = infer_member_completion(member_by_name[m_name])
            if inf_st == "done":
                st, c_seq = "done", inf_seq
            elif st == "pending":
                st = inf_st
        elif st == "done" and not c_seq:
            c_seq = max_seq or 1
        tasks_out.append({
            "id": tk["task_id"],
            "thread_id": tk["thread_id"] or "",
            "title": tk["title"],
            "member": m_name,
            "status": st,
            "completed_seq": c_seq,
        })

    # Synthesize tasks for non-coordinator members without explicit task rows
    non_coord = [m for m in members_out if m["role"] != "coordinator" and m["role"] != "monitor"]
    for m in non_coord:
        if m["name"] in covered_members:
            continue
        st, c_seq = infer_member_completion(m)
        clean_brief = re.sub(r"^@[a-z0-9_-]+\s+", "", (m["brief"] or "").strip(), flags=re.IGNORECASE)
        tasks_out.append({
            "id": f"auto-{m['name']}",
            "thread_id": m.get("thread_id") or "",
            "title": summarize_line(clean_brief, 78) or f"@{m['name']} ({m['agent_label']})",
            "member": m["name"],
            "status": st,
            "completed_seq": c_seq,
        })

    # Assign tasks & members into threads (explicit threads -> verifier gate -> named slices / Other)
    unassigned_workers = [m for m in non_coord if not (m.get("thread_id") and m.get("thread_id") in threads_map)]
    verifiers = [m for m in unassigned_workers if m["role"] == "verifier"]
    regular_workers = [m for m in unassigned_workers if m["role"] != "verifier"]

    # Group sharded prefixes (e.g. fix-1, fix-2) or small teams (<=3 workers get crisp named threads; larger pools group into Other!)
    auto_member_thread: dict[str, str] = {}
    if len(regular_workers) <= 3:
        for w in regular_workers:
            tid = f"worker-{w['name']}"
            clean_brief = re.sub(r"^@[a-z0-9_-]+\s+", "", (w["brief"] or "").strip(), flags=re.IGNORECASE)
            first_clause = re.split(r"[。.\n；;]", clean_brief)[0].strip()
            pretty_name = f"{w['name'].replace('-', ' ').replace('_', ' ').title()} ({w['agent_label']})"
            if not first_clause or len(first_clause) > 34 or re.match(r"^(请|只读|查看|Read|Inspect)", first_clause, re.I):
                title_txt = pretty_name
            else:
                title_txt = summarize_line(first_clause, 34)
            threads_map[tid] = {
                "id": tid,
                "title": title_txt,
                "description": summarize_line(clean_brief, 110),
                "members": [],
                "tasks": [],
                "explicit": False,
            }
            auto_member_thread[w["name"]] = tid
    elif regular_workers:
        # Group numbered shards by prefix if >=2 share prefix, rest into Other
        prefix_groups: dict[str, list[dict[str, Any]]] = {}
        for w in regular_workers:
            m_sh = re.match(r"^([a-z0-9_]+)-\d+$", w["name"])
            if m_sh:
                prefix_groups.setdefault(m_sh.group(1), []).append(w)
        for prefix, grp in prefix_groups.items():
            if len(grp) >= 2 and len(threads_map) < 4:
                tid = f"pool-{prefix}"
                clean_brief = re.sub(r"^@[a-z0-9_-]+\s+", "", (grp[0]["brief"] or "").strip(), flags=re.IGNORECASE)
                threads_map[tid] = {
                    "id": tid,
                    "title": f"{prefix.replace('-', ' ').title()} workstream",
                    "description": summarize_line(clean_brief, 110),
                    "members": [],
                    "tasks": [],
                    "explicit": False,
                }
                for w in grp:
                    auto_member_thread[w["name"]] = tid

    if verifiers:
        tid = "verification-gate"
        v_brief = re.sub(r"^@[a-z0-9_-]+\s+", "", (verifiers[0]["brief"] or "").strip(), flags=re.IGNORECASE)
        if tid not in threads_map:
            threads_map[tid] = {
                "id": tid,
                "title": "Final verification gate",
                "description": summarize_line(v_brief, 110) or "Cross-check worker diffs, run test suite, and sign off.",
                "members": [],
                "tasks": [],
                "explicit": False,
            }
        for v in verifiers:
            auto_member_thread[v["name"]] = tid

    other_tasks: list[dict[str, Any]] = []
    for m in non_coord:
        tid = m.get("thread_id") if m.get("thread_id") in threads_map else auto_member_thread.get(m["name"], "")
        m["thread_id"] = tid or "other"
        if tid and tid in threads_map:
            threads_map[tid]["members"].append(m["name"])

    for tk in tasks_out:
        tid = tk["thread_id"]
        if not tid or tid not in threads_map:
            m_obj = member_by_name.get(tk["member"])
            tid = m_obj.get("thread_id", "") if m_obj else ""
        if tid and tid in threads_map:
            tk["thread_id"] = tid
            threads_map[tid]["tasks"].append(tk)
        else:
            tk["thread_id"] = "other"
            other_tasks.append(tk)

    if other_tasks or any(m.get("thread_id") == "other" for m in non_coord):
        other_members = [m["name"] for m in non_coord if m.get("thread_id") == "other"]
        threads_map["other"] = {
            "id": "other",
            "title": "Other",
            "description": f"{len(other_members)} heterogeneous worker(s) collaborating on the shared board.",
            "members": other_members,
            "tasks": other_tasks,
            "explicit": False,
        }

    threads_out: list[dict[str, Any]] = []
    for tid, td in threads_map.items():
        t_list = td["tasks"]
        total_n = len(t_list)
        done_n = sum(1 for x in t_list if x["status"] == "done")
        blocked_n = sum(1 for x in t_list if x["status"] == "blocked")
        active_n = sum(1 for x in t_list if x["status"] == "in_progress")
        if total_n > 0 and done_n == total_n:
            t_status = "done"
        elif blocked_n > 0:
            t_status = "blocked"
        elif active_n > 0:
            t_status = "active"
        else:
            t_status = "pending"
        threads_out.append({
            "id": tid,
            "title": td["title"],
            "description": td["description"],
            "members": td["members"],
            "tasks": t_list,
            "done_count": done_n,
            "total_count": total_n,
            "status": t_status,
        })

    task_summary = {
        "done": sum(1 for x in tasks_out if x["status"] == "done"),
        "total": len(tasks_out),
    }
    return threads_out, tasks_out, task_summary
def serialize_swarm_detail(
    conn: sqlite3.Connection,
    swarm: sqlite3.Row,
    live_map: dict[str, dict[str, Any]],
    reader: str | None = None,
    up_to_seq: int | None = None,
    sync_docs: bool = True,
) -> dict[str, Any]:
    swarm_id = swarm["swarm_id"]
    member_rows = conn.execute(
        "SELECT * FROM members WHERE swarm_id = ? ORDER BY CASE WHEN role = 'coordinator' THEN 0 ELSE 1 END, created_at ASC",
        (swarm_id,),
    ).fetchall()
    post_rows = conn.execute(
        "SELECT * FROM posts WHERE swarm_id = ? ORDER BY seq ASC",
        (swarm_id,),
    ).fetchall()
    max_seq = int(post_rows[-1]["seq"]) if post_rows else 0
    roster_names = [m["name"] for m in member_rows]

    members_out: list[dict[str, Any]] = []
    counts = {"working": 0, "blocked": 0, "waiting": 0, "stopped": 0, "killed": 0}
    for m in member_rows:
        live_item = live_map.get(m["terminal_address"]) if m["terminal_address"] else None
        t_state, hc_status, hc_app = normalize_hc_status(live_item)
        state = compute_member_display_state(m, live_item)
        counts[state] = counts.get(state, 0) + 1
        unread = sum(
            1
            for p in post_rows
            if int(p["seq"]) > int(m["last_read_seq"])
            and p["sender"] != m["name"]
            and m["name"] in expand_recipients(json.loads(p["recipients_json"] or "[]"), roster_names, p["sender"])
        )
        summary = m["last_summary"] or summarize_line(m["brief"])
        members_out.append({
            "name": m["name"],
            "role": m["role"],
            "agent_key": m["agent_key"],
            "agentKey": m["agent_key"],
            "agent_label": m["agent_label"],
            "agentLabel": m["agent_label"],
            "icon": m["icon"],
            "tint": bool(m["tint"]),
            "model": m["model"],
            "argv": json.loads(m["argv_json"] or "[]"),
            "terminal_address": m["terminal_address"],
            "terminalId": m["terminal_address"] or "",
            "parent_address": m["parent_address"],
            "workspace_mode": m["workspace_mode"],
            "workspaceMode": m["workspace_mode"],
            "cwd": m["cwd"],
            "branch": m["branch"] or "",
            "brief": m["brief"],
            "thread_id": m["thread_id"] if "thread_id" in m.keys() else "",
            "lifecycle": m["lifecycle"],
            "state": state,
            "terminal_state": t_state,
            "hc_status": hc_status,
            "rawStatus": hc_status or ("killed" if m["lifecycle"] == "killed" else "idle"),
            "hc_app": hc_app,
            "last_read_seq": int(m["last_read_seq"]),
            "lastReadSeq": int(m["last_read_seq"]),
            "last_post_seq": int(m["last_post_seq"]),
            "lastPostSeq": int(m["last_post_seq"]),
            "last_post_at": m["last_post_at"],
            "last_summary": summary,
            "lastSummary": summary,
            "unread_mentions": unread,
            "unreadCount": unread,
            "delivery_error": m["delivery_error"],
            "created_at": m["created_at"],
            "killed_at": m["killed_at"],
        })

    posts_out: list[dict[str, Any]] = []
    edge_map: dict[tuple[str, str], dict[str, Any]] = {}
    for p in post_rows:
        recips = json.loads(p["recipients_json"] or "[]")
        expanded = expand_recipients(recips, roster_names, p["sender"])
        seq = int(p["seq"])
        posts_out.append({
            "seq": seq,
            "sender": p["sender"],
            "kind": p["kind"],
            "recipients": recips,
            "mentions": recips,
            "expanded_recipients": expanded,
            "body": p["body"],
            "created_at": p["created_at"],
            "createdAt": p["created_at"],
        })
        if up_to_seq is not None and seq > up_to_seq:
            continue
        for target in expanded:
            key = (p["sender"], target)
            if key not in edge_map:
                edge_map[key] = {
                    "from": p["sender"],
                    "to": target,
                    "count": 0,
                    "last_seq": seq,
                    "lastSeq": seq,
                    "lastKind": p["kind"],
                    "seqs": [],
                }
            edge_map[key]["count"] += 1
            edge_map[key]["last_seq"] = seq
            edge_map[key]["lastSeq"] = seq
            edge_map[key]["lastKind"] = p["kind"]
            edge_map[key]["seqs"].append(seq)

    reader_last_seq = max_seq
    if reader:
        rm = next((m for m in members_out if m["name"] == reader), None)
        if rm:
            reader_last_seq = rm["last_read_seq"]

    edges_out = sorted(edge_map.values(), key=lambda e: (-e["count"], -e["last_seq"]))
    threads_out, tasks_out, task_summary = build_threads_and_tasks(conn, swarm, members_out, posts_out, max_seq)
    docs_out = sync_swarm_docs(conn, swarm_id) if sync_docs else read_swarm_docs(swarm_id)
    swarm_meta = {
        "swarm_id": swarm["swarm_id"],
        "swarmId": swarm["swarm_id"],
        "space_id": swarm["space_id"],
        "spaceId": swarm["space_id"],
        "title": swarm["title"],
        "goal": swarm["goal"],
        "root_cwd": swarm["root_cwd"],
        "rootCwd": swarm["root_cwd"],
        "repo_main": swarm["repo_main"],
        "status": swarm["status"],
        "coordinator_address": swarm["coordinator_address"],
        "coordinatorTerminal": swarm["coordinator_address"] or "",
        "post_count": max_seq,
        "postCount": max_seq,
        "counts": counts,
        "task_summary": task_summary,
        "created_at": swarm["created_at"],
        "createdAt": swarm["created_at"],
        "updated_at": swarm["updated_at"],
        "updatedAt": swarm["updated_at"],
    }
    return {
        "swarm": swarm_meta,
        "activeSwarm": swarm_meta,
        "members": members_out,
        "posts": posts_out,
        "edges": edges_out,
        "threads": threads_out,
        "tasks": tasks_out,
        "task_summary": task_summary,
        "docs": docs_out,
        "reader_last_seq": reader_last_seq,
    }


# ---------------------------------------------------------------------------
# Subcommand handlers
# ---------------------------------------------------------------------------

def cmd_init(args: argparse.Namespace) -> dict[str, Any]:
    root_cwd = os.path.abspath(os.path.expanduser(args.cwd or os.getcwd()))
    if not os.path.isdir(root_cwd):
        raise SwarmError(f"工作目录不存在: {root_cwd}", "invalid_cwd")
    title = (args.title or "").strip() or (summarize_line(args.goal or "", 48) or "Untitled Swarm")
    goal = (args.goal or "").strip()
    space_id = (args.space or "").strip()
    repo = detect_git_repo(root_cwd)
    repo_main = repo["main"] if repo else None

    swarm_id = "sw-" + uuid.uuid4().hex[:8]
    now = time.time()

    coord_addr = (args.coordinator_address or getattr(args, "coordinator_terminal", "") or "").strip() or None
    if args.bind_self and not coord_addr:
        coord_addr = (os.environ.get("HC_TERMINAL_ID") or "").strip() or None

    spawn_coord = (getattr(args, "spawn_coordinator", "") or "").strip()
    coord_agent = spawn_coord or (args.coordinator_agent or "").strip()
    if spawn_coord:
        coord_addr = None
    if not coord_agent:
        if coord_addr:
            live = get_hc_terminal(coord_addr)
            _, _, detected_app = normalize_hc_status(live)
            coord_agent = detected_app or "claude"
        else:
            coord_agent = "human"
    coord_prof = resolve_agent_profile(coord_agent)

    with connect_db() as conn:
        conn.execute(
            """
            INSERT INTO swarms (swarm_id, space_id, title, goal, root_cwd, repo_main, status, coordinator_address, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
            """,
            (swarm_id, space_id, title, goal, root_cwd, repo_main, coord_addr, now, now),
        )
        conn.execute(
            """
            INSERT INTO members (
                swarm_id, name, role, agent_key, agent_label, icon, tint, model, argv_json,
                terminal_address, parent_address, workspace_mode, cwd, branch, brief, lifecycle,
                last_read_seq, created_at
            ) VALUES (?, 'coordinator', 'coordinator', ?, ?, ?, ?, ?, ?, ?, NULL, 'inherit', ?, NULL, ?, 'active', 1, ?)
            """,
            (
                swarm_id,
                coord_prof["key"],
                coord_prof["label"],
                coord_prof["icon"],
                1 if coord_prof["tint"] else 0,
                (args.coordinator_model or "").strip(),
                json.dumps(list(coord_prof["argv"])),
                coord_addr,
                root_cwd,
                goal,
                now,
            ),
        )
        # Commit before the slow git/hc work so the write lock is never held across subprocess calls
        conn.commit()
        swarm_row = conn.execute("SELECT * FROM swarms WHERE swarm_id = ?", (swarm_id,)).fetchone()
        sync_swarm_docs(conn, swarm_id)

        spawned_inline = True
        if not coord_addr and coord_prof["key"] != "human" and not args.no_spawn:
            coord_brief = (
                goal
                or f"Coordinate swarm '{title}': split the task into non-overlapping worker slices, add heterogeneous workers + @verifier, and synthesize results."
            )
            try:
                coord_addr, coord_argv, spawned_inline = spawn_member_terminal(
                    swarm=swarm_row,
                    member_name="coordinator",
                    role="coordinator",
                    profile=coord_prof,
                    model=(args.coordinator_model or "").strip(),
                    workspace_mode="inherit",
                    cwd=root_cwd,
                    branch=None,
                    brief=coord_brief,
                    parent_address=None,
                    open_in_space_tab=bool(args.open_coordinator_tab),
                    roster=[{"name": "coordinator", "role": "coordinator", "agent_label": coord_prof["label"]}],
                )
            except SwarmError:
                # Nothing else exists yet: drop the half-created swarm rather than leave it without a coordinator
                conn.execute("DELETE FROM swarms WHERE swarm_id = ?", (swarm_id,))
                conn.commit()
                shutil.rmtree(data_home() / "swarms" / swarm_id, ignore_errors=True)
                raise
            conn.execute("UPDATE swarms SET coordinator_address = ? WHERE swarm_id = ?", (coord_addr, swarm_id))
            conn.execute(
                "UPDATE members SET terminal_address = ?, argv_json = ?, last_read_seq = ? WHERE swarm_id = ? AND name = 'coordinator'",
                (coord_addr, json.dumps(coord_argv), 1 if spawned_inline else 0, swarm_id),
            )
            swarm_row = conn.execute("SELECT * FROM swarms WHERE swarm_id = ?", (swarm_id,)).fetchone()

        if goal:
            wake_existing = bool(getattr(args, "wake_coordinator", False) and coord_addr and not args.bind_self)
            from_user = (coord_prof["key"] != "human" and not args.bind_self) or wake_existing
            goal_body = f"@coordinator **Swarm Goal**: {goal}"
            if wake_existing:
                goal_body += (
                    f"\n\nYou are designated as @coordinator for Swarm `{swarm_id}`. "
                    f"Split the goal across workers with `{cli_invocation()} add --swarm {swarm_id} --name <worker> --agent <claude|codex|pi|agy> --brief \"...\"` "
                    f"and coordinate via `{cli_invocation()} post --swarm {swarm_id} --from coordinator --body \"...\"`."
                )
            insert_post(
                conn,
                swarm_id=swarm_id,
                sender="user" if from_user else "coordinator",
                body=goal_body,
                kind="brief",
                explicit_to=["coordinator"] if from_user else [],
            )
            if (spawned_inline and not wake_existing) or args.bind_self:
                conn.execute(
                    "UPDATE members SET last_read_seq = 1 WHERE swarm_id = ? AND name = 'coordinator'",
                    (swarm_id,),
                )
            elif wake_existing:
                conn.execute(
                    "UPDATE members SET last_read_seq = 0 WHERE swarm_id = ? AND name = 'coordinator'",
                    (swarm_id,),
                )

        conn.commit()
        worker_errors: list[dict[str, str]] = []
        if getattr(args, "workers_json", ""):
            try:
                specs = json.loads(args.workers_json)
            except json.JSONDecodeError as exc:
                raise SwarmError("workers_json 格式无效。", "invalid_workers_json") from exc
            if isinstance(specs, list):
                for spec in specs:
                    if not isinstance(spec, dict) or not spec.get("name") or not spec.get("agent"):
                        continue
                    # The swarm is already live: report a worker that failed to start instead of aborting the rest
                    try:
                        w_role = str(spec.get("role") or "worker").strip().lower()
                        w_prof = resolve_agent_profile(str(spec["agent"]))
                        _add_single_member(
                            conn=conn,
                            swarm=swarm_row,
                            member_name=validate_member_name(str(spec["name"]), allow_coordinator=(w_role == "coordinator")),
                            role=w_role,
                            profile=w_prof,
                            model=str(spec.get("model") or "").strip(),
                            workspace_mode=str(spec.get("workspace") or "inherit").strip().lower(),
                            brief=str(spec.get("brief") or goal or title),
                            sender="coordinator",
                            no_spawn=bool(args.no_spawn),
                        )
                    except SwarmError as exc:
                        conn.rollback()
                        worker_errors.append({"name": str(spec["name"]), "code": exc.code, "message": exc.message})

        live_map = list_hc_terminals()
        dispatch_unread_for_swarm(conn, swarm_id, live_map)
        detail = serialize_swarm_detail(conn, swarm_row, live_map)
        detail["swarmId"] = swarm_id
        detail["title"] = title
        detail["worker_errors"] = worker_errors

    ensure_daemon_running()
    return detail


def _add_single_member(
    conn: sqlite3.Connection,
    swarm: sqlite3.Row,
    member_name: str,
    role: str,
    profile: dict[str, Any],
    model: str,
    workspace_mode: str,
    brief: str,
    sender: str,
    no_spawn: bool = False,
    open_tab: bool = False,
    thread_id: str = "",
) -> dict[str, Any]:
    swarm_id = swarm["swarm_id"]
    existing = conn.execute(
        "SELECT lifecycle FROM members WHERE swarm_id = ? AND name = ?",
        (swarm_id, member_name),
    ).fetchone()
    if existing:
        raise SwarmError(
            f"成员 @{member_name} 已存在于蜂群 {swarm_id} 中（状态: {existing['lifecycle']}）。已移除成员不可复用同名，请使用新名称。",
            "duplicate_member",
        )

    cwd = swarm["root_cwd"]
    branch = None
    if workspace_mode == "auto":
        workspace_mode = "worktree" if (role == "worker" and swarm["repo_main"]) else "inherit"
    if workspace_mode == "worktree":
        if swarm["repo_main"]:
            cwd, branch = create_member_worktree(swarm["root_cwd"], swarm_id, member_name)
        else:
            workspace_mode = "inherit"
    elif workspace_mode != "inherit":
        raise SwarmError(f"不支持的 workspace 模式: {workspace_mode}（可选 auto、inherit 或 worktree）。", "invalid_workspace")

    roster_rows = conn.execute(
        "SELECT name, role, agent_label FROM members WHERE swarm_id = ? AND lifecycle != 'killed' ORDER BY created_at ASC",
        (swarm_id,),
    ).fetchall()
    roster = [dict(r) for r in roster_rows] + [{"name": member_name, "role": role, "agent_label": profile["label"]}]

    parent_addr = swarm["coordinator_address"] or (os.environ.get("HC_TERMINAL_ID") or "").strip() or None
    now = time.time()

    # Record member first with last_read_seq = current max seq, then post public brief mentioning @member_name
    pre_max_seq = int(
        conn.execute("SELECT COALESCE(MAX(seq), 0) FROM posts WHERE swarm_id = ?", (swarm_id,)).fetchone()[0]
    )
    conn.execute(
        """
        INSERT INTO members (
            swarm_id, name, role, agent_key, agent_label, icon, tint, model, argv_json,
            terminal_address, parent_address, workspace_mode, cwd, branch, brief, thread_id, lifecycle,
            last_read_seq, last_summary, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '[]', NULL, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
        """,
        (
            swarm_id,
            member_name,
            role,
            profile["key"],
            profile["label"],
            profile["icon"],
            1 if profile["tint"] else 0,
            model,
            parent_addr,
            workspace_mode,
            cwd,
            branch,
            brief,
            thread_id,
            pre_max_seq,
            summarize_line(brief),
            now,
        ),
    )

    brief_body = brief.strip()
    if f"@{member_name}" not in brief_body.lower():
        brief_body = f"@{member_name} {brief_body}"
    post = insert_post(conn, swarm_id=swarm_id, sender=sender, body=brief_body, kind="brief", explicit_to=[member_name])
    # Commit before the slow git/hc work so other members can keep posting meanwhile
    conn.commit()
    sync_swarm_docs(conn, swarm_id)

    term_addr = None
    argv: list[str] = list(profile["argv"])
    delivered_inline = False
    if not no_spawn and profile["key"] != "human":
        try:
            term_addr, argv, delivered_inline = spawn_member_terminal(
                swarm=swarm,
                member_name=member_name,
                role=role,
                profile=profile,
                model=model,
                workspace_mode=workspace_mode,
                cwd=cwd,
                branch=branch,
                brief=brief,
                parent_address=parent_addr,
                open_in_space_tab=open_tab,
                roster=roster,
            )
        except SwarmError as exc:
            # Keep the member (with its worktree, brief and handoff doc) as Stopped so it can be revived or switched
            conn.execute(
                "UPDATE members SET lifecycle = 'stopped', delivery_error = ? WHERE swarm_id = ? AND name = ?",
                (summarize_line(exc.message, 160), swarm_id, member_name),
            )
            conn.commit()
            raise SwarmError(
                f"{exc.message}（@{member_name} 已登记为 Stopped：可用 revive 重试、switch 换引擎，或 kill 移除。）",
                exc.code,
            ) from exc

    read_seq = int(post["seq"]) if delivered_inline else pre_max_seq
    conn.execute(
        """
        UPDATE members
           SET terminal_address = ?, argv_json = ?, last_read_seq = ?, last_delivery_seq = ?, last_delivery_at = ?
         WHERE swarm_id = ? AND name = ?
        """,
        (
            term_addr,
            json.dumps(argv),
            read_seq,
            read_seq if delivered_inline else 0,
            now if delivered_inline else 0.0,
            swarm_id,
            member_name,
        ),
    )
    conn.commit()
    return {
        "name": member_name,
        "role": role,
        "agent": profile["key"],
        "agent_label": profile["label"],
        "terminal_address": term_addr,
        "workspace_mode": workspace_mode,
        "cwd": cwd,
        "branch": branch,
        "brief_seq": post["seq"],
    }


def cmd_add(args: argparse.Namespace) -> dict[str, Any]:
    role = (args.role or "worker").strip().lower()
    if role not in ("worker", "verifier", "monitor", "coordinator"):
        raise SwarmError(f"无效角色: {role}", "invalid_role")
    profile = resolve_agent_profile(args.agent)
    brief_base = (args.brief or "").strip() or f"Join the swarm as @{args.name} ({role}). Read the shared board and report back when ready."

    slices = list(args.task_slice or [])
    count = int(args.n or 1)
    if count < 1 or count > 16:
        raise SwarmError("--n 范围需在 1..16 之间。", "invalid_count")

    added: list[dict[str, Any]] = []
    with connect_db() as conn:
        swarm, detected_sender = resolve_context_swarm_and_sender(conn, args.swarm, args.sender)
        sender = detected_sender or "coordinator"
        thread_title = (getattr(args, "thread", "") or "").strip()
        thread_desc = (getattr(args, "thread_desc", "") or "").strip()
        resolved_thread_id = ""
        if thread_title:
            resolved_thread_id = slugify_id(thread_title, "thread")
            order_idx = int(
                conn.execute("SELECT COUNT(*) FROM threads WHERE swarm_id = ?", (swarm["swarm_id"],)).fetchone()[0]
            )
            conn.execute(
                """
                INSERT INTO threads (swarm_id, thread_id, title, description, sort_order, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(swarm_id, thread_id) DO UPDATE SET
                    title = excluded.title,
                    description = CASE WHEN excluded.description != '' THEN excluded.description ELSE threads.description END
                """,
                (swarm["swarm_id"], resolved_thread_id, thread_title, thread_desc or summarize_line(brief_base, 110), order_idx, time.time()),
            )
        if slices:
            base = validate_member_name(args.name)
            specs = [(validate_member_name(f"{base}-{i + 1}"), f"{brief_base}\n\nAssigned target slice: {s}") for i, s in enumerate(slices)]
        elif count > 1:
            base = validate_member_name(args.name)
            specs = [(validate_member_name(f"{base}-{i + 1}"), brief_base) for i in range(count)]
        else:
            specs = [(validate_member_name(args.name, allow_coordinator=(role == "coordinator")), brief_base)]

        conn.commit()
        for m_name, m_brief in specs:
            info = _add_single_member(
                conn=conn,
                swarm=swarm,
                member_name=m_name,
                role=role,
                profile=profile,
                model=(args.model or "").strip(),
                workspace_mode=(args.workspace or "inherit").strip().lower(),
                brief=m_brief,
                sender=sender,
                no_spawn=bool(args.no_spawn),
                open_tab=bool(args.open_tab),
                thread_id=resolved_thread_id,
            )
            added.append(info)

        live_map = list_hc_terminals()
        dispatch_unread_for_swarm(conn, swarm["swarm_id"], live_map)

    ensure_daemon_running()
    return {"swarm_id": swarm["swarm_id"], "added": added}


def cmd_post(args: argparse.Namespace) -> dict[str, Any]:
    body = args.body if args.body is not None else " ".join(args.message or [])
    explicit_to = [x.strip() for x in (args.to or "").split(",") if x.strip()]
    with connect_db() as conn:
        swarm, detected_sender = resolve_context_swarm_and_sender(conn, args.swarm, args.sender, args.space)
        sender = (detected_sender or "user").strip().lower().lstrip("@")
        post = insert_post(
            conn,
            swarm_id=swarm["swarm_id"],
            sender=sender,
            body=body,
            kind=(args.kind or "post").strip().lower(),
            explicit_to=explicit_to,
        )
        # Commit before the slow git/hc work so other members can keep posting meanwhile
        conn.commit()
        sync_swarm_docs(conn, swarm["swarm_id"])
        live_map = list_hc_terminals()
        deliveries = dispatch_unread_for_swarm(conn, swarm["swarm_id"], live_map)
    ensure_daemon_running()
    return {"post": post, "deliveries": deliveries}


def cmd_steer(args: argparse.Namespace) -> dict[str, Any]:
    raw_target = args.member or getattr(args, "name", "")
    target_name = validate_member_name(raw_target, allow_coordinator=True)
    text = (args.body if args.body is not None else " ".join(getattr(args, "message", []) or [])).strip()
    if not text:
        raise SwarmError("直接指令内容不能为空。", "empty_body")
    with connect_db() as conn:
        swarm, _ = resolve_context_swarm_and_sender(conn, args.swarm, None, args.space)
        member = conn.execute(
            "SELECT * FROM members WHERE swarm_id = ? AND name = ?",
            (swarm["swarm_id"], target_name),
        ).fetchone()
        if not member:
            raise SwarmError(f"找不到成员 @{target_name}。", "not_found")
        if member["lifecycle"] == "killed":
            raise SwarmError(f"成员 @{target_name} 已被移除。", "member_killed")
        if not member["terminal_address"]:
            raise SwarmError(f"成员 @{target_name} 没有关联的活跃终端。", "no_terminal")

        payload = f"[Direct message from user in Swarm '{swarm['title']}']:\n{text}"
        if os.environ.get("HERDR_SWARM_NO_HC") != "1":
            code, out, err = run_hc(["send", member["terminal_address"], payload], timeout=15.0)
            if code != 0:
                raise SwarmError(f"向 @{target_name} 发送失败: {(err or out).strip()}", "send_failed")
    return {"swarm_id": swarm["swarm_id"], "member": target_name, "terminal": member["terminal_address"], "sent": True}


def cmd_board(args: argparse.Namespace) -> dict[str, Any]:
    with connect_db() as conn:
        swarm, detected_reader = resolve_context_swarm_and_sender(conn, args.swarm, args.reader, args.space)
        reader = (args.reader or detected_reader or "").strip().lower().lstrip("@") or None
        live_map = list_hc_terminals()
        detail = serialize_swarm_detail(conn, swarm, live_map, reader=reader)
        posts = detail["posts"]
        if args.since is not None:
            posts = [p for p in posts if p["seq"] > int(args.since)]
        if args.member:
            mf = args.member.strip().lower().lstrip("@")
            posts = [p for p in posts if p["sender"] == mf or mf in p["recipients"] or mf in p["expanded_recipients"]]
        if args.limit and int(args.limit) > 0:
            posts = posts[-int(args.limit) :]
        if reader and detail["posts"]:
            max_seq = int(detail["posts"][-1]["seq"])
            conn.execute(
                "UPDATE members SET last_read_seq = MAX(last_read_seq, ?) WHERE swarm_id = ? AND name = ?",
                (max_seq, swarm["swarm_id"], reader),
            )
    detail["posts"] = posts
    return detail


def cmd_status(args: argparse.Namespace) -> dict[str, Any]:
    with connect_db() as conn:
        swarm, reader = resolve_context_swarm_and_sender(conn, args.swarm, None, args.space)
        live_map = list_hc_terminals()
        dispatch_unread_for_swarm(conn, swarm["swarm_id"], live_map)
        return serialize_swarm_detail(conn, swarm, live_map, reader=reader)


def cmd_snapshot(args: argparse.Namespace) -> dict[str, Any]:
    space_id = (args.space or "").strip()
    cwd_hint = os.path.abspath(os.path.expanduser(args.cwd)) if args.cwd else None
    live_map = list_hc_terminals()

    with connect_db() as conn:
        if args.dispatch:
            active_rows = conn.execute("SELECT swarm_id FROM swarms WHERE status = 'active'").fetchall()
            for r in active_rows:
                dispatch_unread_for_swarm(conn, r["swarm_id"], live_map)
            if active_rows:
                ensure_daemon_running()

        all_swarms = conn.execute("SELECT * FROM swarms WHERE status != 'archived' ORDER BY updated_at DESC").fetchall()
        matching: list[sqlite3.Row] = []
        for s in all_swarms:
            if space_id and s["space_id"] == space_id:
                matching.append(s)
            elif not s["space_id"] and cwd_hint and os.path.abspath(s["root_cwd"]) == cwd_hint:
                matching.append(s)

        pool = matching if matching else (all_swarms if not space_id else [s for s in all_swarms if cwd_hint and os.path.abspath(s["root_cwd"]) == cwd_hint])
        selected = None
        if args.swarm:
            selected = conn.execute("SELECT * FROM swarms WHERE swarm_id = ?", (args.swarm,)).fetchone()
        if not selected and pool:
            selected = pool[0]

        swarm_summaries = []
        for s in (pool or all_swarms[:8]):
            p_count = int(conn.execute("SELECT COUNT(*) FROM posts WHERE swarm_id = ?", (s["swarm_id"],)).fetchone()[0])
            m_count = int(conn.execute("SELECT COUNT(*) FROM members WHERE swarm_id = ? AND lifecycle != 'killed'", (s["swarm_id"],)).fetchone()[0])
            swarm_summaries.append({
                "swarm_id": s["swarm_id"],
                "swarmId": s["swarm_id"],
                "space_id": s["space_id"],
                "spaceId": s["space_id"],
                "title": s["title"],
                "status": s["status"],
                "post_count": p_count,
                "postCount": p_count,
                "member_count": m_count,
                "activeMemberCount": m_count,
                "updated_at": s["updated_at"],
                "updatedAt": s["updated_at"],
            })

        up_to = getattr(args, "up_to_seq", None)
        # The UI polls this: read the canonical docs only, never rewrite worktree mirrors or shell out to git here
        detail = serialize_swarm_detail(conn, selected, live_map, up_to_seq=up_to, sync_docs=False) if selected else None

    agents_info = installed_agents()
    return {
        "swarms": swarm_summaries,
        "active": detail,
        "activeSwarm": detail["activeSwarm"] if detail else None,
        "members": detail["members"] if detail else [],
        "posts": detail["posts"] if detail else [],
        "edges": detail["edges"] if detail else [],
        "installed_agents": agents_info,
        "installedAgents": agents_info,
    }


def cmd_kill(args: argparse.Namespace) -> dict[str, Any]:
    raw_target = args.member or getattr(args, "name", "")
    target_name = validate_member_name(raw_target, allow_coordinator=True)
    with connect_db() as conn:
        swarm, sender = resolve_context_swarm_and_sender(conn, args.swarm, None, args.space)
        member = conn.execute(
            "SELECT * FROM members WHERE swarm_id = ? AND name = ?",
            (swarm["swarm_id"], target_name),
        ).fetchone()
        if not member:
            raise SwarmError(f"找不到成员 @{target_name}。", "not_found")
        has_worktree = member["workspace_mode"] == "worktree" and member["cwd"] != swarm["root_cwd"]
        cleanup = bool(args.cleanup_worktree) and has_worktree
        force = bool(args.force)

        if member["lifecycle"] == "killed":
            # A worktree kept at retirement can still be cleaned up later with --cleanup-worktree
            if cleanup and os.path.exists(member["cwd"]):
                ok, reason = remove_member_worktree(swarm["repo_main"], member["cwd"], force=force, swarm_id=swarm["swarm_id"])
                if not ok:
                    raise SwarmError(reason, "worktree_dirty" if reason == WORKTREE_DIRTY_MSG else "worktree_cleanup_failed")
                return {"swarm_id": swarm["swarm_id"], "member": target_name, "already_killed": True, "worktree_removed": True}
            return {"swarm_id": swarm["swarm_id"], "member": target_name, "already_killed": True}

        # Stopping a member and deleting its checkout are separate decisions: only --cleanup-worktree touches the
        # worktree, and a dirty one is refused up front, before the terminal is stopped
        if cleanup and not force and os.path.exists(member["cwd"]) and worktree_is_dirty(member["cwd"]):
            raise SwarmError(
                WORKTREE_DIRTY_MSG + " 若只想停止成员并保留 worktree，请去掉 --cleanup-worktree。",
                "worktree_dirty",
            )

        if member["terminal_address"] and os.environ.get("HERDR_SWARM_NO_HC") != "1":
            run_hc(["kill", member["terminal_address"]], timeout=10.0)

        wt_removed, wt_error = False, ""
        if cleanup:
            wt_removed, wt_error = remove_member_worktree(swarm["repo_main"], member["cwd"], force=force, swarm_id=swarm["swarm_id"])
        wt_kept = has_worktree and not wt_removed and os.path.exists(member["cwd"])

        now = time.time()
        conn.execute(
            "UPDATE members SET lifecycle = 'killed', killed_at = ? WHERE swarm_id = ? AND name = ?",
            (now, swarm["swarm_id"], target_name),
        )
        insert_post(
            conn,
            swarm_id=swarm["swarm_id"],
            sender=sender or "system",
            body=f"Removed @{target_name} from the swarm."
            + (" (worktree cleaned)" if wt_removed else (f" (worktree kept at `{member['cwd']}`)" if wt_kept else "")),
            kind="post",
        )
    result: dict[str, Any] = {"swarm_id": swarm["swarm_id"], "member": target_name, "killed": True, "worktree_removed": wt_removed}
    if wt_kept:
        result["worktree_kept"] = member["cwd"]
    if wt_error:
        result["worktree_error"] = wt_error
    return result


def cmd_diff(args: argparse.Namespace) -> dict[str, Any]:
    raw_target = args.member or getattr(args, "name", "")
    target_name = validate_member_name(raw_target, allow_coordinator=True)
    with connect_db() as conn:
        swarm, _ = resolve_context_swarm_and_sender(conn, args.swarm, None, args.space)
        member = conn.execute(
            "SELECT * FROM members WHERE swarm_id = ? AND name = ?",
            (swarm["swarm_id"], target_name),
        ).fetchone()
        if not member:
            raise SwarmError(f"找不到成员 @{target_name}。", "not_found")
        cwd = member["cwd"]
        branch = member["branch"] or ""
    stat = subprocess.run(
        ["git", "--no-optional-locks", "status", "--short", "--branch"],
        cwd=cwd,
        capture_output=True,
        text=True,
        timeout=10.0,
    )
    diff = subprocess.run(
        ["git", "--no-optional-locks", "diff", "HEAD"],
        cwd=cwd,
        capture_output=True,
        text=True,
        timeout=15.0,
    )
    return {
        "swarmId": swarm["swarm_id"],
        "name": target_name,
        "cwd": cwd,
        "branch": branch,
        "status": stat.stdout.strip(),
        "diff": diff.stdout[:24000],
    }


def cmd_close(args: argparse.Namespace) -> dict[str, Any]:
    with connect_db() as conn:
        swarm, sender = resolve_context_swarm_and_sender(conn, args.swarm, None, args.space)
        sid = swarm["swarm_id"]
        now = time.time()
        killed: list[str] = []
        worktree_errors: list[dict[str, str]] = []
        if args.kill_workers:
            rows = [
                m
                for m in conn.execute("SELECT * FROM members WHERE swarm_id = ? AND lifecycle != 'killed'", (sid,)).fetchall()
                if m["role"] != "coordinator" or args.kill_coordinator
            ]

            def owns_worktree(m: sqlite3.Row) -> bool:
                return m["workspace_mode"] == "worktree" and m["cwd"] != swarm["root_cwd"]

            # Refuse before touching anything, so a dirty worktree never leaves the swarm half-closed
            if args.cleanup_worktrees and not args.force:
                dirty = [m["name"] for m in rows if owns_worktree(m) and os.path.exists(m["cwd"]) and worktree_is_dirty(m["cwd"])]
                if dirty:
                    raise SwarmError(
                        "以下成员的 worktree 仍有未提交修改：" + "、".join(f"@{n}" for n in dirty) + "；请先合并/提交，或使用 --force 强制清理。",
                        "worktree_dirty",
                    )
            for m in rows:
                if m["terminal_address"] and os.environ.get("HERDR_SWARM_NO_HC") != "1":
                    run_hc(["kill", m["terminal_address"]], timeout=10.0)
                if args.cleanup_worktrees and owns_worktree(m):
                    ok, reason = remove_member_worktree(swarm["repo_main"], m["cwd"], force=bool(args.force), swarm_id=sid)
                    if not ok:
                        worktree_errors.append({"member": m["name"], "message": reason})
                conn.execute(
                    "UPDATE members SET lifecycle = 'killed', killed_at = ? WHERE swarm_id = ? AND name = ?",
                    (now, sid, m["name"]),
                )
                conn.commit()
                killed.append(m["name"])
        target_status = "archived" if args.archive else "completed"
        conn.execute("UPDATE swarms SET status = ?, updated_at = ? WHERE swarm_id = ?", (target_status, now, sid))
        insert_post(conn, sid, sender or "coordinator", "@all Swarm closed.", kind="done")
    return {"swarmId": sid, "status": target_status, "killedMembers": killed, "worktreeErrors": worktree_errors}


def cmd_switch(args: argparse.Namespace) -> dict[str, Any]:
    """Hot-swap a member's CLI agent engine (e.g., when Claude hits a 424 rate-limit -> switch to agy/grok/pi) keeping cwd & worktree."""
    raw_target = args.member or getattr(args, "name", "")
    target_name = validate_member_name(raw_target, allow_coordinator=True)
    new_profile = resolve_agent_profile(args.agent)
    with connect_db() as conn:
        swarm, sender = resolve_context_swarm_and_sender(conn, args.swarm, None, args.space)
        sid = swarm["swarm_id"]
        member = conn.execute(
            "SELECT * FROM members WHERE swarm_id = ? AND name = ?",
            (sid, target_name),
        ).fetchone()
        if not member:
            raise SwarmError(f"找不到成员 @{target_name}。", "not_found")
        if member["lifecycle"] == "killed":
            raise SwarmError(f"成员 @{target_name} 已退役；请用 add 新建成员。", "member_killed")

        old_label = member["agent_label"]
        old_addr = member["terminal_address"]
        if old_addr and os.environ.get("HERDR_SWARM_NO_HC") != "1":
            run_hc(["kill", old_addr], timeout=10.0)
            run_hc(["rm", old_addr], timeout=10.0)

        roster_rows = conn.execute(
            "SELECT name, role, agent_label FROM members WHERE swarm_id = ? AND lifecycle != 'killed'",
            (sid,),
        ).fetchall()
        roster = [
            {"name": r["name"], "role": r["role"], "agent_label": new_profile["label"] if r["name"] == target_name else r["agent_label"]}
            for r in roster_rows
        ]
        # Harvest existing worktree handoff edits & capture live git checkpoint into handoffs/<member>.md BEFORE switching engines!
        sync_swarm_docs(conn, sid)
        canon = swarm_docs_root(sid)
        ho_file = canon / "handoffs" / f"{target_name}.md"
        checkpoint = capture_git_checkpoint_block(
            member["cwd"],
            member["branch"],
            f"Auto-Captured Engine Switch Snapshot ({old_label} -> {new_profile['label']})",
        )
        with docs_lock(sid):
            prior_ho = ho_file.read_text(encoding="utf-8") if ho_file.exists() else f"# Handoff & Checkpoint: @{target_name}\n"
            atomic_write_private(ho_file, prior_ho.rstrip() + "\n\n" + checkpoint)
        sync_swarm_docs(conn, sid)

        docs_ref = workspace_docs_rel_or_abs(sid, member["cwd"])
        next_model = (args.model or "").strip()
        switch_brief = (
            f"{member['brief']}\n\n"
            f"[Engine Switched: {old_label} -> {new_profile['label']}]: "
            f"Read `{docs_ref}/handoffs/{target_name}.md` and `{docs_ref}/CONTEXT.md` first for the auto-captured git worktree checkpoint & context, "
            f"then continue seamlessly in `{member['cwd']}` and post your result on the shared board."
        )
        try:
            term_addr, argv, delivered_inline = spawn_member_terminal(
                swarm=swarm,
                member_name=target_name,
                role=member["role"],
                profile=new_profile,
                model=next_model,
                workspace_mode=member["workspace_mode"],
                cwd=member["cwd"],
                branch=member["branch"],
                brief=switch_brief,
                parent_address=member["parent_address"],
                roster=roster,
            )
        except SwarmError as exc:
            raise SwarmError(
                f"{exc.message}（@{target_name} 的旧终端已停止，工作区与 handoff 检查点完好：可再次 switch，或用 revive 拉起原引擎 {old_label}。）",
                exc.code,
            ) from exc
        pre_max_seq = int(conn.execute("SELECT COALESCE(MAX(seq), 0) FROM posts WHERE swarm_id = ?", (sid,)).fetchone()[0])
        insert_post(
            conn,
            swarm_id=sid,
            sender=sender or "system",
            body=(
                f"Switched @{target_name} engine from {old_label} to {new_profile['label']} ({term_addr or 'human'}). "
                f"Continue in `{member['cwd']}` and report on the shared board."
            ),
            kind="system",
            explicit_to=[target_name],
        )
        max_seq = int(conn.execute("SELECT COALESCE(MAX(seq), 0) FROM posts WHERE swarm_id = ?", (sid,)).fetchone()[0])
        now = time.time()
        conn.execute(
            """
            UPDATE members
               SET agent_key = ?,
                   agent_label = ?,
                   icon = ?,
                   tint = ?,
                   model = ?,
                   argv_json = ?,
                   terminal_address = ?,
                   lifecycle = 'active',
                   last_read_seq = ?,
                   last_delivery_seq = ?,
                   last_delivery_at = ?,
                   delivery_error = ''
             WHERE swarm_id = ? AND name = ?
            """,
            (
                new_profile["key"],
                new_profile["label"],
                new_profile["icon"],
                1 if new_profile["tint"] else 0,
                next_model,
                json.dumps(argv),
                term_addr,
                max_seq if delivered_inline else pre_max_seq,
                max_seq if delivered_inline else 0,
                now if delivered_inline else 0.0,
                sid,
                target_name,
            ),
        )
        if member["role"] == "coordinator":
            conn.execute("UPDATE swarms SET coordinator_address = ? WHERE swarm_id = ?", (term_addr, sid))
        if not delivered_inline:
            dispatch_unread_for_swarm(conn, sid, list_hc_terminals())
    ensure_daemon_running()
    return {
        "swarm_id": sid,
        "member": target_name,
        "previous_agent": old_label,
        "agent": new_profile["key"],
        "agent_label": new_profile["label"],
        "terminal_address": term_addr,
        "switched": True,
    }


def cmd_revive(args: argparse.Namespace) -> dict[str, Any]:
    target_name = validate_member_name(args.member, allow_coordinator=True)
    with connect_db() as conn:
        swarm, _ = resolve_context_swarm_and_sender(conn, args.swarm, None, args.space)
        member = conn.execute(
            "SELECT * FROM members WHERE swarm_id = ? AND name = ?",
            (swarm["swarm_id"], target_name),
        ).fetchone()
        if not member:
            raise SwarmError(f"找不到成员 @{target_name}。", "not_found")
        if member["lifecycle"] == "killed":
            raise SwarmError(f"成员 @{target_name} 已被永久移除；请用 add 新建成员。", "member_killed")
        profile = resolve_agent_profile(member["agent_key"])
        roster_rows = conn.execute(
            "SELECT name, role, agent_label FROM members WHERE swarm_id = ? AND lifecycle != 'killed'",
            (swarm["swarm_id"],),
        ).fetchall()
        sync_swarm_docs(conn, swarm["swarm_id"])
        docs_ref = workspace_docs_rel_or_abs(swarm["swarm_id"], member["cwd"])
        handoff_ref = f"{docs_ref}/handoffs/{target_name}.md" if member["role"] != "coordinator" else f"{docs_ref}/CONTEXT.md"
        revive_brief = (
            f"{member['brief']}\n\n[Revived session]: Read `{handoff_ref}` and `{docs_ref}/CONTEXT.md` first "
            f"(or run `{cli_invocation()} board --swarm {swarm['swarm_id']} --reader {target_name} --text`) "
            f"to resume cleanly with zero context loss."
        )
        term_addr, argv, delivered_inline = spawn_member_terminal(
            swarm=swarm,
            member_name=target_name,
            role=member["role"],
            profile=profile,
            model=args.model if args.model is not None else member["model"],
            workspace_mode=member["workspace_mode"],
            cwd=member["cwd"],
            branch=member["branch"],
            brief=revive_brief,
            parent_address=member["parent_address"],
            roster=[dict(r) for r in roster_rows],
        )
        max_seq = int(
            conn.execute("SELECT COALESCE(MAX(seq), 0) FROM posts WHERE swarm_id = ?", (swarm["swarm_id"],)).fetchone()[0]
        )
        now = time.time()
        conn.execute(
            """
            UPDATE members
               SET terminal_address = ?,
                   model = ?,
                   argv_json = ?,
                   lifecycle = 'active',
                   last_read_seq = ?,
                   last_delivery_seq = ?,
                   last_delivery_at = ?,
                   delivery_error = ''
             WHERE swarm_id = ? AND name = ?
            """,
            (
                term_addr,
                args.model if args.model is not None else member["model"],
                json.dumps(argv),
                max_seq if delivered_inline else int(member["last_read_seq"]),
                max_seq if delivered_inline else 0,
                now if delivered_inline else 0.0,
                swarm["swarm_id"],
                target_name,
            ),
        )
        if member["role"] == "coordinator":
            conn.execute("UPDATE swarms SET coordinator_address = ? WHERE swarm_id = ?", (term_addr, swarm["swarm_id"]))
    ensure_daemon_running()
    return {"swarm_id": swarm["swarm_id"], "member": target_name, "terminal_address": term_addr, "revived": True}


def cmd_thread(args: argparse.Namespace) -> dict[str, Any]:
    title = (args.title or "").strip()
    if not title:
        raise SwarmError("必须提供 --title 线程组名称。", "invalid_thread")
    tid = slugify_id(args.id or title, "thread")
    desc = (args.desc or "").strip()
    with connect_db() as conn:
        swarm, _ = resolve_context_swarm_and_sender(conn, args.swarm, None, args.space)
        sid = swarm["swarm_id"]
        order_idx = int(conn.execute("SELECT COUNT(*) FROM threads WHERE swarm_id = ?", (sid,)).fetchone()[0])
        conn.execute(
            """
            INSERT INTO threads (swarm_id, thread_id, title, description, sort_order, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(swarm_id, thread_id) DO UPDATE SET
                title = excluded.title,
                description = CASE WHEN excluded.description != '' THEN excluded.description ELSE threads.description END
            """,
            (sid, tid, title, desc, order_idx, time.time()),
        )
        for m_raw in args.member or []:
            m_name = validate_member_name(m_raw, allow_coordinator=False)
            conn.execute("UPDATE members SET thread_id = ? WHERE swarm_id = ? AND name = ?", (tid, sid, m_name))
    return {"swarm_id": sid, "thread_id": tid, "title": title, "description": desc}


def cmd_task(args: argparse.Namespace) -> dict[str, Any]:
    title = (args.title or "").strip()
    task_id = slugify_id(args.id or title or args.member or uuid.uuid4().hex[:6], "task")
    status = (args.status or "in_progress").strip().lower()
    if status not in ("pending", "in_progress", "done", "blocked"):
        raise SwarmError(f"无效任务状态: {status}", "invalid_task_status")
    with connect_db() as conn:
        swarm, _ = resolve_context_swarm_and_sender(conn, args.swarm, None, args.space)
        sid = swarm["swarm_id"]
        existing = conn.execute("SELECT * FROM tasks WHERE swarm_id = ? AND task_id = ?", (sid, task_id)).fetchone()
        final_title = title or (existing["title"] if existing else task_id)
        thread_id = slugify_id(args.thread, "") if args.thread else (existing["thread_id"] if existing else "")
        member_name = (args.member or "").strip().lstrip("@").lower() or (existing["member_name"] if existing else "")
        max_seq = int(conn.execute("SELECT COALESCE(MAX(seq), 0) FROM posts WHERE swarm_id = ?", (sid,)).fetchone()[0])
        c_seq = max_seq if status == "done" else 0
        order_idx = existing["sort_order"] if existing else int(
            conn.execute("SELECT COUNT(*) FROM tasks WHERE swarm_id = ?", (sid,)).fetchone()[0]
        )
        conn.execute(
            """
            INSERT INTO tasks (swarm_id, task_id, thread_id, title, member_name, status, completed_seq, sort_order, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(swarm_id, task_id) DO UPDATE SET
                thread_id = CASE WHEN excluded.thread_id != '' THEN excluded.thread_id ELSE tasks.thread_id END,
                title = excluded.title,
                member_name = CASE WHEN excluded.member_name != '' THEN excluded.member_name ELSE tasks.member_name END,
                status = excluded.status,
                completed_seq = CASE WHEN excluded.status = 'done' AND tasks.completed_seq = 0 THEN excluded.completed_seq
                                     WHEN excluded.status != 'done' THEN 0 ELSE tasks.completed_seq END,
                updated_at = excluded.updated_at
            """,
            (sid, task_id, thread_id, final_title, member_name, status, c_seq, order_idx, time.time()),
        )
    return {"swarm_id": sid, "task_id": task_id, "title": final_title, "status": status}


def cmd_context(args: argparse.Namespace) -> dict[str, Any]:
    with connect_db() as conn:
        swarm, sender = resolve_context_swarm_and_sender(conn, args.swarm, None, args.space)
        sid = swarm["swarm_id"]
        sync_swarm_docs(conn, sid)
        canon = swarm_docs_root(sid)
        ctx_file = canon / "CONTEXT.md"
        dec_file = canon / "DECISIONS.md"

        with docs_lock(sid):
            if args.file:
                src_path = Path(args.file).expanduser()
                if not src_path.is_file():
                    raise SwarmError(f"找不到上下文文件: {args.file}", "file_not_found")
                atomic_write_private(ctx_file, src_path.read_text(encoding="utf-8"))
            elif args.set is not None:
                atomic_write_private(ctx_file, args.set.strip() + "\n")
            elif args.append:
                cur = ctx_file.read_text(encoding="utf-8") if ctx_file.exists() else ""
                atomic_write_private(ctx_file, cur.rstrip() + "\n\n" + args.append.strip() + "\n")

            if args.decision:
                cur_d = dec_file.read_text(encoding="utf-8") if dec_file.exists() else "# Shared Interface & Design Decisions\n"
                stamp = time.strftime("%H:%M:%S")
                author = f"@{sender}" if sender else "@coordinator"
                atomic_write_private(dec_file, cur_d.rstrip() + f"\n- **[{stamp} {author}]**: {args.decision.strip()}\n")

        docs = sync_swarm_docs(conn, sid)
    return {"swarm_id": sid, "docs": docs}


def cmd_handoff(args: argparse.Namespace) -> dict[str, Any]:
    with connect_db() as conn:
        swarm, sender = resolve_context_swarm_and_sender(conn, args.swarm, None, args.space)
        sid = swarm["swarm_id"]
        raw_target = args.member or sender or ""
        if not raw_target:
            raise SwarmError("请通过 --member 指定成员名（或在成员终端内执行）。", "missing_member")
        target_name = validate_member_name(raw_target, allow_coordinator=True)
        member = conn.execute("SELECT * FROM members WHERE swarm_id = ? AND name = ?", (sid, target_name)).fetchone()
        if not member:
            raise SwarmError(f"找不到成员 @{target_name}。", "not_found")

        sync_swarm_docs(conn, sid)
        canon = swarm_docs_root(sid)
        ho_file = canon / "handoffs" / f"{target_name}.md"
        with docs_lock(sid):
            cur = ho_file.read_text(encoding="utf-8") if ho_file.exists() else f"# Handoff & Checkpoint: @{target_name}\n"

            if args.set is not None:
                updated = args.set.strip() + "\n"
            else:
                sec = [f"## Checkpoint ({time.strftime('%H:%M:%S')} · {member['agent_label']})"]
                if args.done:
                    sec.append(f"- **Completed**: {args.done.strip()}")
                if args.next:
                    sec.append(f"- **Remaining / Next**: {args.next.strip()}")
                if args.notes:
                    sec.append(f"- **Context & Notes**: {args.notes.strip()}")
                if len(sec) == 1:
                    sec.append("- Snapshot recorded.")
                updated = cur.rstrip() + "\n\n" + "\n".join(sec) + "\n"
                if args.include_git:
                    updated += "\n" + capture_git_checkpoint_block(member["cwd"], member["branch"], "Worktree Git State")

            atomic_write_private(ho_file, updated)
        docs = sync_swarm_docs(conn, sid)
    return {"swarm_id": sid, "member": target_name, "path": str(ho_file), "docs": docs}


def cmd_set_swarm_state(args: argparse.Namespace, new_status: str | None = None) -> dict[str, Any]:
    with connect_db() as conn:
        swarm, sender = resolve_context_swarm_and_sender(conn, args.swarm, None, getattr(args, "space", None))
        now = time.time()
        title = getattr(args, "title", None)
        target_status = new_status or getattr(args, "status", None)
        if title:
            conn.execute("UPDATE swarms SET title = ?, updated_at = ? WHERE swarm_id = ?", (title.strip(), now, swarm["swarm_id"]))
        if target_status:
            if target_status not in ("active", "paused", "completed", "archived"):
                raise SwarmError(f"无效蜂群状态: {target_status}", "invalid_status")
            conn.execute("UPDATE swarms SET status = ?, updated_at = ? WHERE swarm_id = ?", (target_status, now, swarm["swarm_id"]))
            if target_status == "completed":
                summary = (getattr(args, "summary", None) or "").strip()
                body = f"@all Swarm marked completed.{(' ' + summary) if summary else ''}"
                insert_post(conn, swarm["swarm_id"], sender or "coordinator", body, kind="done")
        updated = conn.execute("SELECT * FROM swarms WHERE swarm_id = ?", (swarm["swarm_id"],)).fetchone()
    if target_status == "active":
        ensure_daemon_running()
    return {"swarm_id": updated["swarm_id"], "title": updated["title"], "status": updated["status"]}


def cmd_tick(args: argparse.Namespace) -> dict[str, Any]:
    live_map = list_hc_terminals()
    all_deliveries: list[dict[str, Any]] = []
    with connect_db() as conn:
        if args.swarm:
            all_deliveries.extend(dispatch_unread_for_swarm(conn, args.swarm, live_map))
        else:
            rows = conn.execute("SELECT swarm_id FROM swarms WHERE status = 'active'").fetchall()
            for r in rows:
                all_deliveries.extend(dispatch_unread_for_swarm(conn, r["swarm_id"], live_map))
    return {"deliveries": all_deliveries}


def cmd_daemon(args: argparse.Namespace) -> dict[str, Any]:
    runtime_dir = data_home() / "runtime"
    runtime_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
    lock_path = runtime_dir / "daemon.lock"
    fd = os.open(str(lock_path), os.O_CREAT | os.O_RDWR, 0o600)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        os.close(fd)
        return {"running": False, "reason": "already_running"}

    os.ftruncate(fd, 0)
    os.write(fd, f"{os.getpid()}\n".encode("ascii"))
    os.fsync(fd)

    interval = max(1.0, float(args.interval or 2.0))
    max_idle = float(args.max_idle or 1800.0)
    idle_since = time.time()
    try:
        while True:
            live_map = list_hc_terminals()
            with connect_db() as conn:
                active_swarms = conn.execute("SELECT swarm_id FROM swarms WHERE status = 'active'").fetchall()
                if not active_swarms:
                    break
                delivered = []
                any_live = False
                for s in active_swarms:
                    delivered.extend(dispatch_unread_for_swarm(conn, s["swarm_id"], live_map))
                    m_rows = conn.execute(
                        "SELECT terminal_address FROM members WHERE swarm_id = ? AND lifecycle = 'active' AND terminal_address IS NOT NULL",
                        (s["swarm_id"],),
                    ).fetchall()
                    for m in m_rows:
                        item = live_map.get(m["terminal_address"])
                        if item and item.get("state") == "live":
                            any_live = True
                if delivered or any_live:
                    idle_since = time.time()
                elif (time.time() - idle_since) > max_idle:
                    break
            time.sleep(interval)
    finally:
        try:
            fcntl.flock(fd, fcntl.LOCK_UN)
        except OSError:
            pass
        os.close(fd)
    return {"running": False, "reason": "drained"}


# ---------------------------------------------------------------------------
# Human / Agent text formatters
# ---------------------------------------------------------------------------

def render_board_text(data: dict[str, Any]) -> str:
    sw = data["swarm"]
    lines = [f"# Swarm Board: {sw['title']} ({sw['swarm_id']}) [{sw['status']}]"]
    if sw.get("goal"):
        lines.append(f"Goal: {sw['goal']}")
    lines.append("")
    if not data["posts"]:
        lines.append("(No posts on the board yet.)")
    for p in data["posts"]:
        to_str = " ".join(f"@{r}" for r in p["recipients"]) if p["recipients"] else "@board"
        kind = f" [{p['kind'].upper()}]" if p["kind"] not in ("post", "") else ""
        ts = time.strftime("%H:%M:%S", time.localtime(float(p["created_at"])))
        lines.append(f"#{p['seq']} ({ts}){kind} @{p['sender']} -> {to_str}:")
        lines.append(p["body"])
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def render_status_text(data: dict[str, Any]) -> str:
    sw = data["swarm"]
    lines = [
        f"# Swarm: {sw['title']} ({sw['swarm_id']}) — status: {sw['status']} | posts: {sw['post_count']}",
        f"Workspace: {sw['root_cwd']}",
        "",
        "Roster:",
    ]
    for m in data["members"]:
        term = m["terminal_address"] or "-"
        ws = f"worktree:{m['branch']}" if m["workspace_mode"] == "worktree" and m["branch"] else "inherit"
        unread = f" (unread:{m['unread_mentions']})" if m["unread_mentions"] else ""
        lines.append(
            f"  @{m['name']:<16} [{m['state']:<7}] role={m['role']:<11} agent={m['agent_label']} ({term}, {ws}){unread} — #{m['last_post_seq']} {m['last_summary']}"
        )
    return "\n".join(lines) + "\n"


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Herdr Swarm multi-agent orchestrator and shared board")
    sub = parser.add_subparsers(dest="subcommand", required=True)

    p_snap = sub.add_parser("snapshot", help="Full UI snapshot for Herdr mod")
    p_snap.add_argument("--space", default="")
    p_snap.add_argument("--cwd", default="")
    p_snap.add_argument("--swarm", default="")
    p_snap.add_argument("--up-to-seq", type=int, default=None)
    p_snap.add_argument("--dispatch", action="store_true", default=True)
    p_snap.add_argument("--no-dispatch", dest="dispatch", action="store_false")

    p_init = sub.add_parser("init", help="Create a new swarm")
    p_init.add_argument("--title", default="")
    p_init.add_argument("--goal", default="")
    p_init.add_argument("--space", default="")
    p_init.add_argument("--cwd", default="")
    p_init.add_argument("--coordinator-address", default="")
    p_init.add_argument("--coordinator-terminal", default="")
    p_init.add_argument("--coordinator-agent", default="")
    p_init.add_argument("--coordinator-model", default="")
    p_init.add_argument("--spawn-coordinator", default="")
    p_init.add_argument("--wake-coordinator", action="store_true")
    p_init.add_argument("--workers-json", default="")
    p_init.add_argument("--bind-self", action="store_true", help="Bind $HC_TERMINAL_ID as @coordinator")
    p_init.add_argument("--open-coordinator-tab", action="store_true")
    p_init.add_argument("--no-spawn", action="store_true")

    p_add = sub.add_parser("add", help="Spawn a heterogeneous worker, verifier, or monitor")
    p_add.add_argument("--swarm", default="")
    p_add.add_argument("--name", required=True)
    p_add.add_argument("--agent", required=True, help="claude | codex | pi | agy | cursor | grok | omp | ...")
    p_add.add_argument("--role", default="worker", help="worker | verifier | monitor | coordinator")
    p_add.add_argument("--workspace", default="inherit", help="auto | inherit | worktree")
    p_add.add_argument("--model", default="")
    p_add.add_argument("--brief", default="")
    p_add.add_argument("--thread", default="", help="Optional Overview/Hive thread group title")
    p_add.add_argument("--thread-desc", default="", help="Optional Overview thread description")
    p_add.add_argument("--n", type=int, default=1)
    p_add.add_argument("--task-slice", action="append", default=[])
    p_add.add_argument("--sender", default="")
    p_add.add_argument("--open-tab", action="store_true")
    p_add.add_argument("--no-spawn", action="store_true")

    p_post = sub.add_parser("post", help="Post a message to the shared board")
    p_post.add_argument("--swarm", default="")
    p_post.add_argument("--space", default="")
    p_post.add_argument("--from", dest="sender", default="")
    p_post.add_argument("--to", default="")
    p_post.add_argument("--kind", default="post")
    p_post.add_argument("--body", default=None)
    p_post.add_argument("message", nargs="*")

    p_steer = sub.add_parser("steer", help="Send a direct 1-on-1 message to a member terminal")
    p_steer.add_argument("--swarm", default="")
    p_steer.add_argument("--space", default="")
    p_steer.add_argument("--member", default="")
    p_steer.add_argument("--name", default="")
    p_steer.add_argument("--body", default=None)
    p_steer.add_argument("message", nargs="*")

    p_board = sub.add_parser("board", help="Read board posts")
    p_board.add_argument("--swarm", default="")
    p_board.add_argument("--space", default="")
    p_board.add_argument("--reader", default="")
    p_board.add_argument("--since", type=int, default=None)
    p_board.add_argument("--member", default="")
    p_board.add_argument("--limit", type=int, default=0)
    p_board.add_argument("--text", action="store_true")

    p_status = sub.add_parser("status", help="Inspect swarm roster and live states")
    p_status.add_argument("--swarm", default="")
    p_status.add_argument("--space", default="")
    p_status.add_argument("--text", action="store_true")

    p_kill = sub.add_parser("kill", help="Permanently end a member")
    p_kill.add_argument("--swarm", default="")
    p_kill.add_argument("--space", default="")
    p_kill.add_argument("--member", default="")
    p_kill.add_argument("--name", default="")
    p_kill.add_argument("--cleanup-worktree", action="store_true")
    p_kill.add_argument("--force", action="store_true")

    p_diff = sub.add_parser("diff", help="Inspect git diff of a member workspace")
    p_diff.add_argument("--swarm", default="")
    p_diff.add_argument("--space", default="")
    p_diff.add_argument("--member", default="")
    p_diff.add_argument("--name", default="")

    p_close = sub.add_parser("close", help="Close swarm and optionally retire workers")
    p_close.add_argument("--swarm", default="")
    p_close.add_argument("--space", default="")
    p_close.add_argument("--archive", action="store_true")
    p_close.add_argument("--kill-workers", action="store_true")
    p_close.add_argument("--kill-coordinator", action="store_true")
    p_close.add_argument("--cleanup-worktrees", action="store_true")
    p_close.add_argument("--force", action="store_true")

    p_switch = sub.add_parser("switch", help="Hot-swap a member's CLI agent engine keeping workspace and history")
    p_switch.add_argument("--swarm", default="")
    p_switch.add_argument("--space", default="")
    p_switch.add_argument("--member", default="")
    p_switch.add_argument("--name", default="")
    p_switch.add_argument("--agent", required=True)
    p_switch.add_argument("--model", default="")

    p_revive = sub.add_parser("revive", help="Respawn a stopped member")
    p_revive.add_argument("--swarm", default="")
    p_revive.add_argument("--space", default="")
    p_revive.add_argument("--member", default="")
    p_revive.add_argument("--name", default="")
    p_revive.add_argument("--model", default=None)

    p_comp = sub.add_parser("complete", help="Mark swarm completed")
    p_comp.add_argument("--swarm", default="")
    p_comp.add_argument("--space", default="")
    p_comp.add_argument("--summary", default="")

    p_set = sub.add_parser("set", help="Update swarm title or status")
    p_set.add_argument("--swarm", default="")
    p_set.add_argument("--space", default="")
    p_set.add_argument("--title", default=None)
    p_set.add_argument("--status", default=None)

    p_thread = sub.add_parser("thread", help="Create or update an Overview/Hive work thread")
    p_thread.add_argument("--swarm", default="")
    p_thread.add_argument("--space", default="")
    p_thread.add_argument("--id", default="")
    p_thread.add_argument("--title", required=True)
    p_thread.add_argument("--desc", default="")
    p_thread.add_argument("--member", action="append", default=[])

    p_task = sub.add_parser("task", help="Create or update a tracked task in Overview/Hive")
    p_task.add_argument("--swarm", default="")
    p_task.add_argument("--space", default="")
    p_task.add_argument("--id", default="")
    p_task.add_argument("--title", default="")
    p_task.add_argument("--thread", default="")
    p_task.add_argument("--member", default="")
    p_task.add_argument("--status", default="in_progress")

    p_ctx = sub.add_parser("context", help="Read or update shared worktree CONTEXT.md / DECISIONS.md")
    p_ctx.add_argument("--swarm", default="")
    p_ctx.add_argument("--space", default="")
    p_ctx.add_argument("--set", default=None)
    p_ctx.add_argument("--append", default="")
    p_ctx.add_argument("--file", default="")
    p_ctx.add_argument("--decision", default="")

    p_ho = sub.add_parser("handoff", help="Update structured worktree handoff checkpoint for a member")
    p_ho.add_argument("--swarm", default="")
    p_ho.add_argument("--space", default="")
    p_ho.add_argument("--member", default="")
    p_ho.add_argument("--done", default="")
    p_ho.add_argument("--next", default="")
    p_ho.add_argument("--notes", default="")
    p_ho.add_argument("--set", default=None)
    p_ho.add_argument("--include-git", action="store_true", default=True)

    p_tick = sub.add_parser("tick", help="Run one @mention wakeup pass")
    p_tick.add_argument("--swarm", default="")

    p_daemon = sub.add_parser("daemon", help="Background @mention wakeup loop")
    p_daemon.add_argument("--interval", type=float, default=2.0)
    p_daemon.add_argument("--max-idle", type=float, default=1800.0)

    p_agents = sub.add_parser("agents", help="List known CLI agents and installation state")
    return parser


def main(argv: list[str] | None = None) -> int:
    os.umask(0o077)
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        cmd = args.subcommand
        if cmd == "snapshot":
            data = cmd_snapshot(args)
        elif cmd == "init":
            data = cmd_init(args)
        elif cmd == "add":
            data = cmd_add(args)
        elif cmd == "post":
            data = cmd_post(args)
        elif cmd == "steer":
            data = cmd_steer(args)
        elif cmd == "board":
            data = cmd_board(args)
            if args.text:
                sys.stdout.write(render_board_text(data))
                return 0
        elif cmd == "status":
            data = cmd_status(args)
            if args.text:
                sys.stdout.write(render_status_text(data))
                return 0
        elif cmd == "kill":
            data = cmd_kill(args)
        elif cmd == "diff":
            data = cmd_diff(args)
        elif cmd == "close":
            data = cmd_close(args)
        elif cmd == "switch":
            data = cmd_switch(args)
        elif cmd == "revive":
            args.member = args.member or getattr(args, "name", "")
            data = cmd_revive(args)
        elif cmd == "complete":
            data = cmd_set_swarm_state(args, new_status="completed")
        elif cmd == "set":
            data = cmd_set_swarm_state(args)
        elif cmd == "thread":
            data = cmd_thread(args)
        elif cmd == "task":
            data = cmd_task(args)
        elif cmd == "context":
            data = cmd_context(args)
        elif cmd == "handoff":
            data = cmd_handoff(args)
        elif cmd == "tick":
            data = cmd_tick(args)
        elif cmd == "daemon":
            data = cmd_daemon(args)
        elif cmd == "agents":
            data = {"agents": installed_agents()}
        else:
            raise SwarmError(f"未知子命令: {cmd}", "unknown_command")
        if cmd in ("init", "add", "post", "kill", "close", "switch", "revive", "complete", "set", "thread", "task", "context", "handoff"):
            touch_pulse()
        elif cmd == "tick" and data.get("deliveries"):
            touch_pulse()
        print(json.dumps({"ok": True, "data": data}, ensure_ascii=False))
        return 0
    except SwarmError as exc:
        print(json.dumps({"ok": False, "error": {"code": exc.code, "message": exc.message}}, ensure_ascii=False))
        return 1
    except Exception as exc:
        print(json.dumps({"ok": False, "error": {"code": "internal_error", "message": str(exc)}}, ensure_ascii=False))
        return 1


if __name__ == "__main__":
    sys.exit(main())
