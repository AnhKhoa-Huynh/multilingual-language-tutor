# Deployment

The hosted app runs at https://brooklyn-language-practice.onrender.com on Render's free web-service plan. Neon stores conversations and vocabulary on its free PostgreSQL plan. A background process on the owner's Mac connects outward to Render over an authenticated WebSocket and runs Whisper and Ollama jobs.

There is no paid model API. This arrangement still depends on the Mac's compute, electricity and internet connection. When the Mac sleeps, history remains available but new speech and replies stop. Free hosting has usage limits and can cold-start; it is not an always-on service guarantee.

## Hosted configuration

Deploy the repository's Dockerfile as one Render web service, with one instance and one application process. Set `/health` as the health-check path. Configure these secrets and settings in the hosting dashboard:

```text
TUTOR_ENVIRONMENT=production
TUTOR_INFERENCE_MODE=worker
TUTOR_PUBLIC_ORIGIN=https://your-hostname
TUTOR_ALLOWED_HOSTS=["your-hostname","localhost","127.0.0.1"]
TUTOR_DATABASE_URL=postgresql+psycopg://USER:PASSWORD@HOST/DATABASE?sslmode=require
TUTOR_OWNER_PASSWORD=<random password, at least 24 characters>
TUTOR_WORKER_TOKEN=<separate random token, at least 32 characters>
```

Use a dedicated database and keep its connection string private. The application creates its tables on startup. Sessions and vocabulary survive application redeploys; authentication cookies are process-local, so redeploying requires signing in again. `/health` checks liveness; authenticated `/api/status` reports worker readiness.

## Mac worker

Complete the local README setup, then add these values to the ignored `.env` file on the Mac:

```text
TUTOR_WORKER_URL=wss://your-hostname/worker
TUTOR_WORKER_TOKEN=<the same worker token configured on Render>
```

Do not copy the server's production settings into the Mac's `.env`. The Mac keeps local inference mode and does not need the cloud database credential. Restrict the file to your user (`chmod 600 .env`). Restart the background service with `python scripts/install_service.py`, or run `python -m tutor.worker` directly while Ollama is available.

The worker reconnects with backoff after network interruptions. Its heartbeat reports model availability. The server accepts one worker and bounds pending jobs; only the authenticated owner can submit conversation requests. Audio passes through Render to the Mac over TLS and is not stored. Transcript text, replies and saved words are stored in Neon. No conversation content is intentionally written to worker logs.

## Operations

Keep credentials outside Git and rotate both worker tokens together if exposed. Back up the PostgreSQL database with `pg_dump` and verify restoration before relying on it for irreplaceable records. Review free-tier usage in each provider's dashboard. Keep Ollama private: the worker requires no public Ollama endpoint or router port forwarding.

`Dockerfile` and `compose.yaml` also support a local container setup. The container's Ollama address is `host.docker.internal:11434`; host-loopback access differs by Docker platform. Native setup is preferable for Mac GPU inference. Docker build/startup is checked in GitHub Actions.

## Verification

On 25 December 2026, a functional check through the public HTTPS endpoint passed authentication, synthetic French audio with partial and final transcripts, a real model reply, a language/speed change, duplicate-request handling and PostgreSQL-backed vocabulary review. Temporary verification records were removed afterwards. The user confirmed the local browser reaches Listening. Full continuous microphone-to-playback acceptance testing across desktop and phone remains outstanding.
