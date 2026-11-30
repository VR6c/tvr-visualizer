'use client';

import { VisualizerConfig } from './types';

/**
 * TVR-Visualizer Engine (FR-4)
 * Canvas2D renderers for the 5 visualizer presets with per-clip state
 * (temporal smoothing, particle physics, mesh history). All presets read
 * band-isolated FFT data: only bins within [minHz, maxHz] are used (FR-4.2).
 */

interface EmberParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  life: number;
  maxLife: number;
  wobble: number;
  wobbleSpeed: number;
}

interface ClipRenderState {
  smoothed: Float32Array;
  waveSmoothed: Float32Array | null;
  particles: Particle[];
  meshRows: Float32Array[];
  lastDrawn: number;
  rotation: number;
  /** Lyric Ring: accumulated spin in radians */
  ringSpin: number;
  /** Lyric Ring: current beat flash brightness 0..1 (fast attack, exp decay) */
  ringFlash: number;
  /** Lyric Ring: peak-hold of band energy for adaptive flash triggering */
  ringPeakHold: number;
  /** Lyric Ring: rising fire embers */
  embers: EmberParticle[];
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  life: number;
  maxLife: number;
  hueIdx: number;
}

const states = new Map<string, ClipRenderState>();

function getState(clipId: string): ClipRenderState {
  let st = states.get(clipId);
  if (!st) {
    st = {
      smoothed: new Float32Array(0),
      waveSmoothed: null,
      particles: [],
      meshRows: [],
      lastDrawn: 0,
      rotation: 0,
      ringSpin: 0,
      ringFlash: 0,
      ringPeakHold: 0,
      embers: [],
    };
    states.set(clipId, st);
  }
  return st;
}

