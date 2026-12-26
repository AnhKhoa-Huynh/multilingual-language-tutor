# Using Language Practice

Open https://brooklyn-language-practice.onrender.com on your phone or laptop. Sign in with the owner password supplied with your installation. This is a private, single-owner app; there is no public sign-up.

1. Keep the Mac running the models awake, connected to the internet and signed into your macOS account. Its installed background service starts when you sign in.
2. Open the hosted link in your phone's browser. Keep the page open during a call.
3. Enter the owner password, tap **Start a call**, and allow microphone access.
4. Say, for example: “I want to practise French. I’m a beginner. Speak slowly and ask me one question at a time.”
5. Pause when you finish. The app transcribes your words, generates a reply and reads it aloud, then listens again. Processing takes a few seconds; a cold model can take longer.
6. Say “Let’s switch to Japanese” to change language. Tap **Speak now** to interrupt a reply, or **End call** to stop.

Use **Translation and notes** for explanations and **Save** for words you want to review. **Saved words** shows review cards. **Type instead** works without microphone access.

The configured languages are English, French, Spanish, Mandarin Chinese, Japanese, Vietnamese, German, Italian, Portuguese and Korean. Spoken output depends on your browser exposing a matching device voice. If the app reports that a voice is missing, install that language's speech voice in your device settings and reopen the page. Mandarin selection excludes Cantonese voice locales.

## Laptop

The same hosted link works on a laptop and shares the hosted history with your phone. On the Mac running the models, http://localhost:8010 is also available without the cloud login. Local and hosted histories are separate. Do not enter localhost on your phone: that would refer to the phone itself.

If the worker is offline, open the Mac and double-click `Start Language Practice.command` in the project folder. Allow it to finish starting, then retry the call. You do not need to keep Codex or this chat open.

## Practical limits

The hosted app still depends on the Mac for inference. Closing its lid or letting it sleep interrupts replies; the phone does not run the models itself. Phone and Mac do not need to be on the same Wi-Fi network.

Use the page in the foreground. Background calls and screen-lock playback have not been verified. Device voices, microphone permissions and browser audio restrictions vary, so the first phone call is still an acceptance check. The app is turn-based, with chunked live transcription, rather than a fully simultaneous voice assistant.

Corrections can be wrong. The app does not score pronunciation from transcripts. Audio is processed and discarded; conversation text and saved vocabulary persist in the database.
