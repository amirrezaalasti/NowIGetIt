"""
Runs the video engine (dist/studio/cli.mjs). One JSON request in, JSON lines out.

Where there is no Node.js, as in Vercel's Python functions, the checks are asked
of the website instead (/api/studio-engine). Drawing then happens in the browser
of whoever is watching, never here.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import shutil
import signal
import subprocess
import tempfile
import threading
from collections.abc import Callable
from functools import lru_cache
from pathlib import Path
from typing import Any, Optional

import httpx

ROOT = Path(__file__).resolve().parents[2]
CLI = ROOT / "dist" / "studio" / "cli.mjs"

#: Drawing is heavy, so only a few browsers run at once on one machine.
_browsers = threading.BoundedSemaphore(max(1, int(os.getenv("STUDIO_MAX_RENDERS") or 1)))
_peeks = threading.BoundedSemaphore(max(1, int(os.getenv("STUDIO_MAX_PREVIEWS") or 2)))


class EngineError(RuntimeError):
    """The engine refused the request; the message is meant for people."""


class Cancelled(EngineError):
    pass


def available() -> bool:
    """Whether this server can draw. Checks work either way."""
    return not _website() and CLI.exists() and shutil.which(os.getenv("NODE_BIN") or "node") is not None


def _website() -> str:
    """Where the checks are asked for when they cannot run here."""
    url = (os.getenv("STUDIO_ENGINE_URL") or "").strip()
    if not url and os.getenv("VERCEL"):
        host = os.getenv("VERCEL_PROJECT_PRODUCTION_URL") if os.getenv("VERCEL_ENV") == "production" else os.getenv("VERCEL_URL")
        url = f"https://{host}" if host else ""
    return url.rstrip("/")


@lru_cache(maxsize=64)
def _asked(url: str, body: str) -> str:
    """The checks depend on nothing but the request, so the same one is never sent twice."""
    secret = (os.getenv("AUTH_SECRET") or os.getenv("NEXTAUTH_SECRET") or "").strip()
    headers = {"Content-Type": "application/json", "X-Studio-Engine": hmac.new(secret.encode(), b"studio-engine", hashlib.sha256).hexdigest()}
    bypass = os.getenv("VERCEL_AUTOMATION_BYPASS_SECRET")
    if bypass:
        headers["x-vercel-protection-bypass"] = bypass
    try:
        res = httpx.post(f"{url}/api/studio-engine", content=body.encode(), headers=headers, timeout=60)
    except httpx.HTTPError as exc:
        raise EngineError("The checks could not be reached. Try again in a moment.") from exc
    if res.status_code != 200:
        try:
            message = str(res.json()["message"])
        except (ValueError, KeyError, TypeError):
            message = f"The checks could not be reached ({res.status_code}). Try again in a moment."
        raise EngineError(message)
    return res.text


def call(
    command: str,
    request: Optional[dict[str, Any]] = None,
    *,
    args: tuple[str, ...] = (),
    on_progress: Optional[Callable[[dict[str, Any]], None]] = None,
    cancelled: Optional[Callable[[], bool]] = None,
    timeout: float = 60,
) -> dict[str, Any]:
    site = _website()
    if site:
        if command not in ("validate", "edit", "catalog"):
            raise EngineError("This server cannot draw. Open the video in the browser to see or export it.")
        return json.loads(_asked(site, json.dumps({"command": command, "request": request or {}}, ensure_ascii=False, sort_keys=True)))
    if not CLI.exists():
        raise EngineError("The video engine is not built. Run: npm run build:studio")
    node = os.getenv("NODE_BIN") or "node"
    stopped: list[str] = []
    done = threading.Event()
    with tempfile.TemporaryFile("w+", encoding="utf-8") as errors:
        try:
            child = subprocess.Popen(
                [node, str(CLI), command, *args],
                cwd=ROOT,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=errors,
                text=True,
                encoding="utf-8",
                # Its own group, so stopping it also stops the browser and ffmpeg.
                start_new_session=True,
            )
        except FileNotFoundError as exc:
            raise EngineError("Node.js is not installed on this server.") from exc

        def watch() -> None:
            waited = 0.0
            while not done.wait(0.4):
                waited += 0.4
                if cancelled and cancelled():
                    stopped.append("cancelled")
                elif waited > timeout:
                    stopped.append("timeout")
                else:
                    continue
                try:
                    os.killpg(child.pid, signal.SIGKILL)
                except (ProcessLookupError, PermissionError):
                    child.kill()
                return

        threading.Thread(target=watch, name=f"studio-{command}", daemon=True).start()
        result: Optional[dict[str, Any]] = None
        failure: Optional[str] = None
        try:
            assert child.stdin and child.stdout
            try:
                child.stdin.write(json.dumps(request or {}))
                child.stdin.close()
            except BrokenPipeError:
                pass
            for line in child.stdout:
                try:
                    event = json.loads(line)
                except json.JSONDecodeError:
                    continue
                kind = event.pop("event", None)
                if kind == "progress" and on_progress:
                    on_progress(event)
                elif kind == "result":
                    result = event
                elif kind == "error":
                    failure = str(event.get("message") or "unknown error")
            child.wait()
        finally:
            done.set()
            child.stdout and child.stdout.close()
        if "cancelled" in stopped:
            raise Cancelled("Stopped.")
        if stopped:
            raise EngineError(f"The video engine took longer than {int(timeout)} seconds and was stopped.")
        if failure:
            raise EngineError(failure)
        if result is None:
            errors.seek(0)
            tail = errors.read()[-600:].strip()
            raise EngineError(f"The video engine stopped unexpectedly. {tail}".strip())
        return result


@lru_cache(maxsize=1)
def _catalog(_built: float) -> str:
    return str(call("catalog")["text"])


def catalog() -> str:
    """The authoring guide. Constant between builds, so providers can cache it."""
    return _catalog(CLI.stat().st_mtime if CLI.exists() else 0)


def render(request: dict[str, Any], **kwargs: Any) -> dict[str, Any]:
    with _browsers:
        return call("render", request, timeout=float(os.getenv("STUDIO_RENDER_TIMEOUT") or 1200), **kwargs)


def stills(request: dict[str, Any]) -> dict[str, Any]:
    with _peeks:
        return call("stills", request, timeout=90)


def inspect(request: dict[str, Any]) -> list[dict[str, Any]]:
    """Text that does not fit, found by laying every scene out in a browser."""
    with _peeks:
        return list(call("inspect", request, timeout=90).get("layout") or [])
