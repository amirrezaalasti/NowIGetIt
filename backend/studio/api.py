"""HTTP routes for Studio, under /api/studio."""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from typing import Any, Literal, Optional

from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, Field

from backend import artifacts as store
from backend import supabase_db as db
from backend.auth import AuthUser, CurrentUser
from backend.config import get_settings, keeps_nothing
from backend.documents.source import SOURCE_CAP
from backend.languages import languages_for_api
from backend.studio import device, engine, service
from backend.studio import projects as p
from backend.tts_voices import normalize_tts_voice, voices_for_api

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


class Attached(BaseModel):
    """A file the browser has read."""

    id: str = Field(min_length=1, max_length=80)
    title: str = Field(max_length=200)
    text: str = Field(max_length=SOURCE_CAP)


class WriteRequest(DraftRequest):
    sources: list[Attached] = Field(default_factory=list, max_length=6)


class RewriteRequest(ChangeRequest):
    video: dict[str, Any]
    sources: list[Attached] = Field(default_factory=list, max_length=6)
    pictures: list[str] = Field(default_factory=list, max_length=40)


class SayRequest(BaseModel):
    text: str = Field(min_length=1, max_length=600)
    voice: Optional[str] = Field(default=None, max_length=64)


class SourcesRequest(BaseModel):
    ids: list[str] = Field(max_length=6)


def _user(user: AuthUser) -> None:
    from backend.user_settings import apply_user_settings

    db.ensure_user(user_id=user.id, email=user.email, name=user.name, image_url=user.image)
    apply_user_settings(user.id)


def _mine(pid: str, user: AuthUser) -> None:
    try:
        store.assert_job_owner(pid, user.id)
    except (FileNotFoundError, PermissionError) as exc:
        raise HTTPException(404, "There is no such video.") from exc
    if not p.is_studio(pid):
        raise HTTPException(409, "This video was made with the old generator and cannot be opened in Studio.")
    _user(user)


def _pay(user: AuthUser, *, new_video: bool = False, kind: Optional[str] = None) -> None:
    """Quotas apply only when our key pays."""
    from backend.user_settings import using_own_llm_key, using_own_tts_key

    if (using_own_tts_key if kind == "say" else using_own_llm_key)(user.id):
        return
    if kind:
        device.count(user.id, kind)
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
    except engine.EngineError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.get("")
def list_videos(user: CurrentUser) -> dict:
    return {"videos": p.listing(user.id)}


@router.get("/options")
def options(user: CurrentUser) -> dict:
    """What the composer offers: voices and languages that work with the user's keys."""
    from backend.user_settings import using_own_llm_key, using_own_tts_key

    _user(user)
    settings = get_settings()
    public = keeps_nothing()
    return {
        "voices": voices_for_api(),
        "languages": languages_for_api(),
        "can_write": bool(settings.openrouter_api_key) and not (public and not using_own_llm_key(user.id) and device.shared_key_fails("write")),
        "can_speak": bool(settings.tts_api_key) and not (public and not using_own_tts_key(user.id) and device.shared_key_fails("say")),
        "engine": engine.available(),
        "default_voice": settings.tts_voice,
    }


@router.get("/health")
def health() -> dict:
    """For checking a deployment without signing in. Says yes or no, nothing more."""
    return device.health()


# For projects kept in the browser. These store nothing.


def _texts(attached: list[Attached]) -> dict[str, dict[str, str]]:
    return {s.id: {"title": s.title, "text": s.text} for s in attached}


def _told(user: AuthUser, job: device.Job) -> StreamingResponse:
    # "no-transform" stops proxies from holding lines back to compress them.
    return StreamingResponse(device.stream(user.id, job), media_type="application/x-ndjson", headers={"Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no"})


@router.post("/device/write")
def device_write(request: WriteRequest, user: CurrentUser) -> Response:
    def run() -> Response:
        _user(user)
        if not get_settings().openrouter_api_key:
            raise ValueError("No writing model is set up. Add your own key in Settings.")
        if not request.prompt.strip() and not request.sources:
            raise ValueError("Say what the video should explain, or attach a file.")
        _pay(user, new_video=True, kind="write")
        return _told(user, device.write(request.model_dump(exclude={"sources"}, exclude_none=True), _texts(request.sources)))

    return _do(run)


@router.post("/device/change")
def device_change(request: RewriteRequest, user: CurrentUser) -> Response:
    def run() -> Response:
        _user(user)
        if not get_settings().openrouter_api_key:
            raise ValueError("No writing model is set up. Add your own key in Settings.")
        checked = engine.call("validate", {"spec": request.video, "assets": dict.fromkeys(request.pictures, "")})
        if checked["spec"] is None:
            raise ValueError("This video cannot be read.")
        _pay(user, kind="change")
        return _told(user, device.change(checked["spec"], request.instruction, request.scene, _texts(request.sources), request.pictures))

    return _do(run)


@router.post("/device/say")
def device_say(request: SayRequest, user: CurrentUser) -> Response:
    def run() -> Response:
        _user(user)
        settings = get_settings()
        if not settings.tts_api_key:
            raise ValueError("No voice service is set up. Add a key in Settings.")
        _pay(user, kind="say")
        try:
            data, kind, seconds = device.say(request.text, normalize_tts_voice(request.voice or settings.tts_voice, fallback=settings.tts_voice))
        except Exception as exc:  # noqa: BLE001 - the provider's reason is what helps
            raise HTTPException(502, f"The voice could not be recorded. {exc}") from exc
        return Response(data, media_type=kind, headers={"X-Seconds": f"{seconds:.3f}"})

    return _do(run)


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
