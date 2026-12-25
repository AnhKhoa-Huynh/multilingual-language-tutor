import time
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import update
from tutor.app import create_app
from tutor.config import Settings
from tutor.schemas import TutorReply
from tutor.store import Store, schedule, sessions


class Model:
    calls = 0

    async def ready(self):
        return True

    async def reply(self, session, text, vocabulary):
        self.calls += 1
        return TutorReply(reply="Bonjour !"), {"model_ms": 1}


class Speech:
    def transcribe(self, pcm, language):
        return {"text": "Bonjour", "stt_ms": 1}


@pytest.fixture
def client(tmp_path):
    app = create_app(Settings(data_dir=tmp_path, environment="test"), Model(), Speech())
    with TestClient(app) as c:
        yield c
    app.state.store.engine.dispose()


def new_session(client):
    response = client.post("/api/sessions", json={"language": "fr"})
    assert response.status_code == 201
    return response.json()["id"]


def test_turn_is_idempotent_and_survives_reload(client):
    sid = new_session(client)
    body = {"text": "Bonjour", "request_id": "request-0001"}
    first = client.post(f"/api/sessions/{sid}/turns", json=body)
    assert first.status_code == 200
    assert client.post(f"/api/sessions/{sid}/turns", json=body).json() == first.json()
    assert len(client.get(f"/api/sessions/{sid}").json()["turns"]) == 1
    assert client.delete(f"/api/sessions/{sid}").status_code == 204
    assert client.get(f"/api/sessions/{sid}").status_code == 404


def test_review_rejects_stale_update_and_duplicate_word(client):
    word = {"language": "fr", "term": "bonjour", "meaning": "hello", "example": "Bonjour !"}
    cid = client.post("/api/vocabulary", json=word).json()["id"]
    assert client.post("/api/vocabulary", json=word).json()["id"] == cid
    review = {"rating": "good", "expected_reviews": 0}
    assert client.post(f"/api/vocabulary/{cid}/review", json=review).status_code == 200
    assert client.post(f"/api/vocabulary/{cid}/review", json=review).status_code == 409
    card = client.get("/api/vocabulary").json()[0]
    assert card["reviews"] == 1
    assert card["due"] > time.time() + 86000


def test_validation_and_origin_boundaries(client):
    assert client.post("/api/sessions", json={"language": "xx"}).status_code == 422
    assert client.post("/api/sessions", content=b"x" * 17000).status_code == 413
    assert (
        client.get("/api/sessions", headers={"origin": "https://attacker.example"}).status_code
        == 403
    )
    assert client.get("/health", headers={"host": "attacker.example"}).status_code == 400
    sid = new_session(client)
    assert (
        client.post(
            f"/api/sessions/{sid}/turns", json={"text": " ", "request_id": "request-0002"}
        ).status_code
        == 422
    )


def test_authentication(tmp_path):
    with TestClient(
        create_app(
            Settings(data_dir=tmp_path, owner_password="test-only-password"), Model(), Speech()
        )
    ) as c:
        assert c.get("/api/sessions").status_code == 401
        assert c.post("/api/login", json={"password": "wrong"}).status_code == 401
        response = c.post("/api/login", json={"password": "test-only-password"})
        assert response.status_code == 200
        assert "HttpOnly" in response.headers["set-cookie"]
        assert "SameSite=strict" in response.headers["set-cookie"]
        assert c.get("/api/sessions").status_code == 200
        c.post("/api/logout")
        assert c.get("/api/sessions").status_code == 401


def test_speech_socket_and_partial(client):
    sid = new_session(client)
    with client.websocket_connect(
        f"/api/speech/{sid}", headers={"origin": "http://testserver"}
    ) as ws:
        ws.send_bytes(b"\0\0" * 16000 * 8)
        assert ws.receive_json()["type"] == "partial"
        ws.send_text("stop")
        assert ws.receive_json()["type"] == "status"
        assert ws.receive_json()["text"] == "Bonjour"


def test_budget_atomic_under_concurrency(tmp_path):
    store = Store(Settings(data_dir=tmp_path, turns_per_hour=3))
    with ThreadPoolExecutor(max_workers=8) as pool:
        assert sum(pool.map(lambda _: store.reserve(), range(12))) == 3
    store.engine.dispose()


def test_retention_keeps_explicit_vocabulary(tmp_path):
    store = Store(Settings(data_dir=tmp_path, retention_days=1))
    sid = store.create_session({"language": "fr"})["id"]
    store.save_card(
        {"language": "fr", "term": "bonjour", "meaning": "hello", "example": "Bonjour !"}
    )
    with store.transaction() as con:
        con.execute(update(sessions).values(updated=time.time() - 172800))
    store.prune()
    assert store.session(sid) is None
    assert len(store.list_cards()) == 1
    store.engine.dispose()


def test_schedule():
    assert schedule(10, 1.3, 5, "again") == (10 / 1440, 1.3)
    assert schedule(10, 2.5, 5, "easy")[0] > schedule(10, 2.5, 5, "good")[0]


def test_production_requires_protection():
    with pytest.raises(ValueError):
        Settings(environment="production")
