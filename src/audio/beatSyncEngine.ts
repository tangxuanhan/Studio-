import { BeatFrame, DEFAULT_SCENES, MONTAGE_DURATION, SceneSpec } from '../types/montage';

const ENVELOPE_FPS = 100; // 10ms resolution for deterministic beat sampling
const DEFAULT_BPM = 85.71; // Matches the 1.40s / 2.80s bar structure of the reference track

export interface BeatEnvelopeData {
  duration: number;
  sampleRate: number;
  fps: number;
  bass: Float32Array;
  mid: Float32Array;
  treble: Float32Array;
  energy: Float32Array;
  pulse: Float32Array;
}

/**
 * Computes a deterministic multi-band beat envelope directly from decoded PCM samples.
 * Used identically during live WebGL playback and offline 4K frame-by-frame export.
 */
export function analyzeAudioBuffer(audioBuffer: AudioBuffer, scenes: SceneSpec[] = DEFAULT_SCENES): BeatEnvelopeData {
  const duration = Math.min(Math.max(audioBuffer.duration, MONTAGE_DURATION), 120);
  const totalFrames = Math.ceil(duration * ENVELOPE_FPS) + 1;
  const bass = new Float32Array(totalFrames);
  const mid = new Float32Array(totalFrames);
  const treble = new Float32Array(totalFrames);
  const energy = new Float32Array(totalFrames);
  const pulse = new Float32Array(totalFrames);

  const ch0 = audioBuffer.getChannelData(0);
  const ch1 = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : ch0;
  const sr = audioBuffer.sampleRate;
  const samplesPerFrame = Math.floor(sr / ENVELOPE_FPS);

  // Simple 1-pole IIR low-pass & high-pass trackers for fast deterministic band separation
  let lpBass = 0;
  let lpMid = 0;
  const alphaBass = 1 - Math.exp((-2 * Math.PI * 160) / sr);
  const alphaMid = 1 - Math.exp((-2 * Math.PI * 1800) / sr);

  let maxBass = 1e-4;
  let maxMid = 1e-4;
  let maxTreble = 1e-4;

  for (let f = 0; f < totalFrames; f++) {
    const startSample = f * samplesPerFrame;
    const endSample = Math.min(startSample + samplesPerFrame, ch0.length);
    if (startSample >= ch0.length) break;

    let bSum = 0;
    let mSum = 0;
    let tSum = 0;
    const count = Math.max(1, endSample - startSample);

    for (let i = startSample; i < endSample; i++) {
      const mono = 0.5 * (ch0[i] + ch1[i]);
      lpBass += alphaBass * (mono - lpBass);
      lpMid += alphaMid * (mono - lpMid);

      const bVal = lpBass;
      const mVal = lpMid - lpBass;
      const tVal = mono - lpMid;

      bSum += bVal * bVal;
      mSum += mVal * mVal;
      tSum += tVal * tVal;
    }

    const bRms = Math.sqrt(bSum / count);
    const mRms = Math.sqrt(mSum / count);
    const tRms = Math.sqrt(tSum / count);

    bass[f] = bRms;
    mid[f] = mRms;
    treble[f] = tRms;

    if (bRms > maxBass) maxBass = bRms;
    if (mRms > maxMid) maxMid = mRms;
    if (tRms > maxTreble) maxTreble = tRms;
  }

  // Normalize bands & compute transient beat pulse
  let prevEnergy = 0;
  let currentPulse = 0;

  for (let f = 0; f < totalFrames; f++) {
    const nb = Math.min(1, bass[f] / (maxBass * 0.82));
    const nm = Math.min(1, mid[f] / (maxMid * 0.82));
    const nt = Math.min(1, treble[f] / (maxTreble * 0.78));
    bass[f] = nb;
    mid[f] = nm;
    treble[f] = nt;

    const total = nb * 0.52 + nm * 0.32 + nt * 0.16;
    energy[f] = Math.min(1, total);

    // Detect sharp upward flux on bass+energy
    const flux = Math.max(0, nb * 0.7 + total * 0.3 - prevEnergy);
    prevEnergy = prevEnergy * 0.75 + (nb * 0.7 + total * 0.3) * 0.25;

    // Also reinforce pulse cleanly on scene cut downbeats
    const t = f / ENVELOPE_FPS;
    let cutBoost = 0;
    for (let s = 1; s < scenes.length; s++) {
      if (Math.abs(t - scenes[s].startTime) < 0.03) {
        cutBoost = 1.0;
        break;
      }
    }

    currentPulse = Math.max(currentPulse * 0.89, Math.min(1, flux * 5.2 + cutBoost));
    pulse[f] = currentPulse;
  }

  return {
    duration,
    sampleRate: sr,
    fps: ENVELOPE_FPS,
    bass,
    mid,
    treble,
    energy,
    pulse,
  };
}

/**
 * Generates a fallback synthetic rhythmic envelope when no audio buffer is loaded yet.
 */
