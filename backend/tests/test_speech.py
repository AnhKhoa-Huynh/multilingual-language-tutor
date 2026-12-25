import pytest
from tutor.config import Settings
from tutor.speech import SpeechError, Transcriber


@pytest.mark.parametrize("pcm", [b"", b"\0" * 3199, b"\0" * 3201, b"\0" * 1440002])
def test_invalid_audio_rejected_before_model_load(pcm, tmp_path):
    recogniser = Transcriber(Settings(data_dir=tmp_path))
    with pytest.raises(SpeechError, match="between 0.1 and 45"):
        recogniser.transcribe(pcm, "en")
    assert recogniser._model is None


def test_concurrent_transcription_rejected(tmp_path):
    recogniser = Transcriber(Settings(data_dir=tmp_path))
    recogniser._lock.acquire()
    try:
        with pytest.raises(SpeechError, match="busy"):
            recogniser.transcribe(b"\0" * 3200, "en")
    finally:
        recogniser._lock.release()
