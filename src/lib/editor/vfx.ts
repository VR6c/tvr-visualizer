'use client';

import { TimelineClip } from './types';

/**
 * Shared VFX helpers: beat envelope (punch / flash / RGB split), 4-point star flares,
 * glint sweep for text, and the audio-reactive fire aura built from a subject silhouette.
 */

/* ------------------------------ Beat envelope ------------------------------ */

interface BeatState {
  lastT: number;
  prev: number;
  avg: number;
  env: number;
  lastBeatT: number;
}

const beatStates = new Map<string, BeatState>();

const KICK_MIN_HZ = 20;
const KICK_MAX_HZ = 150;

export type EnergyProvider = (minHz: number, maxHz: number) => number;

/**
 * Per-clip beat envelope 0..1: instant attack on a kick onset, exponential decay.
 * Driven by project time so it is stable between preview and export.
 */
export function beatEnvelope(clipId: string, t: number, energyProvider?: EnergyProvider): number {
  if (!energyProvider) return 0;
  let st = beatStates.get(clipId);
  if (!st) {
    st = { lastT: t, prev: 0, avg: 0, env: 0, lastBeatT: -10 };
    beatStates.set(clipId, st);
  }
  const dt = t - st.lastT;
  if (dt < 0 || dt > 0.5) {
    st.env = 0;
    st.prev = 0;
    st.lastBeatT = -10;
  } else {
    st.env *= Math.pow(0.0008, dt);
  }
  st.lastT = t;
  if (dt === 0) return st.env;

  const e = Math.min(1, energyProvider(KICK_MIN_HZ, KICK_MAX_HZ));
  const rising = e - st.prev > 0.035;
  if (e > 0.3 && rising && e > st.avg * 1.25 && t - st.lastBeatT > 0.18) {
    st.env = Math.min(1, 0.55 + e * 0.6);
    st.lastBeatT = t;
  }
  st.avg += (e - st.avg) * Math.min(1, Math.max(0, dt) * 1.5);
  st.prev = e;
  return st.env;
}

export function disposeVfxState(clipId: string) {
  beatStates.delete(clipId);
  fireStates.delete(clipId);
}

export function pruneVfxState(live: Set<string>) {
  for (const id of beatStates.keys()) if (!live.has(id)) beatStates.delete(id);
  for (const id of fireStates.keys()) if (!live.has(id)) fireStates.delete(id);
}

export function resetVfxState() {
  beatStates.clear();
  fireStates.clear();
}

/* ------------------------------ Sprites ------------------------------ */

/**
 * Glow is baked into cached sprites once per colour; drawing them is a plain drawImage.
 * (Per-shape shadowBlur is by far the most expensive Canvas2D operation.)
 */
const spriteCache = new Map<string, HTMLCanvasElement>();
const SPRITE = 128;

function getSprite(key: string, draw: (g: CanvasRenderingContext2D, size: number) => void): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  let c = spriteCache.get(key);
  if (!c) {
    c = document.createElement('canvas');
    c.width = SPRITE;
    c.height = SPRITE;
    const g = c.getContext('2d');
    if (!g) return null;
    draw(g, SPRITE);
    spriteCache.set(key, c);
    if (spriteCache.size > 200) spriteCache.delete(spriteCache.keys().next().value as string);
  }
  return c;
}

/** Soft glowing dot (solid core + halo). `r` is the core radius. */
export function glowDot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, alpha: number) {
  if (alpha <= 0.01 || r <= 0.3) return;
  const sp = getSprite(`dot|${color}`, (g, n) => {
    const grad = g.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
    grad.addColorStop(0, color);
    grad.addColorStop(0.25, color);
    grad.addColorStop(0.55, `${toRgba(color, 0.35)}`);
    grad.addColorStop(1, toRgba(color, 0));
    g.fillStyle = grad;
    g.fillRect(0, 0, n, n);
  });
  if (!sp) return;
  const prev = ctx.globalAlpha;
  ctx.globalAlpha = prev * Math.min(1, alpha);
  const d = r * 4;
  ctx.drawImage(sp, x - d / 2, y - d / 2, d, d);
  ctx.globalAlpha = prev;
}

