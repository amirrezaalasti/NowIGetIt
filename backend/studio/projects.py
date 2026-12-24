"""
Studio projects on disk, inside the same job folders as everything else.

On a host without a lasting disk the same files are carried by the database row;
see remote.py. Every change there starts from the newest copy and is sent back.
"""

from __future__ import annotations

import hashlib
import json
import re
import time
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from backend import artifacts as store
from backend import job_runner
from backend import supabase_db as db
from backend.documents.source import load_source_text
from backend.studio import engine, remote

KIND = "studio"
#: The name the job index already mirrors, so a project survives a wiped disk.
SPEC_FILE = "scene_plan.json"
HISTORY = 30
#: Fewer where they travel with every save.
HISTORY_CARRIED = 10
#: A function is stopped after 300 seconds, so quieter work than this has died.
LOST_AFTER = 330
PICTURE_TYPES = {
    b"\x89PNG\r\n\x1a\n": ".png",
    b"\xff\xd8\xff": ".jpg",
    b"GIF8": ".gif",
}
MAX_PICTURE = 10 * 1024 * 1024
MAX_PICTURES = 40


class Conflict(RuntimeError):
    """The project changed since the caller last saw it."""


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def root(pid: str) -> Path:
    return store.artifacts_root() / pid


def read_json(path: Path, fallback: Any) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return fallback


def write_json(path: Path, data: Any) -> None:
    """Replaces the file in one step, so a reader never sees half of it."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{uuid.uuid4().hex[:8]}")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(path)


@contextmanager
def changing(pid: str) -> Iterator[None]:
    """One writer at a time, starting from what is saved now."""
    with job_runner.plan_lock(pid):
        if remote.active():
            owner = meta(pid).get("user_id")
            if owner and not remote.pull(pid, str(owner)):
                raise remote.Unavailable
        yield


def side(pid: str, name: str, data: Any) -> None:
    """Writes a file next to the document; None removes it."""
    if remote.active():
        remote.carry(pid, name, data)
    elif data is None:
        (root(pid) / name).unlink(missing_ok=True)
    else:
        write_json(root(pid) / name, data)


def _keep(pid: str) -> None:
    if remote.active():
        remote.push(pid)


def _note(pid: str, **fields: Any) -> None:
    """Adds to the project's meta and saves everything changed so far."""
    if not remote.active():
        store.patch_job_meta(pid, **fields)
        return
    write_json(root(pid) / "meta.json", {**meta(pid), **{k: v for k, v in fields.items() if v is not None}})
    remote.push(pid)


def meta(pid: str) -> dict[str, Any]:
    return read_json(root(pid) / "meta.json", {})


def is_studio(pid: str) -> bool:
    return meta(pid).get("kind") == KIND


def load_spec(pid: str) -> Optional[dict[str, Any]]:
    spec = read_json(root(pid) / SPEC_FILE, None)
    return spec if isinstance(spec, dict) else None


def create(*, user_id: str, email: Optional[str], name: Optional[str], brief: dict[str, Any]) -> str:
    pid = f"vid_{uuid.uuid4().hex[:16]}"
    store.init_job(
        pid,
        prompt=str(brief.get("prompt") or brief.get("title") or ""),
        settings_snapshot={"kind": KIND, **brief},
        user_id=user_id,
        user_email=email,
        user_name=name,
    )
    db.upsert_job(job_id=pid, user_id=user_id, prompt=str(brief.get("prompt") or ""), status="draft")
    _keep(pid)
    return pid


def save_spec(pid: str, spec: dict[str, Any], *, note: str, expect: Optional[int] = None) -> int:
    """Saves a new version and keeps the old one for undo."""
    with changing(pid):
        info = meta(pid)
        rev = int(info.get("rev") or 0)
        if expect is not None and expect != rev:
            raise Conflict("This video changed somewhere else. Reload to see the latest version.")
        before = load_spec(pid)
        if before is not None:
            history = root(pid) / "history"
            side(pid, f"history/{rev:05d}.json", {"spec": before, "note": note, "at": now()})
            for old in sorted(history.glob("*.json"))[: -(HISTORY_CARRIED if remote.active() else HISTORY)]:
                side(pid, f"history/{old.name}", None)
        write_json(root(pid) / SPEC_FILE, spec)
        _note(pid, rev=rev + 1, title=spec.get("title"), updated_at=now(), card=_card(spec))
        return rev + 1


def _card(spec: dict[str, Any]) -> dict[str, Any]:
    """What a list of videos shows."""
    return {"theme": spec.get("theme"), "level": spec.get("level"), "scenes": len(spec.get("scenes") or [])}


