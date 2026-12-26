export type Capture = { stop: () => void; cancel: () => void };
export async function record(
  session: string,
  onText: (text: string, ms: number) => void,
  onStatus: (status: string) => void,
  onError: (message: string) => void,
  onPartial: (text: string) => void,
  preparedContext?: AudioContext,
): Promise<Capture> {
  let expired = false;
  let timer: ReturnType<typeof setTimeout>;
  const request = navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });
  request.then((media) => {
    if (expired) media.getTracks().forEach((track) => track.stop());
  }, () => {});
  const stream = await Promise.race([request, new Promise<MediaStream>((_, reject) => {
    timer = setTimeout(() => {
      expired = true;
      reject(new Error("Microphone access is waiting for permission. Allow it in your browser, then start again."));
    }, 20000);
  })]).finally(() => clearTimeout(timer));
  let context: AudioContext | undefined;
  let source: MediaStreamAudioSourceNode | undefined;
  let mute: GainNode | undefined;
  let socket: WebSocket | undefined, node: AudioWorkletNode | undefined;
  let done = false,
    finished = false;
  const clean = () => {
    stream.getTracks().forEach((t) => t.stop());
    source?.disconnect();
    node?.disconnect();
    mute?.disconnect();
    if (!preparedContext && context && context.state !== "closed")
      void context.close().catch(() => {});
  };
  try {
    context = preparedContext || new AudioContext({ sampleRate: 16000 });
    await context.resume();
    await context.audioWorklet.addModule("/pcm-worklet.js");
    socket = new WebSocket(
      `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/speech/${session}`,
    );
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error("Speech recognition did not connect. Try again."));
      }, 10000);
      socket!.onopen = () => {
        clearTimeout(timer);
        resolve();
      };
      socket!.onerror = () => {
        clearTimeout(timer);
        reject(new Error("Cannot connect to speech recognition"));
      };
      socket!.onclose = () => {
        clearTimeout(timer);
        reject(
          new Error("Speech recognition is busy or the session has expired"),
        );
      };
    });
    node = new AudioWorkletNode(context, "pcm-recorder");
    source = context.createMediaStreamSource(stream);
    mute = context.createGain();
    mute.gain.value = 0;
    source.connect(node);
    node.connect(mute);
    mute.connect(context.destination);
    let voiced = false,
      silence = 0,
      elapsed = 0;
    const stop = () => {
      if (done) return;
      done = true;
      clean();
      if (socket?.readyState === WebSocket.OPEN) socket.send("stop");
      onStatus("Transcribing");
    };
    node.port.onmessage = ({ data }) => {
      if (done || socket?.readyState !== WebSocket.OPEN) return;
      socket.send(data.pcm);
      elapsed += 0.02;
      if (data.rms > 0.012) {
        voiced = true;
        silence = 0;
      } else silence += 0.02;
      if ((voiced && silence > 1.3 && elapsed > 1) || elapsed > 44) stop();
    };
    socket.onmessage = (event) => {
      const data = JSON.parse(event.data);
      if (data.type === "status") onStatus(data.message);
      if (data.type === "partial") onPartial(data.text);
      if (data.type === "transcript") {
        finished = true;
        onText(data.text, data.stt_ms);
        onStatus("");
      }
      if (data.type === "error") {
        finished = true;
        onError(data.message);
        onStatus("");
      }
    };
    socket.onerror = () => onError("The speech connection failed. Try again.");
    socket.onclose = () => {
      clean();
      if (!finished) onError("Speech connection closed");
      onStatus("");
    };
    onStatus("Listening");
    return {
      stop,
      cancel: () => {
        done = true;
        finished = true;
        clean();
        if (socket) {
          socket.onmessage = null;
          socket.onclose = null;
          socket.onerror = null;
          socket.close();
        }
        onStatus("");
      },
    };
  } catch (error) {
    clean();
    socket?.close();
    throw error;
  }
}

export function sentences(text: string): string[] {
  return (
    text
      .match(/[^.!?。！？]+[.!?。！？]*\s*/g)
      ?.map((s) => s.trim())
      .filter(Boolean) || [text]
  );
}
export function voicesFor(voices: SpeechSynthesisVoice[], language: string) {
  return voices
    .filter((v) => {
      const tag = v.lang.toLowerCase().replaceAll("_", "-");
      if (language === "zh") {
        // The Chinese option is Mandarin, not Cantonese.
        return tag.startsWith("cmn") ||
          (tag.split("-")[0] === "zh" && !/(^|-)(hk|mo|yue)(-|$)/.test(tag));
      }
      return tag.split("-")[0] === language;
    })
    .sort((a, b) => Number(b.localService) - Number(a.localService));
}
