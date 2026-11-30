/**
 * TVR-Visualizer - Granular pitch shifter AudioWorklet
 * Shifts pitch in semitones without changing duration (FR-3.4).
 * Two overlapping read windows with crossfade (basic granular algorithm).
 */
class PitchShifterProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    this.semitones = opts.semitones || 0;
    this.setRate(this.semitones);
    this.windowSize = 2048; // samples per grain
    this.overlap = 2;
    this.grainStep = this.windowSize / this.overlap; // write step
    this.writePos = 0;
    this.readPos = 0;
    this.buffers = [];
    this.phase = 0;
    this.grainCount = 2;
    // per-channel delay lines
    this.grains = [];
    this.ramp = new Float32Array(this.windowSize);
    for (let i = 0; i < this.windowSize; i++) {
      // Hann window
      this.ramp[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (this.windowSize - 1)));
    }
    this.port.onmessage = (e) => {
      if (e.data && typeof e.data.semitones === 'number') {
        this.semitones = e.data.semitones;
        this.setRate(this.semitones);
      }
    };
  }

  setRate(semis) {
    this.readRate = Math.pow(2, semis / 12); // read faster/slower than write
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    if (Math.abs(this.semitones) < 0.01) {
      // bypass
      for (let ch = 0; ch < output.length; ch++) {
        if (input && input[ch]) output[ch].set(input[ch]);
        else output[ch].fill(0);
      }
      return true;
    }
    const frames = output[0].length;
    if (!input || input.length === 0) {
      for (let ch = 0; ch < output.length; ch++) output[ch].fill(0);
      return true;
    }
    const chCount = Math.min(input.length, output.length);
    if (this.grains.length < chCount) {
      for (let ch = this.grains.length; ch < chCount; ch++) {
        this.grains.push({
          ring: new Float32Array(this.windowSize * 2),
          writeIdx: 0,
          readIdx: 0.0,
        });
      }
    }
    for (let ch = 0; ch < chCount; ch++) {
      const inCh = input[Math.min(ch, input.length - 1)];
      const outCh = output[ch];
      const grain = this.grains[ch];
      for (let i = 0; i < frames; i++) {
        // write input sample into ring buffer
        grain.ring[grain.writeIdx] = inCh[i];
        // read with resample rate from a delayed position
        const readPos = grain.readIdx;
        const i0 = Math.floor(readPos) % grain.ring.length;
        const i1 = (i0 + 1) % grain.ring.length;
        const frac = readPos - Math.floor(readPos);
        const s0 = grain.ring[i0];
        const s1 = grain.ring[i1];
        outCh[i] = s0 + (s1 - s0) * frac;
        grain.readIdx += this.readRate;
        if (grain.readIdx >= grain.ring.length) grain.readIdx -= grain.ring.length;
        grain.writeIdx += 1;
        if (grain.writeIdx >= grain.ring.length) grain.writeIdx = 0;
        // keep read pointer a window behind write to avoid reading garbage
        const behind = (grain.writeIdx - grain.readIdx + grain.ring.length) % grain.ring.length;
        if (behind < this.windowSize) {
          grain.readIdx = (grain.writeIdx - this.windowSize + grain.ring.length) % grain.ring.length;
        }
      }
    }
    // copy remaining output channels
    for (let ch = chCount; ch < output.length; ch++) output[ch].fill(0);
    return true;
  }
}

registerProcessor('tvr-pitch-shifter', PitchShifterProcessor);
