#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"

if [[ ! -x .venv/bin/python || ! -f frontend/dist/index.html ]]; then
  echo "Complete the setup steps in README.md first."
  exit 1
fi

if curl --fail --silent http://127.0.0.1:8010/api/status >/dev/null; then
  open http://localhost:8010
  echo "Language practice is already running at http://localhost:8010"
  exit 0
fi

mkdir -p .runtime
ollama_pid=""
app_pid=""
cleanup() {
  [[ -z "$app_pid" ]] || kill "$app_pid" 2>/dev/null || true
  [[ -z "$ollama_pid" ]] || kill "$ollama_pid" 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 130' INT TERM

if ! curl --fail --silent http://127.0.0.1:11434/api/tags >/dev/null; then
  ollama_bin="$(command -v ollama || true)"
  if [[ -z "$ollama_bin" && -x .runtime/Ollama.app/Contents/Resources/ollama ]]; then
    ollama_bin="$PWD/.runtime/Ollama.app/Contents/Resources/ollama"
  fi
  if [[ -z "$ollama_bin" ]]; then
    echo "Install Ollama from https://ollama.com, then follow README.md."
    exit 1
  fi
  if [[ -d .models/ollama ]]; then
    export OLLAMA_MODELS="$PWD/.models/ollama"
  fi
  OLLAMA_HOST=127.0.0.1:11434 OLLAMA_NO_CLOUD=1 "$ollama_bin" serve >.runtime/ollama.log 2>&1 &
  ollama_pid=$!
fi

.venv/bin/uvicorn tutor.app:create_app --factory --host 127.0.0.1 --port 8010 &
app_pid=$!
for attempt in {1..30}; do
  if curl --fail --silent http://127.0.0.1:8010/health >/dev/null; then
    open http://localhost:8010
    echo "Keep this window open while practising. Press Control-C to stop."
    wait "$app_pid"
    exit 0
  fi
  kill -0 "$app_pid" 2>/dev/null || exit 1
  sleep 1
done
echo "The app did not start. Check the output above."
exit 1
