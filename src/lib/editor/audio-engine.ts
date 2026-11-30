'use client';

import { Asset, EQ_BAND_FREQS, TimelineClip } from './types';

/**
 * TVR-Visualizer Audio Engine
 *
 * Web Audio graph per scheduled audio clip:
 *   BufferSource (speed) -> PitchWorklet? -> EQ x10 (BiquadFilter) -> SweepFilter? -> ClipGain (fades) -> MasterGain -> Destination
 *                                                                              |-> MediaStreamDestination (export capture)
 * A single master AnalyserNode (post master gain) feeds all visualizer layers;
 * band isolation (minHz/maxHz) is applied when reading bins, so it never
 * alters the audible master output (FR-4.2).
 */
export interface SpectrumOverride {
  freq: Uint8Array;
  time: Uint8Array;
  fftSize: number;
  sampleRate: number;
}

class AudioEngineImpl {
  ctx: AudioContext | null = null;
  masterGain: GainNode | null = null;
  analyser: AnalyserNode | null = null;
  streamDest: MediaStreamAudioDestinationNode | null = null;

  private freqData = new Uint8Array(0);
  private timeData = new Uint8Array(0);
  private activeSources: AudioBufferSourceNode[] = [];
  private workletReady = false;
  private workletLoading: Promise<boolean> | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private videoEls = new Map<string, HTMLVideoElement>();
  private playStartTime = 0; // ctx.currentTime when playback started
  private playOffset = 0; // project time at playback start
  private clockRunning = false; // transport clock; independent of whether any audio source is scheduled
  /** Offline export: spectrum/waveform computed from the rendered mix instead of the live analyser */
  private override: SpectrumOverride | null = null;
  private freqStamp = -1;
  private timeStamp = -1;
  private energyCache = new Map<number, Map<number, number>>();

