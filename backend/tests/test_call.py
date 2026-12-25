from fastapi.testclient import TestClient
from tutor.app import create_app
from tutor.config import Settings
from tutor.schemas import TutorReply


class SwitchingModel:
    async def ready(self):
        return True

    async def reply(self, session, text, vocabulary):
        return TutorReply(
            reply="¿Qué te gusta hacer?",
            translation="What do you like doing?",
            language="es",
            speech_rate=0.7,
        ), {"model_ms": 1}


def test_spoken_language_and_speed_changes_persist(tmp_path):
    app = create_app(Settings(data_dir=tmp_path), SwitchingModel())
    with TestClient(app) as client:
        sid = client.post("/api/sessions", json={}).json()["id"]
        response = client.post(
            f"/api/sessions/{sid}/turns",
            json={
                "text": "Switch to Spanish and speak slowly.",
                "request_id": "switch-test-0001",
            },
        )
        assert response.status_code == 200
        saved = client.get("/api/sessions/" + sid).json()
        assert saved["config"]["language"] == "es"
        assert saved["config"]["speech_rate"] == 0.7
    app.state.store.engine.dispose()