export function disposeVisualizerState(clipId: string) {
  states.delete(clipId);
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

function hexToRgb(hex: string): [number, number, number] {
  const m = hex.replace('#', '');
  const full = m.length === 3 ? m.split('').map((c) => c + c).join('') : m;
  const num = parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${alpha})`;
}

/** Build a multi-stop gradient color array. */
function gradientAt(colors: string[], t: number): string {
  if (!colors.length) return '#a78bfa';
  if (colors.length === 1) return colors[0];
  const pos = Math.max(0, Math.min(0.9999, t)) * (colors.length - 1);
  const i = Math.floor(pos);
  const f = pos - i;
  const a = colors[i];
  const b = colors[Math.min(colors.length - 1, i + 1)];
  const [r1, g1, b1] = hexToRgb(a);
  const [r2, g2, b2] = hexToRgb(b);
  return `rgb(${Math.round(lerp(r1, r2, f))},${Math.round(lerp(g1, g2, f))},${Math.round(lerp(b1, b2, f))})`;
}

/**
 * Sample the FFT into N buckets across [minHz, maxHz] with logarithmic
 * spacing, returning normalized 0..1 values. Isolates the band without
 * touching the master audio bus (FR-4.2).
 */
export function sampleBand(
  freqData: Uint8Array,
  sampleRateHz: number,
  fftSize: number,
  cfg: VisualizerConfig,
  count: number
): Float32Array {
  const binHz = sampleRateHz / fftSize;
  const minBin = Math.max(1, Math.floor(cfg.minHz / binHz));
  const maxBin = Math.min(freqData.length - 1, Math.ceil(cfg.maxHz / binHz));
  const out = new Float32Array(count);
  if (maxBin <= minBin) {
    for (let i = 0; i < count; i++) out[i] = freqData[Math.min(freqData.length - 1, maxBin)] / 255;
    return out;
  }
  // Log-spaced bucket edges
  const logMin = Math.log(minBin);
  const logMax = Math.log(maxBin);
  for (let i = 0; i < count; i++) {
    const a = Math.exp(logMin + ((logMax - logMin) * i) / count);
    const b = Math.exp(logMin + ((logMax - logMin) * (i + 1)) / count);
    const from = Math.floor(a);
    const to = Math.max(from + 1, Math.floor(b));
    let peak = 0;
    for (let bin = from; bin < Math.min(to, maxBin + 1); bin++) {
      if (freqData[bin] > peak) peak = freqData[bin];
    }
    out[i] = (peak / 255) * cfg.sensitivity;
  }
  return out;
}

export interface VisualizerFrame {
  clipId: string;
  cfg: VisualizerConfig;
  freqData: Uint8Array | null;
  timeData: Uint8Array | null;
  sampleRateHz: number;
  analyserFftSize: number;
  /** Average band energy 0..1 for beat reactions */
  energy: number;
  /** Seconds since previous frame */
  dt: number;
  /** Absolute timeline time (for rotation) */
  t: number;
}

/** Apply per-clip temporal smoothing (attack/decay, FR-4.3). */
function smoothValues(st: ClipRenderState, target: Float32Array, smoothing: number): Float32Array {
  if (st.smoothed.length !== target.length) {
    st.smoothed = new Float32Array(target.length);
  }
  const k = 1 - Math.max(0, Math.min(0.99, smoothing));
  for (let i = 0; i < target.length; i++) {
    // faster attack, slower decay
    const coeff = target[i] > st.smoothed[i] ? Math.min(1, k * 3) : k;
    st.smoothed[i] = lerp(st.smoothed[i], target[i], coeff);
  }
  return st.smoothed;
}

export function renderVisualizer(ctx: CanvasRenderingContext2D, w: number, h: number, frame: VisualizerFrame) {
  const { cfg, clipId, energy, dt, t } = frame;
  if (!frame.freqData) return;
  const st = getState(clipId);
  st.rotation += cfg.rotationSpeed * dt * (1 + energy * 2);

  ctx.save();
  ctx.globalCompositeOperation = cfg.blendMode as GlobalCompositeOperation;
  ctx.globalAlpha *= cfg.fillOpacity;

  switch (cfg.preset) {
    case 'bars':
      renderBars(ctx, w, h, frame, st);
      break;
    case 'radial':
      renderRadial(ctx, w, h, frame, st);
      break;
    case 'waveform':
      renderWaveform(ctx, w, h, frame, st);
      break;
    case 'particles':
      renderParticles(ctx, w, h, frame, st);
      break;
    case 'mesh3d':
      renderMesh3D(ctx, w, h, frame, st);
      break;
    case 'lyricRing':
      renderLyricRing(ctx, w, h, frame, st);
      break;
  }
  ctx.restore();
}

/* ------------------------- Preset: Bars ------------------------- */

function renderBars(ctx: CanvasRenderingContext2D, w: number, h: number, frame: VisualizerFrame, st: ClipRenderState) {
  const { cfg } = frame;
  const count = Math.max(8, cfg.barCount);
  const target = sampleBand(frame.freqData!, frame.sampleRateHz, frame.analyserFftSize, cfg, count);
  const values = smoothValues(st, target, cfg.smoothing);
  const spacing = Math.max(1, cfg.barSpacing);
  const bw = (w - spacing * (count + 1)) / count;
  const maxH = h * 0.92;
  const colors = cfg.colors;

  // Reflection area (mirrored mode)
  for (let i = 0; i < count; i++) {
    const v = Math.pow(values[i], 0.85);
    const bh = Math.max(2, v * maxH);
    const x = spacing + i * (bw + spacing);
    const y = h - bh;
    const color = gradientAt(colors, i / count);
    if (cfg.glow > 0) {
      ctx.shadowColor = color;
      ctx.shadowBlur = cfg.glow * 24 * (0.4 + v);
    }
    ctx.fillStyle = color;
    roundRect(ctx, x, y, bw, bh, Math.min(cfg.cornerRadius, bw / 2));
    ctx.fill();
    ctx.shadowBlur = 0;

    if (cfg.mirrored) {
      const mh = Math.min(h * 0.35, bh * 0.35);
      ctx.globalAlpha = cfg.fillOpacity * 0.35;
      ctx.fillStyle = color;
      roundRect(ctx, x, h, bw, mh, Math.min(cfg.cornerRadius, bw / 2));
      ctx.fill();
      ctx.globalAlpha = cfg.fillOpacity;
    }
  }

  // Cap dots
  ctx.globalCompositeOperation = 'source-over';
  for (let i = 0; i < count; i++) {
    const v = Math.pow(values[i], 0.85);
    const bh = Math.max(2, v * maxH);
    const x = spacing + i * (bw + spacing) + bw / 2;
    const y = h - bh - 5;
    ctx.fillStyle = gradientAt(colors, 1);
    ctx.globalAlpha = 0.8 * cfg.fillOpacity;
    ctx.fillRect(x - 2, y, 4, 2);
  }
}

/* ------------------------ Preset: Radial ------------------------ */

function renderRadial(ctx: CanvasRenderingContext2D, w: number, h: number, frame: VisualizerFrame, st: ClipRenderState) {
  const { cfg } = frame;
  const count = Math.max(16, cfg.barCount);
  const target = sampleBand(frame.freqData!, frame.sampleRateHz, frame.analyserFftSize, cfg, count);
  const values = smoothValues(st, target, cfg.smoothing);
  const cx = w / 2;
  const cy = h / 2;
  const baseR = Math.min(w, h) * 0.22 * (1 + energyOf(frame) * 0.08);
  const maxLen = Math.min(w, h) * 0.3;
  const rot = st.rotation;

  // Inner glow ring
  if (cfg.glow > 0) {
    ctx.shadowColor = cfg.colors[0];
    ctx.shadowBlur = cfg.glow * 30;
  }

  for (let i = 0; i < count; i++) {
    const v = Math.pow(values[i], 0.9);
    const angle = rot + (i / count) * Math.PI * 2;
    const len = Math.max(3, v * maxLen);
    const x1 = cx + Math.cos(angle) * baseR;
    const y1 = cy + Math.sin(angle) * baseR;
    const x2 = cx + Math.cos(angle) * (baseR + len);
    const y2 = cy + Math.sin(angle) * (baseR + len);
    const color = gradientAt(cfg.colors, i / count);
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.5, ((Math.PI * 2 * baseR) / count) * 0.62);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    if (cfg.mirrored) {
      const x3 = cx + Math.cos(angle) * (baseR - Math.min(baseR * 0.55, len * 0.4));
      const y3 = cy + Math.sin(angle) * (baseR - Math.min(baseR * 0.55, len * 0.4));
      ctx.globalAlpha = 0.4 * cfg.fillOpacity;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x3, y3);
      ctx.stroke();
      ctx.globalAlpha = cfg.fillOpacity;
    }
  }
  ctx.shadowBlur = 0;

  // Center pulse circle
  const pulse = 1 + energyOf(frame) * 0.35;
  ctx.globalCompositeOperation = 'source-over';
  const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, baseR * 0.9 * pulse);
  grad.addColorStop(0, rgba(cfg.colors[cfg.colors.length - 1], 0.28 * cfg.fillOpacity));
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, baseR * 0.9 * pulse, 0, Math.PI * 2);
  ctx.fill();
}

/* ----------------------- Preset: Waveform ----------------------- */

/**
 * FR-4.1 preset 3 (Smooth Bezier & Oscilloscope Waveform) with style editing:
 * - 'line'   : classic oscilloscope curve (horizontal color gradient)
 * - 'filled' : gradient area between the curve and the center line
 * - 'mirror' : symmetric double wave around the center
 * The Smoothing slider now also applies temporally to time-domain samples.
 */
function renderWaveform(ctx: CanvasRenderingContext2D, w: number, h: number, frame: VisualizerFrame, st: ClipRenderState) {
  const { cfg } = frame;
  const time = frame.timeData;
  const cy = h / 2;
  const colors = cfg.colors;
  const waveStyle = cfg.waveStyle ?? 'line';
  const amp = h * 0.4 * cfg.sensitivity;

  // Build points from smoothed time-domain (or frequency fallback)
  let pts: Array<[number, number]>;
  if (time && time.length) {
    const step = Math.max(1, Math.floor(time.length / Math.max(64, cfg.barCount * 3)));
    const raw: number[] = [];
    for (let i = 0; i < time.length; i += step) raw.push((time[i] - 128) / 128);
    // Per-clip temporal EMA (attack faster than decay)
    if (!st.waveSmoothed || st.waveSmoothed.length !== raw.length) {
      st.waveSmoothed = new Float32Array(raw);
    }
    const k = Math.min(1, (1 - Math.max(0, Math.min(0.95, cfg.smoothing))) * 2.4);
    for (let i = 0; i < raw.length; i++) {
      const prev = st.waveSmoothed[i];
      const coeff = Math.abs(raw[i]) > Math.abs(prev) ? Math.min(1, k * 2.5) : k;
      st.waveSmoothed[i] = prev + (raw[i] - prev) * coeff;
    }
    const sm = st.waveSmoothed;
    pts = Array.from(sm).map((v, i) => [(i / Math.max(1, sm.length - 1)) * w, cy - v * amp] as [number, number]);
  } else {
    const count = Math.max(24, cfg.barCount);
    const target = sampleBand(frame.freqData!, frame.sampleRateHz, frame.analyserFftSize, cfg, count);
    const values = smoothValues(st, target, cfg.smoothing);
    pts = [];
    for (let i = 0; i < count; i++) {
      pts.push([(i / (count - 1)) * w, cy - Math.pow(values[i], 0.9) * amp]);
    }
  }

  // Shared gradients
  const hGrad = ctx.createLinearGradient(0, 0, w, 0);
  colors.forEach((c, i) => hGrad.addColorStop(i / Math.max(1, colors.length - 1), c));
  const vGrad = ctx.createLinearGradient(0, cy - amp, 0, cy + amp);
  vGrad.addColorStop(0, rgba(colors[0] ?? '#a78bfa', 0.65));
  vGrad.addColorStop(0.55, rgba(colors[Math.floor(colors.length / 2)] ?? '#e879f9', 0.35));
  vGrad.addColorStop(1, rgba(colors[colors.length - 1] ?? '#f472b6', 0.08));

  const strokeCurve = (points: Array<[number, number]>, alpha = 1) => {
    if (points.length < 2) return;
    ctx.globalAlpha = alpha * cfg.fillOpacity;
    ctx.beginPath();
    buildSmoothPath(ctx, points);
    ctx.strokeStyle = hGrad;
    ctx.lineWidth = cfg.lineWidth;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    if (cfg.glow > 0) {
      ctx.shadowColor = colors[colors.length - 1];
      ctx.shadowBlur = cfg.glow * 26;
    }
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.globalAlpha = cfg.fillOpacity;
  };

  if (waveStyle === 'filled') {
    // Area fill between curve and center line + thin glowing outline
    ctx.save();
    ctx.beginPath();
    buildSmoothPath(ctx, pts);
    ctx.lineTo(w, cy);
    ctx.lineTo(0, cy);
    ctx.closePath();
    ctx.fillStyle = vGrad;
    ctx.globalAlpha = cfg.fillOpacity;
    ctx.fill();
    ctx.restore();
    strokeCurve(pts, 1);
  } else if (waveStyle === 'mirror') {
    const mirroredPts = pts.map(([x, y]) => [x, cy + (cy - y)] as [number, number]);
    strokeCurve(pts, 1);
    strokeCurve(mirroredPts, 0.65);
  } else {
    // 'line' - classic oscilloscope
    strokeCurve(pts, 1);
  }

  // Optional bottom reflection (existing Mirrored toggle)
  if (cfg.mirrored) {
    ctx.save();
    ctx.globalAlpha = 0.3 * cfg.fillOpacity;
    ctx.translate(0, h);
    ctx.scale(1, -0.4);
    ctx.beginPath();
    buildSmoothPath(ctx, pts);
    ctx.strokeStyle = hGrad;
    ctx.lineWidth = cfg.lineWidth;
    ctx.stroke();
    ctx.restore();
    ctx.globalAlpha = cfg.fillOpacity;
  }
}

/** Build a smooth quadratic path through points (does not stroke/fill). */
function buildSmoothPath(ctx: CanvasRenderingContext2D, pts: Array<[number, number]>) {
  if (pts.length < 2) return;
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length - 1; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[i + 1];
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    ctx.quadraticCurveTo(x1, y1, mx, my);
  }
  ctx.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1]);
}

/* ---------------------- Preset: Particles ---------------------- */

function renderParticles(ctx: CanvasRenderingContext2D, w: number, h: number, frame: VisualizerFrame, st: ClipRenderState) {
  const { cfg } = frame;
  const energy = energyOf(frame);
  const target = Math.max(20, Math.min(600, cfg.particleCount));
  const cx = w / 2;
  const cy = h / 2;
  const maxR = Math.min(w, h) * 0.48;

  // Spawn to reach target count
  while (st.particles.length < target) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 40 + Math.random() * 140;
    st.particles.push({
      x: cx + Math.cos(angle) * 30,
      y: cy + Math.sin(angle) * 30,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      size: 1.5 + Math.random() * 3.5,
      life: 0,
      maxLife: 1.4 + Math.random() * 2.2,
      hueIdx: Math.random(),
    });
  }
  // Remove extras
  if (st.particles.length > target) st.particles.length = target;

  if (cfg.glow > 0) {
    ctx.shadowBlur = cfg.glow * 18;
  }

  const bandSample = sampleBand(frame.freqData!, frame.sampleRateHz, frame.analyserFftSize, cfg, 8);
  const beatPush = 1 + energy * 1.8;

  for (const p of st.particles) {
    p.life += frame.dt;
    if (p.life > p.maxLife) {
      // respawn
      const angle = Math.random() * Math.PI * 2;
      const speed = 40 + Math.random() * 160;
      p.x = cx;
      p.y = cy;
      p.vx = Math.cos(angle) * speed;
      p.vy = Math.sin(angle) * speed;
      p.life = 0;
      p.maxLife = 1.4 + Math.random() * 2.2;
      p.size = 1.5 + Math.random() * 3.5;
      p.hueIdx = Math.random();
    }
    // Audio-reactive outward force based on band slice
    const sliceIdx = Math.floor(((Math.atan2(p.y - cy, p.x - cx) + Math.PI) / (Math.PI * 2)) * 8);
    const sliceEnergy = bandSample[Math.min(7, sliceIdx)] ?? 0;
    const dx = p.x - cx;
    const dy = p.y - cy;
    const dist = Math.max(12, Math.hypot(dx, dy));
    p.vx += (dx / dist) * sliceEnergy * 900 * frame.dt;
    p.vy += (dy / dist) * sliceEnergy * 900 * frame.dt;
    p.vx *= 0.985;
    p.vy *= 0.985;
    p.x += p.vx * frame.dt * beatPush;
    p.y += p.vy * frame.dt * beatPush;

    if (dist > maxR) {
      p.life = p.maxLife + 1;
    }
    const alpha = Math.max(0, 1 - p.life / p.maxLife) * cfg.fillOpacity;
    const color = gradientAt(cfg.colors, p.hueIdx);
    ctx.fillStyle = rgba(color.startsWith('#') ? color : rgbToHex(color), alpha);
    ctx.shadowColor = color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size * (1 + energy * 0.8), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.shadowBlur = 0;

  // Beat shockwave
  if (energy > 0.55) {
    ctx.globalAlpha = Math.min(0.5, (energy - 0.55) * 1.6) * cfg.fillOpacity;
    ctx.strokeStyle = cfg.colors[0];
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, maxR * 0.4, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = cfg.fillOpacity;
  }
}

function rgbToHex(rgb: string): string {
  const m = rgb.match(/rgb\((\d+),(\d+),(\d+)\)/);
  if (!m) return '#e879f9';
  const toHex = (n: number) => n.toString(16).padStart(2, '0');
  return `#${toHex(Number(m[1]))}${toHex(Number(m[2]))}${toHex(Number(m[3]))}`;
}

