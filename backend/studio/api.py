"""HTTP routes for Studio, under /api/studio."""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from typing import Any, Literal, Optional

from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.responses import FileResponse, RedirectResponse, Response
from pydantic import BaseModel, Field

from backend import artifacts as store
from backend import supabase_db as db
from backend.auth import AuthUser, CurrentUser, MediaUser
from backend.config import get_settings
from backend.languages import languages_for_api
from backend.studio import engine, remote, service
from backend.studio import projects as p
from backend.tts_voices import voices_for_api

router = APIRouter(prefix="/api/studio", tags=["studio"])

Theme = Literal["night", "paper", "blueprint", "chalk", "playground", "storybook", "swiss", "arcade", "clear"]


class DraftRequest(BaseModel):
    prompt: str = Field(default="", max_length=8000)
    level: Literal["everyone", "student", "expert"] = "everyone"
    seconds: int = Field(default=90, ge=20, le=600)
    theme: Optional[Theme] = None
    aspect: Literal["16:9", "9:16", "1:1"] = "16:9"
    language: str = Field(default="en", max_length=16)
    voice: Optional[str] = Field(default=None, max_length=64)
    colors: Optional[dict[str, str]] = None
    source_ids: list[str] = Field(default_factory=list, max_length=6)


class ImportRequest(BaseModel):
    video: dict[str, Any]


class EditRequest(BaseModel):
    ops: list[dict[str, Any]] = Field(min_length=1, max_length=60)
    rev: Optional[int] = None
    by_model: bool = False


class ChangeRequest(BaseModel):
    instruction: str = Field(min_length=2, max_length=4000)
    scene: Optional[str] = Field(default=None, max_length=40)


class VoiceRequest(BaseModel):
    voice: Optional[str] = Field(default=None, max_length=64)


class RenderRequest(BaseModel):
    resolution: Literal["480p", "720p", "1080p"] = "1080p"
    with_voice: bool = False


class PreviewRequest(BaseModel):
    scenes: list[str] = Field(default_factory=list, max_length=6)
    at: list[float] = Field(default_factory=list, max_length=8)


class SourcesRequest(BaseModel):
    ids: list[str] = Field(max_length=6)


def _user(user: AuthUser) -> None:
    from backend.user_settings import apply_user_settings

    db.ensure_user(user_id=user.id, email=user.email, name=user.name, image_url=user.image)
    apply_user_settings(user.id)


def _mine(pid: str, user: AuthUser) -> None:
    if remote.active() and not (pid.startswith("vid_") and _do(lambda: remote.pull(pid, user.id))):
        raise HTTPException(404, "There is no such video.")
    try:
        store.assert_job_owner(pid, user.id)
    except (FileNotFoundError, PermissionError) as exc:
        raise HTTPException(404, "There is no such video.") from exc
    if not p.is_studio(pid):
        raise HTTPException(409, "This video was made with the old generator and cannot be opened in Studio.")
    _user(user)


def _pay(user: AuthUser, *, new_video: bool = False) -> None:
    """Quotas apply only when our key pays."""
    from backend.user_settings import using_own_llm_key

    if using_own_llm_key(user.id):
        return
    if new_video:
        db.reserve_generation(user.id, estimated_tokens=get_settings().default_llm_estimate_tokens)
    else:
        db.assert_within_quotas(user.id)


