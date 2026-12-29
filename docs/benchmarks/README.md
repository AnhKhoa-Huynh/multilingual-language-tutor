# Synthetic recognition comparison

Run `python scripts/benchmark_speech.py` from the repository root on macOS, with existing base/small models in `.models/whisper`. The script disables model downloads, generates original text through available macOS voices, measures recognition and discards audio when finished. No private conversation database is read. Unavailable voices are listed as skipped; unavailable model files fail the run.

On 29 December 2026, six utterances were generated: English, French, Spanish, Vietnamese, Japanese and Mandarin. Each was recognised by base and small in clean and seeded 15 dB white-noise conditions: 24 speech runs and two silent-buffer checks. There is one voice, one requested speaking rate (160 wpm) and one sentence per language. These are synthetic smoke tests, not a licensed human-speech benchmark or a sample of accent performance.

Inference: CPU int8, four threads, beam 3, Silero VAD, word timestamps, previous-text conditioning off. The first English run includes model loading; all others use the loaded model. The development machine is an Apple M4 Pro with 24 GB RAM; platform and installed versions are recorded alongside the results. CPU recognition does not use the GPU.

Normalisation: NFKC, casefold, remove Unicode punctuation, collapse whitespace. Use word-level Levenshtein distance for English/French/Spanish/Vietnamese and non-space character distance for Japanese/Mandarin. British and American spelling are not merged. Report raw edits and reference-unit counts; WER and CER are different quantities. RTF = recognition seconds / audio seconds. Noise uses seed 42, full-clip RMS, and clipping after mixing; it is not a calibrated microphone or room simulation.

The JSON includes references, hypotheses, timestamps, cold flags, latency and waveform RMS. Recognition segments are not ground-truth VAD labels. Silence returned no text in both isolated two-second checks; this does not estimate an ambient false-positive rate. Do not combine recognition timings with the separately archived Qwen smoke timings to claim whole-turn latency.

The larger model did not improve every example. Base made errors on the clean Japanese utterance that small recognised correctly; small made errors on the clean Mandarin utterance. English scored a spelling substitution. These are examples, not per-language quality estimates.

Not measured: licensed human recordings, speaking-rate sweeps, partial stability, TTS first audio, actual interruption delay, correction precision/recall or human translation quality. The earlier three JSON replies remain a separate model smoke set. Browser screenshots in the portfolio are labelled by development stage.
