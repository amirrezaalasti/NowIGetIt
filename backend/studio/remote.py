"""
Projects on a host that forgets.

On Vercel every request may land on a new machine with an empty disk, and work
stops when the answer is sent. So the database row is the project, recordings and
pictures live in the storage bucket, and the local folder is only a scratch copy
that is refreshed before every use.
"""

from __future__ import annotations

import json
import logging
import mimetypes
import os
import time
from functools import lru_cache
from pathlib import Path
from typing import Any, Optional

from backend import artifacts as store
from backend import supabase_db as db

logger = logging.getLogger(__name__)
BUCKET = "studio"
#: Side files that travel inside the row, next to the document and its meta.
CARRIED = "studio-file"


class Unavailable(RuntimeError):
    """The database did not answer. Going on would lose or overwrite someone's work."""

    def __init__(self) -> None:
        super().__init__("Your videos cannot be reached right now. Nothing was changed. Try again in a moment.")


def active() -> bool:
    return bool(os.getenv("VERCEL") or os.getenv("STUDIO_REMOTE") == "1")


# The row --------------------------------------------------------------------


def pull(pid: str, user_id: str) -> bool:
    """Replaces the scratch copy with the saved project. False when there is none."""
    row = _call("get_job_state", {"p_id": pid, "p_user_id": user_id}) if db.supabase_enabled() else db.get_job_state(pid, user_id)
    if not isinstance(row, dict) or not row:
        return False
    root = store.job_dir(pid)
    meta = row.get("meta") if isinstance(row.get("meta"), dict) else {}
    store.write_json(root / "meta.json", {**meta, "job_id": pid, "user_id": user_id})
    if isinstance(row.get("plan"), dict):
        store.write_json(root / "scene_plan.json", row["plan"])
    else:
        (root / "scene_plan.json").unlink(missing_ok=True)
    events = [e for e in row.get("events") or [] if isinstance(e, dict) and e.get("type") == CARRIED]
    for item in events:
        store.write_json(root / str(item["name"]), item["data"])
    _write_events(pid, events)
    return True


def carry(pid: str, name: str, data: Any) -> None:
    """Puts a side file into the row's next save; None takes it out."""
    path = store.job_dir(pid) / name
    events = [e for e in _read_events(pid) if e.get("name") != name]
    if data is None:
        path.unlink(missing_ok=True)
    else:
        store.write_json(path, data)
        events.append({"type": CARRIED, "name": name, "data": data})
    _write_events(pid, events)


def push(pid: str) -> None:
    root = store.job_dir(pid)
    meta = json.loads((root / "meta.json").read_text(encoding="utf-8"))
    plan_file = root / "scene_plan.json"
    plan = json.loads(plan_file.read_text(encoding="utf-8")) if plan_file.exists() else None
    row = {"prompt": meta.get("prompt"), "title": meta.get("title"), "status": "draft", "meta": meta, "plan": plan, "events": _read_events(pid)}
    if db.supabase_enabled():
        _call("save_job_state", {"p_id": pid, "p_user_id": meta["user_id"], **{f"p_{k}": v for k, v in row.items()}})
    else:
        db.save_job_state(job_id=pid, user_id=meta["user_id"], **row)


def _call(name: str, params: dict[str, Any]) -> Any:
    """Like the shared helper, but a failure is an error instead of an empty answer."""
    for last in (False, True):
        try:
            return db._client().rpc(name, params).execute().data
        except Exception as exc:  # noqa: BLE001
            if last:
                logger.exception("%s failed for %s", name, params.get("p_id"))
                raise Unavailable from exc
            time.sleep(0.4)
    return None


def _events_path(pid: str) -> Path:
    return store.job_dir(pid) / "events.jsonl"


def _read_events(pid: str) -> list[dict[str, Any]]:
    path = _events_path(pid)
    if not path.exists():
        return []
    items = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    return [e for e in items if e.get("type") == CARRIED]


def _write_events(pid: str, events: list[dict[str, Any]]) -> None:
    _events_path(pid).write_text("".join(json.dumps(e, ensure_ascii=False) + "\n" for e in events), encoding="utf-8")


# Files ----------------------------------------------------------------------


def _folder() -> Optional[Path]:
    """A plain folder instead of the bucket, for tests and other hosts."""
    folder = os.getenv("STUDIO_FILES_DIR")
    return Path(folder) if folder else None


@lru_cache(maxsize=1)
def _bucket() -> Any:
    client = db._client()
    try:
        client.storage.get_bucket(BUCKET)
    except Exception:  # noqa: BLE001 - it says "not found" in several ways
        client.storage.create_bucket(BUCKET, options={"public": False})
    return client.storage.from_(BUCKET)


def put_file(pid: str, name: str, data: bytes) -> None:
    folder = _folder()
    if folder:
        path = folder / pid / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        return
    kind = mimetypes.guess_type(name)[0] or "application/octet-stream"
    _bucket().upload(f"{pid}/{name}", data, {"content-type": kind, "upsert": "true", "cache-control": "31536000"})


def file_link(pid: str, name: str) -> str | Path:
    """A path on this disk, or a link that works for an hour."""
    folder = _folder()
    if folder:
        path = (folder / pid / name).resolve()
        if not path.is_relative_to((folder / pid).resolve()) or not path.is_file():
            raise FileNotFoundError(name)
        return path
    made = _bucket().create_signed_url(f"{pid}/{name}", 3600)
    link = made.get("signedURL") or made.get("signedUrl")
    if not link:
        raise FileNotFoundError(name)
    return str(link)
