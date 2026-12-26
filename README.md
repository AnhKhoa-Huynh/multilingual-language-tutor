# Multilingual language tutor

A personal language practice app with voice calls, live transcripts, translations and vocabulary review. Speech recognition and conversation models run on my Mac, without a metered model API.

[Open the app](https://brooklyn-language-practice.onrender.com) · [Deployment notes](docs/deployment.md)

The hosted app is password-protected for personal use. Your own installation needs its own credentials. My Mac must be awake for the hosted app to transcribe speech and generate replies.

## Using it

[Phone and laptop instructions](docs/using-the-app.md)

Start a call and say what you want to practise. You can ask to switch language or speak more slowly. After you pause, the tutor replies aloud and starts listening again. Text appears as speech is transcribed, and the sentence being read is highlighted. Translation and notes sit below each reply; save useful words for later review.

This is turn-based voice conversation, with a processing pause between turns. Use **Speak now** to interrupt playback. Transcripts update in chunks and may change; they are not instantaneous word-by-word captions. A keyboard is available when speaking is inconvenient.

Playback uses your device's voices, preferring installed voices. Install a matching system voice if a language has no playback voice. Some browsers offer online voices, which may send reply text to their speech provider. Microphone access requires localhost or HTTPS.

## Run locally

Requires Python 3.11+, Node.js 22+ and [Ollama](https://ollama.com). Allow roughly 6 GB for models plus memory for inference. Development uses an Apple M4 Pro with 24 GB RAM.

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
python scripts/serve_local.py
```

Open http://localhost:8010. On macOS, you can also use `Start Language Practice.command` after setup. To run the app at sign-in:

```sh
python scripts/install_service.py
# Remove the background service, keeping your data:
python scripts/install_service.py --remove
```

## How it works

- React and TypeScript handle the call, transcripts, playback and review.
- An AudioWorklet sends 16 kHz PCM over WebSockets. Faster-whisper with Silero VAD transcribes speech; audio is discarded after processing.
- Qwen3 through Ollama returns a validated structured reply, using the last six turns and up to eight saved words. A separate model pass reviews suggested corrections. Vocabulary examples quote the reply itself.
- SQLite stores local sessions. The hosted app uses PostgreSQL on Neon, with an authenticated outbound WebSocket to the Mac for inference. No inbound port is opened on the Mac.
- Saved words use an SM-2-inspired review schedule. Inactive conversations expire after 30 days. Saved vocabulary is retained separately.

This is a single-owner app, not a shared public tutoring service. Local and hosted histories are separate. Corrections can be wrong, and transcripts cannot establish pronunciation quality. Performance varies by language, microphone and device.

## Checks

```sh
pytest -q
ruff check backend scripts
cd frontend
npm test
npm run build
```

GitHub Actions checks the backend against PostgreSQL, the frontend, and container build/startup. Tests cover authentication, request limits, worker connections, language changes, idempotent turns, audio cleanup, retention and review conflicts. Test doubles are used only in tests.

The deployed route has also been checked with synthetic French speech and real local models: partial/final transcription, a French reply, slower playback settings, stored conversation and vocabulary review. This is a functional check, not a language-quality benchmark.

To check local recognition with a short audio file:

```sh
python scripts/check_speech.py path/to/speech.wav --language en
```
