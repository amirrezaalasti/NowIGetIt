"""Studio end to end: the real engine with a scripted model and a scripted voice."""

from __future__ import annotations

import copy
import dataclasses
import json
import math
import shutil
import struct
import time
import wave
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from backend.auth import AuthUser, get_current_user
from backend.studio import author, engine
from backend.studio import projects as p

pytestmark = pytest.mark.skipif(not engine.available(), reason="run npm run build:studio first")

ROOT = Path(__file__).resolve().parents[2]
BREAD = json.loads((ROOT / "src/studio/examples/everyday.json").read_text())
ADA = AuthUser(id="ada", email=None, name="Ada", image=None)
BOB = AuthUser(id="bob", email=None, name="Bob", image=None)


class FakeModel:
    """Answers from a script and remembers what it was asked."""

    script: list[Any] = []
    asked: list[dict[str, Any]] = []

    def __init__(self, _settings: Any = None) -> None:
        self.usage: list[dict[str, Any]] = []

    def chat_json(self, *, system: str, user: str, **kwargs: Any) -> dict[str, Any]:
        FakeModel.asked.append({"system": system, "user": user, **kwargs})
        self.usage.append({"kind": "llm", "model": "fake", "tokens_in": 3000, "tokens_out": 1500})
        answer = FakeModel.script.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return copy.deepcopy(answer)

    def drain_usage_log(self) -> list[dict[str, Any]]:
        out, self.usage = self.usage, []
        return out


@pytest.fixture
def spoken() -> list[str]:
    return []


@pytest.fixture
def client(tmp_path, monkeypatch, spoken):
    monkeypatch.setenv("ARTIFACTS_ROOT", str(tmp_path))
    monkeypatch.delenv("MONGODB_URI", raising=False)
    monkeypatch.delenv("MONGO_URI", raising=False)
    from backend import config, sqlite_db
    from backend.local_db import set_storage_mode
    from backend.studio import api, service

    sqlite_db.close()
    set_storage_mode("local")
    settings = dataclasses.replace(config.get_platform_settings(), openrouter_api_key="test", tts_api_key="test", tts_voice="Kore")
    monkeypatch.setattr(service, "get_settings", lambda: settings)
    monkeypatch.setattr(api, "get_settings", lambda: settings)
    monkeypatch.setattr(service, "OpenRouterClient", FakeModel)

    def speak(text: str, output_path: Path, **_: Any) -> tuple[str, bool]:
        spoken.append(text)
        rate = 8000
        with wave.open(str(output_path), "wb") as out:
            out.setnchannels(1)
            out.setsampwidth(2)
            out.setframerate(rate)
            out.writeframes(b"".join(struct.pack("<h", int(6000 * math.sin(i / 6))) for i in range(int(rate * 1.2))))
        return str(output_path), False

    monkeypatch.setattr(service, "synthesize_narration", speak)
    FakeModel.script, FakeModel.asked = [], []

    from api.index import app

    who = {"user": ADA}
    app.dependency_overrides[get_current_user] = lambda: who["user"]
    with TestClient(app) as c:
        c.who = who  # type: ignore[attr-defined]
        yield c
    app.dependency_overrides.clear()
    sqlite_db.close()


def settle(client: TestClient, pid: str, seconds: float = 40) -> dict[str, Any]:
    deadline = time.time() + seconds
    while time.time() < deadline:
        state = client.get(f"/api/studio/{pid}").json()
        if not state["work"]:
            return state
        time.sleep(0.1)
    raise AssertionError(f"still working: {state['work']}")


def small() -> dict[str, Any]:
    return {**BREAD, "scenes": BREAD["scenes"][:2]}


def imported(client: TestClient, video: dict[str, Any] | None = None) -> str:
    return client.post("/api/studio/import", json={"video": video or small()}).json()["id"]


