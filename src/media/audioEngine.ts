import type { AudioChannelState } from "../types";

type ChannelNodes = {
  id: string;
  meta: Omit<AudioChannelState, "level" | "peak">;
  source: AudioNode;
  stream?: MediaStream;
  highpass: BiquadFilterNode;
  compressor: DynamicsCompressorNode;
  gain: GainNode;
  panner: StereoPannerNode;
  analyser: AnalyserNode;
  buffer: Uint8Array<ArrayBuffer>;
  peakHold: number;
};

export class BroadcastAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private masterAnalyser: AnalyserNode | null = null;
  private masterBuffer: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(256));
  private destination: MediaStreamAudioDestinationNode | null = null;
  private channels = new Map<string, ChannelNodes>();
  private monitorEnabled = false;
  private masterVolume = 1;
  private masterMuted = false;

  ensureContext(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.masterMuted ? 0 : this.masterVolume;
      const limiter = this.ctx.createDynamicsCompressor();
      limiter.threshold.value = -1.5;
      limiter.ratio.value = 12;
      this.masterAnalyser = this.ctx.createAnalyser();
      this.masterAnalyser.fftSize = 256;
      this.masterBuffer = new Uint8Array(new ArrayBuffer(this.masterAnalyser.frequencyBinCount));
      this.destination = this.ctx.createMediaStreamDestination();

      this.masterGain.connect(limiter);
      limiter.connect(this.masterAnalyser);
      this.masterAnalyser.connect(this.destination);
      if (this.monitorEnabled) {
        this.masterAnalyser.connect(this.ctx.destination);
      }
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => undefined);
    }
    return this.ctx;
  }

  getMixedStream(): MediaStream | null {
    return this.destination?.stream ?? null;
  }

  setMonitorEnabled(enabled: boolean): void {
    this.monitorEnabled = enabled;
    if (!this.ctx || !this.masterAnalyser) return;
    try {
      if (enabled) this.masterAnalyser.connect(this.ctx.destination);
      else this.masterAnalyser.disconnect(this.ctx.destination);
    } catch {
      // Already connected/disconnected
    }
  }

  setMasterVolume(gain: number, muted = this.masterMuted): void {
    this.masterVolume = Math.max(0, Math.min(2, gain));
    this.masterMuted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.masterMuted ? 0 : this.masterVolume, this.ctx.currentTime, 0.02);
    }
  }

  private wireChannel(
    id: string,
    name: string,
    kind: AudioChannelState["kind"],
    source: AudioNode,
    stream?: MediaStream,
  ): void {
    this.removeChannel(id);
    const ctx = this.ensureContext();
    const highpass = ctx.createBiquadFilter();
    highpass.type = "highpass";
    highpass.frequency.value = 10; // Bypassed by default

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = 0; // Gentle/bypassed
    compressor.ratio.value = 1;

    const gain = ctx.createGain();
    gain.gain.value = 1;

    const panner = ctx.createStereoPanner();
    panner.pan.value = 0;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;

    source.connect(highpass);
    highpass.connect(compressor);
    compressor.connect(gain);
    gain.connect(panner);
    panner.connect(analyser);
    analyser.connect(this.masterGain!);

    this.channels.set(id, {
      id,
      meta: {
        id,
        name,
        kind,
        gain: 1,
        muted: false,
        solo: false,
        pan: 0,
        compressor: false,
        highpass: false,
        active: true,
      },
      source,
      stream,
      highpass,
      compressor,
      gain,
      panner,
      analyser,
      buffer: new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount)),
      peakHold: 0,
    });
    this.recomputeGains();
  }

  async addMicrophone(deviceId?: string, label = "Microphone"): Promise<string> {
    const ctx = this.ensureContext();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: deviceId ? { deviceId: { exact: deviceId }, echoCancellation: false, noiseSuppression: false } : true,
      video: false,
    });
    const track = stream.getAudioTracks()[0];
    const id = `mic-${crypto.randomUUID().slice(0, 8)}`;
    const source = ctx.createMediaStreamSource(stream);
    this.wireChannel(id, track?.label || label, "mic", source, stream);
    return id;
  }

  addStreamAudio(id: string, name: string, kind: "screen" | "media", stream: MediaStream): boolean {
    if (stream.getAudioTracks().length === 0) return false;
    const ctx = this.ensureContext();
    const source = ctx.createMediaStreamSource(stream);
    this.wireChannel(id, name, kind, source);
    return true;
  }

  addMediaElement(id: string, name: string, element: HTMLMediaElement): void {
    const ctx = this.ensureContext();
    const source = ctx.createMediaElementSource(element);
    // Also route locally so operator hears media when monitoring
    this.wireChannel(id, name, "media", source);
  }

  toggleTestTone(): boolean {
    const existing = this.channels.get("test-tone");
    if (existing) {
      this.removeChannel("test-tone");
      return false;
    }
    const ctx = this.ensureContext();
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.value = 440;
    const trim = ctx.createGain();
    trim.gain.value = 0.08;
    osc.connect(trim);
    osc.start();
    this.wireChannel("test-tone", "1k/440Hz Tone", "tone", trim);
    const ch = this.channels.get("test-tone");
    if (ch) {
      // keep reference so stopping disconnects oscillator
      (ch as ChannelNodes & { osc?: OscillatorNode }).osc = osc;
    }
    return true;
  }

  updateChannel(
    id: string,
    changes: Partial<Pick<AudioChannelState, "gain" | "muted" | "solo" | "pan" | "compressor" | "highpass">>,
  ): void {
    const ch = this.channels.get(id);
    if (!ch || !this.ctx) return;
    ch.meta = { ...ch.meta, ...changes };
    ch.panner.pan.setTargetAtTime(Math.max(-1, Math.min(1, ch.meta.pan)), this.ctx.currentTime, 0.02);
    ch.highpass.frequency.setTargetAtTime(ch.meta.highpass ? 90 : 10, this.ctx.currentTime, 0.02);
    ch.compressor.threshold.setTargetAtTime(ch.meta.compressor ? -22 : 0, this.ctx.currentTime, 0.02);
    ch.compressor.ratio.setTargetAtTime(ch.meta.compressor ? 4 : 1, this.ctx.currentTime, 0.02);
    this.recomputeGains();
  }

  private recomputeGains(): void {
    if (!this.ctx) return;
    const anySolo = Array.from(this.channels.values()).some((c) => c.meta.solo);
    for (const ch of this.channels.values()) {
      const audible = !ch.meta.muted && (!anySolo || ch.meta.solo);
      ch.gain.gain.setTargetAtTime(audible ? Math.max(0, Math.min(2, ch.meta.gain)) : 0, this.ctx.currentTime, 0.02);
    }
  }

  removeChannel(id: string): void {
    const ch = this.channels.get(id) as (ChannelNodes & { osc?: OscillatorNode }) | undefined;
    if (!ch) return;
    try {
      ch.osc?.stop();
      ch.osc?.disconnect();
      ch.source.disconnect();
      ch.highpass.disconnect();
      ch.compressor.disconnect();
      ch.gain.disconnect();
      ch.panner.disconnect();
      ch.analyser.disconnect();
      ch.stream?.getTracks().forEach((t) => t.stop());
    } catch {
      // Ignore cleanup errors
    }
    this.channels.delete(id);
    this.recomputeGains();
  }

  private measure(analyser: AnalyserNode, buf: Uint8Array<ArrayBuffer>): { rms: number; peak: number } {
    analyser.getByteTimeDomainData(buf);
    let sum = 0;
    let peak = 0;
    for (let i = 0; i < buf.length; i++) {
      const norm = (buf[i] - 128) / 128;
      sum += norm * norm;
      const abs = Math.abs(norm);
      if (abs > peak) peak = abs;
    }
    return { rms: Math.min(1, Math.sqrt(sum / buf.length) * 2.2), peak: Math.min(1, peak) };
  }

  sample(): { channels: AudioChannelState[]; masterLevel: number; masterPeak: number } {
    const channels: AudioChannelState[] = [];
    for (const ch of this.channels.values()) {
      const { rms, peak } = this.measure(ch.analyser, ch.buffer);
      ch.peakHold = Math.max(peak, ch.peakHold * 0.94);
      channels.push({ ...ch.meta, level: rms, peak: ch.peakHold });
    }
    const master = this.masterAnalyser
      ? this.measure(this.masterAnalyser, this.masterBuffer)
      : { rms: 0, peak: 0 };
    return { channels, masterLevel: master.rms, masterPeak: master.peak };
  }

  dispose(): void {
    for (const id of Array.from(this.channels.keys())) {
      this.removeChannel(id);
    }
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
  }
}

export function linearToDb(value: number): string {
  if (value <= 0.001) return "-∞ dB";
  const db = 20 * Math.log10(value);
  return `${db >= 0 ? "+" : ""}${db.toFixed(1)} dB`;
}

