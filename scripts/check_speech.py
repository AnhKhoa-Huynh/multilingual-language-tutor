"""Exercise the real speech model through the app's WebSocket with an audio file."""

import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory

import av
from fastapi.testclient import TestClient
from tutor.app import create_app
from tutor.config import Settings


def pcm_audio(path):
    with av.open(str(path)) as container:
        resampler = av.AudioResampler(format="s16", layout="mono", rate=16000)
        chunks = []
        for frame in container.decode(audio=0):
            chunks.extend(resampler.resample(frame))
        chunks.extend(resampler.resample(None))
    return b"".join(frame.to_ndarray().astype("<i2").tobytes() for frame in chunks)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("audio", type=Path)
    parser.add_argument("--language", default="en")
    args = parser.parse_args()
    pcm = pcm_audio(args.audio)
    with TemporaryDirectory() as data:
        app = create_app(Settings(data_dir=Path(data), environment="test", owner_password=""))
        try:
            with TestClient(app) as client:
                response = client.post("/api/sessions", json={"language": args.language})
                response.raise_for_status()
                sid = response.json()["id"]
                with client.websocket_connect(
                    f"/api/speech/{sid}", headers={"origin": "http://testserver"}
                ) as ws:
                    for start in range(0, len(pcm), 640):
                        ws.send_bytes(pcm[start : start + 640])
                    ws.send_text("stop")
                    while True:
                        event = ws.receive_json()
                        print(json.dumps(event, ensure_ascii=False))
                        if event["type"] == "error":
                            raise RuntimeError(event["message"])
                        if event["type"] == "transcript":
                            break
        finally:
            app.state.store.engine.dispose()


if __name__ == "__main__":
    main()