function toRgba(color: string, a: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(color);
  if (m) {
    const n = parseInt(m[1], 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }
  const rgb = /^rgba?\(([^)]+)\)/.exec(color);
  if (rgb) {
    const [r, g, b] = rgb[1].split(',').map((v) => parseFloat(v));
    return `rgba(${r},${g},${b},${a})`;
  }
  return color;
}

/* ------------------------------ Star flare ------------------------------ */

/** 4-point star flare with a soft core, drawn with additive blending. `r` is the arm length. */
export function drawStar4(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  color: string,
  alpha: number,
  rot = 0
) {
  if (alpha <= 0.01 || r <= 0.5) return;
  const sp = getSprite(`star|${color}`, (g, n) => {
    const R = n * 0.34;
    const inner = R * 0.14;
    g.translate(n / 2, n / 2);
    g.fillStyle = color;
    g.shadowColor = color;
    g.shadowBlur = R * 0.8;
    g.beginPath();
    g.moveTo(0, -R);
    g.quadraticCurveTo(inner, -inner, R, 0);
    g.quadraticCurveTo(inner, inner, 0, R);
    g.quadraticCurveTo(-inner, inner, -R, 0);
    g.quadraticCurveTo(-inner, -inner, 0, -R);
    g.closePath();
    g.fill();
    g.shadowBlur = 0;
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.arc(0, 0, Math.max(1.5, R * 0.1), 0, Math.PI * 2);
    g.fill();
  });
  if (!sp) return;
  const scale = r / (SPRITE * 0.34);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha *= Math.min(1, alpha);
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.drawImage(sp, (-SPRITE / 2) * scale, (-SPRITE / 2) * scale, SPRITE * scale, SPRITE * scale);
  ctx.restore();
}

/** Heart outline/fill path centred on (cx, cy) with half-width `size`. */
export function heartPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number) {
  const s = size;
  ctx.beginPath();
  ctx.moveTo(cx, cy + s * 0.9);
  ctx.bezierCurveTo(cx - s * 1.5, cy + s * 0.1, cx - s * 1.05, cy - s * 1.0, cx, cy - s * 0.35);
  ctx.bezierCurveTo(cx + s * 1.05, cy - s * 1.0, cx + s * 1.5, cy + s * 0.1, cx, cy + s * 0.9);
  ctx.closePath();
}

export function drawHeartFlare(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, alpha: number, rot = 0) {
  if (alpha <= 0.01 || r <= 0.5) return;
  const sp = getSprite(`heart|${color}`, (g, n) => {
    const R = n * 0.2;
    g.fillStyle = color;
    g.shadowColor = color;
    g.shadowBlur = R * 0.9;
    heartPath(g, n / 2, n / 2, R);
    g.fill();
  });
  if (!sp) return;
  const scale = r / (SPRITE * 0.4);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha *= Math.min(1, alpha);
  ctx.translate(x, y);
  ctx.rotate(rot * 0.15);
  ctx.drawImage(sp, (-SPRITE / 2) * scale, (-SPRITE / 2) * scale, SPRITE * scale, SPRITE * scale);
  ctx.restore();
}

/* ------------------------------ Text glint ------------------------------ */

let glintCanvas: HTMLCanvasElement | null = null;

/**
 * Draws a moving highlight band clipped to the glyphs of `line`, plus a star flare riding the band.
 * `ctx` must already be in the text clip's coordinate space (origin = text anchor, font set).
 */