export function createFallbackEnvelope(scenes: SceneSpec[] = DEFAULT_SCENES): BeatEnvelopeData {
  const duration = MONTAGE_DURATION;
  const totalFrames = Math.ceil(duration * ENVELOPE_FPS) + 1;
  const bass = new Float32Array(totalFrames);
  const mid = new Float32Array(totalFrames);
  const treble = new Float32Array(totalFrames);
  const energy = new Float32Array(totalFrames);
  const pulse = new Float32Array(totalFrames);

  const beatPeriod = 60 / DEFAULT_BPM; // ~0.70s

  for (let f = 0; f < totalFrames; f++) {
    const t = f / ENVELOPE_FPS;
    const phase = ((t - 4.967) % beatPeriod + beatPeriod) % beatPeriod;
    const decay = Math.exp(-phase * 5.5);
    const introScale = t < 4.967 ? 0.25 : 1.0;

    bass[f] = decay * 0.85 * introScale;
    mid[f] = (0.35 + 0.45 * Math.sin(t * 3.1) ** 2) * introScale;
    treble[f] = (0.2 + 0.4 * Math.cos(t * 6.2) ** 2) * introScale;
    energy[f] = Math.min(1, (bass[f] * 0.5 + mid[f] * 0.35 + treble[f] * 0.15));
    pulse[f] = decay * introScale;
  }

  void scenes;
  return {
    duration,
    sampleRate: 44100,
    fps: ENVELOPE_FPS,
    bass,
    mid,
    treble,
    energy,
    pulse,
  };
}

export function sampleBeatFrame(
  time: number,
  envelope: BeatEnvelopeData,
  scenes: SceneSpec[] = DEFAULT_SCENES
): BeatFrame {
  const clamped = Math.max(0, Math.min(time, MONTAGE_DURATION));
  const fExact = clamped * envelope.fps;
  const f0 = Math.min(Math.floor(fExact), envelope.bass.length - 1);
  const f1 = Math.min(f0 + 1, envelope.bass.length - 1);
  const alpha = fExact - f0;

  const lerp = (arr: Float32Array) => arr[f0] + (arr[f1] - arr[f0]) * alpha;

  // Determine current scene
  let sceneIndex = 0;
  for (let i = scenes.length - 1; i >= 0; i--) {
    if (clamped >= scenes[i].startTime) {
      sceneIndex = i;
      break;
    }
  }

  const scene = scenes[sceneIndex];
  const sceneSpan = Math.max(0.01, scene.endTime - scene.startTime);
  const sceneLocalTime = Math.max(0, clamped - scene.startTime);
  const sceneProgress = Math.min(1, sceneLocalTime / sceneSpan);

  // Beat phase aligned to the drop at 4.967s
  const beatPeriod = 60 / DEFAULT_BPM;
  const beatPhase = (((clamped - 4.967) % beatPeriod) + beatPeriod) % beatPeriod / beatPeriod;

  // Snappy exposure flash right when a new scene starts (not on scene 0)
  const cutFlash = sceneIndex > 0 ? Math.exp(-sceneLocalTime * 10.5) : 0;
  const timeToNextCut = sceneIndex < scenes.length - 1 ? Math.max(0, scene.endTime - clamped) : 99;

  return {
    time: clamped,
    bass: lerp(envelope.bass),
    mid: lerp(envelope.mid),
    treble: lerp(envelope.treble),
    energy: lerp(envelope.energy),
    pulse: lerp(envelope.pulse),
    beatPhase,
    cutFlash,
    timeToNextCut,
    sceneIndex,
    sceneLocalTime,
    sceneProgress,
  };
}

export class AudioPlaybackController {
  private ctx: AudioContext | null = null;
  private buffer: AudioBuffer | null = null;
  private source: AudioBufferSourceNode | null = null;
  private gainNode: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private startCtxTime = 0;
  private startOffset = 0;
  private playing = false;
  private muted = false;
  private volume = 0.9;

  async loadUrl(url: string): Promise<AudioBuffer> {
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Failed to load audio track (${res.status})`);
    }
    const arrayBuf = await res.arrayBuffer();
    const ctx = this.ensureContext();
    this.buffer = await ctx.decodeAudioData(arrayBuf);
    return this.buffer;
  }

  async loadFile(file: File): Promise<AudioBuffer> {
    const arrayBuf = await file.arrayBuffer();
    const ctx = this.ensureContext();
    this.buffer = await ctx.decodeAudioData(arrayBuf);
    return this.buffer;
  }

  getBuffer(): AudioBuffer | null {
    return this.buffer;
  }

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.gainNode = this.ctx.createGain();
      this.gainNode.gain.value = this.muted ? 0 : this.volume;
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.gainNode.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  async play(offsetSeconds: number): Promise<void> {
    if (!this.buffer) return;
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    this.stopSourceOnly();

    const safeOffset = Math.max(0, Math.min(offsetSeconds, Math.min(this.buffer.duration, MONTAGE_DURATION) - 0.05));
    const src = ctx.createBufferSource();
    src.buffer = this.buffer;
    src.connect(this.gainNode!);
    src.start(0, safeOffset);

    this.source = src;
    this.startCtxTime = ctx.currentTime;
    this.startOffset = safeOffset;
    this.playing = true;
  }

  pause(): number {
    const current = this.getCurrentTime();
    this.stopSourceOnly();
    this.playing = false;
    this.startOffset = current;
    return current;
  }

  seek(offsetSeconds: number): void {
    const clamped = Math.max(0, Math.min(offsetSeconds, MONTAGE_DURATION));
    this.startOffset = clamped;
    if (this.playing) {
      void this.play(clamped);
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.gainNode && this.ctx) {
      this.gainNode.gain.setTargetAtTime(muted ? 0 : this.volume, this.ctx.currentTime, 0.02);
    }
  }

  setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.gainNode && this.ctx && !this.muted) {
      this.gainNode.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
    }
  }

  isPlaying(): boolean {
    return this.playing;
  }

  getCurrentTime(): number {
    if (!this.playing || !this.ctx) {
      return this.startOffset;
    }
    return this.startOffset + (this.ctx.currentTime - this.startCtxTime);
  }

  private stopSourceOnly(): void {
    if (this.source) {
      try {
        this.source.stop();
      } catch {
        // Ignore if already stopped
      }
      this.source.disconnect();
      this.source = null;
    }
  }

  dispose(): void {
    this.stopSourceOnly();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
