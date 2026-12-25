# Deployment

The working installation currently runs on the owner's Mac at localhost:8010. No public cloud deployment has been created.

## Container setup

Dockerfile and compose.yaml are provided for a local container deployment. Docker is not installed on the development machine, so this route has not yet been executed end to end.

The app serves its built frontend and API from the same process. PostgreSQL stores sessions and vocabulary. Ollama runs separately on the host, which lets a Mac use its GPU rather than running inference inside a CPU-only container.

```sh
docker compose build
docker compose run --rm app python scripts/download_models.py
docker compose up -d
```

Ollama must be reachable from Docker through `host.docker.internal:11434`. A server bound only to host loopback may not be reachable on your Docker platform. Keep the normal native setup if that route is unavailable; do not expose an unauthenticated Ollama server to the public internet. Download `qwen3:8b` into the Ollama installation the container will use.

The Compose database password is a local development value and its database port is not published. Application port 8010 is bound to loopback. Existing native and container instances cannot both use that port.

## Public hosting requirements

Use an HTTPS reverse proxy, persistent PostgreSQL and a private inference endpoint with enough memory for the model. Set these application variables:

- `TUTOR_ENVIRONMENT=production`
- `TUTOR_PUBLIC_ORIGIN=https://your-hostname`
- `TUTOR_ALLOWED_HOSTS=["your-hostname"]`
- `TUTOR_OWNER_PASSWORD` to a private password of at least 24 characters
- `TUTOR_DATABASE_URL` to the PostgreSQL connection string using the `postgresql+psycopg://` scheme
- `TUTOR_OLLAMA_URL` to the private Ollama endpoint

Use one application worker. Authentication sessions and inference coordination are process-local. A restart requires signing in again. This is a single-owner app, not a multi-user service.

Back up the database and test restoration before relying on it. Keep model files on persistent storage and download them before accepting requests. The liveness endpoint is `/health`; model readiness is shown by the authenticated `/api/status` endpoint. No hosting cost or perpetual free GPU availability is assumed.
