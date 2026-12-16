#!/usr/bin/env python3
"""Fetch live rate-limit quotas for Codex (via codex app-server) and Claude (via OAuth usage API)."""
from __future__ import annotations

import concurrent.futures
from datetime import datetime, timezone
import json
import os
import platform
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request


def parse_iso_epoch(value: str | None) -> float | None:
    if not value:
        return None
    try:
        s = str(value).strip()
        if s.endswith("Z"):
            s = s[:-1] + "+00:00"
        return datetime.fromisoformat(s).timestamp()
    except Exception:
        return None


def fetch_codex() -> dict | None:
    codex_bin = shutil.which("codex")
    if not codex_bin:
        for candidate in ("/opt/homebrew/bin/codex", "/usr/local/bin/codex", os.path.expanduser("~/.local/bin/codex")):
            if os.path.isfile(candidate) and os.access(candidate, os.X_OK):
                codex_bin = candidate
                break
    if not codex_bin:
        return None

    proc = None
    try:
        proc = subprocess.Popen(
            [codex_bin, "app-server"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
        )
        assert proc.stdin is not None and proc.stdout is not None
        for msg in (
            {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"clientInfo": {"name": "herdr-usage", "version": "1.0"}}},
            {"jsonrpc": "2.0", "method": "initialized"},
            {"jsonrpc": "2.0", "id": 2, "method": "account/rateLimits/read", "params": {}},
        ):
            proc.stdin.write(json.dumps(msg) + "\n")
        proc.stdin.flush()

        deadline = time.monotonic() + 6.0
        while time.monotonic() < deadline:
            line = proc.stdout.readline()
            if not line:
                break
            try:
                obj = json.loads(line)
            except Exception:
                continue
            if obj.get("id") != 2:
                continue
            rl = (obj.get("result") or {}).get("rateLimits")
            if not isinstance(rl, dict):
                return None

            def norm_win(w):
                if not isinstance(w, dict):
                    return None
                return {
                    "used_percent": w.get("usedPercent"),
                    "window_minutes": w.get("windowDurationMins"),
                    "resets_at": w.get("resetsAt"),
                }

            return {
                "status": "ok",
                "plan": rl.get("planType"),
                "primary": norm_win(rl.get("primary")),
                "secondary": norm_win(rl.get("secondary")),
            }
    except Exception:
        return None
    finally:
        if proc is not None:
            try:
                proc.terminate()
                proc.wait(timeout=1.5)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass
    return None


def _claude_plan_name(oauth: dict) -> str | None:
    tier = str(oauth.get("rateLimitTier") or "")
    for suffix in ("20x", "5x"):
        if f"max_{suffix}" in tier:
            return f"Max {suffix}"
    sub = str(oauth.get("subscriptionType") or "").strip()
    if sub:
        return sub[0].upper() + sub[1:]
    return None


def _read_claude_oauth() -> dict | None:
    if platform.system() == "Darwin":
        try:
            r = subprocess.run(
                ["security", "find-generic-password", "-s", "Claude Code-credentials", "-w"],
                capture_output=True,
                text=True,
                timeout=4,
            )
            if r.returncode == 0 and r.stdout.strip():
                data = json.loads(r.stdout.strip())
                if isinstance(data, dict) and isinstance(data.get("claudeAiOauth"), dict):
                    return data["claudeAiOauth"]
        except Exception:
            pass

    claude_dir = os.environ.get("CLAUDE_CONFIG_DIR") or os.path.expanduser("~/.claude")
    cred_path = os.path.join(claude_dir, ".credentials.json")
    try:
        if os.path.isfile(cred_path):
            with open(cred_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict) and isinstance(data.get("claudeAiOauth"), dict):
                return data["claudeAiOauth"]
    except Exception:
        pass
    return None


def _save_claude_cache(five_hour: dict | None, seven_day: dict | None) -> None:
    if not five_hour and not seven_day:
        return
    cache_dir = os.path.expanduser("~/.cache/over9k/usage")
    try:
        os.makedirs(cache_dir, exist_ok=True)
        target = os.path.join(cache_dir, "claude.json")
        payload = {"at": int(time.time())}
        if five_hour:
            payload["five_hour"] = five_hour
        if seven_day:
            payload["seven_day"] = seven_day
        fd, tmp = tempfile.mkstemp(prefix=".claude-usage-", dir=cache_dir)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump(payload, f)
                f.write("\n")
            os.replace(tmp, target)
        finally:
            if os.path.exists(tmp):
                os.unlink(tmp)
    except Exception:
        pass


def fetch_claude() -> dict | None:
    oauth = _read_claude_oauth()
    if not oauth or not oauth.get("accessToken"):
        return None
    plan = _claude_plan_name(oauth)
    exp = oauth.get("expiresAt")
    if isinstance(exp, (int, float)) and exp > 0 and exp < time.time() * 1000:
        return {"status": "expired", "plan": plan}

    req = urllib.request.Request(
        "https://api.anthropic.com/api/oauth/usage",
        headers={
            "Authorization": f"Bearer {oauth['accessToken']}",
            "anthropic-beta": "oauth-2025-04-20",
            "User-Agent": "herdr-over9k-usage/1.0",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=6) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        if exc.code in (401, 403):
            return {"status": "expired", "plan": plan}
        if exc.code == 429:
            return {"status": "rate_limited", "plan": plan}
        return {"status": "error", "code": exc.code, "plan": plan}
    except Exception:
        return {"status": "error", "plan": plan}

    def norm_bucket(b):
        if not isinstance(b, dict) or b.get("utilization") is None:
            return None
        return {
            "used_percentage": b.get("utilization"),
            "resets_at": parse_iso_epoch(b.get("resets_at")),
        }

    five = norm_bucket(data.get("five_hour"))
    seven = norm_bucket(data.get("seven_day"))
    _save_claude_cache(five, seven)
    return {
        "status": "ok",
        "plan": plan,
        "five_hour": five,
        "seven_day": seven,
    }


def main() -> int:
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        f_codex = pool.submit(fetch_codex)
        f_claude = pool.submit(fetch_claude)
        out = {
            "at": int(time.time()),
            "codex": f_codex.result(),
            "claude": f_claude.result(),
        }
    sys.stdout.write(json.dumps(out) + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
