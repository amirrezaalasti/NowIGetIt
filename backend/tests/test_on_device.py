"""The public site keeps nothing: the page sends everything and stores the answer."""

from __future__ import annotations

import json
import socket
from typing import Any

import pytest

from backend.studio import device, engine
from backend.tests.test_studio import BOB, BREAD, FakeModel, client, small, spoken  # noqa: F401

pytestmark = pytest.mark.skipif(not engine.available(), reason="run npm run build:studio first")


@pytest.fixture
def site(client, tmp_path, monkeypatch):  # noqa: F811
    monkeypatch.setenv("STUDIO_ON_DEVICE", "1")
    monkeypatch.setenv("AUTH_SECRET", "a-secret-for-tests")
    device._used.clear()
    device._known.clear()
    monkeypatch.setattr(device, "_key_works", lambda *_: None)
    before = set(tmp_path.iterdir())
    yield client
    left = {p.name for p in set(tmp_path.iterdir()) - before} - {"_local"}
    assert not left, f"left behind on the server: {left}"


def told(answer: Any) -> tuple[list[str], dict[str, Any]]:
    assert answer.status_code == 200, answer.text
    lines = [json.loads(line) for line in answer.text.splitlines() if line.strip()]
    return [line["tell"] for line in lines[:-1]], lines[-1]


def test_a_draft_is_written_and_handed_back(site) -> None:
    FakeModel.script = [BREAD]
    source = {"id": "src_1", "title": "Baking", "text": "Yeast makes gas. " * 20}
    said, last = told(site.post("/api/studio/device/write", json={"prompt": "Why does bread rise?", "theme": "chalk", "seconds": 60, "sources": [source]}))
    assert said[0] == "Writing the scenes"
    assert last["video"]["theme"] == "chalk" and last["video"]["sources"] == [{"id": "src_1", "title": "Baking"}]
    assert last["usage"] == {"calls": 1, "tokens_in": 3000, "tokens_out": 1500}
    assert "Yeast makes gas." in FakeModel.asked[0]["user"]
    assert site.post("/api/studio/device/write", json={"prompt": " "}).status_code == 400


def test_a_failure_says_why_and_still_counts_what_was_used(site) -> None:
    FakeModel.script = [ValueError("The model is overloaded.")]
    _, last = told(site.post("/api/studio/device/write", json={"prompt": "bread"}))
    assert last["error"] == "The model is overloaded." and last["usage"]["calls"] == 1 and "video" not in last


def test_a_change_in_words(site) -> None:
    video = engine.call("validate", {"spec": small()})["spec"]
    FakeModel.script = [{"reply": "I renamed the scene.", "ops": [{"op": "set_scene", "scene": "eat", "title": "Yeast at work"}]}]
    _, last = told(site.post("/api/studio/device/change", json={"video": video, "instruction": "Better title", "scene": "eat", "pictures": ["cat"]}))
    assert last["reply"] == "I renamed the scene." and last["video"]["scenes"][1]["title"] == "Yeast at work"
    assert "cat" in FakeModel.asked[0]["user"]
    assert site.post("/api/studio/device/change", json={"video": {"scenes": 3}, "instruction": "Better"}).status_code == 400


def test_a_line_is_spoken(site, spoken) -> None:  # noqa: F811
    answer = site.post("/api/studio/device/say", json={"text": "Bread puffs up.", "voice": "Puck"})
    assert answer.content[:4] == b"RIFF" and answer.headers["content-type"].startswith("audio/")
    assert float(answer.headers["x-seconds"]) == pytest.approx(1.2, abs=0.01) and spoken == ["Bread puffs up."]


def test_the_shared_key_has_a_daily_limit_and_an_own_key_has_none(site, monkeypatch) -> None:
    monkeypatch.setitem(device.DAILY, "say", 1)
    say = lambda: site.post("/api/studio/device/say", json={"text": "Hello there."})  # noqa: E731
    assert say().status_code == 200
    refused = say()
    assert refused.status_code == 402 and "today's limit" in refused.json()["detail"]["message"]
    site.who["user"] = BOB
    assert say().status_code == 200 and say().status_code == 402
    assert site.put("/api/me/keys", json={"provider": "openrouter", "api_key": "sk-or-v1-bobs-own-key-123456"}).status_code == 200
    assert say().status_code == 200


