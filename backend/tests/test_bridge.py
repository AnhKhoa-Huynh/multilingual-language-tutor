import time

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
from tutor.app import create_app
from tutor.bridge import Bridge
from tutor.config import Settings
from tutor.model import ModelError


@pytest.mark.asyncio
async def test_offline_worker_fails_without_queueing():
    bridge = Bridge("test-token")
    with pytest.raises(ModelError, match="offline"):
        await bridge.request("reply", {})
    assert not bridge.pending


@pytest.mark.asyncio
async def test_request_correlation_and_cleanup():
    bridge = Bridge("test-token")

    class Socket:
        async def send_json(self, message):
            bridge.pending[message["id"]].set_result({"answer": "ok"})

    bridge.socket = Socket()
    bridge.last_seen = time.monotonic()
    assert await bridge.request("reply", {}) == {"answer": "ok"}
    assert not bridge.pending


@pytest.mark.asyncio
async def test_timeout_removes_pending_request():
    bridge = Bridge("test-token")

    class Socket:
        async def send_json(self, message):
            pass

    bridge.socket = Socket()
    bridge.last_seen = time.monotonic()
    with pytest.raises(ModelError, match="too long"):
        await bridge.request("reply", {}, timeout=0.01)
    assert not bridge.pending


def test_worker_socket_requires_credential(tmp_path):
    token = "test-only-worker-token-32-characters"
    settings = Settings(data_dir=tmp_path, inference_mode="worker", worker_token=token)
    with TestClient(create_app(settings)) as client:
        with pytest.raises(WebSocketDisconnect):
            with client.websocket_connect("/worker"):
                pass
        with client.websocket_connect(
            "/worker", headers={"Authorization": "Bearer " + token}
        ) as ws:
            ws.send_json({"type": "heartbeat", "ready": True})
            for _ in range(10):
                if client.get("/api/status").json()["model_ready"]:
                    break
            else:
                pytest.fail("Worker heartbeat did not update readiness")


@pytest.mark.asyncio
async def test_stale_worker_can_be_replaced_without_old_cleanup_clearing_new_socket():
    import asyncio

    bridge = Bridge("token")
    messages = asyncio.Queue()

    class Socket:
        headers = {"authorization": "Bearer token"}
        closed = False

        async def accept(self):
            pass

        async def close(self, code):
            self.closed = True

        async def receive_json(self):
            return await messages.get()

    old = Socket()
    bridge.socket = old
    bridge.last_seen = time.monotonic() - 80
    new = Socket()
    task = asyncio.create_task(bridge.connect(new))
    await asyncio.sleep(0)
    assert old.closed
    assert bridge.socket is new
    assert not bridge.model_ready
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    assert bridge.socket is None
