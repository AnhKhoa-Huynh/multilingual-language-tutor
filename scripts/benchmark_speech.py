"""Compare cached Whisper models using disposable synthetic speech, not private recordings."""

import importlib.metadata as metadata
import json
import platform
import subprocess
import tempfile
import unicodedata
from datetime import UTC, datetime
from pathlib import Path

import av
import numpy as np
from tutor.config import Settings
from tutor.speech import Transcriber

ROOT = Path(__file__).resolve().parents[1]
SAMPLES = [
    ("en", "Daniel", "I would like to practise speaking about my work tomorrow."),
    ("fr", "Thomas", "Je voudrais réserver une table pour demain soir."),
    ("es", "Eddy (Spanish (Spain))", "Me gusta cocinar los fines de semana con mi familia."),
    ("vi", "Linh", "Tôi muốn luyện nói về công việc của mình."),
    ("ja", "Kyoko", "明日は図書館で日本語を勉強したいです。"),
    ("zh", "Tingting", "我想明天和朋友一起学习中文。"),
]


def norm(s):
    return " ".join(
        "".join(
            c
            for c in unicodedata.normalize("NFKC", s).casefold()
            if not unicodedata.category(c).startswith("P")
        ).split()
    )


def distance(a, b):
    prev = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        row = [i]
        for j, y in enumerate(b, 1):
            row.append(min(row[-1] + 1, prev[j] + 1, prev[j - 1] + (x != y)))
        prev = row
    return prev[-1]


def decode(path):
    with av.open(str(path)) as f:
        r = av.AudioResampler(format="s16", layout="mono", rate=16000)
        frames = [s for frame in f.decode(audio=0) for s in r.resample(frame)]
        frames.extend(r.resample(None))
    return b"".join(f.to_ndarray().astype("<i2").tobytes() for f in frames)


def main():
    rows = []
    skipped = []
    waveforms = {}
    with tempfile.TemporaryDirectory() as temp:
        samples = []
        for lang, voice, reference in SAMPLES:
            path = Path(temp) / (lang + ".aiff")
            result = subprocess.run(
                ["say", "-v", voice, "-r", "160", "-o", str(path), reference], capture_output=True
            )
            if result.returncode:
                skipped.append({"language": lang, "reason": "System voice unavailable"})
                continue
            pcm = decode(path)
            samples.append((lang, voice, reference, pcm))
            x = np.frombuffer(pcm, dtype="<i2").astype(float) / 32768
            waveforms[lang] = {
                "interval_s": 0.02,
                "rms": [
                    float(np.sqrt(np.mean(x[i : i + 320] ** 2))) for i in range(0, len(x), 320)
                ],
            }
        for name in ("base", "small"):
            t = Transcriber(
                Settings(
                    _env_file=None,
                    environment="test",
                    model_dir=ROOT / ".models/whisper",
                    whisper_model=name,
                    model_downloads=False,
                )
            )
            for condition in ("clean", "noise_15db"):
                for lang, voice, reference, original in samples:
                    pcm = original
                    if condition != "clean":
                        x = np.frombuffer(original, dtype="<i2").astype(float) / 32768
                        noise = (
                            np.random.default_rng(42).normal(size=x.shape)
                            * np.sqrt(np.mean(x * x))
                            / 10 ** (15 / 20)
                        )
                        pcm = (np.clip(x + noise, -1, 0.9999) * 32768).astype("<i2").tobytes()
                    cold = t._model is None
                    result = t.transcribe(pcm, lang)
                    ref = norm(reference)
                    hyp = norm(result["text"])
                    chars = lang in ("zh", "ja")
                    a = list(ref.replace(" ", "")) if chars else ref.split()
                    b = list(hyp.replace(" ", "")) if chars else hyp.split()
                    rows.append(
                        {
                            "model": name,
                            "language": lang,
                            "voice": voice,
                            "condition": condition,
                            "reference": reference,
                            "hypothesis": result["text"],
                            "metric": "CER" if chars else "WER",
                            "edits": distance(a, b),
                            "reference_units": len(a),
                            "error_rate": distance(a, b) / len(a),
                            "stt_ms": result["stt_ms"],
                            "duration_s": result["duration"],
                            "real_time_factor": result["stt_ms"] / 1000 / result["duration"],
                            "cold": cold,
                            "segments": result["segments"],
                        }
                    )
                    print(
                        name,
                        lang,
                        condition,
                        round(rows[-1]["error_rate"], 3),
                        result["stt_ms"],
                        flush=True,
                    )
            silence = t.transcribe(bytes(64000), "en")
            rows.append(
                {
                    "model": name,
                    "condition": "silence",
                    "duration_s": 2,
                    "hypothesis": silence["text"],
                    "stt_ms": silence["stt_ms"],
                }
            )
    out = {
        "measured_at": datetime.now(UTC).isoformat(),
        "platform": platform.platform(),
        "dependencies": {
            name: metadata.version(name)
            for name in ("faster-whisper", "ctranslate2", "numpy", "av", "onnxruntime")
        },
        "model_revisions": {
            name: (
                ROOT / ".models/whisper" / ("models--Systran--faster-whisper-" + name) / "refs/main"
            )
            .read_text()
            .strip()
            for name in ("base", "small")
        },
        "processor": platform.machine(),
        "scope": (
            "Synthetic system voices. One sentence per available language, clean "
            "and additive noise; not real-speaker accuracy. CPU int8, four threads, "
            "beam 3, VAD enabled. First sample includes model loading."
        ),
        "normalisation": (
            "NFKC, casefold, remove Unicode punctuation, collapse whitespace. WER "
            "except Japanese/Mandarin use non-space CER. No spelling substitutions."
        ),
        "noise": "Seed 42 additive white Gaussian noise at 15 dB full-clip RMS.",
        "speaking_rate": 160,
        "rows": rows,
        "skipped": skipped,
        "waveforms": waveforms,
    }
    (ROOT / "docs/benchmarks/synthetic-speech.json").write_text(
        json.dumps(out, ensure_ascii=False, indent=2) + "\n"
    )


if __name__ == "__main__":
    main()