def undo(pid: str) -> bool:
    with changing(pid):
        steps = sorted((root(pid) / "history").glob("*.json"))
        if not steps:
            return False
        last = read_json(steps[-1], {})
        if isinstance(last.get("spec"), dict):
            write_json(root(pid) / SPEC_FILE, last["spec"])
        side(pid, f"history/{steps[-1].name}", None)
        if isinstance(last.get("spec"), dict):
            _note(pid, rev=int(meta(pid).get("rev") or 0) + 1, title=last["spec"].get("title"), updated_at=now(), card=_card(last["spec"]))
        return True


def add_usage(pid: str, *, user_id: str, entries: Optional[list[dict[str, Any]]] = None, spoken: int = 0) -> None:
    entries = entries or []
    with changing(pid):
        total = dict(meta(pid).get("usage") or {})
        total["calls"] = int(total.get("calls") or 0) + len(entries)
        for key in ("tokens_in", "tokens_out"):
            total[key] = int(total.get(key) or 0) + sum(int(e.get(key) or 0) for e in entries)
        total["spoken_characters"] = int(total.get("spoken_characters") or 0) + spoken
        _note(pid, usage=total)
    db.flush_client_usage(user_id=user_id, job_id=pid, usage_log=entries)


def say(pid: str, role: str, text: str) -> None:
    """The conversation about changes, shown next to the video."""
    with changing(pid):
        log = read_json(root(pid) / "chat.json", [])
        log.append({"role": role, "text": text[:2000], "at": now()})
        side(pid, "chat.json", log[-60:])
        _keep(pid)


# Pictures and sources -------------------------------------------------------


def pictures(pid: str) -> dict[str, Path]:
    folder = root(pid) / "pictures"
    if remote.active():
        return {name: folder / str(file) for name, file in read_json(root(pid) / "pictures.json", {}).items()}
    return {p.stem: p for p in sorted(folder.glob("*")) if not p.name.startswith(".")} if folder.exists() else {}


def add_picture(pid: str, data: bytes, filename: str) -> str:
    if len(data) > MAX_PICTURE:
        raise ValueError("Pictures can be up to 10 MB.")
    ext = next((e for magic, e in PICTURE_TYPES.items() if data.startswith(magic)), None)
    if ext is None and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        ext = ".webp"
    if ext is None:
        raise ValueError("Use a PNG, JPEG, WebP or GIF picture.")
    have = pictures(pid)
    if len(have) >= MAX_PICTURES:
        raise ValueError(f"A video can hold up to {MAX_PICTURES} pictures.")
    base = re.sub(r"^[^a-z]+", "", re.sub(r"[^a-z0-9_-]+", "-", Path(filename).stem.lower())).strip("-")[:34] or "picture"
    name, n = base, 2
    while name in have:
        name, n = f"{base}-{n}", n + 1
    if remote.active():
        remote.put_file(pid, f"pictures/{name}{ext}", data)
        with changing(pid):
            side(pid, "pictures.json", {**read_json(root(pid) / "pictures.json", {}), name: f"{name}{ext}"})
            _keep(pid)
        return name
    folder = root(pid) / "pictures"
    folder.mkdir(exist_ok=True)
    (folder / f"{name}{ext}").write_bytes(data)
    return name


def source_texts(spec: Optional[dict[str, Any]], user_id: str) -> dict[str, str]:
    out: dict[str, str] = {}
    for item in (spec or {}).get("sources") or []:
        sid = str((item or {}).get("id") or "")
        if not sid:
            continue
        try:
            out[sid] = str(load_source_text(sid, user_id=user_id)["text"])
        except (ValueError, FileNotFoundError):
            continue
    return out


# Voice ----------------------------------------------------------------------


def recordings(pid: str) -> dict[str, dict[str, Any]]:
    return read_json(root(pid) / "voice" / "voice.json", {})


def add_recording(pid: str, key: str, path: Path, record: dict[str, Any]) -> None:
    """Saved line by line: a failure never loses what was paid for."""
    if remote.active():
        remote.put_file(pid, f"voice/{path.name}", path.read_bytes())
    with changing(pid):
        side(pid, "voice/voice.json", {**recordings(pid), key: record})
        _keep(pid)


def line_key(voice: str, text: str) -> str:
    return hashlib.sha256(f"{voice}\n{text}".encode()).hexdigest()[:20]