def test_own_keys_travel_sealed_and_are_kept_nowhere(site, tmp_path) -> None:
    secret = "sk-or-v1-abcdefghijklmnopqrstuvwxyz"
    site.put("/api/me/keys", json={"provider": "openrouter", "api_key": secret})
    cookie = next(c for c in site.cookies.jar if c.name == "nowigetit_settings")
    assert secret not in cookie.value and cookie.path == "/api" and cookie.has_nonstandard_attr("HttpOnly")
    assert not [f for f in tmp_path.rglob("*") if f.is_file() and secret.encode() in f.read_bytes()]
    assert not (tmp_path / "_local" / "user_secrets").exists()
    state = site.get("/api/me/keys").json()
    assert [k["provider"] for k in state["keys"] if k.get("configured", True)] and secret not in json.dumps(state)
    assert site.get("/api/me/openrouter-key").json()["configured"] is True
    # Someone else who signs in on the same browser does not get it.
    site.who["user"] = BOB
    assert site.get("/api/me/openrouter-key").json()["configured"] is False


def test_a_changed_or_foreign_cookie_is_ignored(site) -> None:
    site.cookies.set("nowigetit_settings", "bmlnMQ==tampered", path="/api")
    assert site.get("/api/me/openrouter-key").json()["configured"] is False


def test_too_many_keys_are_refused_instead_of_silently_lost(site) -> None:
    answers = [site.put("/api/me/keys", json={"provider": p, "api_key": f"{p}-" + "k" * 400}) for p in ("openrouter", "openai", "google", "groq", "mistral")]
    assert answers[0].status_code == 200 and answers[-1].status_code == 400
    assert "no room" in answers[-1].json()["detail"]
    assert site.get("/api/me/openrouter-key").json()["configured"] is True


def test_a_deleted_database_is_no_database(monkeypatch) -> None:
    from backend import local_db

    monkeypatch.setenv("SUPABASE_URL", "https://gone.example")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "x")
    monkeypatch.delenv("USE_SUPABASE", raising=False)

    def answer(error: Any) -> bool:
        def look(*_: Any, **__: Any) -> Any:
            if error:
                raise error
            return [1]

        local_db._found.clear()
        monkeypatch.setattr(local_db.socket, "getaddrinfo", look)
        return local_db.supabase_available()

    assert answer(None) is True
    assert answer(socket.gaierror(socket.EAI_NONAME, "no such name")) is False
    # A hiccup of the name service must not hide a database that exists.
    assert answer(socket.gaierror(socket.EAI_AGAIN, "try again")) is True
    local_db._found.clear()


def test_the_health_page_needs_no_sign_in_and_tells_no_secrets(site, monkeypatch) -> None:
    device._known.clear()
    monkeypatch.setattr(device, "_key_works", lambda *_: False)
    site.app.dependency_overrides.clear()
    assert site.get("/api/studio/health").json() == {"checks": True, "shared_key_works": False, "shared_voice_key_works": False, "draws": True}
    assert site.post("/api/studio/device/write", json={"prompt": "x"}).status_code == 401
    device._known.clear()


def test_a_podcast_can_be_written_without_sound_from_attached_text() -> None:
    from backend.documents.source import prepare_generation_prompt
    from backend.learn.schemas import LearnGenerateRequest

    request = LearnGenerateRequest(kind="podcast", attached=[{"title": "Notes", "text": "Cells divide."}], record=False)
    prompt, label, names = prepare_generation_prompt(request.prompt, [], attached=[(a.title, a.text) for a in request.attached])
    assert "Cells divide." in prompt and label == "From Notes" and names == ["Notes"]


@pytest.mark.parametrize("works", [True, False])
def test_a_lesson_leaves_nothing_on_the_server(monkeypatch, tmp_path, works) -> None:
    from backend.learn import pipeline
    from backend.learn.schemas import LearnGenerateRequest

    monkeypatch.setenv("STUDIO_ON_DEVICE", "1")
    monkeypatch.setattr(pipeline.store.base, "artifacts_root", lambda: tmp_path)
    monkeypatch.setattr(pipeline, "create_teaching_blueprint", lambda *_a, **_k: None)
    monkeypatch.setattr(pipeline.db, "upsert_job", lambda **_k: pytest.fail("wrote a row about it"))

    def quiz(*_a: Any) -> dict[str, Any]:
        assert list(tmp_path.glob("quiz_*"))
        if not works:
            raise RuntimeError("the model is away")
        return {"kind": "quiz", "title": "Cells", "status": "ready", "paper": {"title": "Cells", "questions": []}}

    monkeypatch.setattr(pipeline, "_run_quiz", quiz)
    request = LearnGenerateRequest(kind="quiz", prompt="Cells")
    if works:
        assert pipeline.run_learn(request, user_id="u1", user_email="u1@example.test")["title"] == "Cells"
    else:
        with pytest.raises(RuntimeError):
            pipeline.run_learn(request, user_id="u1", user_email="u1@example.test")
    # Only the empty local database may be there: no folder, no prompt, no address.
    left = [p for p in tmp_path.rglob("*") if p.is_file()]
    assert not any(word in p.read_bytes() for p in left for word in (b"Cells", b"example.test"))
    assert [p.name for p in tmp_path.iterdir() if p.name != "_local"] == []