/* ------------------------ Preset: Mesh 3D ------------------------ */

function renderMesh3D(ctx: CanvasRenderingContext2D, w: number, h: number, frame: VisualizerFrame, st: ClipRenderState) {
  const { cfg } = frame;
  const ROWS = 14;
  const COLS = Math.max(24, cfg.barCount);
  const target = sampleBand(frame.freqData!, frame.sampleRateHz, frame.analyserFftSize, cfg, COLS);
  const values = smoothValues(st, target, cfg.smoothing);

  // Push a new history row (front row) each frame
  st.meshRows.unshift(new Float32Array(values));
  while (st.meshRows.length > ROWS) st.meshRows.pop();

  const horizonY = h * 0.18;
  const baseY = h * 0.92;
  const camDepth = 1.1;

  const project = (col: number, row: number, amp: number): [number, number] => {
    const zT = row / (ROWS - 1); // 0 = nearest row
    const persp = 1 / (1 + camDepth * zT);
    const x = w / 2 + (col / (COLS - 1) - 0.5) * w * 1.15 * persp;
    const y = horizonY + (baseY - horizonY) * persp - amp * (baseY - horizonY) * 0.55 * persp;
    return [x, y];
  };

  // Draw rows from back to front
  for (let row = st.meshRows.length - 1; row >= 0; row--) {
    const rowData = st.meshRows[row];
    const zT = row / (ROWS - 1);
    const depthFade = 1 - zT * 0.75;
    ctx.globalAlpha = cfg.fillOpacity * depthFade;
    ctx.lineWidth = Math.max(0.6, cfg.lineWidth * (1 - zT * 0.6));

    // Wireframe row line
    ctx.beginPath();
    for (let col = 0; col < COLS; col++) {
      const amp = Math.pow(rowData[col] ?? 0, 0.85);
      const [x, y] = project(col, row, amp);
      if (col === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    const color = gradientAt(cfg.colors, 1 - zT);
    ctx.strokeStyle = color;
    if (cfg.glow > 0 && row < 4) {
      ctx.shadowColor = color;
      ctx.shadowBlur = cfg.glow * 16;
    } else {
      ctx.shadowBlur = 0;
    }
    ctx.stroke();

    // Vertical posts every few columns for structure
    for (let col = 0; col < COLS; col += Math.max(1, Math.floor(COLS / 24))) {
      const amp = Math.pow(rowData[col] ?? 0, 0.85);
      const [x, y] = project(col, row, amp);
      const [bx, by] = project(col, row, 0);
      ctx.globalAlpha = cfg.fillOpacity * depthFade * 0.4;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(bx, by);
      ctx.strokeStyle = color;
      ctx.stroke();
    }
  }
  ctx.shadowBlur = 0;
  ctx.globalAlpha = cfg.fillOpacity;
}

/* ---------------------- Preset: Lyric Ring (VFX) ---------------------- */

/**
 * Signature "remix visualizer" VFX (as seen in Vietnamese-bounce style music
 * videos such as Pyramids & Paradox 2K26): a glowing neon ring around the
 * subject with lyrics scrolling along it, FFT-driven spikes, a white flash on
 * every detected beat and rising fire embers. Fully audio-reactive.
 */
function renderLyricRing(ctx: CanvasRenderingContext2D, w: number, h: number, frame: VisualizerFrame, st: ClipRenderState) {
  const { cfg, dt, energy } = frame;
  const colors = cfg.colors;
  const cx = w / 2;
  const cy = h / 2;
  const minDim = Math.min(w, h);
  const bassEnergy = energyOf(frame);

  /* ---------- Beat flash envelope ---------- */
  // Adaptive onset trigger: compare energy against a decaying peak-hold
  st.ringPeakHold = Math.max(bassEnergy, st.ringPeakHold - dt * 1.6);
  const onset = bassEnergy > 0.42 && bassEnergy >= st.ringPeakHold * 0.96;
  if (onset) {
    st.ringFlash = Math.min(1, st.ringFlash + (bassEnergy - 0.3) * 1.9);
  }
  // Exponential decay
  st.ringFlash *= Math.pow(0.0025, dt);

  /* ---------- Spin accumulation (time-based) ---------- */
  const spinSec = cfg.ringSpinSec === 0 || cfg.ringSpinSec === undefined ? 14 : cfg.ringSpinSec;
  st.ringSpin += ((Math.PI * 2) / spinSec) * dt * (1 + bassEnergy * 1.4);

  /* ---------- Radius / pulse ---------- */
  const baseR = minDim * clamp(cfg.ringRadiusPct ?? 0.3, 0.08, 0.46);
  const pulse = 1 + bassEnergy * 0.075 + st.ringFlash * 0.05;
  const R = baseR * pulse;

  /* ---------- Fire embers (behind the ring) ---------- */
  drawEmbers(ctx, w, h, frame, st);

  /* ---------- FFT spikes around the ring ---------- */
  const spikeAmt = clamp(cfg.ringSpikes ?? 0.7, 0, 1);
  if (spikeAmt > 0.01 && frame.freqData) {
    const count = Math.max(48, cfg.barCount);
    const target = sampleBand(frame.freqData, frame.sampleRateHz, frame.analyserFftSize, cfg, count);
    const values = smoothValues(st, target, cfg.smoothing);
    const maxLen = minDim * 0.11 * spikeAmt * (0.75 + bassEnergy * 0.6);
    ctx.save();
    ctx.lineCap = 'round';
    for (let i = 0; i < count; i++) {
      const v = Math.pow(values[i], 0.85);
      const len = v * maxLen;
      if (len < 1.5) continue;
      const angle = st.ringSpin * 0.5 + (i / count) * Math.PI * 2;
      const x1 = cx + Math.cos(angle) * (R + 2);
      const y1 = cy + Math.sin(angle) * (R + 2);
      const x2 = cx + Math.cos(angle) * (R + 2 + len);
      const y2 = cy + Math.sin(angle) * (R + 2 + len);
      ctx.strokeStyle = gradientAt(colors, i / count);
      ctx.globalAlpha = cfg.fillOpacity * (0.5 + v * 0.5);
      ctx.lineWidth = Math.max(1.5, minDim * 0.006);
      if (cfg.glow > 0) {
        ctx.shadowColor = colors[0];
        ctx.shadowBlur = cfg.glow * 14 * (0.4 + v);
      }
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    ctx.restore();
  }

  /* ---------- The glowing ring (soft outer + bright core) ---------- */
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  // Soft halo pass
  ctx.globalAlpha = cfg.fillOpacity * (0.55 + st.ringFlash * 0.45);
  ctx.strokeStyle = gradientAt(colors, 0.5);
  ctx.lineWidth = Math.max(4, minDim * 0.014) * (1 + st.ringFlash * 0.8);
  if (cfg.glow > 0) {
    ctx.shadowColor = colors[0];
    ctx.shadowBlur = cfg.glow * 46 * (1 + st.ringFlash);
  }
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.stroke();
  // Bright thin core pass
  ctx.globalAlpha = cfg.fillOpacity;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(1.2, minDim * 0.0035);
  ctx.shadowBlur = cfg.glow * 10;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  /* ---------- Lyrics scrolling around the ring ---------- */
  drawRingText(ctx, w, h, frame, st, R);

  /* ---------- Center pulse glow ---------- */
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const glowR = R * (0.55 + bassEnergy * 0.25);
  const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, glowR);
  grad.addColorStop(0, rgba(colors[colors.length - 1], 0.20 * cfg.fillOpacity + st.ringFlash * 0.16));
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, glowR, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  /* ---------- Beat flash (full-frame white wash) ---------- */
  const flashAmt = cfg.beatFlash ?? 0.55;
  if (flashAmt > 0.01 && st.ringFlash > 0.02) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = Math.min(0.55, st.ringFlash * flashAmt * 0.5);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }
}

/** Repeated text drawn character-by-character along the ring circumference. */
function drawRingText(ctx: CanvasRenderingContext2D, w: number, h: number, frame: VisualizerFrame, st: ClipRenderState, R: number) {
  const { cfg } = frame;
  const raw = (cfg.ringText ?? '').trim();
  if (!raw) return;
  const minDim = Math.min(w, h);
  const fontSize = Math.max(10, minDim * 0.052);
  const font = `700 ${fontSize}px ${resolveCanvasFont()}`;
  ctx.save();
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Repeat text to fill the circumference
  const circumference = 2 * Math.PI * R;
  const sampleWidth = ctx.measureText(raw).width || 1;
  const repeats = Math.max(1, Math.round(circumference / sampleWidth));
  const text = raw.repeat(repeats);
  const chars = [...text];
  const totalW = ctx.measureText(text).width;
  const perChar = totalW / chars.length;
  const arcPerChar = (perChar / circumference) * Math.PI * 2;

  const colorCore = '#ffffff';
  const colorOuter = gradientAt(cfg.colors, 0.5);

  for (let i = 0; i < chars.length; i++) {
    const angle = st.ringSpin + (i + 0.5) * arcPerChar - Math.PI / 2;
    ctx.save();
    ctx.translate(ringX(w, R, angle), ringY(h, R, angle));
    ctx.rotate(angle + Math.PI / 2);
    if (cfg.glow > 0) {
      ctx.shadowColor = colorOuter;
      ctx.shadowBlur = cfg.glow * 22;
    }
    ctx.fillStyle = colorCore;
    ctx.globalAlpha = cfg.fillOpacity * 0.96;
    ctx.fillText(chars[i], 0, 0);
    ctx.restore();
  }
  ctx.restore();
}

function ringX(w: number, R: number, angle: number): number {
  return w / 2 + Math.cos(angle) * R;
}
function ringY(h: number, R: number, angle: number): number {
  return h / 2 + Math.sin(angle) * R;
}
function resolveCanvasFont(): string {
  if (typeof document !== 'undefined') {
    const body = getComputedStyle(document.body).fontFamily;
    if (body) return body;
  }
  return 'sans-serif';
}

/** Rising fire embers along the bottom of the frame. */
function drawEmbers(ctx: CanvasRenderingContext2D, w: number, h: number, frame: VisualizerFrame, st: ClipRenderState) {
  const { cfg, dt, energy } = frame;
  const amt = clamp(cfg.ringEmbers ?? 0.5, 0, 1);
  if (amt <= 0.01) {
    st.embers = [];
    return;
  }
  const target = Math.round(amt * 90);
  const colors = cfg.colors;
  const boost = 1 + energy * 1.6;

  while (st.embers.length < target) {
    st.embers.push({
      x: Math.random() * w,
      y: h + Math.random() * h * 0.3,
      vx: (Math.random() - 0.5) * 22,
      vy: -(30 + Math.random() * 95),
      size: 1.2 + Math.random() * 3.2,
      life: 0,
      maxLife: 2.2 + Math.random() * 3.2,
      wobble: Math.random() * Math.PI * 2,
      wobbleSpeed: 1.2 + Math.random() * 2.4,
    });
  }
  if (st.embers.length > target) st.embers.length = target;

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  if (cfg.glow > 0) ctx.shadowBlur = cfg.glow * 12;
  for (const e of st.embers) {
    e.life += dt;
    if (e.life > e.maxLife || e.y < -20) {
      // respawn at bottom
      e.x = Math.random() * w;
      e.y = h + Math.random() * h * 0.2;
      e.vy = -(30 + Math.random() * 95);
      e.vx = (Math.random() - 0.5) * 22;
      e.life = 0;
      e.maxLife = 2.2 + Math.random() * 3.2;
      e.size = 1.2 + Math.random() * 3.2;
    }
    e.wobble += e.wobbleSpeed * dt;
    e.x += (e.vx + Math.sin(e.wobble) * 26) * dt * boost;
    e.y += e.vy * dt * boost;
    const lifeT = e.life / e.maxLife;
    const alpha = Math.max(0, (1 - lifeT) * (0.35 + energy * 0.5)) * cfg.fillOpacity;
    const color = gradientAt(colors, 1 - lifeT);
    ctx.fillStyle = rgba(color.startsWith('#') ? color : rgbToHex(color), alpha);
    ctx.shadowColor = color;
    ctx.beginPath();
    ctx.arc(e.x, e.y, e.size * (1 + energy * 0.7), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/* ---------------------------- Utilities ---------------------------- */

function energyOf(frame: VisualizerFrame): number {
  return Math.min(1, frame.energy);
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.arcTo(x + w, y, x + w, y + rr, rr);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + rr);
  ctx.arcTo(x, y, x + rr, y, rr);
  ctx.closePath();
}
