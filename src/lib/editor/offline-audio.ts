import type { SpectrumOverride } from './audio-engine';

/**
 * Deterministic stand-in for the live AnalyserNode during offline export.
 * Mirrors the browser analyser: Blackman window, dB scaling (-100..-30 dB -> 0..255) and 0.5 smoothing.
 */
export class OfflineSpectrum {
  private readonly mono: Float32Array;
  private readonly sampleRate: number;
  private readonly n: number;
  private readonly window: Float32Array;
  private readonly cos: Float32Array;
  private readonly sin: Float32Array;
  private readonly rev: Uint32Array;
  private readonly re: Float32Array;
  private readonly im: Float32Array;
  private readonly smooth: Float32Array;
  private readonly out: SpectrumOverride;

  constructor(mix: AudioBuffer, fftSize = 4096) {
    this.n = fftSize;
    this.sampleRate = mix.sampleRate;
    const l = mix.getChannelData(0);
    const r = mix.numberOfChannels > 1 ? mix.getChannelData(1) : l;
    this.mono = new Float32Array(l.length);
    for (let i = 0; i < l.length; i++) this.mono[i] = (l[i] + r[i]) * 0.5;

    const n = fftSize;
    this.window = new Float32Array(n);
    const a = 0.16;
    for (let i = 0; i < n; i++) {
      this.window[i] =
        (1 - a) / 2 - 0.5 * Math.cos((2 * Math.PI * i) / n) + (a / 2) * Math.cos((4 * Math.PI * i) / n);
    }
    this.cos = new Float32Array(n / 2);
    this.sin = new Float32Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / n);
      this.sin[i] = -Math.sin((2 * Math.PI * i) / n);
    }
    this.rev = new Uint32Array(n);
    const bits = Math.log2(n);
    for (let i = 0; i < n; i++) {
      let x = i;
      let y = 0;
      for (let b = 0; b < bits; b++) {
        y = (y << 1) | (x & 1);
        x >>= 1;
      }
      this.rev[i] = y;
    }
    this.re = new Float32Array(n);
    this.im = new Float32Array(n);
    this.smooth = new Float32Array(n / 2);
    this.out = {
      freq: new Uint8Array(n / 2),
      time: new Uint8Array(n),
      fftSize: n,
      sampleRate: this.sampleRate,
    };
  }

  /** Compute the spectrum/waveform for the window ending at project time `t`. */
  update(t: number): SpectrumOverride {
    const n = this.n;
    const end = Math.floor(t * this.sampleRate);
    const start = end - n;
    const { re, im, rev } = this;
    for (let i = 0; i < n; i++) {
      const idx = start + i;
      const v = idx >= 0 && idx < this.mono.length ? this.mono[idx] : 0;
      this.out.time[i] = Math.max(0, Math.min(255, Math.round(128 + v * 127)));
      re[rev[i]] = v * this.window[i];
      im[rev[i]] = 0;
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const a = i + j;
          const b = a + half;
          const tr = re[b] * this.cos[k] - im[b] * this.sin[k];
          const ti = re[b] * this.sin[k] + im[b] * this.cos[k];
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
        }
      }
    }
    const bins = n / 2;
    for (let i = 0; i < bins; i++) {
      const mag = Math.hypot(re[i], im[i]) / n;
      this.smooth[i] = 0.5 * this.smooth[i] + 0.5 * mag;
      const db = 20 * Math.log10(this.smooth[i] + 1e-12);
      this.out.freq[i] = Math.max(0, Math.min(255, Math.round(((db + 100) / 70) * 255)));
    }
    return this.out;
  }
}