def test_only_what_the_public_site_uses_answers_there(site, monkeypatch) -> None:
    for path in ("/api/health", "/api/me", "/api/me/keys", "/api/studio/options", "/api/studio/health"):
        assert site.get(path).status_code == 200, path
    closed = [("POST", "/api/generate"), ("POST", "/api/generate/stream"), ("POST", "/api/pipelines/paper/stream"), ("POST", "/api/studio"), ("GET", "/api/studio/vid_1"), ("GET", "/api/jobs"), ("GET", "/api/tts/preview?voice=Kore"), ("POST", "/api/source/extract"), ("POST", "/api/documents/upload")]
    for method, path in closed:
        answer = site.request(method, path, json={"prompt": "bread"})
        assert (answer.status_code, answer.json()["detail"]) == (404, "This works only on your own server."), path
    monkeypatch.delenv("STUDIO_ON_DEVICE")
    assert site.get("/api/jobs").status_code == 200


def test_the_shared_key_runs_only_the_models_chosen_for_it(site, monkeypatch) -> None:
    from backend.user_settings import open_carried, save_prefs, save_provider_key, settings_for_user, using_own_llm_key, using_own_tts_key

    monkeypatch.setattr("backend.config._load_env_files", lambda: None)
    for name, value in {"OPENROUTER_API_KEY": "shared-key-aaaaaaaa", "OPENROUTER_MODEL": "cheap/writer", "TTS_MODEL": "cheap/voice", "TTS_API_KEY": "", "TTS_BASE_URL": "https://openrouter.ai/api/v1"}.items():
        monkeypatch.setenv(name, value)
    open_carried(None)
    save_prefs("u1", {"llm_model": "very/expensive", "tts_model": "very/expensive"})
    assert (settings_for_user("u1").openrouter_model, settings_for_user("u1").tts_model) == ("cheap/writer", "cheap/voice")
    # A key for writing only: that model is theirs to choose, the voice is still ours.
    save_provider_key("u1", "anthropic", "sk-own-key-1234567890")
    save_prefs("u1", {"llm_provider": "anthropic", "llm_model": "very/expensive", "tts_model": "very/expensive"})
    mine = settings_for_user("u1")
    assert (mine.openrouter_model, mine.tts_model, mine.tts_api_key) == ("very/expensive", "cheap/voice", "shared-key-aaaaaaaa")
    assert using_own_llm_key("u1") and not using_own_tts_key("u1")


def test_a_refused_shared_key_is_said_before_anything_is_tried(site, monkeypatch) -> None:
    assert site.get("/api/studio/options").json()["can_write"] is True
    device._known.clear()
    monkeypatch.setattr(device, "_key_works", lambda *_: False)
    offered = site.get("/api/studio/options").json()
    assert (offered["can_write"], offered["can_speak"]) == (False, False)
    for path, body in (("/api/studio/device/write", {"prompt": "bread"}), ("/api/learn/generate/stream", {"kind": "quiz", "prompt": "bread"})):
        refused = site.post(path, json=body)
        assert refused.status_code == 402 and refused.json()["detail"]["code"] == "NO_SHARED_KEY", path
    assert FakeModel.asked == []
    # Someone with a key of their own does not depend on ours.
    assert site.put("/api/me/keys", json={"provider": "openrouter", "api_key": "sk-or-v1-own-key-1234567890"}).status_code == 200
    offered = site.get("/api/studio/options").json()
    assert (offered["can_write"], offered["can_speak"]) == (True, True)


def test_the_public_site_uses_no_database_even_if_one_is_configured(monkeypatch) -> None:
    from backend import local_db

    for name, value in {"SUPABASE_URL": "https://alive.example", "SUPABASE_SERVICE_ROLE_KEY": "x", "MONGODB_URI": "mongodb://alive.example"}.items():
        monkeypatch.setenv(name, value)
    monkeypatch.delenv("USE_SUPABASE", raising=False)
    monkeypatch.setattr(local_db, "_exists", lambda _url: True)
    assert local_db.supabase_available() and local_db.mongo_configured()
    monkeypatch.setenv("STUDIO_ON_DEVICE", "1")
    assert not local_db.supabase_available() and not local_db.mongo_configured()
