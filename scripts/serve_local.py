"""Run the local app and, when needed, its bundled Ollama server."""

import json
import os
import shutil
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def reachable(url):
    try:
        with urllib.request.urlopen(url, timeout=2) as response:
            return json.load(response)
    except (OSError, ValueError, urllib.error.URLError):
        return None


def main():
    os.chdir(ROOT)
    if reachable("http://127.0.0.1:8010/health"):
        raise SystemExit("Port 8010 is already in use. Stop the existing app first.")
    runtime = ROOT / ".runtime"
    runtime.mkdir(exist_ok=True)
    children = []
    stopping = False

    def stop(*_):
        nonlocal stopping
        stopping = True

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    from tutor.config import Settings

    settings = Settings()
    log_path = runtime / "models.log"
    if log_path.exists() and log_path.stat().st_size > 2_000_000:
        log_path.replace(runtime / "models.previous.log")
    with log_path.open("a") as log:
        try:
            if settings.ollama_url == "http://127.0.0.1:11434" and not reachable(
                settings.ollama_url + "/api/tags"
            ):
                bundled = runtime / "Ollama.app/Contents/Resources/ollama"
                executable = str(bundled) if bundled.is_file() else shutil.which("ollama")
                if not executable:
                    raise SystemExit("Ollama is missing. Follow the setup steps in README.md.")
                env = os.environ.copy()
                env.update(OLLAMA_HOST="127.0.0.1:11434", OLLAMA_NO_CLOUD="1")
                if (ROOT / ".models/ollama").exists():
                    env["OLLAMA_MODELS"] = str(ROOT / ".models/ollama")
                process = subprocess.Popen([executable, "serve"], env=env, stdout=log, stderr=log)
                children.append(process)
                for _ in range(30):
                    if stopping or process.poll() is not None:
                        raise SystemExit("Ollama did not start. Check .runtime/models.log.")
                    if reachable(settings.ollama_url + "/api/tags"):
                        break
                    time.sleep(1)
                else:
                    raise SystemExit("Ollama startup timed out. Check .runtime/models.log.")
            if settings.worker_url:
                children.append(
                    subprocess.Popen([sys.executable, "-m", "tutor.worker"], stdout=log, stderr=log)
                )
            app = subprocess.Popen(
                [
                    sys.executable,
                    "-m",
                    "uvicorn",
                    "tutor.app:create_app",
                    "--factory",
                    "--host",
                    "127.0.0.1",
                    "--port",
                    "8010",
                    "--workers",
                    "1",
                    "--no-access-log",
                ]
            )
            children.append(app)
            next_check = 0.0
            failed_checks = 0
            while not stopping:
                # An unexpected clean exit also needs a restart by launchd.
                if any(child.poll() is not None for child in children):
                    raise SystemExit("A background process stopped; restarting the service.")
                if time.monotonic() >= next_check:
                    next_check = time.monotonic() + 5
                    if settings.ollama_url == "http://127.0.0.1:11434":
                        healthy = reachable(settings.ollama_url + "/api/tags")
                        failed_checks = 0 if healthy else failed_checks + 1
                        if failed_checks >= 3:
                            raise SystemExit("Ollama stopped responding; restarting the service.")
                time.sleep(0.5)
        finally:
            for process in reversed(children):
                if process.poll() is None:
                    process.terminate()
                    try:
                        process.wait(timeout=10)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait()


if __name__ == "__main__":
    main()
