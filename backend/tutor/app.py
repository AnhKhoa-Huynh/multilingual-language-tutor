import asyncio
import contextlib
import secrets
import time
from pathlib import Path
from urllib.parse import urlparse

from fastapi import FastAPI, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

from tutor.bridge import Bridge
from tutor.config import LANGUAGES, Settings
from tutor.model import ModelError, TutorModel
from tutor.schemas import Login, Review, SaveVocabulary, SessionInput, TurnInput
from tutor.speech import SpeechError, Transcriber
from tutor.store import Store


class BodyLimit:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["method"] not in ("POST", "PUT", "PATCH"):
            return await self.app(scope, receive, send)
        body = bytearray()
        while True:
            event = await receive()
            if event["type"] == "http.disconnect":
                return
            body.extend(event.get("body", b""))
            if len(body) > 16384:
                return await JSONResponse({"detail": "Request too large"}, 413)(
                    scope, receive, send
                )
            if not event.get("more_body"):
                break
        used = False

        async def replay():
            nonlocal used
            if not used:
                used = True
                return {"type": "http.request", "body": bytes(body), "more_body": False}
            return await receive()

        await self.app(scope, replay, send)


def create_app(settings=None, model=None, transcriber=None):
    settings = settings or Settings()
    store = Store(settings)
    bridge = Bridge(settings.worker_token) if settings.inference_mode == "worker" else None
    model = model or bridge or TutorModel(settings)
    transcriber = transcriber or Transcriber(settings)
    app = FastAPI(title="Language practice", docs_url=None, redoc_url=None)
    app.state.store = store
    app.add_middleware(BodyLimit)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=settings.allowed_hosts)
    lock = asyncio.Lock()
    tokens = {}
    attempts = []
    active_audio = False

    def authenticated(cookies):
        if not settings.owner_password and settings.environment != "production":
            return True
        now = time.time()
        for key in list(tokens):
            if tokens[key] < now:
                del tokens[key]
        return tokens.get(cookies.get("practice_session", ""), 0) > now

    def valid_origin(origin, host):
        if not origin:
            return False
        if settings.public_origin:
            return origin.rstrip("/") == settings.public_origin.rstrip("/")
        parsed = urlparse(origin)
        return parsed.scheme in ("http", "https") and parsed.netloc == host

    @app.middleware("http")
    async def guard(request: Request, call_next):
        origin = request.headers.get("origin")
        if origin and not valid_origin(origin, request.headers.get("host")):
            return JSONResponse({"detail": "Cross-origin request refused"}, 403)
        if request.url.path.startswith("/api/") and request.url.path not in (
            "/api/login",
            "/api/status",
        ):
            if not authenticated(request.cookies):
                return JSONResponse({"detail": "Sign in to continue"}, 401)
        response = await call_next(request)
        response.headers.update(
            {
                "Cache-Control": "no-store",
                "X-Content-Type-Options": "nosniff",
                "Referrer-Policy": "no-referrer",
                "Permissions-Policy": "microphone=(self)",
                "Content-Security-Policy": "default-src 'self'; script-src 'self'; "
                "style-src 'self'; "
                "img-src 'self' data:; connect-src 'self'; media-src 'self' blob:; "
                "worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
            }
        )
        if settings.environment == "production":
            response.headers["Strict-Transport-Security"] = "max-age=31536000"
        return response

    if bridge:

        @app.websocket("/worker")
        async def worker_connection(ws: WebSocket):
            await bridge.connect(ws)

    async def transcribe(pcm, language):
        if bridge:
            return await bridge.transcribe(pcm, language)
        return await asyncio.to_thread(transcriber.transcribe, pcm, language)

    @app.get("/health")
    def health():
        return {"status": "ok"}

    @app.get("/api/status")
    async def status(request: Request):
        signed_in = authenticated(request.cookies)
        return {
            "authenticated": signed_in,
            "requires_login": bool(settings.owner_password),
            "model_ready": await model.ready() if signed_in else False,
            "model": settings.model,
            "inference_mode": settings.inference_mode,
            "worker_connected": bridge.available() if bridge and signed_in else False,
            "languages": LANGUAGES,
            "retention_days": settings.retention_days,
        }

    @app.post("/api/login")
    def login(body: Login, response: Response):
        now = time.time()
        attempts[:] = [a for a in attempts if a > now - 300]
        if len(attempts) >= 10:
            raise HTTPException(429, "Too many attempts. Wait five minutes.")
        attempts.append(now)
        if not settings.owner_password or not secrets.compare_digest(
            body.password.encode(), settings.owner_password.encode()
        ):
            raise HTTPException(401, "Incorrect password")
        token = secrets.token_urlsafe(32)
        tokens[token] = now + 43200
        response.set_cookie(
            "practice_session",
            token,
            httponly=True,
            secure=settings.environment == "production",
            samesite="strict",
            max_age=43200,
        )
        return {"ok": True}

    @app.post("/api/logout")
    def logout(request: Request, response: Response):
        tokens.pop(request.cookies.get("practice_session", ""), None)
        response.delete_cookie("practice_session")
        return {"ok": True}

    @app.get("/api/sessions")
    def list_sessions():
        return store.list_sessions()

    @app.post("/api/sessions", status_code=201)
    def new_session(body: SessionInput):
        try:
            return store.create_session(body.model_dump())
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from None

    @app.get("/api/sessions/{sid}")
    def get_session(sid: str):
        data = store.session(sid)
        if not data:
            raise HTTPException(404, "Session not found or expired")
        return data

    @app.delete("/api/sessions/{sid}", status_code=204)
    async def remove_session(sid: str):
        if lock.locked():
            raise HTTPException(409, "Wait for the current reply before deleting a session")
        async with lock:
            if not store.delete_session(sid):
                raise HTTPException(404, "Session not found")

    @app.post("/api/sessions/{sid}/turns")
    async def turn(sid: str, body: TurnInput):
        if lock.locked():
            raise HTTPException(429, "A reply is already being generated")
        async with lock:
            session = store.session(sid)
            if not session:
                raise HTTPException(404, "Session not found")
            existing = next(
                (t for t in session["turns"] if t["request_id"] == body.request_id), None
            )
            if existing:
                return existing
            if len(session["turns"]) >= 500:
                raise HTTPException(409, "This session has 500 turns. Start a new session.")
            if not store.reserve():
                raise HTTPException(429, "Hourly limit reached. Try again later.")
            started = time.perf_counter()
            try:
                async with asyncio.timeout(150):
                    vocab = store.list_cards(session["config"]["language"])[:8]
                    answer, metrics = await model.reply(
                        session,
                        body.text,
                        [{"term": w["term"], "meaning": w["meaning"]} for w in vocab],
                    )
            except ModelError as exc:
                raise HTTPException(503, str(exc)) from None
            except TimeoutError:
                raise HTTPException(
                    504, "The model took too long. Try a shorter message."
                ) from None
            metrics["total_ms"] = round((time.perf_counter() - started) * 1000)
            return store.save_turn(sid, body.request_id, body.text, answer.model_dump(), metrics)

    @app.get("/api/vocabulary")
    def vocabulary(language: str | None = None):
        return store.list_cards(language)

    @app.post("/api/vocabulary", status_code=201)
    def save_vocabulary(body: SaveVocabulary):
        try:
            return {"id": store.save_card(body.model_dump())}
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from None

    @app.post("/api/vocabulary/{cid}/review")
    def review(cid: str, body: Review):
        try:
            store.review(cid, body.rating, body.expected_reviews)
        except KeyError:
            raise HTTPException(404, "Word not found") from None
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from None
        return {"ok": True}

    @app.delete("/api/vocabulary/{cid}", status_code=204)
    def remove_card(cid: str):
        if not store.delete_card(cid):
            raise HTTPException(404, "Word not found")

    @app.websocket("/api/speech/{sid}")
    async def speech(ws: WebSocket, sid: str):
        nonlocal active_audio
        if not authenticated(ws.cookies) or not valid_origin(
            ws.headers.get("origin"), ws.headers.get("host")
        ):
            await ws.close(code=1008)
            return
        session = store.session(sid)
        if not session or active_audio:
            await ws.close(code=1013)
            return
        active_audio = True
        pcm = bytearray()
        next_partial = 16000 * 2 * 2
        try:
            await ws.accept()
            if not store.reserve():
                await ws.send_json({"type": "error", "message": "Hourly limit reached"})
                return
            async with asyncio.timeout(60):
                while True:
                    message = await ws.receive()
                    if message["type"] == "websocket.disconnect":
                        return
                    if message.get("bytes") is not None:
                        pcm.extend(message["bytes"])
                        if len(pcm) > 16000 * 2 * 45:
                            raise SpeechError("Maximum recording length is 45 seconds")
                        if len(pcm) >= next_partial:
                            next_partial = len(pcm) + 16000 * 2 * 2
                            with contextlib.suppress(SpeechError):
                                partial = await transcribe(bytes(pcm), "auto")
                                await ws.send_json({"type": "partial", "text": partial["text"]})
                    elif message.get("text") == "stop":
                        break
                    else:
                        raise SpeechError("Unexpected audio message")
            await ws.send_json({"type": "status", "message": "Transcribing"})
            result = await transcribe(bytes(pcm), "auto")
            await ws.send_json({"type": "transcript", **result})
        except (SpeechError, TimeoutError) as exc:
            with contextlib.suppress(Exception):
                await ws.send_json({"type": "error", "message": str(exc) or "Recording timed out"})
        except WebSocketDisconnect:
            pass
        finally:
            pcm.clear()
            active_audio = False
            with contextlib.suppress(Exception):
                await ws.close()

    dist = Path(__file__).resolve().parents[2] / "frontend" / "dist"
    if not dist.exists():
        dist = Path("frontend/dist")
    if dist.exists():
        app.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")

        @app.get("/pcm-worklet.js")
        def worklet():
            return FileResponse(dist / "pcm-worklet.js", media_type="application/javascript")

        @app.get("/")
        def index():
            return FileResponse(dist / "index.html")

    return app
