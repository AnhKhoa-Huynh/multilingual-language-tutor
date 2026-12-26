import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { record, sentences, voicesFor, type Capture } from "./audio";
import "./style.css";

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
  language: string;
  speech_rate: number;
  corrections: { original: string; corrected: string; explanation: string }[];
  vocabulary: Word[];
};
type Turn = {
  id: string;
  text: string;
  answer: Answer;
  metrics: Record<string, number>;
};
type Session = {
  id: string;
  config: { language: string; speech_rate?: number; topic: string };
  turns?: Turn[];
  updated: number;
};
type Status = {
  authenticated: boolean;
  requires_login: boolean;
  model_ready: boolean;
  inference_mode: string;
  worker_connected?: boolean;
  languages: Record<string, string>;
};
type Stage =
  | "idle"
  | "connecting"
  | "listening"
  | "transcribing"
  | "thinking"
  | "speaking";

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
        : "The request could not be completed.",
    );
  }
  return response.status === 204 ? (undefined as T) : response.json();
}

function App() {
  const [status, setStatus] = useState<Status>();
  const [session, setSession] = useState<Session>();
  const [sessions, setSessions] = useState<Session[]>([]);
  const [stage, setStage] = useState<Stage>("idle");
  const [inCall, setInCall] = useState(false);
  const [heard, setHeard] = useState("");
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [password, setPassword] = useState("");
  const [panel, setPanel] = useState<"none" | "history" | "words">("none");
  const [cards, setCards] = useState<Card[]>([]);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [spoken, setSpoken] = useState("");
  const [showTyping, setShowTyping] = useState(false);
  const [showAllWords, setShowAllWords] = useState(false);
  const active = useRef(false);
  const epoch = useRef(0);
  const current = useRef<Session | undefined>(undefined);
  const capture = useRef<Capture | undefined>(undefined);
  const inputContext = useRef<AudioContext | undefined>(undefined);
  const pending = useRef<{ sid: string; text: string; id: string } | undefined>(
    undefined,
  );
  const sending = useRef(false);
  const speech = useRef<SpeechSynthesisUtterance | undefined>(undefined);
  const speechGeneration = useRef(0);
  const resumeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const bottom = useRef<HTMLDivElement>(null);
  const language = session?.config.language || "en";
  const names = status?.languages || { en: "English" };

  function updateSession(s: Session) {
    current.current = s;
    setSession(s);
  }
  async function refresh() {
    const s = await api<Status>("/status");
    setStatus(s);
    if (s.authenticated) {
      setSessions(await api("/sessions"));
      setCards(await api("/vocabulary"));
    }
  }
  function stopAudio() {
    speechGeneration.current++;
    window.speechSynthesis?.cancel();
    setSpoken("");
  }
  function endCall() {
    active.current = false;
    epoch.current++;
    setInCall(false);
    clearTimeout(resumeTimer.current);
    capture.current?.cancel();
    capture.current = undefined;
    if (inputContext.current && inputContext.current.state !== "closed")
      void inputContext.current.close().catch(() => {});
    inputContext.current = undefined;
    stopAudio();
    setStage("idle");
    setHeard("");
  }
  useEffect(() => {
    void refresh().catch((e) => setError(e.message));
    return () => {
      active.current = false;
      epoch.current++;
      clearTimeout(resumeTimer.current);
      capture.current?.cancel();
      void inputContext.current?.close().catch(() => {});
      window.speechSynthesis?.cancel();
    };
  }, []);
  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [session?.turns?.length, heard, stage]);
  function resume(generation: number) {
    if (active.current && generation === epoch.current) {
      clearTimeout(resumeTimer.current);
      resumeTimer.current = setTimeout(() => void listen(generation), 300);
    }
  }

  function speak(
    answer: Answer,
    id: string,
    generation: number,
    continueCall: boolean,
  ) {
    stopAudio();
    const voice = voicesFor(
      window.speechSynthesis?.getVoices() || [],
      answer.language,
    )[0];
    if (!voice) {
      endCall();
      setError(
        `Your device has no ${names[answer.language] || answer.language} voice installed. Install a system voice to hear replies; you can still read and type.`,
      );
      return;
    }
    if (!voice.localService)
      setNotice(
        "Your device uses an online voice for this language. Reply text may be sent to its speech provider.",
      );
    const sequence = speechGeneration.current;
    const parts = sentences(answer.reply);
    let index = 0;
    setStage("speaking");
    function next() {
      if (sequence !== speechGeneration.current) return;
      if (index >= parts.length) {
        setSpoken("");
        setStage("idle");
        if (continueCall) resume(generation);
        return;
      }
      const utterance = new SpeechSynthesisUtterance(parts[index]);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.rate = answer.speech_rate || 0.9;
      utterance.onstart = () => setSpoken(id + ":" + index);
      utterance.onend = () => {
        index++;
        next();
      };
      utterance.onerror = (event) => {
        if (sequence !== speechGeneration.current) return;
        endCall();
        if (event.error !== "interrupted" && event.error !== "canceled")
          setError(
            "Playback stopped. Check your device audio and start the call again.",
          );
      };
      speech.current = utterance;
      window.speechSynthesis.speak(utterance);
    }
    next();
  }
  async function send(text: string, generation: number, continueCall: boolean) {
    const s = current.current;
    if (!s || sending.current || !text.trim()) return;
    sending.current = true;
    capture.current?.cancel();
    capture.current = undefined;
    stopAudio();
    setStage("thinking");
    setHeard(text);
    setError("");
    if (pending.current?.sid !== s.id || pending.current.text !== text)
      pending.current = { sid: s.id, text, id: crypto.randomUUID() };
    try {
      const turn = await api<Turn>(`/sessions/${s.id}/turns`, "POST", {
        text,
        request_id: pending.current.id,
      });
      pending.current = undefined;
      if (generation !== epoch.current) return;
      const updated = await api<Session>("/sessions/" + s.id);
      updateSession(updated);
      setDraft("");
      setHeard("");
      setSessions(await api("/sessions"));
      if (continueCall && active.current)
        speak(turn.answer, turn.id, generation, true);
      else setStage("idle");
    } catch (e) {
      if (generation === epoch.current) {
        endCall();
        setDraft(text);
        setShowTyping(true);
        setError((e as Error).message);
      }
    } finally {
      sending.current = false;
    }
  }
  async function listen(generation: number) {
    if (!active.current || generation !== epoch.current) return;
    setStage("connecting");
    setHeard("");
    try {
      const c = await record(
        current.current!.id,
        (text) => {
          if (!active.current || generation !== epoch.current) return;
          if (text.trim()) void send(text, generation, true);
          else resume(generation);
        },
        (value) => {
          if (!active.current || generation !== epoch.current) return;
          if (value === "Listening") setStage("listening");
          if (value === "Transcribing") setStage("transcribing");
        },
        (message) => {
          if (generation === epoch.current) {
            endCall();
            setError(message);
          }
        },
        (text) => {
          if (generation === epoch.current) setHeard(text);
        },
        inputContext.current,
      );
      if (!active.current || generation !== epoch.current) c.cancel();
      else capture.current = c;
    } catch (e) {
      if (generation === epoch.current) {
        endCall();
        setError((e as Error).message);
      }
    }
  }
  async function startCall() {
    if (active.current || sending.current) return;
    setError("");
    setNotice("");
    setPanel("none");
    setStage("connecting");
    const generation = ++epoch.current;
    active.current = true;
    setInCall(true);
    try {
      const audio = new AudioContext({ sampleRate: 16000 });
      inputContext.current = audio;
      // Resume directly from the call button, while browser user activation is available.
      await audio.resume();
      const s = await api<Status>("/status");
      setStatus(s);
      if (!s.model_ready)
        throw new Error(
          s.inference_mode === "worker"
            ? s.worker_connected
              ? "Your Mac is connected, but the language model is not ready. It may be restarting; try again shortly."
              : "The app cannot reach the model service on your Mac. It may be reconnecting; try again shortly or open Start Language Practice on your Mac."
            : "The conversation model is not ready. Start Ollama and check the setup.",
        );
      if (!current.current) {
        const created = await api<Session>("/sessions", "POST", {
          language: "en",
          topic: "Voice conversation",
        });
        if (generation !== epoch.current) return;
        updateSession({ ...created, turns: [] });
        setSessions(await api("/sessions"));
      }
      if (generation === epoch.current) await listen(generation);
    } catch (e) {
      if (generation === epoch.current) {
        endCall();
        setError((e as Error).message);
      }
    }
  }
  async function choose(id: string) {
    if (inCall || sending.current) return;
    endCall();
    setError("");
    try {
      updateSession(await api("/sessions/" + id));
      setPanel("none");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function sendTyped() {
    if (!draft.trim() || sending.current) return;
    try {
      if (!current.current) {
        const s = await api<Session>("/sessions", "POST", {
          language: "en",
          topic: "Conversation",
        });
        updateSession({ ...s, turns: [] });
      }
      await send(draft, epoch.current, false);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function save(word: Word, wordLanguage: string) {
    try {
      await api("/vocabulary", "POST", { ...word, language: wordLanguage });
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
  function exportSession() {
    if (!session) return;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(session, null, 2)], {
        type: "application/json",
      }),
    );
    link.download = "language-practice.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  const labels: Record<Stage, string> = {
    idle: "Ready when you are",
    connecting: "Connecting…",
    listening: "Listening",
    transcribing: "Finishing your transcript…",
    thinking: "Thinking…",
    speaking: "Speaking",
  };
  const due = cards.filter((c) => c.due <= Date.now() / 1000);
  return (
    <div className="app">
      <header>
        <a className="brand" href="/">
          Language practice
        </a>
        <nav aria-label="Main">
          <button
            disabled={inCall || stage === "thinking"}
            onClick={() => setPanel(panel === "history" ? "none" : "history")}
          >
            History
          </button>
          <button
            disabled={inCall || stage === "thinking"}
            onClick={() => setPanel(panel === "words" ? "none" : "words")}
          >
            Saved words{due.length > 0 ? ` (${due.length})` : ""}
          </button>
          {status?.requires_login && status.authenticated && (
            <button
              disabled={inCall}
              onClick={() =>
                void api("/logout", "POST").then(() => location.reload())
              }
            >
              Sign out
            </button>
          )}
        </nav>
      </header>
      <main>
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
          <section className="signin">
            <h1>Sign in</h1>
            <p>Enter your workspace password.</p>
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
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
              <button className="primary">Sign in</button>
            </form>
          </section>
        ) : (
          <>
            {panel === "history" ? (
              <section className="panel">
                <h1>Conversations</h1>
                <button
                  onClick={() => {
                    endCall();
                    current.current = undefined;
                    setSession(undefined);
                    setPanel("none");
                    setDraft("");
                  }}
                >
                  New conversation
                </button>
                {sessions.map((s) => (
                  <button
                    className="history-item"
                    key={s.id}
                    onClick={() => void choose(s.id)}
                  >
                    <span>{names[s.config.language] || s.config.language}</span>
                    <span>{new Date(s.updated * 1000).toLocaleString()}</span>
                  </button>
                ))}
                {!sessions.length && <p>No conversations yet.</p>}
              </section>
            ) : panel === "words" ? (
              <section className="panel">
                <h1>Saved words</h1>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={showAllWords}
                    onChange={(e) => setShowAllWords(e.target.checked)}
                  />
                  Show all words
                </label>
                {(showAllWords ? cards : due).map((c) => (
                  <article className="review-card" key={c.id}>
                    <h2>{c.term}</h2>
                    <small>{names[c.language]}</small>
                    {revealed[c.id] ? (
                      <>
                        <p>{c.meaning}</p>
                        <p className="muted">{c.example}</p>
                        <div className="actions">
                          {["again", "hard", "good", "easy"].map((r) => (
                            <button key={r} onClick={() => void review(c, r)}>
                              {r}
                            </button>
                          ))}
                        </div>
                      </>
                    ) : (
                      <button
                        onClick={() =>
                          setRevealed((x) => ({ ...x, [c.id]: true }))
                        }
                      >
                        Show meaning
                      </button>
                    )}
                    <small>
                      Next review: {new Date(c.due * 1000).toLocaleString()}
                    </small>
                  </article>
                ))}
                {!(showAllWords ? cards : due).length && (
                  <p className="muted">
                    {cards.length
                      ? "Nothing is due for review."
                      : "Save words from a conversation to review them here."}
                  </p>
                )}
                <button onClick={() => setPanel("none")}>
                  Back to conversation
                </button>
              </section>
            ) : (
              <>
                {!session?.turns?.length && !inCall && (
                  <section className="welcome">
                    <h1>
                      Talk in the language
                      <br />
                      you want to learn.
                    </h1>
                    <p>
                      Start a call and tell me what you’d like to practise.
                      <br />
                      You can ask to switch language or speak more slowly.
                    </p>
                  </section>
                )}
                <section
                  className="transcript"
                  aria-label="Conversation transcript"
                  aria-live="polite"
                >
                  {session?.turns?.map((t) => (
                    <article className="turn" key={t.id}>
                      <div className="learner">
                        <span className="speaker">You</span>
                        <p>{t.text}</p>
                      </div>
                      <div className="tutor">
                        <div className="reply-heading">
                          <span className="speaker">Tutor</span>
                          <button
                            disabled={inCall || stage === "thinking"}
                            aria-label="Replay tutor reply"
                            onClick={() =>
                              spoken.startsWith(t.id)
                                ? (stopAudio(), setStage("idle"))
                                : speak(
                                    {
                                      ...t.answer,
                                      language: t.answer.language || language,
                                    },
                                    t.id,
                                    epoch.current,
                                    false,
                                  )
                            }
                          >
                            {spoken.startsWith(t.id) ? "Stop" : "Listen"}
                          </button>
                        </div>
                        <p
                          className="reply"
                          lang={t.answer.language || language}
                        >
                          {sentences(t.answer.reply).map((sentence, index) => (
                            <span
                              key={index}
                              className={
                                spoken === t.id + ":" + index ? "spoken" : ""
                              }
                            >
                              {sentence}{" "}
                            </span>
                          ))}
                        </p>
                        <details>
                          <summary>Translation and notes</summary>
                          {t.answer.translation && (
                            <p>{t.answer.translation}</p>
                          )}
                          {t.answer.corrections.map((c, i) => (
                            <div className="correction" key={i}>
                              <p>
                                <del>{c.original}</del> →{" "}
                                <strong>{c.corrected}</strong>
                              </p>
                              <p>{c.explanation}</p>
                            </div>
                          ))}
                          {t.answer.vocabulary.map((w, i) => (
                            <div className="word" key={i}>
                              <div>
                                <strong>{w.term}</strong>
                                <p>{w.meaning}</p>
                              </div>
                              <button
                                disabled={cards.some(
                                  (c) =>
                                    c.term === w.term &&
                                    c.language ===
                                      (t.answer.language || language),
                                )}
                                onClick={() =>
                                  void save(w, t.answer.language || language)
                                }
                              >
                                Save
                              </button>
                            </div>
                          ))}
                          <small>
                            Feedback is generated and can be wrong. Response
                            time: {(t.metrics.total_ms / 1000).toFixed(1)} s.
                          </small>
                        </details>
                      </div>
                    </article>
                  ))}
                  {heard && (
                    <div className="learner live">
                      <span className="speaker">You</span>
                      <p>{heard}</p>
                      <small>
                        {stage === "listening"
                          ? "Live transcript — may change"
                          : ""}
                      </small>
                    </div>
                  )}
                  <div ref={bottom} />
                </section>
                <section className="call-controls" aria-label="Call controls">
                  <div className="call-status">
                    <span className={"dot " + (inCall ? "active" : "")} />
                    <span role="status">{labels[stage]}</span>
                    <span className="language">
                      {names[language] || language}
                    </span>
                  </div>
                  <div className="actions">
                    {inCall ? (
                      <>
                        <button className="end-call" onClick={endCall}>
                          End call
                        </button>
                        {stage === "listening" && (
                          <button onClick={() => capture.current?.stop()}>
                            Done speaking
                          </button>
                        )}
                        {stage === "speaking" && (
                          <button
                            onClick={() => {
                              stopAudio();
                              resume(epoch.current);
                            }}
                          >
                            Speak now
                          </button>
                        )}
                      </>
                    ) : (
                      <button
                        className="primary"
                        disabled={
                          stage === "thinking" || !status?.authenticated
                        }
                        onClick={() => void startCall()}
                      >
                        Start a call
                      </button>
                    )}
                    <button
                      className="quiet"
                      disabled={inCall}
                      onClick={() => setShowTyping(!showTyping)}
                    >
                      {showTyping ? "Hide keyboard" : "Type instead"}
                    </button>
                  </div>
                  {showTyping && !inCall && (
                    <form
                      className="typing"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void sendTyped();
                      }}
                    >
                      <label htmlFor="message">Your message</label>
                      <textarea
                        id="message"
                        rows={2}
                        maxLength={2000}
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        disabled={stage === "thinking"}
                      />
                      <button disabled={!draft.trim() || stage === "thinking"}>
                        Send
                      </button>
                    </form>
                  )}
                  <p className="privacy">
                    Audio is processed, then discarded.{" "}
                    {session?.turns?.length ? (
                      <button className="text-button" onClick={exportSession}>
                        Export conversation
                      </button>
                    ) : null}
                  </p>
                </section>
              </>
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