def test_a_request_becomes_a_checked_draft(client) -> None:
    FakeModel.script = [BREAD]
    made = client.post("/api/studio", json={"prompt": "Why does bread rise?", "theme": "chalk", "seconds": 60}).json()
    state = settle(client, made["id"])
    assert state["error"] is None
    assert state["report"]["ok"]
    # The person's choices win over the model's.
    assert state["spec"]["theme"] == "chalk"
    assert state["usage"] == {"calls": 1, "tokens_in": 3000, "tokens_out": 1500, "spoken_characters": 0}
    assert [m["role"] for m in state["chat"]] == ["user", "assistant"]
    assert "1 statement needs your confirmation" in state["chat"][1]["text"]
    assert FakeModel.asked[0]["cache_system"] and "about 60 seconds" in FakeModel.asked[0]["user"]
    listed = client.get("/api/studio").json()["videos"]
    assert [(v["title"], v["status"], v["scenes"]) for v in listed] == [("Why bread rises", "draft", 4)]


def test_only_broken_scenes_go_back_to_the_model(client) -> None:
    bad = copy.deepcopy(BREAD)
    bad["scenes"][1]["blocks"][0]["objects"][0]["radius"] = "1.9 + wobble"
    bad["scenes"][1]["claims"] = [{"id": "c1", "kind": "math", "text": "two and two", "left": "2+2", "right": "5"}]
    FakeModel.script = [bad, {"scenes": [BREAD["scenes"][1]]}]
    state = settle(client, client.post("/api/studio", json={"prompt": "Why does bread rise?"}).json()["id"])
    assert state["report"]["ok"] and len(FakeModel.asked) == 2
    repair = FakeModel.asked[1]["user"]
    assert "wobble" in repair and "left is 4" in repair
    assert '"id":"eat"' in repair and '"id":"how"' not in repair


def test_a_draft_that_cannot_be_drawn_loses_only_the_bad_part(client) -> None:
    bad = copy.deepcopy(BREAD)
    bad["scenes"][3]["blocks"][0] = {"id": "air", "type": "hologram", "region": "left"}
    FakeModel.script = [bad, {"scenes": []}, {"scenes": []}]
    state = settle(client, client.post("/api/studio", json={"prompt": "bread"}).json()["id"])
    assert [b["id"] for b in state["spec"]["scenes"][3]["blocks"]] == ["path"]
    assert "end/air" in state["chat"][-1]["text"]


def test_a_failed_draft_can_be_tried_again(client) -> None:
    FakeModel.script = [ValueError("The model is overloaded."), BREAD]
    pid = client.post("/api/studio", json={"prompt": "bread"}).json()["id"]
    state = settle(client, pid)
    assert state["spec"] is None and "overloaded" in state["error"]
    assert client.post(f"/api/studio/{pid}/retry").status_code == 200
    state = settle(client, pid)
    assert state["error"] is None and state["report"]["ok"]


def test_edits_conflicts_and_undo(client) -> None:
    pid = imported(client)
    rev = client.get(f"/api/studio/{pid}").json()["rev"]
    ops = [{"op": "say", "scene": "hook", "beat": "b2", "say": "So who did it?"}]
    after = client.post(f"/api/studio/{pid}/edit", json={"ops": ops, "rev": rev}).json()
    assert after["spec"]["scenes"][0]["beats"][1]["say"] == "So who did it?"
    stale = client.post(f"/api/studio/{pid}/edit", json={"ops": ops, "rev": rev})
    assert stale.status_code == 409
    wrong = client.post(f"/api/studio/{pid}/edit", json={"ops": [{"op": "say", "scene": "x", "beat": "b1", "say": ""}]})
    assert wrong.status_code == 422 and "scenes are hook, eat" in wrong.json()["detail"]
    back = client.post(f"/api/studio/{pid}/undo").json()
    assert back["spec"]["scenes"][0]["beats"][1]["say"] == BREAD["scenes"][0]["beats"][1]["say"]
    assert client.post(f"/api/studio/{pid}/undo").status_code == 400


