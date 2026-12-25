"""Download the speech model explicitly; normal requests never download weights."""

from faster_whisper import WhisperModel
from tutor.config import Settings

settings = Settings()
WhisperModel(
    settings.whisper_model, device="cpu", compute_type="int8", download_root=str(settings.model_dir)
)
print(f"Speech model ready: {settings.whisper_model}")
print(f"For conversation, run: ollama pull {settings.model}")
