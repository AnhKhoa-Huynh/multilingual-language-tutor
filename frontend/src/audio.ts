export type Capture = { stop: () => void; cancel: () => void };
export async function record(
  session: string,
  onText: (text: string, ms: number) => void,
  onStatus: (status: string) => void,
  onError: (message: string) => void,
  onPartial: (text: string) => void,
): Promise<Capture> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });
  let context: AudioContext | undefined;
  let socket: WebSocket | undefined, node: AudioWorkletNode | undefined;
  let done = false,
    finished = false;
  const clean = () => {
    stream.getTracks().forEach((t) => t.stop());
    node?.disconnect();
    if (context && context.state !== "closed")
      void context.close().catch(() => {});
  };
  try {
    context = new AudioContext({ sampleRate: 16000 });
    await context.resume();
    await context.audioWorklet.addModule("/pcm-worklet.js");
    socket = new WebSocket(
      `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/speech/${session}`,
    );
    await new Promise<void>((resolve, reject) => {
      socket!.onopen = () => resolve();
      socket!.onerror = () =>
        reject(new Error("Cannot connect to speech recognition"));
      socket!.onclose = () =>
        reject(
          new Error("Speech recognition is busy or the session has expired"),
        );
    });
    node = new AudioWorkletNode(context, "pcm-recorder");
    const source = context.createMediaStreamSource(stream);
    const mute = context.createGain();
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
        socket?.close();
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
    .filter((v) => v.lang.toLowerCase().split(/[-_]/)[0] === language)
    .sort((a, b) => Number(b.localService) - Number(a.localService));
}