def test_only_a_person_confirms_facts(client) -> None:
    video = small()
    video = json.loads(json.dumps(video).replace('"kind": "general"', '"kind": "general", "confirmed": true'))
    pid = imported(client, video)
    status = lambda s: s["report"]["claims"][0]["status"]  # noqa: E731
    assert status(client.get(f"/api/studio/{pid}").json()) == "unconfirmed"
    claim = {**video["scenes"][1]["claims"][0], "confirmed": True}
    by_model = client.post(f"/api/studio/{pid}/edit", json={"by_model": True, "ops": [{"op": "put_claim", "scene": "eat", "claim": claim}]}).json()
    assert status(by_model) == "unconfirmed"
    by_person = client.post(f"/api/studio/{pid}/edit", json={"ops": [{"op": "confirm_claim", "scene": "eat", "claim": "c1", "confirmed": True}]}).json()
    assert status(by_person) == "verified"


def test_a_change_in_plain_words(client) -> None:
    pid = imported(client)
    FakeModel.script = [
        {"reply": "x", "ops": [{"op": "remove_block", "scene": "eat", "block": "nope"}]},
        {"reply": "I renamed the scene.", "ops": [{"op": "set_scene", "scene": "eat", "title": "Yeast at work"}]},
    ]
    client.post(f"/api/studio/{pid}/change", json={"instruction": "Better title please", "scene": "eat"})
    state = settle(client, pid)
    assert state["spec"]["scenes"][1]["title"] == "Yeast at work"
    assert state["chat"][-1]["text"] == "I renamed the scene."
    # The first answer was refused with a reason; other scenes were sent as an outline only.
    assert "there is act, say" in FakeModel.asked[1]["user"]
    assert '"id":"hook","title":"Why does bread puff up?","outline_only":true' in FakeModel.asked[0]["user"]
    FakeModel.script = [{"reply": "a", "ops": [{"op": "bogus"}]}, {"reply": "b", "ops": [{"op": "bogus"}]}]
    client.post(f"/api/studio/{pid}/change", json={"instruction": "Do something odd"})
    after = settle(client, pid)
    assert after["spec"] == state["spec"] and "nothing was altered" in after["error"]


def test_voice_records_each_line_once_and_render_reuses_scenes(client, spoken) -> None:
    pid = imported(client)
    client.post(f"/api/studio/{pid}/voice", json={"voice": "Puck"})
    state = settle(client, pid)
    assert (state["voice"]["name"], state["voice"]["recorded"], state["voice"]["needed"]) == ("Puck", 5, 5)
    assert len(spoken) == 5 and state["usage"]["spoken_characters"] == sum(map(len, spoken))
    first = state["voice"]["lines"]["hook/b1"]["url"]
    assert client.get(first).status_code in (200, 401)

    assert client.post(f"/api/studio/{pid}/render", json={"resolution": "480p"}).json()["work"]["kind"] == "render"
    state = settle(client, pid, 60)
    assert state["error"] is None
    assert state["render"]["state"] == "ready" and state["render"]["reused"] == 0
    assert state["render"]["seconds"] == pytest.approx(state["report"]["timeline"]["duration"])

    edited = client.post(f"/api/studio/{pid}/edit", json={"ops": [{"op": "say", "scene": "hook", "beat": "b2", "say": "Who did it, then?"}]}).json()
    assert edited["render"]["state"] == "stale" and edited["voice"]["recorded"] == 4
    client.post(f"/api/studio/{pid}/render", json={"resolution": "480p", "with_voice": True})
    state = settle(client, pid, 60)
    assert spoken[5:] == ["Who did it, then?"]
    assert state["render"]["state"] == "ready" and state["render"]["reused"] == 1


def test_errors_block_a_render_and_other_people_see_nothing(client) -> None:
    video = small()
    video = {**video, "scenes": [{**video["scenes"][1], "claims": [{"id": "c", "kind": "math", "text": "wrong", "left": "1", "right": "2"}]}]}
    pid = imported(client, video)
    refused = client.post(f"/api/studio/{pid}/render", json={})
    assert refused.status_code == 400 and "wrong" in refused.json()["detail"]
    client.who["user"] = BOB
    assert client.get(f"/api/studio/{pid}").status_code == 404
    assert client.get("/api/studio").json()["videos"] == []
    assert client.post(f"/api/studio/{pid}/edit", json={"ops": [{"op": "remove_scene", "scene": "eat"}]}).status_code == 404