  async ensureCtx(): Promise<AudioContext> {
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new Ctor();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.9;
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 4096;
      this.analyser.smoothingTimeConstant = 0.5;
      this.freqData = new Uint8Array(this.analyser.frequencyBinCount);
      this.timeData = new Uint8Array(this.analyser.fftSize);
      this.streamDest = this.ctx.createMediaStreamDestination();
      this.masterGain.connect(this.ctx.destination);
      this.masterGain.connect(this.analyser);
      this.masterGain.connect(this.streamDest);
    }
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume().catch(() => undefined);
    }
    return this.ctx;
  }

  async ensureWorklet(): Promise<boolean> {
    if (this.workletReady) return true;
    if (!this.workletLoading) {
      this.workletLoading = (async () => {
        try {
          const ctx = await this.ensureCtx();
          await ctx.audioWorklet.addModule('/pitch-worklet.js');
          this.workletReady = true;
          return true;
        } catch {
          return false;
        }
      })();
    }
    return this.workletLoading;
  }

  /* ------------------------- Buffers / media ------------------------- */

  putBuffer(assetId: string, buffer: AudioBuffer) {
    this.buffers.set(assetId, buffer);
  }

  getBuffer(assetId: string): AudioBuffer | undefined {
    return this.buffers.get(assetId);
  }

  getVideoEl(asset: Asset): HTMLVideoElement | null {
    if (!asset.url) return null;
    let el = this.videoEls.get(asset.id);
    if (!el) {
      el = document.createElement('video');
      el.src = asset.url;
      el.muted = true;
      el.playsInline = true;
      el.preload = 'auto';
      el.crossOrigin = 'anonymous';
      this.videoEls.set(asset.id, el);
    }
    return el;
  }

  disposeAsset(assetId: string) {
    this.buffers.delete(assetId);
    const el = this.videoEls.get(assetId);
    if (el) {
      el.pause();
      el.src = '';
      this.videoEls.delete(assetId);
    }
  }

  /* ---------------------------- Transport ---------------------------- */

  get isRunning(): boolean {
    return this.activeSources.length > 0;
  }

  /** Current project time when playing (derived from audio clock). */
  now(): number {
    if (!this.ctx || !this.clockRunning) return this.playOffset;
    return this.playOffset + (this.ctx.currentTime - this.playStartTime);
  }

  setMasterVolume(v: number) {
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
    }
  }

  stopAll() {
    for (const src of this.activeSources) {
      try {
        src.stop();
      } catch {
        /* already stopped */
      }
      try {
        src.disconnect();
      } catch {
        /* noop */
      }
    }
    this.activeSources = [];
    this.clockRunning = false;
    // Video elements are played in sync during playback; halt them with the audio
    for (const el of this.videoEls.values()) if (!el.paused) el.pause();
  }

  /**
   * Schedule every audio-bearing clip that intersects [from, from + lookahead].
   * Called on play and on seek-during-play.
   */
  scheduleFrom(fromSec: number, clips: TimelineClip[], assets: Asset[]) {
    this.stopAll();
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.playStartTime = now;
    this.playOffset = fromSec;
    this.clockRunning = true;
    this.scheduleOn(this.ctx, this.masterGain, now, fromSec, clips, assets, this.activeSources);
  }

  /**
   * Builds the per-clip graph (pitch -> EQ -> sweep filter -> fades) on any AudioContext.
   * Shared by live playback and the offline export mixdown so both sound identical.
   */
  private scheduleOn(
    ctx: BaseAudioContext,
    dest: AudioNode,
    now: number,
    fromSec: number,
    clips: TimelineClip[],
    assets: Asset[],
    sources: AudioBufferSourceNode[],
    lookaheadSec = 600
  ) {
    for (const clip of clips) {
      const asset = assets.find((a) => a.id === clip.assetId);
      if (!asset) continue;
      const buffer = this.buffers.get(asset.id);
      if (!buffer) continue;
      if (clip.type !== 'audio' && clip.type !== 'video') continue;
      const track = null; // track mute handled by caller filtering
      void track;
      if (clip.startSec + clip.durationSec <= fromSec + 0.001) continue;
      if (clip.startSec > fromSec + lookaheadSec) continue; // live playback only: don't schedule way-ahead clips

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = clip.speed || 1;

      let node: AudioNode = source;

      // Pitch shift (independent of speed) via granular AudioWorklet
      const semis = clip.dsp?.pitchSemitones ?? 0;
      if (Math.abs(semis) > 0.01) {
        try {
          const pitchNode = new AudioWorkletNode(ctx, 'tvr-pitch-shifter', {
            processorOptions: { semitones: semis },
          });
          node.connect(pitchNode);
          node = pitchNode;
        } catch {
          // worklet unavailable -> skip pitch, keep audio
        }
      }

      // 10-band parametric EQ (FR-3.2)
      const dsp = clip.dsp;
      if (dsp?.eqBands?.length) {
        for (let i = 0; i < dsp.eqBands.length; i++) {
          const band = dsp.eqBands[i];
          if (Math.abs(band.gainDb) < 0.05) continue;
          const bq = ctx.createBiquadFilter();
          bq.type = 'peaking';
          bq.frequency.value = EQ_BAND_FREQS[i] ?? band.freq;
          bq.Q.value = band.q || 1;
          bq.gain.value = band.gainDb;
          node.connect(bq);
          node = bq;
        }
      }

      // Sweep filter with keyframed cutoff (FR-3.3)
      if (dsp?.filter && dsp.filter.cutoffHz) {
        const bq = ctx.createBiquadFilter();
        bq.type = dsp.filter.type;
        bq.Q.value = dsp.filter.q || 1;
        const kv = dsp.filter.cutoffHz;
        const clipLocal = (t: number) => t - clip.startSec;
        const startLocal = clipLocal(fromSec);
        const endLocal = clipLocal(clip.startSec + clip.durationSec);
        const clipEndT = clip.startSec + clip.durationSec;
        const evalAt = (t: number) => {
          const l = Math.max(0, t - clip.startSec);
          return evalKF(kv, l);
        };
        node.connect(bq);
        node = bq;
        // Schedule cutoff automation across the audible window
        const kfs = [...kv.keyframes].sort((a, b) => a.timeSec - b.timeSec);
        const points: Array<{ t: number; v: number }> = [];
        if (kfs.length === 0) {
          points.push({ t: startLocal, v: kv.defaultValue }, { t: endLocal, v: kv.defaultValue });
        } else {
          for (const k of kfs) {
            const absT = clip.startSec + k.timeSec;
            if (absT >= fromSec - 0.1 && absT <= clipEndT) points.push({ t: clipLocal(absT), v: k.value });
          }
          if (!points.some((p) => p.t <= startLocal)) points.unshift({ t: startLocal, v: evalAt(fromSec) });
          points.push({ t: endLocal, v: evalAt(clipEndT) });
        }
        bq.frequency.setValueAtTime(Math.max(20, points[0].v), now + Math.max(0, points[0].t));
        for (let i = 1; i < points.length; i++) {
          bq.frequency.linearRampToValueAtTime(Math.max(20, points[i].v), now + Math.max(0, points[i].t));
        }
      }

      // Clip gain with fades (FR-3.1)
      const gainNode = ctx.createGain();
      const dbToGain = (db: number) => Math.pow(10, db / 20);
      const baseGain = dbToGain(dsp?.gainDb ?? 0);
      const clipEnd = clip.startSec + clip.durationSec;
      const startLocal = Math.max(0, fromSec - clip.startSec); // into clip timeline
      const whenClip = now + Math.max(0, clip.startSec - fromSec);

      // effective playback position in source:
      // sourceOffset = inPoint + (from - clip.start) * speed
      const sourceOffset = Math.max(0, clip.inPointSec + (fromSec - clip.startSec) * (clip.speed || 1));
      const playDurSource = ((clip.durationSec - startLocal) * (clip.speed || 1)) / 1;
      const startAt = clip.startSec >= fromSec ? whenClip : now;
      const fadeIn = dsp?.fadeInSec ?? 0;
      const fadeOut = dsp?.fadeOutSec ?? 0;

      gainNode.gain.setValueAtTime(0.0001, startAt);
      const fadeStartPos = clipLocalAbs(clip, fadeIn);
      if (fadeIn > 0 && fromSec < fadeStartPos) {
        gainNode.gain.setValueAtTime(0.0001, startAt);
        gainNode.gain.exponentialRampToValueAtTime(baseGain, now + Math.max(0, fadeStartPos - fromSec));
      } else {
        gainNode.gain.setValueAtTime(baseGain, startAt);
      }
      if (fadeOut > 0) {
        const fadeOutStart = clipEnd - fadeOut;
        if (fadeOutStart > fromSec) {
          gainNode.gain.setValueAtTime(baseGain, now + Math.max(0, fadeOutStart - fromSec));
          gainNode.gain.linearRampToValueAtTime(0.0001, now + Math.max(0, clipEnd - fromSec));
        }
      }

      node.connect(gainNode);
      gainNode.connect(dest);
      source.start(startAt, sourceOffset, Math.max(0.01, playDurSource));
      source.addEventListener('ended', () => {
        try {
          gainNode.disconnect();
        } catch {
          /* noop */
        }
      });
      sources.push(source);
    }
  }

  /* ------------------------------ FFT ------------------------------ */

  /** Grow-only: several visualizers with different fftSize would otherwise reallocate the analyser every frame. */
  ensureAnalyser(fftSize: number) {
    if (this.override || !this.analyser) return;
    const want = Math.max(512, Math.min(8192, fftSize));
    if (want > this.analyser.fftSize) {
      this.analyser.fftSize = want;
      this.freqData = new Uint8Array(this.analyser.frequencyBinCount);
      this.timeData = new Uint8Array(this.analyser.fftSize);
      this.freqStamp = -1;
      this.timeStamp = -1;
    }
  }

  /** Offline export feeds spectrum/waveform from the rendered mix; pass null to return to the live analyser. */
  setSpectrumOverride(o: SpectrumOverride | null) {
    this.override = o;
    this.energyCache.clear();
  }

  analyserSize(): number {
    return this.override?.fftSize ?? this.analyser?.fftSize ?? 4096;
  }

  /** Reads are cached for ~one frame: every clip/effect asking for the FFT shares a single analyser read. */
  getFreqData(): Uint8Array | null {
    if (this.override) return this.override.freq;
    if (!this.analyser) return null;
    const now = performance.now();
    if (now - this.freqStamp > 3) {
      this.analyser.getByteFrequencyData(this.freqData);
      this.freqStamp = now;
      this.energyCache.clear();
    }
    return this.freqData;
  }

  getTimeData(): Uint8Array | null {
    if (this.override) return this.override.time;
    if (!this.analyser) return null;
    const now = performance.now();
    if (now - this.timeStamp > 3) {
      this.analyser.getByteTimeDomainData(this.timeData);
      this.timeStamp = now;
    }
    return this.timeData;
  }

  sampleHz(): number {
    return this.override?.sampleRate ?? this.ctx?.sampleRate ?? 48000;
  }

  binHz(): number {
    return this.sampleHz() / this.analyserSize();
  }

  /** Average normalized energy (0..1) in a frequency band - used for audio-reactive bindings. */
  bandEnergy(minHz: number, maxHz: number): number {
    const data = this.getFreqData();
    if (!data) return 0;
    let byMax = this.energyCache.get(minHz);
    if (!byMax) this.energyCache.set(minHz, (byMax = new Map()));
    const cached = byMax.get(maxHz);
    if (cached !== undefined) return cached;
    const binW = this.binHz();
    const from = Math.max(0, Math.floor(minHz / binW));
    const to = Math.min(data.length - 1, Math.ceil(maxHz / binW));
    let sum = 0;
    for (let i = from; i <= to; i++) sum += data[i];
    const e = sum / Math.max(1, to - from + 1) / 255;
    byMax.set(maxHz, e);
    return e;
  }

  /**
   * Offline mixdown of every audio-bearing clip through the same graph as live playback.
   * Resolves a stereo AudioBuffer covering [0, durationSec].
   */
  async renderMix(clips: TimelineClip[], assets: Asset[], durationSec: number, masterVolume: number, sampleRate = 48000): Promise<AudioBuffer> {
    const frames = Math.max(1, Math.ceil(durationSec * sampleRate));
    const off = new OfflineAudioContext(2, frames, sampleRate);
    if (clips.some((c) => Math.abs(c.dsp?.pitchSemitones ?? 0) > 0.01)) {
      try {
        await off.audioWorklet.addModule('/pitch-worklet.js');
      } catch {
        /* pitch skipped when worklets are unavailable */
      }
    }
    const master = off.createGain();
    master.gain.value = 0.9 * masterVolume;
    master.connect(off.destination);
    this.scheduleOn(off, master, 0, 0, clips, assets, [], Infinity);
    return off.startRendering();
  }

}

function clipLocalAbs(clip: TimelineClip, offsetSec: number): number {
  return clip.startSec + offsetSec;
}

function evalKF(
  kv: { defaultValue: number; keyframes: Array<{ timeSec: number; value: number; easing: string }> },
  t: number
): number {
  const kfs = [...kv.keyframes].sort((a, b) => a.timeSec - b.timeSec);
  if (!kfs.length) return kv.defaultValue;
  if (t <= kfs[0].timeSec) return kfs[0].value;
  const last = kfs[kfs.length - 1];
  if (t >= last.timeSec) return last.value;
  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i];
    const b = kfs[i + 1];
    if (t >= a.timeSec && t <= b.timeSec) {
      const raw = b.timeSec - a.timeSec <= 0 ? 1 : (t - a.timeSec) / (b.timeSec - a.timeSec);
      return a.value + (b.value - a.value) * raw;
    }
  }
  return kv.defaultValue;
}

export const AudioEngine = new AudioEngineImpl();
