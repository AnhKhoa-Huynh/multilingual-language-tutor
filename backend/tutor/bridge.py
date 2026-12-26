"""Authenticated, outbound model-worker connection for the hosted app."""

import asyncio
import base64
import secrets
import time
from uuid import uuid4

from fastapi import WebSocket, WebSocketDisconnect

from tutor.model import ModelError
from tutor.schemas import TutorReply
from tutor.speech import SpeechError


class Bridge:
    def __init__(self, token):
        self.token = token
        self.socket = None
        self.pending = {}
        self.last_seen = 0.0
        self.model_ready = False

    def available(self):
        return self.socket is not None and time.monotonic() - self.last_seen < 75

    async def connect(self, ws: WebSocket):
        expected = "Bearer " + self.token
        if not self.token or not secrets.compare_digest(
            ws.headers.get("authorization", "").encode(), expected.encode()
        ):
            await ws.close(code=1008)
            return
        if self.socket is not None:
            if self.available():
                await ws.close(code=1013)
                return
            await self.socket.close(code=1012)
            for future in self.pending.values():
                if not future.done():
                    future.set_exception(ModelError("The worker reconnected. Please retry."))
        await ws.accept()
        self.socket = ws
        self.model_ready = False
        self.last_seen = time.monotonic()
        try:
            while True:
                message = await ws.receive_json()
                if self.socket is not ws:
                    break
                self.last_seen = time.monotonic()
                if not isinstance(message, dict):
                    continue
                if message.get("type") == "heartbeat":
                    self.model_ready = bool(message.get("ready"))
                    continue
                future = self.pending.get(message.get("id"))
                if future and not future.done():
                    if message.get("error"):
                        future.set_exception(
                            ModelError("The model worker could not finish. Retry.")
                        )
                    else:
                        future.set_result(message.get("result"))
        except (WebSocketDisconnect, ValueError, RuntimeError):
            pass
        finally:
            if self.socket is ws:
                self.socket = None
                self.model_ready = False
                for future in self.pending.values():
                    if not future.done():
                        future.set_exception(
                            ModelError("Your Mac disconnected. Reconnect and retry.")
                        )

    async def request(self, method, payload, timeout=145):
        if not self.available():
            raise ModelError(
                "The model worker is offline. Open your Mac and start Language Practice."
            )
        if len(self.pending) >= 2:
            raise ModelError("The model worker is busy. Try again shortly.")
        request_id = str(uuid4())
        future = asyncio.get_running_loop().create_future()
        self.pending[request_id] = future
        try:
            await self.socket.send_json({"id": request_id, "method": method, "payload": payload})
            return await asyncio.wait_for(future, timeout)
        except TimeoutError:
            raise ModelError("The model worker took too long. Please retry.") from None
        except (RuntimeError, OSError):
            raise ModelError("The model worker disconnected. Please retry.") from None
        finally:
            self.pending.pop(request_id, None)

    async def ready(self):
        return self.available() and self.model_ready

    async def reply(self, session, text, vocabulary):
        limited_session = {**session, "turns": session["turns"][-6:]}
        result = await self.request(
            "reply",
            {
                "session": limited_session,
                "text": text,
                "vocabulary": vocabulary,
            },
        )
        try:
            return TutorReply.model_validate(result["answer"]), result["metrics"]
        except (TypeError, KeyError, ValueError):
            raise ModelError("The model worker returned an invalid response.") from None

    async def transcribe(self, pcm, language):
        try:
            return await self.request(
                "transcribe",
                {
                    "pcm": base64.b64encode(pcm).decode(),
                    "language": language,
                },
                timeout=45,
            )
        except ModelError as exc:
            raise SpeechError(str(exc)) from None
