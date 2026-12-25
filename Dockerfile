FROM node:22-bookworm-slim AS frontend
WORKDIR /build
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM python:3.13-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY pyproject.toml ./
COPY backend/ backend/
RUN pip install --no-cache-dir . \
    && useradd --uid 10001 --create-home tutor \
    && mkdir -p /app/.data /app/.models/whisper \
    && chown -R tutor:tutor /app
COPY --from=frontend /build/dist frontend/dist
COPY scripts/download_models.py scripts/download_models.py
USER tutor
EXPOSE 8010
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8010/health')"
CMD ["uvicorn", "tutor.app:create_app", "--factory", "--host", "0.0.0.0", "--port", "8010", "--workers", "1"]