def match_voice(pid: str, spec: dict[str, Any]) -> tuple[dict[str, dict[str, Any]], list[str], int]:
    """(recorded lines by beat, texts still to record, lines in all). Same rule as src/studio/voices.ts."""
    have = recordings(pid)
    voice = str(spec.get("voice") or "")
    found: dict[str, dict[str, Any]] = {}
    missing: list[str] = []
    needed = 0
    for scene in spec.get("scenes") or []:
        for beat in scene.get("beats") or []:
            text = str(beat.get("say") or "").strip()
            if not text:
                continue
            needed += 1
            rec = have.get(line_key(voice, text))
            path = root(pid) / "voice" / str(rec["path"]) if rec else None
            if path and (remote.active() or path.exists()):
                found[f"{scene['id']}/{beat['id']}"] = {"path": str(path), "seconds": rec["seconds"]}
            elif text not in missing:
                missing.append(text)
    return found, missing, needed


# What the engine and the editor see -----------------------------------------


def engine_request(pid: str, spec: dict[str, Any], user_id: str) -> dict[str, Any]:
    voice, _, _ = match_voice(pid, spec)
    return {
        "spec": spec,
        "voice": voice,
        "assets": {name: str(path) for name, path in pictures(pid).items()},
        "sources": source_texts(spec, user_id),
    }


def fingerprint(spec: dict[str, Any], voice: dict[str, dict[str, Any]]) -> str:
    """What the finished video depends on. Confirming a fact changes nothing in it."""
    drawn = {**spec, "scenes": [{**s, "claims": []} for s in spec.get("scenes") or []]}
    heard = sorted((k, v["seconds"]) for k, v in voice.items())
    return hashlib.sha256(json.dumps([drawn, heard], sort_keys=True).encode()).hexdigest()[:20]


# Work in progress -----------------------------------------------------------
#
# With a lasting process, work runs in a thread and the thread is the truth. On a
# host that stops after each answer, the row says what is waiting or running, and
# the next request from the page carries it out (see service.work).


def _row_work(pid: str) -> Optional[dict[str, Any]]:
    work = read_json(root(pid) / "work.json", None)
    return work if isinstance(work, dict) else None


def current_work(pid: str) -> Optional[dict[str, Any]]:
    if remote.active():
        work = _row_work(pid)
        if work and work.get("running") and time.time() - float(work.get("beat") or 0) > LOST_AFTER:
            return None
        return {k: v for k, v in work.items() if k in ("kind", "message", "done", "total", "waiting")} if work else None
    if not job_runner.is_pipeline_running(pid):
        return None
    return _row_work(pid) or {"kind": "work", "message": "Working"}


def last_error(pid: str) -> Optional[str]:
    if current_work(pid):
        return None
    if not remote.active():
        return job_runner.last_error(pid)
    if _row_work(pid):
        return "That took too long and was stopped. Try again."
    return read_json(root(pid) / "error.json", None)


def set_work(pid: str, kind: str, message: str, done: int = 0, total: int = 0) -> None:
    now_doing = {"kind": kind, "message": message, "done": done, "total": total}
    if not remote.active():
        return write_json(root(pid) / "work.json", now_doing)
    with changing(pid):
        side(pid, "work.json", {**(_row_work(pid) or {}), **now_doing, "beat": time.time()})
        _keep(pid)
    return None


def queue_work(pid: str, kind: str, message: str, args: dict[str, Any]) -> None:
    with changing(pid):
        side(pid, "work.json", {"kind": kind, "message": message, "done": 0, "total": 0, "waiting": True, "args": args})
        side(pid, "error.json", None)
        side(pid, "stop.json", None)
        _keep(pid)


def claim_work(pid: str) -> Optional[dict[str, Any]]:
    """The waiting work, for whoever asks first. Two open tabs must not pay twice."""
    run = uuid.uuid4().hex
    with changing(pid):
        work = _row_work(pid)
        if not work or not work.get("waiting"):
            return None
        side(pid, "work.json", {**work, "waiting": False, "running": run, "beat": time.time()})
        _keep(pid)
    with changing(pid):
        work = _row_work(pid)
        return work if work and work.get("running") == run else None


def end_work(pid: str, error: Optional[str] = None) -> None:
    with changing(pid):
        for name, data in (("work.json", None), ("stop.json", None), ("error.json", error)):
            side(pid, name, data)
        _keep(pid)


def ask_to_stop(pid: str) -> None:
    if not remote.active():
        return job_runner.cancel_job(pid)
    with changing(pid):
        work = _row_work(pid)
        if work and work.get("running"):
            side(pid, "stop.json", True)
        else:
            side(pid, "work.json", None)
        _keep(pid)
    return None


def stopped(pid: str) -> bool:
    return bool(read_json(root(pid) / "stop.json", False)) if remote.active() else job_runner.is_cancelled(pid)


