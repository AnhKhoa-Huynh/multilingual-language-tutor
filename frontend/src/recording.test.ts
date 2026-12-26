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