def test_pictures_and_previews(client) -> None:
    pid = imported(client)
    bad = client.post(f"/api/studio/{pid}/pictures", files={"file": ("x.png", b"<svg onload=alert(1)>", "image/png")})
    assert bad.status_code == 400
    png = (ROOT / "src/app/apple-icon.png").read_bytes()
    state = client.post(f"/api/studio/{pid}/pictures", files={"file": ("../My Photo.png", png, "image/png")}).json()
    assert state["added"] == "my-photo" and (p.root(pid) / "pictures" / "my-photo.png").exists()
    block = {"id": "photo", "type": "image", "region": "right", "asset": "my-photo", "alt": "a photo", "at": "b3"}
    client.post(f"/api/studio/{pid}/edit", json={"ops": [{"op": "put_block", "scene": "eat", "block": block}, {"op": "remove_block", "scene": "eat", "block": "say"}]})
    seen = client.post(f"/api/studio/{pid}/preview", json={"scenes": ["eat"]}).json()
    assert [i["beat"] for i in seen["images"]] == ["b1", "b2", "b3"]


def test_long_sources_keep_the_passages_that_matter() -> None:
    filler = "\n\n".join(f"Paragraph {i} is about something else entirely, such as shipping routes." for i in range(900))
    text = f"Title page.\n\n{filler}\n\nSourdough starter holds wild yeast and bacteria that raise the dough.\n\n{filler}"
    short = author.condense(text, "how does sourdough yeast raise dough", 4000)
    assert len(short) < 4200 and "Sourdough starter holds wild yeast" in short and short.startswith("Title page.") and "[…]" in short


# A host without a disk ------------------------------------------------------


@pytest.fixture
def forgetful(client, tmp_path, tmp_path_factory, monkeypatch):
    """Like Vercel: the disk is wiped before every request, and nothing here can draw."""
    from backend.auth import get_current_user_from_header_or_query

    files = tmp_path_factory.mktemp("bucket")
    monkeypatch.setenv("STUDIO_REMOTE", "1")
    monkeypatch.setenv("STUDIO_FILES_DIR", str(files))
    monkeypatch.setattr(engine, "available", lambda: False)
    client.app.dependency_overrides[get_current_user_from_header_or_query] = lambda: client.who["user"]
    ask = client.request

    def wiped(*args: Any, **kwargs: Any) -> Any:
        for folder in tmp_path.glob("vid_*"):
            shutil.rmtree(folder)
        return ask(*args, **kwargs)

    monkeypatch.setattr(client, "request", wiped)
    monkeypatch.setattr(client, "get", lambda url, **kw: wiped("GET", url, **kw))
    monkeypatch.setattr(client, "post", lambda url, **kw: wiped("POST", url, **kw))
    return client


