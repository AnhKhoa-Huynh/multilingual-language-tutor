class PcmRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.samples = [];
    this.phase = 0;
  }
  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    const step = sampleRate / 16000;
    for (; this.phase < channel.length; this.phase += step) {
      this.samples.push(
        Math.max(-1, Math.min(1, channel[Math.floor(this.phase)])),
      );
    }
    this.phase -= channel.length;
    while (this.samples.length >= 320) {
      const frame = this.samples.splice(0, 320);
      const pcm = new Int16Array(
        frame.map((s) => Math.round(s * (s < 0 ? 32768 : 32767))),
      );
      const rms = Math.sqrt(
        frame.reduce((n, s) => n + s * s, 0) / frame.length,
      );
      this.port.postMessage({ pcm: pcm.buffer, rms }, [pcm.buffer]);
    }
    return true;
  }
}
registerProcessor("pcm-recorder", PcmRecorder);
