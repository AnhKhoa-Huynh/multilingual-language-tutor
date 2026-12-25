# Validation notes

Checked locally on 25 December 2026 using an Apple M4 Pro with 24 GB memory, Qwen3 8B through Ollama and Whisper base on CPU.

## Automated checks

21 backend tests and two frontend tests pass. The frontend production build and Ruff checks pass. These checks use test doubles where appropriate; they do not establish model accuracy.

## Real inference

Three conversation examples were run in French, Spanish and Vietnamese. All returned valid structured replies and non-empty English translations. The latest responses took about 4–8 seconds, including correction review when needed. Full inputs and results are in `model-smoke-results.json`. This is a small smoke test, not a multilingual benchmark.

The Spanish example initially marked a valid expression as incorrect because a synonym sounded stronger. A separate conservative review now rejects that suggestion. The review uses the same model and can still make mistakes. Unsupported quotations and punctuation-only changes are also filtered before display.

The French test still missed a genuine gender mistake after filtering. Some conversational replies are repetitive. Correction recall, explanation language consistency and longer conversations need further evaluation before handover.

## Speech

An original English sentence was synthesised using the macOS Daniel voice and sent through the real WebSocket route in 20 ms PCM chunks. Whisper transcribed all words correctly, apart from changing British `practise` to American `practice`; punctuation differed. Recognition took about 0.9 seconds after model loading. Two seconds of silence returned no transcript.

These synthetic samples verify decoding and transport. They do not test the user's microphone, accent, background noise or browser playback. Browser acceptance testing is still required.

Run `python scripts/check_speech.py recording.wav --language en` to repeat with a recording. Run `python scripts/check_model.py` to repeat the conversation checks; this replaces the saved smoke-test result file.

The French WebSocket sample using macOS Amélie reached transcription successfully, but Whisper base misheard `demain soir` as `de ma soire`. This is an accuracy failure, despite successful transport. A larger speech model should be compared before choosing the final default.

Whisper small was then tested on the same French file. It correctly transcribed every word, including `demain soir`, in about 1.6 seconds. Small is now the default; base remains available as an optional faster model. This single comparison is not a general accuracy benchmark.

The English sample was repeated with Whisper small and returned the same words as base in about 1.7 seconds, again with American spelling and different punctuation.

## Browser check

The local interface completed a French typed conversation, displayed its English translation, saved a word, revealed its meaning and scheduled a review. Returning to the conversation restored its history. The playback control entered its active state and the current sentence was highlighted. Audio output was not independently listened to, and microphone access was not tested. A generated vocabulary example contained a grammatical error, so example quality remains an open issue.

Vocabulary examples now quote a matching sentence from the reply; unrelated words are omitted. This avoids a separately generated example, but does not guarantee the reply itself is correct.