def _do(work: Callable[[], Any]) -> Any:
    try:
        return work()
    except db.QuotaExceededError as exc:
        raise HTTPException(402, {"code": exc.code, "message": exc.detail}) from exc
    except (service.Busy, p.Conflict) as exc:
        raise HTTPException(409, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except remote.Unavailable as exc:
        raise HTTPException(503, str(exc)) from exc
    except engine.EngineError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.get("")
def list_videos(user: CurrentUser) -> dict:
    return {"videos": p.listing(user.id)}


@router.get("/options")
def options(user: CurrentUser) -> dict:
    """What the composer offers: voices and languages that work with the user's keys."""
    _user(user)
    settings = get_settings()
    return {
        "voices": voices_for_api(),
        "languages": languages_for_api(),
        "can_write": bool(settings.openrouter_api_key),
        "can_speak": bool(settings.tts_api_key),
        "engine": engine.available(),
        "default_voice": settings.tts_voice,
    }


@router.post("")
def draft(request: DraftRequest, user: CurrentUser) -> dict:
    def run() -> dict:
        _user(user)
        if not get_settings().openrouter_api_key:
            raise ValueError("No writing model is set up. Add your own key in Settings.")
        if not request.prompt.strip() and not request.source_ids:
            raise ValueError("Say what the video should explain, or attach a file.")
        _pay(user, new_video=True)
        return p.state(service.start_draft(user, request.model_dump(exclude_none=True)), user.id)

    return _do(run)


@router.post("/import")
def import_video(request: ImportRequest, user: CurrentUser) -> dict:
    def run() -> dict:
        _user(user)
        pid, report = service.import_video(user, request.video)
        return p.state(pid, user.id) if pid else {"id": None, "report": report}

    return _do(run)


@router.get("/{pid}")
def get_video(pid: str, user: CurrentUser) -> dict:
    _mine(pid, user)
    return _do(lambda: p.state(pid, user.id))


@router.post("/{pid}/retry")
def retry(pid: str, user: CurrentUser) -> dict:
    _mine(pid, user)

    def run() -> dict:
        _pay(user)
        service.retry_draft(pid, user)
        return p.state(pid, user.id)

    return _do(run)


@router.post("/{pid}/edit")
def edit(pid: str, request: EditRequest, user: CurrentUser) -> dict:
    _mine(pid, user)

    def run() -> dict:
        service.edit(pid, user, request.ops, expect=request.rev, by_model=request.by_model)
        return p.state(pid, user.id)

    return _do(run)


@router.post("/{pid}/undo")
def undo(pid: str, user: CurrentUser) -> dict:
    _mine(pid, user)

    def run() -> dict:
        if p.current_work(pid):
            raise service.Busy("Wait for the current work to finish.")
        if not p.undo(pid):
            raise ValueError("There is nothing to undo.")
        return p.state(pid, user.id)

    return _do(run)


@router.post("/{pid}/change")
def change(pid: str, request: ChangeRequest, user: CurrentUser) -> dict:
    _mine(pid, user)

    def run() -> dict:
        _pay(user)
        service.start_change(pid, user, request.instruction, request.scene)
        return p.state(pid, user.id)

    return _do(run)


@router.post("/{pid}/voice")
def voice(pid: str, request: VoiceRequest, user: CurrentUser) -> dict:
    _mine(pid, user)

    def run() -> dict:
        _pay(user)
        service.start_voice(pid, user, request.voice)
        return p.state(pid, user.id)

    return _do(run)


@router.post("/{pid}/render")
def render(pid: str, request: RenderRequest, user: CurrentUser) -> dict:
    _mine(pid, user)

    def run() -> dict:
        service.start_render(pid, user, request.resolution, with_voice=request.with_voice)
        return p.state(pid, user.id)

    return _do(run)


@router.post("/{pid}/work")
def work(pid: str, user: CurrentUser) -> dict:
    """Carries out what is waiting. The editor calls it when a video says `work.waiting`."""
    _mine(pid, user)

    def run() -> dict:
        service.work(pid, user)
        return p.state(pid, user.id)

    return _do(run)


@router.get("/{pid}/files/{name:path}")
def video_file(pid: str, name: str, user: MediaUser) -> Response:
    """A recording or picture, where they are kept outside this server."""
    if not remote.active():
        raise HTTPException(404, "There is no such file.")
    _mine(pid, user)
    known = {f"voice/{r['path']}" for r in p.recordings(pid).values()} | {f"pictures/{path.name}" for path in p.pictures(pid).values()}
    try:
        place = remote.file_link(pid, name) if name in known else None
    except FileNotFoundError:
        place = None
    if place is None:
        raise HTTPException(404, "There is no such file.")
    keep = {"Cache-Control": "private, max-age=3000"}
    return RedirectResponse(place, 307, headers=keep) if isinstance(place, str) else FileResponse(place, headers=keep)


@router.post("/{pid}/stop")
def stop(pid: str, user: CurrentUser) -> dict:
    _mine(pid, user)
    service.stop(pid)
    return {"ok": True}


@router.post("/{pid}/preview")
def preview(pid: str, request: PreviewRequest, user: CurrentUser) -> dict:
    _mine(pid, user)
    return _do(lambda: service.preview(pid, user, scenes=request.scenes, at=request.at))


@router.post("/{pid}/pictures")
async def add_picture(pid: str, user: CurrentUser, file: UploadFile = File(...)) -> dict:
    await asyncio.to_thread(_mine, pid, user)
    data = await file.read(p.MAX_PICTURE + 1)

    def run() -> dict:
        name = p.add_picture(pid, data, file.filename or "picture")
        return {**p.state(pid, user.id), "added": name}

    return await asyncio.to_thread(_do, run)


@router.put("/{pid}/sources")
def set_sources(pid: str, request: SourcesRequest, user: CurrentUser) -> dict:
    _mine(pid, user)

    def run() -> dict:
        found = service._sources(service.clean_source_ids(request.ids), user.id)
        listed = [{"id": sid, "title": s["title"][:200]} for sid, s in found.items()]
        service.edit(pid, user, [{"op": "set_meta", "meta": {"sources": listed}}], expect=None, by_model=False)
        return p.state(pid, user.id)

    return _do(run)


@router.get("/{pid}/sources/{source_id}/text")
def source_text(pid: str, source_id: str, user: CurrentUser) -> dict:
    _mine(pid, user)
    texts = p.source_texts(p.load_spec(pid), user.id)
    if source_id not in texts:
        raise HTTPException(404, f"There is no source {source_id}. Attached: {', '.join(texts) or 'none'}.")
    return {"id": source_id, "text": texts[source_id]}
