'use client';

import { VisualizerConfig } from './types';
import { drawHeartFlare, drawStar4, glowDot, heartPath } from './vfx';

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
  /** Sparkles: star flares */
  sparks: Spark[];
  /** Sparkles: peak-hold for onset detection */
  sparkPeak: number;
  /** EQ tower: per-column peak caps */
  peaks: Float32Array;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  life: number;
  maxLife: number;
  rot: number;
  spin: number;
  hueIdx: number;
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
      sparks: [],
      sparkPeak: 0,
      peaks: new Float32Array(0),
    };
    states.set(clipId, st);
  }
  return st;
}

export function pruneVisualizerStates(live: Set<string>) {
  for (const id of states.keys()) if (!live.has(id)) states.delete(id);
}

export function resetVisualizerStates() {
  states.clear();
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
const bandPool = new Map<number, Float32Array>();

function bandBuffer(count: number): Float32Array {
  let b = bandPool.get(count);
  if (!b) {
    b = new Float32Array(count);
    bandPool.set(count, b);
  }
  return b;
}

let glowSmall: HTMLCanvasElement | null = null;
let glowBlur: HTMLCanvasElement | null = null;

/**
 * Cheap glow for shape-heavy presets: paint once into a quarter-resolution canvas, blur that tiny canvas,
 * add it back with `lighter`, then paint the crisp shapes on top. Replaces hundreds of per-shape shadowBlur calls.
 * `paint` must be a pure draw (no state updates) because it runs twice.
 */
function glowPass(ctx: CanvasRenderingContext2D, w: number, h: number, glow: number, paint: (g: CanvasRenderingContext2D) => void) {
  if (glow > 0.01 && typeof document !== 'undefined') {
    const k = 0.25;
    const gw = Math.max(8, Math.ceil(w * k));
    const gh = Math.max(8, Math.ceil(h * k));
    if (!glowSmall) {
      glowSmall = document.createElement('canvas');
      glowBlur = document.createElement('canvas');
    }
    const a = glowSmall;
    const b = glowBlur!;
    if (a.width !== gw || a.height !== gh) {
      a.width = gw;
      a.height = gh;
      b.width = gw;
      b.height = gh;
    }
    const ga = a.getContext('2d');
    const gb = b.getContext('2d');
    if (ga && gb) {
      ga.setTransform(1, 0, 0, 1, 0, 0);
      ga.clearRect(0, 0, gw, gh);
      ga.setTransform(k, 0, 0, k, 0, 0);
      ga.globalAlpha = 1;
      paint(ga);
      gb.clearRect(0, 0, gw, gh);
      gb.filter = `blur(${Math.max(1, glow * 5)}px)`;
      gb.drawImage(a, 0, 0);
      gb.filter = 'none';
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = Math.min(1, ctx.globalAlpha * (0.5 + glow));
      ctx.drawImage(b, 0, 0, w, h);
      ctx.restore();
    }
  }
  paint(ctx);
}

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
  const out = bandBuffer(count);
  out.fill(0);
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
    case 'sparkles':
      renderSparkles(ctx, w, h, frame, st);
      break;
    case 'eqTower':
      renderEqTower(ctx, w, h, frame, st);
      break;
    case 'hud':
      renderHud(ctx, w, h, frame, st);
      break;
    case 'ticker':
      renderTicker(ctx, w, h, frame, st);
      break;
    case 'frame':
      renderFrameOverlay(ctx, w, h, frame, st);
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
  glowPass(ctx, w, h, cfg.glow, (g) => {
  for (let i = 0; i < count; i++) {
    const v = Math.pow(values[i], 0.85);
    const bh = Math.max(2, v * maxH);
    const x = spacing + i * (bw + spacing);
    const y = h - bh;
    const color = gradientAt(colors, i / count);
    g.fillStyle = color;
    roundRect(g, x, y, bw, bh, Math.min(cfg.cornerRadius, bw / 2));
    g.fill();

    if (cfg.mirrored) {
      const mh = Math.min(h * 0.35, bh * 0.35);
      g.globalAlpha = cfg.fillOpacity * 0.35;
      g.fillStyle = color;
      roundRect(g, x, h, bw, mh, Math.min(cfg.cornerRadius, bw / 2));
      g.fill();
      g.globalAlpha = cfg.fillOpacity;
    }
  }
  });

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

  glowPass(ctx, w, h, cfg.glow, (g) => {
  for (let i = 0; i < count; i++) {
    const v = Math.pow(values[i], 0.9);
    const angle = rot + (i / count) * Math.PI * 2;
    const len = Math.max(3, v * maxLen);
    const x1 = cx + Math.cos(angle) * baseR;
    const y1 = cy + Math.sin(angle) * baseR;
    const x2 = cx + Math.cos(angle) * (baseR + len);
    const y2 = cy + Math.sin(angle) * (baseR + len);
    const color = gradientAt(cfg.colors, i / count);
    g.strokeStyle = color;
    g.lineWidth = Math.max(1.5, ((Math.PI * 2 * baseR) / count) * 0.62);
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(x1, y1);
    g.lineTo(x2, y2);
    g.stroke();

    if (cfg.mirrored) {
      const x3 = cx + Math.cos(angle) * (baseR - Math.min(baseR * 0.55, len * 0.4));
      const y3 = cy + Math.sin(angle) * (baseR - Math.min(baseR * 0.55, len * 0.4));
      g.globalAlpha = 0.4 * cfg.fillOpacity;
      g.beginPath();
      g.moveTo(x1, y1);
      g.lineTo(x3, y3);
      g.stroke();
      g.globalAlpha = cfg.fillOpacity;
    }
  }
  });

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

/* ---------------------- Preset: Sparkles ---------------------- */

function newSpark(w: number, h: number, burst: boolean, cx: number, cy: number): Spark {
  const angle = Math.random() * Math.PI * 2;
  const speed = burst ? 60 + Math.random() * 260 : Math.random() * 18;
  return {
    x: burst ? cx : Math.random() * w,
    y: burst ? cy : Math.random() * h,
    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed - (burst ? 0 : 6),
    size: Math.min(w, h) * (0.012 + Math.random() * 0.03),
    life: 0,
    maxLife: 0.7 + Math.random() * 1.1,
    rot: Math.random() * Math.PI,
    spin: (Math.random() - 0.5) * 2.4,
    hueIdx: Math.random(),
  };
}

/** 4-point star flares: ambient twinkles plus a burst on every detected beat. */
function renderSparkles(ctx: CanvasRenderingContext2D, w: number, h: number, frame: VisualizerFrame, st: ClipRenderState) {
  const { cfg, dt } = frame;
  const energy = energyOf(frame);
  st.sparkPeak = Math.max(energy, st.sparkPeak - dt * 1.6);
  const onset = energy > 0.4 && energy >= st.sparkPeak * 0.96;
  const cap = Math.max(20, Math.min(600, cfg.particleCount));

  if (onset && st.sparks.length < cap * 2) {
    const n = Math.round(cap * 0.08 * (0.5 + energy));
    // Bursts erupt from random points so they scatter across the frame
    const bx = w * (0.15 + Math.random() * 0.7);
    const by = h * (0.2 + Math.random() * 0.6);
    for (let i = 0; i < n; i++) st.sparks.push(newSpark(w, h, true, bx, by));
  }
  // Ambient twinkle trickle
  const ambient = Math.round(cap * 0.12);
  let alive = 0;
  for (const s of st.sparks) if (s.maxLife > 0 && s.vx * s.vx + s.vy * s.vy < 400) alive++;
  if (alive < ambient) st.sparks.push(newSpark(w, h, false, 0, 0));

  ctx.save();
  for (let i = st.sparks.length - 1; i >= 0; i--) {
    const s = st.sparks[i];
    s.life += dt;
    if (s.life > s.maxLife) {
      st.sparks.splice(i, 1);
      continue;
    }
    s.vx *= Math.pow(0.12, dt);
    s.vy *= Math.pow(0.12, dt);
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.rot += s.spin * dt;
    const lt = s.life / s.maxLife;
    const twinkle = Math.sin(lt * Math.PI); // grow then shrink
    const color = gradientAt(cfg.colors, s.hueIdx);
    const draw = cfg.sparkShape === 'heart' ? drawHeartFlare : drawStar4;
    draw(
      ctx,
      s.x,
      s.y,
      s.size * (0.4 + twinkle * (1 + energy * 0.8)) * (cfg.sparkShape === 'heart' ? 1.4 : 1),
      color.startsWith('#') ? color : rgbToHex(color),
      twinkle * cfg.fillOpacity,
      s.rot
    );
  }
  ctx.restore();
}

/* ---------------------- Preset: EQ Tower ---------------------- */

const TOWER_PALETTE = ['#22ff6e', '#ffe14a', '#ff9a1f', '#ff2d55', '#2dd4ff', '#b45cff'];

/** Segmented multi-colour LED columns (arcade equalizer tower). */
function renderEqTower(ctx: CanvasRenderingContext2D, w: number, h: number, frame: VisualizerFrame, st: ClipRenderState) {
  const { cfg, dt } = frame;
  const cols = Math.max(4, Math.min(32, Math.round(cfg.barCount / 4)));
  const target = sampleBand(frame.freqData!, frame.sampleRateHz, frame.analyserFftSize, cfg, cols);
  const values = smoothValues(st, target, cfg.smoothing);
  if (st.peaks.length !== cols) st.peaks = new Float32Array(cols);

  const gap = Math.max(2, cfg.barSpacing * 2);
  const colW = (w - gap * (cols + 1)) / cols;
  const segs = 16;
  const segGap = Math.max(1.5, h * 0.004);
  const segH = (h * 0.96 - segGap * (segs - 1)) / segs;
  const palette = cfg.colors.length >= 4 ? cfg.colors : TOWER_PALETTE;

  const lits: number[] = [];
  for (let c = 0; c < cols; c++) {
    const v = Math.min(1, Math.pow(values[c], 0.8) * (0.6 + cfg.sensitivity * 0.5));
    lits.push(Math.round(v * segs));
    st.peaks[c] = Math.max(st.peaks[c] - dt * 0.7, v);
  }
  glowPass(ctx, w, h, cfg.glow, (g) => {
    for (let c = 0; c < cols; c++) {
      const lit = lits[c];
      const x = gap + c * (colW + gap);
      const color = palette[c % palette.length];
      g.fillStyle = color;
      for (let s = 0; s < segs; s++) {
        const y = h * 0.98 - (s + 1) * segH - s * segGap;
        g.globalAlpha = s < lit ? cfg.fillOpacity : cfg.fillOpacity * 0.08;
        roundRect(g, x, y, colW, segH, Math.min(cfg.cornerRadius, segH / 2));
        g.fill();
      }
      // Peak-hold cap
      const ps = Math.min(segs - 1, Math.round(st.peaks[c] * segs));
      if (ps > lit) {
        g.globalAlpha = cfg.fillOpacity;
        g.fillStyle = '#ffffff';
        roundRect(g, x, h * 0.98 - (ps + 1) * segH - ps * segGap, colW, segH * 0.5, 1);
        g.fill();
      }
    }
  });
}

/* ---------------------- Preset: Ticker ---------------------- */

/** Scrolling marquee band along the lower edge: colors[0] = band, colors[1] = text. */
function renderTicker(ctx: CanvasRenderingContext2D, w: number, h: number, frame: VisualizerFrame, st: ClipRenderState) {
  const { cfg } = frame;
  const energy = energyOf(frame);
  const bandH = Math.max(24, h * 0.075);
  const y = h * 0.86;
  const band = cfg.colors[0] ?? '#e11d2e';
  const textColor = cfg.colors[1] ?? '#ffffff';

  ctx.save();
  ctx.globalAlpha = cfg.fillOpacity;
  ctx.fillStyle = band;
  ctx.fillRect(0, y, w, bandH);
  // thin accent rails above and below
  ctx.fillStyle = '#000000';
  ctx.globalAlpha = cfg.fillOpacity * 0.85;
  ctx.fillRect(0, y - bandH * 0.1, w, bandH * 0.06);
  ctx.fillRect(0, y + bandH + bandH * 0.04, w, bandH * 0.06);
  // beat flash on the band
  if (energy > 0.3) {
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = Math.min(0.4, (energy - 0.3) * 0.8) * cfg.fillOpacity;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, y, w, bandH);
    ctx.globalCompositeOperation = 'source-over';
  }

  const text = (cfg.ringText || 'LAY REMIX  ') + '   ';
  ctx.font = `800 ${Math.round(bandH * 0.56)}px ${resolveCanvasFont()}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = textColor;
  ctx.globalAlpha = cfg.fillOpacity;
  const unit = Math.max(40, ctx.measureText(text).width);
  const offset = (st.rotation * 420) % unit;
  ctx.beginPath();
  ctx.rect(0, y, w, bandH);
  ctx.clip();
  for (let x = -offset; x < w; x += unit) ctx.fillText(text, x, y + bandH / 2 + bandH * 0.03);
  ctx.restore();
}

/* ---------------------- Preset: Frame ---------------------- */

/** Overlay frames: letterbox bars, corner brackets, neon square, pulsing heart, glitch beat bars. */
function renderFrameOverlay(ctx: CanvasRenderingContext2D, w: number, h: number, frame: VisualizerFrame, st: ClipRenderState) {
  void st;
  const { cfg, t } = frame;
  const energy = energyOf(frame);
  const minDim = Math.min(w, h);
  const c0 = cfg.colors[0] ?? '#ffffff';
  const c1 = cfg.colors[1] ?? c0;
  const lw = Math.max(1.5, cfg.lineWidth * (minDim / 540));
  const glow = (c: string, k = 1) => {
    if (cfg.glow > 0) {
      ctx.shadowColor = c;
      ctx.shadowBlur = cfg.glow * 22 * k;
    }
  };

  switch (cfg.frameStyle ?? 'letterbox') {
    case 'letterbox': {
      const bar = h * 0.075;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, w, bar);
      ctx.fillRect(0, h - bar, w, bar);
      ctx.fillStyle = c0;
      glow(c0, 0.6);
      ctx.fillRect(0, bar, w, lw * (0.8 + energy));
      ctx.fillRect(0, h - bar - lw * (0.8 + energy), w, lw * (0.8 + energy));
      break;
    }
    case 'brackets': {
      const inset = minDim * (0.045 - energy * 0.01);
      const len = minDim * 0.09;
      ctx.strokeStyle = c0;
      ctx.lineWidth = lw;
      ctx.lineCap = 'square';
      glow(c0);
      const corner = (x: number, y: number, dx: number, dy: number) => {
        ctx.beginPath();
        ctx.moveTo(x + dx * len, y);
        ctx.lineTo(x, y);
        ctx.lineTo(x, y + dy * len);
        ctx.stroke();
      };
      corner(inset, inset, 1, 1);
      corner(w - inset, inset, -1, 1);
      corner(inset, h - inset, 1, -1);
      corner(w - inset, h - inset, -1, -1);
      break;
    }
    case 'square': {
      const side = minDim * (0.74 + energy * 0.02);
      const x = (w - side) / 2;
      const y = (h - side) / 2;
      ctx.lineJoin = 'round';
      for (let i = 0; i < 2; i++) {
        const pad = i * minDim * 0.022;
        ctx.strokeStyle = i === 0 ? c0 : c1;
        ctx.lineWidth = lw * (i === 0 ? 1.6 : 0.8);
        glow(ctx.strokeStyle as string, i === 0 ? 1.4 : 0.8);
        roundRect(ctx, x - pad, y - pad, side + pad * 2, side + pad * 2, minDim * 0.02);
        ctx.stroke();
      }
      break;
    }
    case 'heart': {
      const size = minDim * (0.3 + energy * 0.025);
      ctx.lineJoin = 'round';
      for (let i = 0; i < 2; i++) {
        ctx.strokeStyle = i === 0 ? c0 : c1;
        ctx.lineWidth = lw * (i === 0 ? 1.8 : 0.8);
        glow(ctx.strokeStyle as string, i === 0 ? 1.5 : 0.8);
        heartPath(ctx, w / 2, h / 2, size * (1 + i * 0.07));
        ctx.stroke();
      }
      break;
    }
    case 'beatBars': {
      const n = Math.floor(t * 14);
      const rnd = (k: number) => {
        const x = Math.sin(n * 91.7 + k * 12.9898) * 43758.5453;
        return x - Math.floor(x);
      };
      const hh = h * (0.025 + energy * 0.055);
      ctx.fillStyle = c0;
      ctx.fillRect(0, 0, w, hh * (0.6 + rnd(1)));
      ctx.fillRect(0, h - hh * (0.6 + rnd(2)), w, hh * (0.6 + rnd(2)));
      ctx.fillStyle = c1;
      ctx.fillRect(w * rnd(3), 0, w * 0.2 * rnd(4), hh * 0.5);
      ctx.fillRect(w * rnd(5), h - hh * 0.5, w * 0.2 * rnd(6), hh * 0.5);
      break;
    }
  }
  ctx.shadowBlur = 0;
}

/* ---------------------- Preset: HUD ---------------------- */

/** "Title + thin bar" lockup: a hairline with a live mini-EQ in the middle, corner EQ clusters and ticks. */
function renderHud(ctx: CanvasRenderingContext2D, w: number, h: number, frame: VisualizerFrame, st: ClipRenderState) {
  const { cfg } = frame;
  const n = 24;
  const target = sampleBand(frame.freqData!, frame.sampleRateHz, frame.analyserFftSize, cfg, n);
  const values = smoothValues(st, target, cfg.smoothing);
  const c0 = cfg.colors[0];
  const c1 = gradientAt(cfg.colors, 1);
  const minDim = Math.min(w, h);
  const lw = Math.max(1, minDim * 0.0025);

  glowPass(ctx, w, h, cfg.glow * 0.6, (g) => {
  const miniEq = (g: CanvasRenderingContext2D, x: number, y: number, count: number, bw: number, maxH: number, from: number, flip: boolean) => {
    for (let i = 0; i < count; i++) {
      const v = Math.pow(values[(from + i) % n], 0.85);
      const bh = Math.max(lw * 2, v * maxH);
      g.fillStyle = gradientAt(cfg.colors, i / Math.max(1, count - 1));
      g.fillRect(x + i * bw * 1.7, flip ? y : y - bh, bw, bh);
    }
  };

  // Hairline across the lower third, broken by a centre cluster
  const ly = h * 0.78;
  const gapW = minDim * 0.16;
  g.fillStyle = c0;
  g.globalAlpha = cfg.fillOpacity * 0.7;
  g.fillRect(w * 0.1, ly, w * 0.4 - gapW / 2 - w * 0.1, lw);
  g.fillRect(w * 0.5 + gapW / 2, ly, w * 0.4 - gapW / 2, lw);
  g.globalAlpha = cfg.fillOpacity;
  // end ticks
  g.fillStyle = c1;
  g.fillRect(w * 0.1, ly - lw * 3, lw * 1.5, lw * 7);
  g.fillRect(w * 0.9 - lw * 1.5, ly - lw * 3, lw * 1.5, lw * 7);
  // centre mini EQ
  const bw = Math.max(2, minDim * 0.006);
  const cw = 12 * bw * 1.7;
  miniEq(g, w / 2 - cw / 2, ly + lw * 4, 12, bw, minDim * 0.06, 0, false);
  miniEq(g, w / 2 - cw / 2, ly - lw * 2 + lw, 12, bw, minDim * 0.03, 6, true);

  // Corner mini-EQs (bottom-left, top-right)
  const m = minDim * 0.04;
  miniEq(g, m, h - m, 8, bw * 1.4, minDim * 0.07, 2, false);
  miniEq(g, w - m - 8 * bw * 1.4 * 1.7, m + minDim * 0.07, 8, bw * 1.4, minDim * 0.07, 10, false);
  });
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
    const color = quantColor(cfg.colors, p.hueIdx);
    glowDot(ctx, p.x, p.y, p.size * (1 + energy * 0.8) * (cfg.glow > 0 ? 1 : 0.7), color, alpha);
  }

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

/** Colour from the palette snapped to 8 steps so sprite caches stay small. */
function quantColor(colors: string[], t: number): string {
  const c = gradientAt(colors, Math.round(t * 7) / 7);
  return c.startsWith('#') ? c : rgbToHex(c);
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
    const color = quantColor(colors, 1 - lifeT);
    glowDot(ctx, e.x, e.y, e.size * (1 + energy * 0.7), color, alpha);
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
