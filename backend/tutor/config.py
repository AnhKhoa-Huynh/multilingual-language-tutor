from pathlib import Path
from typing import Literal
from urllib.parse import urlparse

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

LANGUAGES = {
    "en": "English",
    "fr": "French",
    "vi": "Vietnamese",
    "es": "Spanish",
    "de": "German",
    "it": "Italian",
    "pt": "Portuguese",
    "ja": "Japanese",
    "ko": "Korean",
    "zh": "Mandarin Chinese",
}


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_prefix="TUTOR_", extra="ignore")
    environment: Literal["local", "production", "test"] = "local"
    data_dir: Path = Path(".data")
    database_url: str = Field("", repr=False)
    ollama_url: str = "http://127.0.0.1:11434"
    model: str = "qwen3:8b"
    inference_mode: Literal["local", "worker"] = "local"
    worker_token: str = Field("", repr=False)
    worker_url: str = ""
    whisper_model: str = "small"
    whisper_device: str = "cpu"
    whisper_compute_type: str = "int8"
    model_dir: Path = Path(".models/whisper")
    model_downloads: bool = False
    owner_password: str = Field("", repr=False)
    public_origin: str = ""
    allowed_hosts: list[str] = ["localhost", "127.0.0.1", "testserver"]
    turns_per_hour: int = Field(1000, ge=1, le=1000)
    retention_days: int = Field(30, ge=1, le=365)

    @model_validator(mode="after")
    def production(self):
        if self.inference_mode == "worker" and len(self.worker_token) < 32:
            raise ValueError("Worker mode needs a token of at least 32 characters")
        if self.environment == "production":
            origin = urlparse(self.public_origin)
            if origin.scheme != "https" or not origin.hostname or origin.path not in ("", "/"):
                raise ValueError("Production needs an HTTPS TUTOR_PUBLIC_ORIGIN")
            if origin.hostname not in self.allowed_hosts or "*" in self.allowed_hosts:
                raise ValueError("Allow the exact public hostname")
            if len(self.owner_password) < 12:
                raise ValueError("Use an owner password of at least 12 characters")
            if not self.database_url.startswith("postgresql+psycopg://"):
                raise ValueError("Production needs a persistent PostgreSQL database")
        return self
