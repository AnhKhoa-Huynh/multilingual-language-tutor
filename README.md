# Multilingual language tutor

A personal language practice app with spoken conversations, editable transcripts, corrections and vocabulary review. The conversation and transcription models run locally, without a metered API.

## Run locally

Requires Python 3.11+, Node.js 22+ and [Ollama](https://ollama.com). Allow roughly 6 GB for model downloads and additional memory for inference; the current setup is being tested on a Mac with 24 GB RAM.

```sh
python3 -m venv .venv
source .venv/bin/activate
pip install -e '.[dev]'
ollama pull qwen3:8b
python scripts/download_models.py
cd frontend
npm ci
npm run build
cd ..
uvicorn tutor.app:create_app --factory --host 127.0.0.1 --port 8010
```

Keep Ollama running, then open http://localhost:8010. Choose a language, level and topic. Speak or type, check the transcript, then send it. Replies include optional translations and suggested corrections. Save words you want to practise and review them later.

Speech playback uses voices installed on your device. The voice selector labels on-device and online voices. Install a matching system voice if your chosen language has no playback voice. Browser microphone access requires localhost or HTTPS.

## How it works

- React and TypeScript handle recording, transcripts, playback and review.
- An AudioWorklet sends 16 kHz PCM audio over a WebSocket. Faster-whisper transcribes it with Silero voice activity detection; recordings are discarded after transcription.
- Qwen3 through Ollama generates a structured reply using the last six turns and up to eight words you explicitly saved. Responses are validated before storage.
- SQLAlchemy stores sessions and review schedules. Local use defaults to SQLite. PostgreSQL is supported for server deployments.
- Vocabulary uses an SM-2-inspired review schedule. Inactive conversations expire after 30 days; saved vocabulary remains until removed.

The app is for personal practice. Corrections can be wrong, and text transcripts cannot establish pronunciation quality. It does not claim to measure fluency or replace a teacher.

## Checks

```sh
pytest -q
ruff check backend scripts
cd frontend
npm run build
```

Tests cover request validation, authentication, origin restrictions, idempotent turns, audio messages, review conflicts, retention and concurrent request limits. Test doubles are confined to tests; the application uses real models.

See [deployment notes](docs/deployment.md) for the container setup and server requirements.

## Deployment status

Local setup is implemented and under end-to-end verification. Public hosting is not deployed yet. Running these models on a server requires suitable compute; free static hosting cannot provide the inference backend. Do not expose the local, unauthenticated configuration to the internet.

Production configuration requires HTTPS, an exact allowed hostname, a long owner password and persistent PostgreSQL. It is a single-owner application and must run with one application worker; authentication and inference coordination are process-local.

On macOS, after completing setup, double-click `Start Language Practice.command`. Keep its terminal window open while practising. It starts local services when needed and stops only the processes it started when you press Control-C.

To check the real speech route with your own short audio file:

```sh
python scripts/check_speech.py path/to/speech.wav --language en
```

This uses a temporary database and the downloaded Whisper model. It does not save the recording to the app's database.