def test_nothing_is_lost_when_the_disk_is(forgetful, spoken) -> None:
    client = forgetful
    FakeModel.script = [BREAD, {"reply": "Renamed.", "ops": [{"op": "set_scene", "scene": "eat", "title": "Yeast at work"}]}]
    made = client.post("/api/studio", json={"prompt": "Why does bread rise?", "theme": "chalk"}).json()
    pid = made["id"]
    assert made["work"]["waiting"] and made["on_device"] and made["spec"] is None
    assert client.get(f"/api/studio/{pid}").json()["work"]["kind"] == "write"
    done = client.post(f"/api/studio/{pid}/work").json()
    assert done["work"] is None and done["error"] is None and done["spec"]["theme"] == "chalk"
    # A second tab that asks again pays nothing.
    client.post(f"/api/studio/{pid}/work")
    assert len(FakeModel.asked) == 1

    edited = client.post(f"/api/studio/{pid}/edit", json={"ops": [{"op": "say", "scene": "hook", "beat": "b1", "say": "Bread puffs up."}], "rev": done["rev"]}).json()
    assert edited["rev"] == done["rev"] + 1 and edited["can_undo"]
    assert client.post(f"/api/studio/{pid}/edit", json={"ops": [{"op": "remove_scene", "scene": "eat"}], "rev": done["rev"]}).status_code == 409
    back = client.post(f"/api/studio/{pid}/undo").json()
    assert back["spec"] == done["spec"]

    client.post(f"/api/studio/{pid}/change", json={"instruction": "Better title", "scene": "eat"})
    changed = client.post(f"/api/studio/{pid}/work").json()
    assert changed["spec"]["scenes"][1]["title"] == "Yeast at work"
    assert [m["role"] for m in changed["chat"]] == ["user", "assistant", "user", "assistant"]
    assert changed["usage"]["calls"] == 2

    client.post(f"/api/studio/{pid}/voice", json={"voice": "Puck"})
    voiced = client.post(f"/api/studio/{pid}/work").json()
    assert voiced["voice"]["recorded"] == voiced["voice"]["needed"] == len(spoken)
    url = voiced["voice"]["lines"]["hook/b1"]["url"]
    assert url.startswith(f"/api/studio/{pid}/files/voice/")
    assert client.get(url).content[:4] == b"RIFF"
    assert client.get(f"/api/studio/{pid}/files/meta.json").status_code == 404

    png = (ROOT / "src/app/apple-icon.png").read_bytes()
    added = client.post(f"/api/studio/{pid}/pictures", files={"file": ("cat.png", png, "image/png")}).json()
    assert client.get(added["pictures"]["cat"]).content == png

    assert [(v["id"], v["title"], v["theme"], v["scenes"]) for v in client.get("/api/studio").json()["videos"]] == [(pid, "Why bread rises", "chalk", 4)]
    assert "in your browser" in client.post(f"/api/studio/{pid}/render", json={}).json()["detail"]
    assert client.post(f"/api/studio/{pid}/preview", json={}).json() == {"images": [], "layout": [], "on_device": True}
    client.who["user"] = BOB
    assert client.get(f"/api/studio/{pid}").status_code == 404 and client.get(url).status_code == 404


def test_work_that_fails_dies_or_is_stopped_can_be_tried_again(forgetful, monkeypatch) -> None:
    client = forgetful
    FakeModel.script = [RuntimeError("The model is busy."), BREAD]
    pid = client.post("/api/studio", json={"prompt": "Bread"}).json()["id"]
    failed = client.post(f"/api/studio/{pid}/work").json()
    assert failed["work"] is None and failed["error"] == "The model is busy."

    # The function was cut off halfway: nobody is working, and the page can say so.
    assert client.post(f"/api/studio/{pid}/retry").json()["error"] is None
    assert p.claim_work(pid)
    assert client.get(f"/api/studio/{pid}").json()["work"]["kind"] == "write"
    later = time.time() + p.LOST_AFTER + 5
    with monkeypatch.context() as m:
        m.setattr(p.time, "time", lambda: later)
        lost = client.get(f"/api/studio/{pid}").json()
        assert lost["work"] is None and "took too long" in lost["error"]
        client.post(f"/api/studio/{pid}/retry")
    client.post(f"/api/studio/{pid}/stop")
    assert client.get(f"/api/studio/{pid}").json()["work"] is None
    client.post(f"/api/studio/{pid}/work")
    assert len(FakeModel.asked) == 1

    client.post(f"/api/studio/{pid}/retry")
    assert client.post(f"/api/studio/{pid}/work").json()["spec"]["title"] == BREAD["title"]


def test_a_database_that_is_away_never_loses_work(forgetful, monkeypatch) -> None:
    from backend.studio import remote

    pid = imported(forgetful)
    def away(*_: Any) -> Any:
        raise remote.Unavailable
    monkeypatch.setattr(remote, "pull", away)
    refused = forgetful.post(f"/api/studio/{pid}/edit", json={"ops": [{"op": "remove_scene", "scene": "eat"}]})
    assert refused.status_code == 503 and "Nothing was changed" in refused.json()["detail"]
    monkeypatch.undo()
