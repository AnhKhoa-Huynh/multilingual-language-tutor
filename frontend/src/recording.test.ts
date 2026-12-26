import { afterEach, expect, it, vi } from "vitest";
import { record } from "./audio";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function setup() {
  const stop = vi.fn();
  const close = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: vi.fn().mockResolvedValue({
        getTracks: () => [{ stop }],
      }),
    },
  });
  vi.stubGlobal("location", { protocol: "http:", host: "localhost:8010" });
  class Context {
    state = "running";
    close = close;
    resume = async () => {};
    audioWorklet = { addModule: async () => {} };
  }
  vi.stubGlobal("AudioContext", Context);
  return { stop, close };
}

it("releases the microphone if audio setup fails", async () => {
  const { stop } = setup();
  vi.stubGlobal(
    "AudioContext",
    class {
      constructor() {
        throw new Error("unsupported audio");
      }
    },
  );
  await expect(record("s", vi.fn(), vi.fn(), vi.fn(), vi.fn())).rejects.toThrow(
    "unsupported audio",
  );
  expect(stop).toHaveBeenCalledOnce();
});

it("closes a stalled connection and releases the microphone", async () => {
  vi.useFakeTimers();
  const { stop, close } = setup();
  const closeSocket = vi.fn();
  vi.stubGlobal(
    "WebSocket",
    class {
      close = closeSocket;
    },
  );
  const pending = record("s", vi.fn(), vi.fn(), vi.fn(), vi.fn());
  const assertion = expect(pending).rejects.toThrow("did not connect");
  await vi.advanceTimersByTimeAsync(10000);
  await assertion;
  expect(stop).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
  expect(closeSocket).toHaveBeenCalledOnce();
});

it("times out unanswered permission requests and stops a late microphone stream", async () => {
  vi.useFakeTimers();
  const stop = vi.fn();
  let grant!: (stream: MediaStream) => void;
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: () => new Promise<MediaStream>((resolve) => { grant = resolve; }),
    },
  });
  const pending = record("s", vi.fn(), vi.fn(), vi.fn(), vi.fn());
  const assertion = expect(pending).rejects.toThrow("waiting for permission");
  await vi.advanceTimersByTimeAsync(20000);
  await assertion;
  grant({ getTracks: () => [{ stop }] } as unknown as MediaStream);
  await Promise.resolve();
  expect(stop).toHaveBeenCalledOnce();
});

it("disconnects the audio graph between turns without closing the call context", async () => {
  const { stop } = setup();
  const sourceDisconnect = vi.fn(), nodeDisconnect = vi.fn(), gainDisconnect = vi.fn();
  const close = vi.fn();
  const context = {
    state: "running", resume: async () => {}, close,
    audioWorklet: { addModule: async () => {} },
    createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: sourceDisconnect }),
    createGain: () => ({ gain: { value: 0 }, connect: vi.fn(), disconnect: gainDisconnect }),
  } as unknown as AudioContext;
  vi.stubGlobal("AudioWorkletNode", class {
    port = {}; connect = vi.fn(); disconnect = nodeDisconnect;
  });
  vi.stubGlobal("WebSocket", class {
    static OPEN = 1; readyState = 1; close = vi.fn();
    set onopen(callback: () => void) { queueMicrotask(callback); }
  });
  const capture = await record("s", vi.fn(), vi.fn(), vi.fn(), vi.fn(), context);
  capture.cancel();
  expect(stop).toHaveBeenCalledOnce();
  expect(sourceDisconnect).toHaveBeenCalledOnce();
  expect(nodeDisconnect).toHaveBeenCalledOnce();
  expect(gainDisconnect).toHaveBeenCalledOnce();
  expect(close).not.toHaveBeenCalled();
});
