"""Long-running work on a project: writing, changing, recording and rendering."""

from __future__ import annotations

import logging
import os
import shutil
import subprocess
import time
import wave
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Optional

from backend import job_runner
from backend import supabase_db as db
from backend.auth import AuthUser
from backend.config import get_settings, set_settings_override
from backend.documents.source import clean_source_ids, load_source_text
from backend.llm import OpenRouterClient
from backend.pipeline.tts import synthesize_narration
from backend.studio import author, engine, remote
from backend.studio import projects as p
from backend.tts_voices import normalize_tts_voice

logger = logging.getLogger(__name__)
RESOLUTIONS = ("480p", "720p", "1080p")


class Busy(RuntimeError):
    pass


BUSY = "This video is already being worked on. Wait for that to finish, or stop it."


def _run(pid: str, user: AuthUser, kind: str, args: dict[str, Any]) -> None:
    from backend.user_settings import apply_user_settings

    # Background threads do not inherit the request's own-key settings.
    apply_user_settings(user.id)
    try:
        {"write": _write, "change": _change, "voice": _record, "render": _render}[kind](pid, user, **args)
    except engine.Cancelled:
        logger.info("Studio %s stopped for %s", kind, pid)
    except Exception as exc:
        logger.exception("Studio %s failed for %s", kind, pid)
        if kind in ("write", "change"):
            p.say(pid, "assistant", str(exc))
        raise
    finally:
        set_settings_override(None)


def _start(pid: str, user: AuthUser, kind: str, message: str, **args: Any) -> None:
    """One piece of work per project at a time; the editor shows its progress."""
    if p.current_work(pid):
        raise Busy(BUSY)
    if remote.active():
        p.queue_work(pid, kind, message, args)
        return
    p.set_work(pid, kind, message)
    if not job_runner.start_job(pid, lambda: _run(pid, user, kind, args)):
        raise Busy(BUSY)


def work(pid: str, user: AuthUser) -> None:
    """Carries out waiting work inside this request, on hosts that stop after each answer."""
    if not remote.active():
        return
    job = p.claim_work(pid)
    if not job:
        return
    error: Optional[str] = None
    try:
        _run(pid, user, str(job["kind"]), dict(job.get("args") or {}))
    except Exception as exc:  # noqa: BLE001 - shown to the user, already logged
        error = str(exc)
    finally:
        p.end_work(pid, error)


def _sources(ids: list[str], user_id: str) -> dict[str, dict[str, str]]:
    out: dict[str, dict[str, str]] = {}
    for sid in ids:
        try:
            doc = load_source_text(sid, user_id=user_id)
        except (ValueError, FileNotFoundError) as exc:
            raise ValueError("One of the attached files is no longer available.") from exc
        out[sid] = {"title": str(doc["title"]), "text": str(doc["text"])}
    return out


def _spec_sources(spec: dict[str, Any], user_id: str) -> dict[str, dict[str, str]]:
    texts = p.source_texts(spec, user_id)
    return {s["id"]: {"title": s["title"], "text": texts[s["id"]]} for s in spec.get("sources") or [] if s["id"] in texts}


def _bill(pid: str, user_id: str, client: OpenRouterClient) -> None:
    p.add_usage(pid, user_id=user_id, entries=client.drain_usage_log())


def start_draft(user: AuthUser, brief: dict[str, Any]) -> str:
    """Creates a project and writes it from a plain request."""
    ids = clean_source_ids(brief.get("source_ids"))
    if not str(brief.get("prompt") or "").strip() and not ids:
        raise ValueError("Say what the video should explain, or attach a file.")
    _sources(ids, user.id)
    pid = p.create(user_id=user.id, email=user.email, name=user.name, brief={k: v for k, v in brief.items() if v})
    p.say(pid, "user", str(brief.get("prompt") or "Make a video from my file."))
    _start(pid, user, "write", "Writing the scenes")
    return pid


def retry_draft(pid: str, user: AuthUser) -> None:
    _start(pid, user, "write", "Writing the scenes")


def _write(pid: str, user: AuthUser) -> None:
    brief = dict(p.meta(pid).get("settings") or {})
    sources = _sources(clean_source_ids(brief.get("source_ids")), user.id)
    client = OpenRouterClient(get_settings())
    try:
        spec, _, reply = author.write(client, brief, sources, tell=lambda m: _tell(pid, "write", m))
    finally:
        _bill(pid, user.id, client)
    p.save_spec(pid, spec, note="First draft")
    p.say(pid, "assistant", reply)


