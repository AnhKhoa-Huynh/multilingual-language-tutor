import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { record, sentences, voicesFor, type Capture } from "./audio";
import "./style.css";

type Config = {
  language: string;
  explanation_language: string;
  level: string;
  topic: string;
  preference: string;
};
type Word = { term: string; meaning: string; example: string };
type Card = Word & {
  id: string;
  language: string;
  due: number;
  reviews: number;
};
type Answer = {
  reply: string;
  translation: string;
  corrections: { original: string; corrected: string; explanation: string }[];
  vocabulary: Word[];
};
type Turn = {
  id: string;
  text: string;
  answer: Answer;
  metrics: Record<string, number>;
};
type Session = { id: string; config: Config; turns?: Turn[]; updated: number };
type Status = {
  authenticated: boolean;
  requires_login: boolean;
  model_ready: boolean;
  model: string;
  languages: Record<string, string>;
  retention_days: number;
};
async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const response = await fetch("/api" + path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(
      typeof data.detail === "string"
        ? data.detail
        : "Please check the entered values",
    );
  }
  return response.status === 204 ? (undefined as T) : response.json();
}
const openings: Record<string, string> = {
  en: "Hello, I would like to practise a conversation.",
  fr: "Bonjour, je voudrais pratiquer une conversation.",
  vi: "Xin chào, tôi muốn luyện hội thoại.",
  es: "Hola, me gustaría practicar una conversación.",
  de: "Hallo, ich möchte ein Gespräch üben.",
  it: "Ciao, vorrei fare conversazione.",
  pt: "Olá, gostaria de praticar uma conversa.",
  ja: "こんにちは。会話の練習をしたいです。",
  ko: "안녕하세요. 대화 연습을 하고 싶어요.",
  zh: "你好，我想练习对话。",
};
const initial: Config = {
  language: "fr",
  explanation_language: "en",
  level: "B1",
  topic: "Everyday conversation",
  preference: "",
};
function App() {
  const [status, setStatus] = useState<Status>();
  const [sessions, setSessions] = useState<Session[]>([]);
  const [session, setSession] = useState<Session>();
  const [config, setConfig] = useState(initial);
  const [view, setView] = useState<"practice" | "vocabulary" | "setup">(
    "practice",
  );
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [audioStatus, setAudioStatus] = useState("");
  const [partial, setPartial] = useState("");
  const [sttMs, setSttMs] = useState<number>();
  const [password, setPassword] = useState("");
  const [cards, setCards] = useState<Card[]>([]);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [reviewOnly, setReviewOnly] = useState(true);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceName, setVoiceName] = useState("");
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [autoSend, setAutoSend] = useState(false);
  const [speaking, setSpeaking] = useState("");
  const [rate, setRate] = useState(0.9);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const pendingTurn = useRef<
    { session: string; text: string; id: string } | undefined
  >(undefined);
  const capture = useRef<Capture | undefined>(undefined);
  const utterance = useRef<SpeechSynthesisUtterance | undefined>(undefined);
  const speechGeneration = useRef(0);
  const bottom = useRef<HTMLDivElement>(null);
  const activeLanguage = session?.config.language || config.language;
  const matchingVoices = voicesFor(voices, activeLanguage);
  const selectedVoice =
    matchingVoices.find((v) => v.name === voiceName) || matchingVoices[0];
  async function refresh() {
    const s = await api<Status>("/status");
    setStatus(s);
    if (s.authenticated) {
      setSessions(await api("/sessions"));
      setCards(await api("/vocabulary"));
    }
  }
  useEffect(() => {
    void refresh().catch((e) => setError(e.message));
    if ("speechSynthesis" in window) {
      const update = () => setVoices(speechSynthesis.getVoices());
      update();
      speechSynthesis.addEventListener("voiceschanged", update);
      return () => speechSynthesis.removeEventListener("voiceschanged", update);
    }
  }, []);
  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [session?.turns?.length, busy]);
  function stopSpeaking() {
    speechGeneration.current++;
    window.speechSynthesis?.cancel();
    setSpeaking("");
  }
  function play(text: string, id: string) {
    stopSpeaking();
    if (!selectedVoice) {
      setError(
        "No voice is installed for this language. Add a system voice or choose another language.",
      );
      return;
    }
    const generation = speechGeneration.current;
    const parts = sentences(text);
    let index = 0;
    function next() {
      if (generation !== speechGeneration.current || index >= parts.length) {
        if (generation === speechGeneration.current) setSpeaking("");
        return;
      }
      setSpeaking(id + ":" + index);
      const u = new SpeechSynthesisUtterance(parts[index]);
      u.voice = selectedVoice!;
      u.lang = selectedVoice!.lang;
      u.rate = rate;
      u.onend = () => {
        index++;
        next();
      };
      u.onerror = (e) => {
        if (generation !== speechGeneration.current) return;
        setSpeaking("");
        if (e.error !== "interrupted" && e.error !== "canceled")
          setError("Audio playback failed. You can still read the reply.");
      };
      utterance.current = u;
      speechSynthesis.speak(u);
    }
    next();
  }
  async function choose(id: string) {
    if (busy) return;
    capture.current?.cancel();
    stopSpeaking();
    setError("");
    setDraft("");
    setPartial("");
    setConfirmDelete(false);
    try {
      setSession(await api("/sessions/" + id));
      setView("practice");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function create() {
    setError("");
    try {
      const s = await api<Session>("/sessions", "POST", config);
      setSession({ ...s, turns: [] });
      setSessions(await api("/sessions"));
      setDraft("");
      setView("practice");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function send(text = draft) {
    if (!session || busy || !text.trim()) return;
    capture.current?.cancel();
    stopSpeaking();
    setBusy(true);
    setError("");
    setPartial("");
    if (
      pendingTurn.current?.session !== session.id ||
      pendingTurn.current?.text !== text
    ) {
      pendingTurn.current = {
        session: session.id,
        text,
        id: crypto.randomUUID(),
      };
    }
    try {
      const result = await api<Turn>(`/sessions/${session.id}/turns`, "POST", {
        text,
        request_id: pendingTurn.current.id,
      });
      setSession((s) =>
        s?.id === session.id
          ? {
              ...s,
              turns: [
                ...(s.turns || []).filter((t) => t.id !== result.id),
                result,
              ],
            }
          : s,
      );
      pendingTurn.current = undefined;
      setDraft("");
      setSessions(await api("/sessions"));
      if (autoSpeak && selectedVoice) play(result.answer.reply, result.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function startRecording() {
    if (!session || busy) return;
    stopSpeaking();
    setError("");
    setPartial("");
    setAudioStatus("Opening microphone");
    try {
      capture.current = await record(
        session.id,
        (text, ms) => {
          setDraft(text);
          setSttMs(ms);
          setPartial("");
          if (!text.trim())
            setNotice(
              "No speech was detected. Try speaking closer to the microphone.",
            );
          else if (autoSend) void send(text);
        },
        setAudioStatus,
        setError,
        setPartial,
      );
    } catch (e) {
      setAudioStatus("");
      setError((e as Error).message || "Microphone access was not granted");
    }
  }
  async function saveWord(word: Word) {
    try {
      await api("/vocabulary", "POST", { ...word, language: activeLanguage });
      setCards(await api("/vocabulary"));
      setNotice(`Saved “${word.term}”`);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function review(card: Card, rating: string) {
    try {
      await api(`/vocabulary/${card.id}/review`, "POST", {
        rating,
        expected_reviews: card.reviews,
      });
      setCards(await api("/vocabulary"));
      setRevealed((x) => ({ ...x, [card.id]: false }));
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function removeSession() {
    if (!session) return;
    try {
      await api("/sessions/" + session.id, "DELETE");
      setSession(undefined);
      setSessions(await api("/sessions"));
      setConfirmDelete(false);
      setView("setup");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function exportSession() {
    if (!session) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(session, null, 2)], {
        type: "application/json",
      }),
    );
    a.download = "language-practice-session.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  const due = cards.filter((c) => c.due <= Date.now() / 1000);
  const shown = reviewOnly ? due : cards;
  const languageOptions = Object.entries(
    status?.languages || { en: "English", fr: "French", vi: "Vietnamese" },
  );
  return (
    <div className="app">
      <aside>
        <a className="brand" href="/">
          Language practice
        </a>
        <p className="muted">Speak, read and review.</p>
        <nav aria-label="Main">
          <button
            className={view === "practice" ? "selected" : ""}
            disabled={busy || !!audioStatus}
            onClick={() => setView("practice")}
          >
            Conversation
          </button>
          <button
            className={view === "vocabulary" ? "selected" : ""}
            disabled={busy || !!audioStatus}
            onClick={() => setView("vocabulary")}
          >
            Vocabulary <span>{due.length} due</span>
          </button>
          <button
            className={view === "setup" ? "selected" : ""}
            disabled={busy || !!audioStatus}
            onClick={() => setView("setup")}
          >
            New session
          </button>
        </nav>
        <h2 className="small-heading">Recent sessions</h2>
        <div className="session-list">
          {sessions.slice(0, 20).map((s) => (
            <button
              key={s.id}
              disabled={busy || !!audioStatus}
              className={s.id === session?.id ? "selected" : ""}
              onClick={() => void choose(s.id)}
            >
              <strong>
                {status?.languages[s.config.language]} · {s.config.level}
              </strong>
              <span>{s.config.topic}</span>
            </button>
          ))}
          {!sessions.length && (
            <p className="muted">Your sessions will appear here.</p>
          )}
        </div>
        <div className="aside-foot">
          {status?.model_ready
            ? "Local model ready"
            : "Local model not connected"}
          <p className="muted">{status?.model || "Checking connection"}</p>
          {status?.requires_login && status.authenticated && (
            <button
              onClick={() =>
                void api("/logout", "POST").then(() => location.reload())
              }
            >
              Sign out
            </button>
          )}
        </div>
      </aside>
      <main>
        <header>
          <span>
            {view === "vocabulary"
              ? "Vocabulary review"
              : view === "setup"
                ? "Session settings"
                : "Conversation"}
          </span>
          <button
            className="quiet"
            onClick={() => void refresh().catch((e) => setError(e.message))}
          >
            Check connection
          </button>
        </header>
        {error && (
          <div className="message error" role="alert">
            {error}
            <button aria-label="Dismiss error" onClick={() => setError("")}>
              ×
            </button>
          </div>
        )}
        {notice && (
          <div className="message" role="status">
            {notice}
            <button aria-label="Dismiss notice" onClick={() => setNotice("")}>
              ×
            </button>
          </div>
        )}
        {status && !status.authenticated ? (
          <section className="panel narrow">
            <h1>Sign in</h1>
            <p>Enter the workspace password.</p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void api("/login", "POST", { password })
                  .then(() => {
                    setPassword("");
                    return refresh();
                  })
                  .catch((e) => setError(e.message));
              }}
            >
              <label>
                Password
                <input
                  autoComplete="current-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
              <button className="primary">Sign in</button>
            </form>
          </section>
        ) : (
          <>
            {((!session && view === "practice") || view === "setup") && (
              <section className="panel setup">
                <h1>Start a conversation</h1>
                <p className="muted">
                  Choose a language, level and something you want to practise.
                </p>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void create();
                  }}
                >
                  <div className="two">
                    <label>
                      Language
                      <select
                        value={config.language}
                        onChange={(e) =>
                          setConfig({ ...config, language: e.target.value })
                        }
                      >
                        {languageOptions.map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Explain in
                      <select
                        value={config.explanation_language}
                        onChange={(e) =>
                          setConfig({
                            ...config,
                            explanation_language: e.target.value,
                          })
                        }
                      >
                        {languageOptions.map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div className="two">
                    <label>
                      Level
                      <select
                        value={config.level}
                        onChange={(e) =>
                          setConfig({ ...config, level: e.target.value })
                        }
                      >
                        {["A1", "A2", "B1", "B2", "C1", "C2"].map((x) => (
                          <option key={x}>{x}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Topic
                      <input
                        maxLength={160}
                        required
                        value={config.topic}
                        onChange={(e) =>
                          setConfig({ ...config, topic: e.target.value })
                        }
                      />
                    </label>
                  </div>
                  <label>
                    Preference <span className="muted">optional</span>
                    <input
                      maxLength={300}
                      placeholder="Keep explanations short and let me finish speaking."
                      value={config.preference}
                      onChange={(e) =>
                        setConfig({ ...config, preference: e.target.value })
                      }
                    />
                  </label>
                  <button className="primary">Start session</button>
                </form>
                <p className="small muted">
                  Sessions expire after {status?.retention_days || 30} days
                  without activity. Vocabulary stays until you delete it. Audio
                  is not saved.
                </p>
                {!status?.model_ready && (
                  <div className="setup-help">
                    <h2>Connect the local model</h2>
                    <p>
                      Start Ollama and download the model, then check the
                      connection.
                    </p>
                    <code>ollama pull {status?.model || "qwen3:8b"}</code>
                    <p>
                      Speech recognition also needs the local Whisper model.
                      Setup instructions are in the README.
                    </p>
                  </div>
                )}
              </section>
            )}
            {session && view === "practice" && (
              <section className="practice">
                <div className="conversation-heading">
                  <div>
                    <h1>
                      {status?.languages[session.config.language]} ·{" "}
                      {session.config.level}
                    </h1>
                    <p className="muted">{session.config.topic}</p>
                  </div>
                  <div className="actions">
                    <button onClick={exportSession}>Export</button>
                    <button
                      disabled={busy || !!audioStatus}
                      onClick={() => setConfirmDelete(true)}
                    >
                      Delete session
                    </button>
                  </div>
                </div>
                {confirmDelete && (
                  <div className="message">
                    Delete this conversation permanently? Saved vocabulary is
                    kept.
                    <button onClick={() => void removeSession()}>Delete</button>
                    <button onClick={() => setConfirmDelete(false)}>
                      Cancel
                    </button>
                  </div>
                )}
                <div className="voice-options">
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={autoSpeak}
                      onChange={(e) => setAutoSpeak(e.target.checked)}
                    />
                    Read replies aloud
                  </label>
                  <label>
                    Voice
                    <select
                      aria-label="Playback voice"
                      value={selectedVoice?.name || ""}
                      onChange={(e) => setVoiceName(e.target.value)}
                    >
                      <option value="" disabled>
                        No matching voice
                      </option>
                      {matchingVoices.map((v) => (
                        <option key={v.name} value={v.name}>
                          {v.name}
                          {v.localService ? " · on device" : " · online"}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Speed
                    <select
                      value={rate}
                      onChange={(e) => setRate(Number(e.target.value))}
                    >
                      {[0.7, 0.9, 1, 1.2].map((n) => (
                        <option key={n} value={n}>
                          {n}×
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {!selectedVoice && (
                  <p className="small muted">
                    No matching speech voice is installed. You can still type
                    and read, or install a voice in your device’s language
                    settings.
                  </p>
                )}
                {selectedVoice && !selectedVoice.localService && (
                  <p className="small muted">
                    This voice may send reply text to your device’s speech
                    provider. Choose an on-device voice for local playback.
                  </p>
                )}
                <div className="conversation" aria-live="polite">
                  {!session.turns?.length && (
                    <div className="empty">
                      <h2>Say something to begin.</h2>
                      <p>
                        You can speak or type. After recording, check the
                        transcript before sending it.
                      </p>
                      <button
                        onClick={() =>
                          setDraft(openings[session.config.language])
                        }
                      >
                        Use an opening message
                      </button>
                    </div>
                  )}
                  {session.turns?.map((t) => (
                    <article className="turn" key={t.id}>
                      <div className="learner">
                        <span className="small-heading">You</span>
                        <p>{t.text}</p>
                      </div>
                      <div className="tutor">
                        <div className="reply-heading">
                          <span className="small-heading">Tutor</span>
                          <button
                            onClick={() =>
                              speaking.startsWith(t.id)
                                ? stopSpeaking()
                                : play(t.answer.reply, t.id)
                            }
                            disabled={!selectedVoice}
                          >
                            {speaking.startsWith(t.id)
                              ? "Stop audio"
                              : "Listen"}
                          </button>
                        </div>
                        <p className="reply" lang={session.config.language}>
                          {sentences(t.answer.reply).map((s, i) => (
                            <span
                              key={i}
                              className={
                                speaking === t.id + ":" + i ? "spoken" : ""
                              }
                            >
                              {s}{" "}
                            </span>
                          ))}
                        </p>
                        {t.answer.translation && (
                          <details>
                            <summary>Translation</summary>
                            <p>{t.answer.translation}</p>
                          </details>
                        )}
                        {t.answer.corrections.length > 0 && (
                          <div className="corrections">
                            <h3>Corrections</h3>
                            {t.answer.corrections.map((c, i) => (
                              <div key={i}>
                                <p>
                                  <del>{c.original}</del>{" "}
                                  <strong>{c.corrected}</strong>
                                </p>
                                <p className="muted">{c.explanation}</p>
                              </div>
                            ))}
                          </div>
                        )}
                        {t.answer.vocabulary.length > 0 && (
                          <details>
                            <summary>Useful words</summary>
                            {t.answer.vocabulary.map((w, i) => (
                              <div className="word" key={i}>
                                <div>
                                  <strong>{w.term}</strong>
                                  <p>{w.meaning}</p>
                                  <p className="muted">{w.example}</p>
                                </div>
                                <button
                                  disabled={cards.some(
                                    (c) =>
                                      c.language === activeLanguage &&
                                      c.term === w.term,
                                  )}
                                  onClick={() => void saveWord(w)}
                                >
                                  {cards.some(
                                    (c) =>
                                      c.language === activeLanguage &&
                                      c.term === w.term,
                                  )
                                    ? "Saved"
                                    : "Save"}
                                </button>
                              </div>
                            ))}
                          </details>
                        )}
                        <details className="metrics">
                          <summary>Response details</summary>
                          <p>
                            Model response:{" "}
                            {(t.metrics.model_ms / 1000).toFixed(1)} s ·{" "}
                            {t.metrics.output_tokens} output tokens ·{" "}
                            {t.metrics.rejected_corrections} unsupported
                            correction quotes removed
                          </p>
                          <p>
                            Corrections are model suggestions, not a proficiency
                            or pronunciation score.
                          </p>
                        </details>
                      </div>
                    </article>
                  ))}
                  {busy && (
                    <p className="working" role="status">
                      Writing a reply…
                    </p>
                  )}
                  <div ref={bottom} />
                </div>
                <form
                  className="composer"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void send();
                  }}
                >
                  <label htmlFor="draft">Your message</label>
                  <textarea
                    id="draft"
                    rows={3}
                    maxLength={2000}
                    value={draft}
                    disabled={busy}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder="Speak or write in the language you are practising."
                  />
                  {partial && <p className="partial">{partial}</p>}
                  <div className="composer-actions">
                    <div>
                      <button
                        type="button"
                        disabled={
                          busy ||
                          !navigator.mediaDevices ||
                          audioStatus === "Transcribing" ||
                          audioStatus === "Opening microphone"
                        }
                        onClick={() =>
                          audioStatus === "Listening"
                            ? capture.current?.stop()
                            : void startRecording()
                        }
                      >
                        {audioStatus === "Listening"
                          ? "Finish recording"
                          : "Speak"}
                      </button>
                      {speaking && (
                        <button type="button" onClick={stopSpeaking}>
                          Stop audio
                        </button>
                      )}
                      <span role="status">
                        {audioStatus ||
                          (sttMs
                            ? `Transcribed in ${(sttMs / 1000).toFixed(1)} s`
                            : "")}
                      </span>
                    </div>
                    <button
                      className="primary"
                      disabled={
                        busy ||
                        !!audioStatus ||
                        !draft.trim() ||
                        !status?.model_ready
                      }
                    >
                      Send
                    </button>
                  </div>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={autoSend}
                      onChange={(e) => setAutoSend(e.target.checked)}
                    />
                    Send speech automatically after a pause
                  </label>
                  <p className="small muted">
                    Only your last six turns and up to eight saved words are
                    used as context. Speech stops after a pause or 45 seconds.
                  </p>
                </form>
              </section>
            )}
            {view === "vocabulary" && (
              <section className="panel">
                <h1>Vocabulary</h1>
                <p className="muted">
                  Try remembering the meaning before revealing it.
                </p>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={reviewOnly}
                    onChange={(e) => setReviewOnly(e.target.checked)}
                  />
                  Due for review only
                </label>
                {!shown.length && (
                  <div className="empty">
                    {cards.length
                      ? "Nothing is due. Come back later or view all words."
                      : "Save a word from a conversation to start reviewing."}
                  </div>
                )}
                {shown.map((card) => (
                  <article className="review-card" key={card.id}>
                    <div className="reply-heading">
                      <h2>{card.term}</h2>
                      <span className="muted">
                        {status?.languages[card.language]}
                      </span>
                    </div>
                    {revealed[card.id] ? (
                      <>
                        <p>{card.meaning}</p>
                        <p className="muted">{card.example}</p>
                        <div className="actions">
                          {["again", "hard", "good", "easy"].map((r) => (
                            <button
                              key={r}
                              onClick={() => void review(card, r)}
                            >
                              {r[0].toUpperCase() + r.slice(1)}
                            </button>
                          ))}
                        </div>
                      </>
                    ) : (
                      <button
                        onClick={() =>
                          setRevealed((x) => ({ ...x, [card.id]: true }))
                        }
                      >
                        Show meaning
                      </button>
                    )}
                    <div className="card-foot">
                      <small>
                        Next review:{" "}
                        {new Date(card.due * 1000).toLocaleString()}
                      </small>
                      <button
                        onClick={() =>
                          void api("/vocabulary/" + card.id, "DELETE")
                            .then(() => api<Card[]>("/vocabulary"))
                            .then(setCards)
                            .catch((e) => setError(e.message))
                        }
                      >
                        Remove
                      </button>
                    </div>
                  </article>
                ))}
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