export function drawTextGlint(
  ctx: CanvasRenderingContext2D,
  line: string,
  x: number,
  y: number,
  tw: number,
  fontSize: number,
  align: CanvasTextAlign,
  amount: number,
  t: number,
  energy: number
) {
  if (amount <= 0 || !line.trim() || typeof document === 'undefined') return;
  const padX = Math.ceil(fontSize * 0.4);
  const cw = Math.ceil(tw + padX * 2);
  const ch = Math.ceil(fontSize * 1.5);
  if (cw < 4 || cw > 8192) return;
  if (!glintCanvas) glintCanvas = document.createElement('canvas');
  if (glintCanvas.width !== cw || glintCanvas.height !== ch) {
    glintCanvas.width = cw;
    glintCanvas.height = ch;
  }
  const g = glintCanvas.getContext('2d');
  if (!g) return;

  const phase = ((t * (0.45 + energy * 0.4)) % 1.7) - 0.35; // sweep with a rest gap
  const bandX = phase * (cw + fontSize);
  const bandW = fontSize * 0.9;

  g.clearRect(0, 0, cw, ch);
  g.font = ctx.font;
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  g.fillStyle = '#fff';
  g.fillText(line, padX, ch / 2);
  g.globalCompositeOperation = 'source-in';
  const grad = g.createLinearGradient(bandX - bandW, 0, bandX + bandW, ch);
  grad.addColorStop(0, 'rgba(255,255,255,0)');
  grad.addColorStop(0.5, 'rgba(255,255,255,1)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, cw, ch);
  g.globalCompositeOperation = 'source-over';

  const left = align === 'center' ? -tw / 2 - padX : align === 'right' ? -tw - padX : -padX;
  ctx.save();
  ctx.shadowBlur = 0;
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha *= Math.min(1, amount);
  ctx.drawImage(glintCanvas, left, y - ch / 2);
  ctx.restore();

  // Star flare while the band is over the text
  const starX = left + padX + (bandX / (cw + fontSize)) * tw;
  const inside = phase > 0 && phase < 1.05;
  if (inside) {
    const pulse = Math.sin(Math.min(1, phase / 1.05) * Math.PI);
    ctx.save();
    drawStar4(ctx, starX, y - fontSize * 0.1, fontSize * (0.45 + 0.3 * pulse), '#ffffff', amount * pulse, t * 0.6);
    ctx.restore();
  }
}

/* ------------------------------ Fire aura ------------------------------ */

interface FireEmber {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  life: number;
  maxLife: number;
  wobble: number;
}

interface FireState {
  silhouette: HTMLCanvasElement;
  tints: HTMLCanvasElement[];
  embers: FireEmber[];
  lastT: number;
}

const fireStates = new Map<string, FireState>();
const FLAME_COLORS = ['#ffe9a0', '#ff9a1f', '#e02a0a'];
const FIRE_RES = 360;
const FIRE_LAYERS = 12;

function getFireState(clipId: string): FireState {
  let st = fireStates.get(clipId);
  if (!st) {
    st = {
      silhouette: document.createElement('canvas'),
      tints: FLAME_COLORS.map(() => document.createElement('canvas')),
      embers: [],
      lastT: 0,
    };
    fireStates.set(clipId, st);
  }
  return st;
}

/**
 * Audio-reactive flames hugging the alpha silhouette of `source`.
 * `ctx` is in the clip's transformed space; the source is centred with size dw x dh.
 * Drawn BEHIND the subject: call before drawing the source itself.
 */
export function drawFireAura(
  ctx: CanvasRenderingContext2D,
  clipId: string,
  source: CanvasImageSource,
  sw: number,
  sh: number,
  dw: number,
  dh: number,
  amount: number,
  energy: number,
  t: number
) {
  if (amount <= 0.01 || typeof document === 'undefined') return;
  const st = getFireState(clipId);
  const dt = st.lastT && t >= st.lastT ? Math.min(0.1, t - st.lastT) : 0.016;
  st.lastT = t;

  const rw = FIRE_RES;
  const rh = Math.max(8, Math.round((FIRE_RES * sh) / sw));
  if (st.silhouette.width !== rw || st.silhouette.height !== rh) {
    st.silhouette.width = rw;
    st.silhouette.height = rh;
    for (const c of st.tints) {
      c.width = rw;
      c.height = rh;
    }
  }
  const sctx = st.silhouette.getContext('2d');
  if (!sctx) return;
  sctx.clearRect(0, 0, rw, rh);
  sctx.filter = 'blur(3px)';
  sctx.drawImage(source, 0, 0, rw, rh);
  sctx.filter = 'none';
  st.tints.forEach((c, i) => {
    const tctx = c.getContext('2d');
    if (!tctx) return;
    tctx.globalCompositeOperation = 'source-over';
    tctx.clearRect(0, 0, rw, rh);
    tctx.drawImage(st.silhouette, 0, 0);
    tctx.globalCompositeOperation = 'source-in';
    tctx.fillStyle = FLAME_COLORS[i];
    tctx.fillRect(0, 0, rw, rh);
    tctx.globalCompositeOperation = 'source-over';
  });

  const rise = dh * (0.05 + 0.05 * amount) * (0.7 + energy * 1.1);
  const wobble = dw * 0.012 * (0.6 + energy);

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = FIRE_LAYERS - 1; i >= 0; i--) {
    const k = i / (FIRE_LAYERS - 1);
    const color = k < 0.25 ? st.tints[0] : k < 0.6 ? st.tints[1] : st.tints[2];
    const flicker = 0.75 + 0.25 * Math.sin(t * 17 + i * 1.7);
    const dx = Math.sin(t * 3.1 + i * 0.85) * wobble * (1 + k * 2.2) + Math.sin(t * 7.3 + i * 2.1) * wobble * 0.5;
    const dy = -k * rise * 1.6;
    const sc = 1 + k * 0.05 + energy * 0.02 * k;
    ctx.globalAlpha = Math.min(1, amount * 0.55 * Math.pow(1 - k, 1.4) * flicker * (0.6 + energy * 0.7));
    ctx.save();
    ctx.translate(dx, dy);
    ctx.scale(sc, sc);
    ctx.drawImage(color, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();
  }
  ctx.restore();

  // Sparks lifting off the top half of the frame
  const target = Math.round(amount * 70);
  while (st.embers.length < target) {
    st.embers.push(newEmber(dw, dh));
  }
  if (st.embers.length > target) st.embers.length = target;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const e of st.embers) {
    e.life += dt;
    if (e.life > e.maxLife) Object.assign(e, newEmber(dw, dh));
    e.wobble += dt * 4;
    e.x += (e.vx + Math.sin(e.wobble) * 22) * dt * (1 + energy);
    e.y += e.vy * dt * (1 + energy * 1.4);
    const lt = e.life / e.maxLife;
    glowDot(ctx, e.x, e.y, e.size * (1 - lt * 0.6), lt < 0.4 ? '#ffd27a' : '#ff6a1a', Math.max(0, (1 - lt) * (0.5 + energy * 0.5)));
  }
  ctx.restore();
}

function newEmber(dw: number, dh: number): FireEmber {
  return {
    x: (Math.random() - 0.5) * dw * 0.5,
    y: (Math.random() - 0.1) * dh * 0.3 - dh * 0.1,
    vx: (Math.random() - 0.5) * 30,
    vy: -(50 + Math.random() * 130),
    size: 1.5 + Math.random() * 3.5,
    life: 0,
    maxLife: 0.8 + Math.random() * 1.8,
    wobble: Math.random() * Math.PI * 2,
  };
}

/** Whether a clip uses any beat-driven FX (so the envelope is only computed when needed). */
export function usesBeatFx(clip: TimelineClip): boolean {
  const fx = clip.fx;
  return Boolean(fx && ((fx.punch ?? 0) > 0 || (fx.flash ?? 0) > 0 || (fx.rgbSplit ?? 0) > 0));
}
