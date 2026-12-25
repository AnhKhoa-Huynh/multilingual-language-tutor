import threading
import time

import numpy as np

from tutor.config import Settings


class SpeechError(Exception):
    pass


class Transcriber:
    def __init__(self, settings: Settings):
        self.settings = settings
        self._model = None
        self._lock = threading.Lock()

    def transcribe(self, pcm: bytes, language: str):
        if len(pcm) < 3200 or len(pcm) > 16000 * 2 * 45 or len(pcm) % 2:
            raise SpeechError("Record between 0.1 and 45 seconds of audio")
        # The lock remains held if the HTTP/WebSocket task is cancelled during inference.
        if not self._lock.acquire(blocking=False):
            raise SpeechError("Speech recognition is busy. Try again in a moment.")
        try:
            from faster_whisper import WhisperModel

            start = time.perf_counter()
            if self._model is None:
                self._model = WhisperModel(
                    self.settings.whisper_model,
                    device=self.settings.whisper_device,
                    compute_type=self.settings.whisper_compute_type,
                    download_root=str(self.settings.model_dir),
                    local_files_only=not self.settings.model_downloads,
                    cpu_threads=4,
                )
            audio = np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768.0
            segments, info = self._model.transcribe(
                audio,
                language=None if language == "auto" else language,
                beam_size=3,
                vad_filter=True,
                vad_parameters={"min_silence_duration_ms": 500},
                word_timestamps=True,
                condition_on_previous_text=False,
            )
            rows = [
                {
                    "start": s.start,
                    "end": s.end,
                    "text": s.text.strip(),
                    "words": [
                        {"word": w.word, "start": w.start, "end": w.end} for w in (s.words or [])
                    ],
                }
                for s in segments
            ]
            return {
                "text": " ".join(s["text"] for s in rows),
                "segments": rows,
                "language": info.language,
                "duration": len(audio) / 16000,
                "stt_ms": round((time.perf_counter() - start) * 1000),
            }
        except SpeechError:
            raise
        except Exception:
            raise SpeechError("Speech model is unavailable. Run the model setup command.") from None
        finally:
            self._lock.release()
