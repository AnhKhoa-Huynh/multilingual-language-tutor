import { describe, expect, it } from "vitest";
import { sentences, voicesFor } from "./audio";

describe("speech playback helpers", () => {
  it("splits Latin and East Asian sentences without losing their text", () => {
    expect(sentences("Bonjour ! Comment allez-vous ?")).toEqual([
      "Bonjour !",
      "Comment allez-vous ?",
    ]);
    expect(sentences("你好。你好吗？")).toEqual(["你好。", "你好吗？"]);
  });

  it("selects the requested language and prefers on-device voices", () => {
    const voices = [
      { name: "Online", lang: "fr-FR", localService: false },
      { name: "English", lang: "en-GB", localService: true },
      { name: "Local", lang: "fr_CA", localService: true },
    ] as SpeechSynthesisVoice[];
    expect(voicesFor(voices, "fr").map((voice) => voice.name)).toEqual([
      "Local",
      "Online",
    ]);
    expect(voicesFor(voices, "vi")).toEqual([]);
    expect(voices[0].name).toBe("Online");
  });
});