def _tell(pid: str, kind: str, message: str, done: int = 0, total: int = 0) -> None:
    p.set_work(pid, kind, message, done, total)
    if p.stopped(pid):
        raise engine.Cancelled("Stopped.")


def import_video(user: AuthUser, spec: dict[str, Any]) -> tuple[Optional[str], dict[str, Any]]:
    """Saves a document written elsewhere, for example by a chat app. No model is called."""
    ids = clean_source_ids([str(s.get("id")) for s in spec.get("sources") or [] if isinstance(s, dict)])
    sources = _sources(ids, user.id)
    report = engine.call("validate", {"spec": spec, "sources": {k: v["text"] for k, v in sources.items()}, "byModel": True})
    if report["spec"] is None:
        return None, report
    pid = p.create(user_id=user.id, email=user.email, name=user.name, brief={"prompt": report["spec"]["title"], "author": "agent"})
    p.save_spec(pid, report["spec"], note="Imported")
    return pid, report


def edit(pid: str, user: AuthUser, ops: list[dict[str, Any]], *, expect: Optional[int], by_model: bool) -> None:
    """Applies edits straight away. All of them, or none."""
    if (p.current_work(pid) or {}).get("kind") in ("write", "change"):
        raise Busy("The video is being rewritten. Wait for that to finish.")
    spec = _need(pid)
    request = p.engine_request(pid, spec, user.id)
    report = engine.call("edit", {**request, "ops": ops, "byModel": by_model})
    if report["spec"] is None:
        raise ValueError("; ".join(i["message"] for i in report["issues"][:3]))
    p.save_spec(pid, report["spec"], note="Edit", expect=expect if expect is not None else int(p.meta(pid).get("rev") or 0))


def _need(pid: str) -> dict[str, Any]:
    spec = p.load_spec(pid)
    if spec is None:
        raise ValueError("This video has no draft yet.")
    return spec


def start_change(pid: str, user: AuthUser, instruction: str, scene: Optional[str]) -> None:
    spec = _need(pid)
    rev = int(p.meta(pid).get("rev") or 0)
    if scene and scene not in {s["id"] for s in spec["scenes"]}:
        raise ValueError(f"There is no scene {scene}.")

    _start(pid, user, "change", "Working out the change", instruction=instruction, scene=scene, rev=rev)
    p.say(pid, "user", instruction)


def _change(pid: str, user: AuthUser, instruction: str, scene: Optional[str], rev: int) -> None:
    spec = _need(pid)
    client = OpenRouterClient(get_settings())
    try:
        after, _, reply = author.change(
            client,
            spec,
            instruction,
            scene=scene,
            sources=_spec_sources(spec, user.id),
            assets={k: str(v) for k, v in p.pictures(pid).items()},
            tell=lambda m: _tell(pid, "change", m),
        )
    finally:
        _bill(pid, user.id, client)
    if after != spec:
        p.save_spec(pid, after, note=instruction[:120], expect=rev)
    p.say(pid, "assistant", reply)


def _seconds(path: Path) -> float:
    try:
        with wave.open(str(path), "rb") as sound:
            length = sound.getnframes() / sound.getframerate()
        if length > 0:
            return length
    except (wave.Error, EOFError, ZeroDivisionError):
        pass  # Not a WAV file.
    if not shutil.which("ffprobe"):
        from mutagen import File

        found = File(str(path))
        if found is None or not found.info.length:
            raise RuntimeError("A recording could not be read. Try again.")
        return float(found.info.length)
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)], capture_output=True, text=True, timeout=30, check=False)
    try:
        value = float(out.stdout.strip())
    except ValueError as exc:
        raise RuntimeError("A recording could not be read. Try again.") from exc
    if value <= 0:
        raise RuntimeError("A recording came back empty. Try again.")
    return value


def start_voice(pid: str, user: AuthUser, voice: Optional[str]) -> None:
    spec = _need(pid)
    settings = get_settings()
    if not settings.tts_api_key:
        raise ValueError("No voice service is set up. Add a key in Settings.")
    chosen = normalize_tts_voice(voice or spec.get("voice") or settings.tts_voice, fallback=settings.tts_voice)
    if chosen != spec.get("voice"):
        edit(pid, user, [{"op": "set_meta", "meta": {"voice": chosen}}], expect=None, by_model=False)
    _start(pid, user, "voice", "Recording the voice", voice=chosen)


