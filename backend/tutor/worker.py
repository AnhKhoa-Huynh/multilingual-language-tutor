"""Run inference on a personal machine without opening an inbound network port."""

import asyncio
import base64
import json
import logging
import random
from urllib.parse import urlparse

from websockets.asyncio.client import connect

from tutor.config import LANGUAGES, Settings
from tutor.model import TutorModel
from tutor.schemas import SessionInput, TurnInput
from tutor.speech import Transcriber

log = logging.getLogger("tutor.worker")


async def run(settings):
    parsed = urlparse(settings.worker_url)
    if parsed.scheme != "wss" and not (
        parsed.scheme == "ws" and parsed.hostname in ("127.0.0.1", "localhost")
    ):
        raise ValueError("The worker needs a secure wss:// URL (ws:// is only for localhost)")
    if len(settings.worker_token) < 32:
        raise ValueError("A worker token of at least 32 characters is required")
    model = TutorModel(settings)
    speech = Transcriber(settings)
    delay = 1
    while True:
        try:
            async with connect(
                settings.worker_url,
                additional_headers={"Authorization": "Bearer " + settings.worker_token},
                max_size=4 * 1024 * 1024,
                ping_interval=20,
                ping_timeout=30,
                open_timeout=90,
                close_timeout=5,
            ) as socket:
                log.info("Connected to the hosted app")
                delay = 1

                async def heartbeat():
                    while True:
                        await socket.send(
                            json.dumps({"type": "heartbeat", "ready": await model.ready()})
                        )
                        await asyncio.sleep(20)

                pulse = asyncio.create_task(heartbeat())
                try:
                    async for raw in socket:
                        job = json.loads(raw)
                        result = None
                        error = None
                        try:
                            data = job["payload"]
                            if job["method"] == "reply":
                                session = data["session"]
                                SessionInput.model_validate(session["config"])
                                TurnInput(text=data["text"], request_id=job["id"])
                                if len(session["turns"]) > 6 or len(data["vocabulary"]) > 8:
                                    raise ValueError("Context limit exceeded")
                                answer, metrics = await model.reply(
                                    session, data["text"], data["vocabulary"]
                                )
                                result = {"answer": answer.model_dump(), "metrics": metrics}
                            elif job["method"] == "transcribe":
                                if data["language"] not in {*LANGUAGES, "auto"}:
                                    raise ValueError("Unsupported language")
                                pcm = base64.b64decode(data["pcm"], validate=True)
                                result = await asyncio.to_thread(
                                    speech.transcribe, pcm, data["language"]
                                )
                            else:
                                raise ValueError("Unsupported task")
                        except Exception:
                            error = "Inference failed"
                            log.warning("A model task failed; no conversation content was logged")
                        await socket.send(
                            json.dumps({"id": job["id"], "result": result, "error": error})
                        )
                finally:
                    pulse.cancel()
                    await asyncio.gather(pulse, return_exceptions=True)
        except Exception as exc:
            log.warning("Connection interrupted (%s); reconnecting", type(exc).__name__)
            await asyncio.sleep(delay + random.random())
            delay = min(delay * 2, 60)


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    asyncio.run(run(Settings()))


if __name__ == "__main__":
    main()
