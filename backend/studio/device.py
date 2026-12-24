"""
Writing and speaking for projects that live in the visitor's browser.

Nothing is stored here. The page sends what a request needs and keeps what comes
back, so any server can answer and none has to remember.
"""

from __future__ import annotations

import json
import logging
import mimetypes
import queue
import tempfile
import threading
import time
from collections import Counter
from collections.abc import Callable, Iterator
from contextvars import copy_context
from pathlib import Path
from typing import Any

from backend import supabase_db as db
from backend.config import get_platform_settings, get_settings
from backend.llm import OpenRouterClient
from backend.studio import author, engine, service

logger = logging.getLogger(__name__)

#: What one person may use of the shared key in a day. Each server counts for
#: itself, so this slows waste down; the real limit belongs on the key.
DAILY = {"write": 20, "change": 120, "say": 800}
_used: Counter[tuple[int, str, str]] = Counter()


def shared_key_fails(kind: str) -> bool:
    """True once the provider has refused our own key for this kind of work."""
    return shared_key_works("voice" if kind == "say" else "writing") is False


def count(user_id: str, kind: str) -> None:
    if shared_key_fails(kind):
        raise db.QuotaExceededError("NO_SHARED_KEY", "Our own key is not working right now. Add your own key in Settings, or make the video from the chat app you already use.")
    today = int(time.time() // 86_400)
    for old in [k for k in _used if k[0] != today]:
        del _used[old]
    if _used[(today, user_id, kind)] >= DAILY[kind]:
        raise db.QuotaExceededError("DAILY_LIMIT", "You have reached today's limit of the shared key. Add your own key in Settings to go on now.")
    _used[(today, user_id, kind)] += 1


Job = Callable[[OpenRouterClient, author.Progress], dict[str, Any]]


def write(brief: dict[str, Any], sources: dict[str, dict[str, str]]) -> Job:
    def job(client: OpenRouterClient, tell: author.Progress) -> dict[str, Any]:
        spec, _, reply = author.write(client, brief, sources, tell=tell)
        return {"video": spec, "reply": reply}

    return job


def change(video: dict[str, Any], instruction: str, scene: str | None, sources: dict[str, dict[str, str]], pictures: list[str]) -> Job:
    def job(client: OpenRouterClient, tell: author.Progress) -> dict[str, Any]:
        spec, _, reply = author.change(client, video, instruction, scene=scene, sources=sources, assets=dict.fromkeys(pictures, ""), tell=tell)
        return {"video": spec, "reply": reply}

    return job


def stream(user_id: str, job: Job) -> Iterator[str]:
    """Runs a job and tells the page how it goes, one JSON object per line."""
    lines: queue.Queue[dict[str, Any] | None] = queue.Queue()
    left = threading.Event()

    def tell(message: str) -> None:
        if left.is_set():
            raise engine.Cancelled("Stopped.")
        lines.put({"tell": message})

    def run() -> None:
        client = service.OpenRouterClient(service.get_settings())
        last: dict[str, Any] = {}
        try:
            last = job(client, tell)
        except engine.Cancelled:
            pass
        except Exception as exc:  # noqa: BLE001 - shown to the person who asked
            logger.exception("Studio writing failed")
            last = {"error": str(exc)}
        usage = client.drain_usage_log()
        db.flush_client_usage(user_id=user_id, job_id=None, usage_log=usage)
        total = {key: sum(int(e.get(key) or 0) for e in usage) for key in ("tokens_in", "tokens_out")}
        lines.put({**last, "usage": {"calls": len(usage), **total}})
        lines.put(None)

    # The copy carries the user's own key, which was read for this request only.
    threading.Thread(target=copy_context().run, args=(run,), name="studio-device", daemon=True).start()

    def out() -> Iterator[str]:
        try:
            while True:
                try:
                    line = lines.get(timeout=10)
                except queue.Empty:
                    yield "\n"  # Keeps the connection open while the model thinks.
                    continue
                if line is None:
                    return
                yield json.dumps(line, ensure_ascii=False) + "\n"
        finally:
            left.set()

    return out()


def say(text: str, voice: str) -> tuple[bytes, str, float]:
    """One spoken line: (file, type, seconds)."""
    with tempfile.TemporaryDirectory(prefix="studio-") as tmp:
        path = service.speak(text, Path(tmp) / "line.wav", voice, service.get_settings())
        return path.read_bytes(), mimetypes.guess_type(path.name)[0] or "audio/wav", service.seconds_of(path)


# Whether it works -----------------------------------------------------------

_known: dict[str, tuple[float, Any]] = {}


def _lately(name: str, ask: Callable[[], Any]) -> Any:
    at, was = _known.get(name, (0.0, None))
    if time.time() - at < (600 if was else 60):
        return was
    now = ask()
    _known[name] = (time.time(), now)
    return now


def _checks_answer() -> bool:
    try:
        return "spec" in engine.call("validate", {"spec": {}})
    except engine.EngineError:
        logger.warning("The checks do not answer", exc_info=True)
        return False


def _key_works(key: str, base: str) -> bool | None:
    """Asks the provider about a key of ours. None when there is no telling."""
    import httpx

    if not key:
        return False
    if "openrouter.ai" not in base:
        return None
    try:
        res = httpx.get(f"{base.rstrip('/')}/key", headers={"Authorization": f"Bearer {key}"}, timeout=8)
    except httpx.HTTPError:
        return None
    if res.status_code in (401, 403):
        return False
    if res.status_code != 200:
        return None
    left = (res.json().get("data") or {}).get("limit_remaining")
    return left is None or left > 0


def shared_key_works(what: str) -> bool | None:
    ours = get_platform_settings()
    writing = (ours.openrouter_api_key, ours.openrouter_base_url)
    voice = (ours.tts_api_key, ours.tts_base_url)
    if what == "writing" or voice == writing:
        return _lately("writing key", lambda: _key_works(*writing))
    return _lately("voice key", lambda: _key_works(*voice))


def health() -> dict[str, Any]:
    return {"checks": _lately("checks", _checks_answer), "shared_key_works": shared_key_works("writing"), "shared_voice_key_works": shared_key_works("voice"), "draws": engine.available()}