def _record(pid: str, user: AuthUser, voice: str) -> None:
    spec = _need(pid)
    _, missing, _ = p.match_voice(pid, spec)
    folder = p.root(pid) / "voice"
    folder.mkdir(parents=True, exist_ok=True)
    settings = get_settings()

    def one(text: str) -> tuple[str, dict[str, Any]]:
        if p.stopped(pid):
            raise engine.Cancelled("Stopped.")
        key = p.line_key(voice, text)
        for attempt in (1, 2, 3):
            try:
                path, skipped = synthesize_narration(text, folder / f"{key}.wav", settings=settings, voice=voice)
                break
            except Exception:
                if attempt == 3:
                    raise
                time.sleep(attempt * 1.5)
        if skipped or not path:
            raise RuntimeError("The voice service returned nothing. Check your key in Settings.")
        return key, {"path": Path(path).name, "seconds": _seconds(Path(path)), "text": text, "voice": voice}

    done = 0
    spoken = 0
    try:
        with ThreadPoolExecutor(max_workers=4) as pool:
            for key, rec in pool.map(one, missing):
                p.add_recording(pid, key, folder / rec["path"], rec)
                done += 1
                spoken += len(rec["text"])
                _tell(pid, "voice", f"Recorded {done} of {len(missing)} lines", done, len(missing))
    finally:
        if spoken:
            p.add_usage(pid, user_id=user.id, spoken=spoken)


def start_render(pid: str, user: AuthUser, resolution: str, *, with_voice: bool = False) -> None:
    if not engine.available():
        raise ValueError("The video file is made in your browser, not on this server. Open the video and press Export.")
    if resolution not in RESOLUTIONS:
        raise ValueError(f"resolution must be one of {', '.join(RESOLUTIONS)}")
    spec = _need(pid)
    report = engine.call("validate", p.engine_request(pid, spec, user.id))
    errors = [i for i in report["issues"] if i["level"] == "error"]
    if errors:
        first = errors[0]
        raise ValueError(f"Fix {len(errors)} problem{'s' if len(errors) > 1 else ''} first. {'/'.join(x for x in (first.get('scene'), first.get('block')) if x)}: {first['message']}")
    if with_voice and not get_settings().tts_api_key:
        raise ValueError("No voice service is set up. Add a key in Settings, or export without a voice.")

    _start(pid, user, "render", "Getting ready", resolution=resolution, with_voice=with_voice)


def _render(pid: str, user: AuthUser, resolution: str, with_voice: bool) -> None:
    if with_voice:
        _record(pid, user, str(_need(pid).get("voice") or ""))
    current = _need(pid)
    request = p.engine_request(pid, current, user.id)
    folder = p.root(pid)
    total = len(current["scenes"])
    _tell(pid, "render", "Drawing the scenes", 0, total)
    made = engine.render(
        {**request, "out": str(folder), "cache": str(folder / "clips"), "resolution": resolution},
        on_progress=lambda e: p.set_work(pid, "render", "Joining the scenes" if e.get("stage") == "join" else f"Drew {e.get('done')} of {total} scenes", int(e.get("done") or 0), total),
        cancelled=lambda: job_runner.is_cancelled(pid),
    )
    p.write_json(
        folder / "render.json",
        {"of": p.fingerprint(current, request["voice"]), "seconds": made["seconds"], "scenes": made["scenes"], "reused": made["reused"], "resolution": resolution},
    )
    db.sync_job_storage(user_id=user.id, job_id=pid, job_path=folder)


def stop(pid: str) -> None:
    p.ask_to_stop(pid)


def preview(pid: str, user: AuthUser, *, scenes: list[str], at: list[float]) -> dict[str, Any]:
    """Pictures for a chat app, which cannot run the live player."""
    import base64
    import tempfile

    if not engine.available():
        return {"images": [], "layout": [], "on_device": True}

    request = p.engine_request(pid, _need(pid), user.id)
    with tempfile.TemporaryDirectory(prefix="studio-") as tmp:
        made = engine.stills({**request, "out": tmp, "scenes": scenes, "at": at, "perBeat": bool(scenes), "format": "jpeg", "resolution": os.getenv("STUDIO_PREVIEW_RESOLUTION") or "480p"})
        images = [
            {"scene": s["scene"], "beat": s.get("beat"), "t": s["t"], "mimeType": "image/jpeg", "data": base64.b64encode(Path(s["file"]).read_bytes()).decode()}
            for s in made["stills"][:16]
        ]
    return {"images": images, "layout": made["layout"]}