def state(pid: str, user_id: str) -> dict[str, Any]:
    """Everything the editor shows. File links are paths on this site."""
    info = meta(pid)
    spec = load_spec(pid)
    folder = root(pid)
    base = f"/api/studio/{pid}/files" if remote.active() else f"/api/jobs/{pid}/file"
    link = lambda path: f"{base}/{path.relative_to(folder).as_posix()}"  # noqa: E731
    out: dict[str, Any] = {
        "id": pid,
        "title": info.get("title") or info.get("prompt") or "Untitled",
        "prompt": info.get("prompt") or "",
        "brief": info.get("settings") or {},
        "rev": int(info.get("rev") or 0),
        "created_at": info.get("created_at"),
        "work": current_work(pid),
        "error": last_error(pid),
        #: Nobody draws here; the file is made in the viewer's browser.
        "on_device": not engine.available(),
        "chat": read_json(folder / "chat.json", []),
        "can_undo": any((folder / "history").glob("*.json")) if (folder / "history").exists() else False,
        "usage": info.get("usage") or {},
        "pictures": {name: link(path) for name, path in pictures(pid).items()},
        "spec": None,
        "report": None,
        "voice": {"name": "", "needed": 0, "recorded": 0, "lines": {}, "missing_characters": 0},
        "render": {"state": "none"},
    }
    voice: dict[str, dict[str, Any]] = {}
    if spec is not None:
        request = engine_request(pid, spec, user_id)
        report = engine.call("validate", request)
        spec = report.pop("spec") or spec
        voice, missing, needed = match_voice(pid, spec)
        out["spec"] = spec
        out["report"] = report
        out["voice"] = {
            "name": spec.get("voice") or "",
            "needed": needed,
            "recorded": len(voice),
            "missing_characters": sum(len(t) for t in missing),
            "lines": {k: {"seconds": v["seconds"], "url": link(Path(v["path"]))} for k, v in voice.items()},
        }
    final = folder / "final.mp4"
    if final.exists():
        made = read_json(folder / "render.json", {})
        fresh = spec is not None and made.get("of") == fingerprint(spec, voice)
        # The version keeps browsers from showing the previous file.
        version = f"?v={int(final.stat().st_mtime)}"
        out["render"] = {
            "state": "ready" if fresh else "stale",
            "url": link(final) + version,
            "captions": link(folder / "captions.srt") if (folder / "captions.srt").exists() else None,
            "poster": link(folder / "poster.jpg") + version if (folder / "poster.jpg").exists() else None,
            "seconds": made.get("seconds"),
            "resolution": made.get("resolution"),
            "reused": made.get("reused"),
            "scenes": made.get("scenes"),
        }
    return out


def listing(user_id: str, limit: int = 60) -> list[dict[str, Any]]:
    rows = []
    if remote.active():
        for job in db.list_user_jobs(user_id, limit=limit * 2):
            pid = str(job.get("job_id") or job.get("id") or "")
            info = job.get("meta") if isinstance(job.get("meta"), dict) else {}
            if store.job_kind(pid, info) != KIND:
                continue
            card = info.get("card") or {}
            rows.append(
                {
                    "id": pid,
                    "title": job.get("title") or info.get("title") or job.get("prompt") or "Untitled",
                    "created_at": job.get("created_at"),
                    "updated_at": info.get("updated_at") or job.get("updated_at") or job.get("created_at"),
                    "theme": card.get("theme"),
                    "level": card.get("level"),
                    "scenes": int(card.get("scenes") or 0),
                    "status": "draft",
                    "poster": None,
                }
            )
        rows.sort(key=lambda r: str(r["updated_at"] or ""), reverse=True)
        return rows[:limit]
    for job in store.list_jobs(limit=limit * 2, user_id=user_id):
        pid = str(job.get("job_id") or "")
        if job.get("kind") != KIND:
            continue
        info = meta(pid)
        folder = root(pid)
        poster = folder / "poster.jpg"
        final = folder / "final.mp4"
        spec = load_spec(pid) or {}
        rows.append(
            {
                "id": pid,
                "title": info.get("title") or job.get("title") or job.get("prompt") or "Untitled",
                "created_at": job.get("created_at"),
                "updated_at": info.get("updated_at") or job.get("created_at"),
                "theme": spec.get("theme"),
                "level": spec.get("level"),
                "scenes": len(spec.get("scenes") or []),
                "status": "working" if job_runner.is_pipeline_running(pid) else "rendered" if final.exists() else "draft",
                "poster": f"/api/jobs/{pid}/file/poster.jpg?v={int(poster.stat().st_mtime)}" if poster.exists() else None,
            }
        )
    rows.sort(key=lambda r: str(r["updated_at"] or ""), reverse=True)
    return rows[:limit]
