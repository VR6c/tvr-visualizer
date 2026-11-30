'use client';

import { Asset, ClipFX, ClipTransition, DEFAULT_VISUALIZER, Project, TimelineClip, Track, evalTransform, projectEndSec, resolveClipFx } from './types';
import { AudioEngine } from './audio-engine';
import { pruneVisualizerStates, renderVisualizer } from './visualizer';
import { beatEnvelope, drawFireAura, drawTextGlint, pruneVfxState, resetVfxState, usesBeatFx } from './vfx';
import { cutoutFailed, getCutoutCanvas, pruneCutoutClips } from './cutout';

/**
 * Multi-layer compositor (FR architecture section 3):
 *   Track array order is TOP -> BOTTOM in the UI; painting happens bottom-up
 *   so the first track in the array paints last (topmost layer).
 */

export interface RenderOptions {
  /** Render scale relative to project resolution (1 = full) */
  quality?: number;
  /** For audio-reactive bindings: current energy lookup fn */
  energyProvider?: (minHz: number, maxHz: number) => number;
  /** Wall-clock time for animations (seconds) */
  wallTime?: number;
  /** Max video drift (seconds) before re-seeking; small values give frame-accurate scrubbing */
  seekTolerance?: number;
  /** Live playback: video elements run on their own and are only drift-corrected */
  playing?: boolean;
  /** Interactive scrub: never queue a seek while the previous one is still decoding */
  scrubbing?: boolean;
  /** Offline export: every frame must be exact (no throttled cutout mattes, no live video seeking) */
  exact?: boolean;
}

export interface RenderResult {
  /** False while something (video seek, image decode, cutout matte) is still loading and a redraw is needed */
  settled: boolean;
  /** True when the frame contains time-based animation (visualizers, flames, glint) */
  animated: boolean;
}

const idleBuffers = new Map<string, Uint8Array>();
function idleFreq(n: number): Uint8Array {
  let b = idleBuffers.get(`f${n}`);
  if (!b) idleBuffers.set(`f${n}`, (b = new Uint8Array(n)));
  return b;
}
function idleTime(n: number): Uint8Array {
  let b = idleBuffers.get(`t${n}`);
  if (!b) idleBuffers.set(`t${n}`, (b = new Uint8Array(n).fill(128)));
  return b;
}

let renderPending = false;
let renderAnimated = false;

let grainPattern: CanvasPattern | null = null;
let grainCanvas: HTMLCanvasElement | null = null;

function getGrainPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  if (grainPattern && grainCanvas) return grainPattern;
  grainCanvas = document.createElement('canvas');
  grainCanvas.width = 128;
  grainCanvas.height = 128;
  const gctx = grainCanvas.getContext('2d');
  if (!gctx) return null;
  const img = gctx.createImageData(128, 128);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.random() * 255;
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v;
    img.data[i + 3] = 26;
  }
  gctx.putImageData(img, 0, 0);
  grainPattern = ctx.createPattern(grainCanvas, 'repeat');
  return grainPattern;
}

export function activeClipAt(track: { clips: TimelineClip[]; visible: boolean; muted: boolean }, t: number): TimelineClip | null {
  if (!track.visible) return null;
  for (const c of track.clips) {
    if (t >= c.startSec && t < c.startSec + c.durationSec) return c;
  }
  return null;
}

/* --------------------------- Transitions (FR-2.6) --------------------------- */

export interface TransitionState {
  alpha: number;
  tx: number;
  ty: number;
  scale: number;
  glitch: number;
}

const IDENTITY_TRANSITION: TransitionState = { alpha: 1, tx: 0, ty: 0, scale: 1, glitch: 0 };

function smoothstep(p: number): number {
  const x = Math.max(0, Math.min(1, p));
  return x * x * (3 - 2 * x);
}

/** Deterministic pseudo-random so glitch frames match between preview and export. */
function glitchRand(seed: number, n: number): number {
  const x = Math.sin(seed * 12.9898 + n * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function isIdentityTransition(s: TransitionState): boolean {
  return s.alpha === 1 && s.tx === 0 && s.ty === 0 && s.scale === 1 && s.glitch === 0;
}

function transitionDuration(clip: TimelineClip, tr: ClipTransition | undefined): number {
  if (!tr || tr.type === 'none') return 0;
  return Math.max(0.05, Math.min(tr.durationSec, clip.durationSec * 0.5));
}

/** Neighbour clip that ends at/inside the dissolve window (adjacent or overlapped). */
function prevClipForDissolve(track: Track, clip: TimelineClip, windowEnd: number): TimelineClip | null {
  let best: TimelineClip | null = null;
  for (const c of track.clips) {
    if (c.id === clip.id) continue;
    const end = c.startSec + c.durationSec;
    if (end >= clip.startSec - 1e-6 && end <= clip.startSec + windowEnd + 1e-6) {
      if (!best || c.startSec > best.startSec) best = c;
    }
  }
  return best;
}

function computeTransitionIn(
  project: Project,
  track: Track,
  clip: TimelineClip,
  t: number
): { state: TransitionState; under: TimelineClip | null; underT: number } | null {
  const tr = clip.transitionIn;
  const d = transitionDuration(clip, tr);
  if (!tr || tr.type === 'none' || d <= 0) return null;
  if (t < clip.startSec || t >= clip.startSec + d) return null;
  const p = smoothstep((t - clip.startSec) / d);
  const state: TransitionState = { ...IDENTITY_TRANSITION };
  let under: TimelineClip | null = null;
  let underT = clip.startSec;
  switch (tr.type) {
    case 'crossDissolve':
      state.alpha = p;
      under = prevClipForDissolve(track, clip, d);
      if (under) underT = Math.min(t, under.startSec + under.durationSec - 0.001);
      break;
    case 'fadeBlack':
      state.alpha = p;
      break;
    case 'zoomIn':
      state.alpha = p;
      state.scale = 0.55 + 0.45 * p;
      break;
    case 'zoomOut':
      state.alpha = p;
      state.scale = 1.45 - 0.45 * p;
      break;
    case 'whipPan':
      state.alpha = Math.min(1, p * 1.8);
      state.tx = (1 - p) * project.width;
      break;
    case 'glitch':
      state.glitch = 1 - p;
      break;
  }
  return { state, under, underT };
}

function computeTransitionOut(project: Project, clip: TimelineClip, t: number): TransitionState | null {
  const tr = clip.transitionOut;
  const d = transitionDuration(clip, tr);
  if (!tr || tr.type === 'none' || d <= 0) return null;
  const end = clip.startSec + clip.durationSec;
  const wStart = end - d;
  if (t < wStart || t >= end) return null;
  const p = smoothstep((t - wStart) / d);
  const state: TransitionState = { ...IDENTITY_TRANSITION };
  switch (tr.type) {
    case 'fadeBlack':
      state.alpha = 1 - p;
      break;
    case 'zoomIn':
      state.alpha = 1 - p;
      state.scale = 1 + 0.45 * p;
      break;
    case 'zoomOut':
      state.alpha = 1 - p;
      state.scale = Math.max(0.55, 1 - 0.45 * p);
      break;
    case 'whipPan':
      state.tx = -p * project.width;
      break;
    case 'glitch':
      state.glitch = p;
      break;
  }
  return state;
}

/** Shared offscreen layer: uniform transition compositing for every clip type. */
let fxLayerCanvas: HTMLCanvasElement | null = null;
let fxLayerCtx: CanvasRenderingContext2D | null = null;

function getFxLayer(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  if (typeof document === 'undefined') return null;
  if (!fxLayerCanvas) {
    fxLayerCanvas = document.createElement('canvas');
    fxLayerCtx = fxLayerCanvas.getContext('2d');
  }
  if (!fxLayerCtx || !fxLayerCanvas) return null;
  if (fxLayerCanvas.width !== w || fxLayerCanvas.height !== h) {
    fxLayerCanvas.width = w;
    fxLayerCanvas.height = h;
  }
  return { canvas: fxLayerCanvas, ctx: fxLayerCtx };
}

function drawClipContent(
  ctx: CanvasRenderingContext2D,
  project: Project,
  clip: TimelineClip,
  assets: Asset[],
  t: number,
  opts: RenderOptions
) {
  clip = resolveClipFx(clip, t);
  switch (clip.type) {
    case 'video':
      drawMediaClip(ctx, project, clip, assets, t, opts);
      break;
    case 'text':
      drawTextClip(ctx, project, clip, t, opts);
      break;
    case 'visualizer':
      drawVisualizerClip(ctx, project, clip, t, opts);
      break;
    case 'audio':
      break; // no visuals
  }
}

function drawWithTransition(
  ctx: CanvasRenderingContext2D,
  project: Project,
  clip: TimelineClip,
  assets: Asset[],
  t: number,
  opts: RenderOptions,
  state: TransitionState
) {
  const layer = getFxLayer(project.width, project.height);
  if (!layer) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, state.alpha));
    drawClipContent(ctx, project, clip, assets, t, opts);
    ctx.restore();
    return;
  }

  layer.ctx.save();
  layer.ctx.clearRect(0, 0, project.width, project.height);
  drawClipContent(layer.ctx, project, clip, assets, t, opts);
  layer.ctx.restore();

  const W = project.width;
  const H = project.height;
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, state.alpha));

  if (state.glitch > 0) {
    const g = state.glitch;
    const seed = Math.floor(t * 60);
    const jx = (glitchRand(seed, 1) - 0.5) * 26 * g;
    ctx.drawImage(layer.canvas, jx, 0);
    // RGB ghost passes
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = 0.4 * Math.max(0, Math.min(1, state.alpha));
    ctx.filter = 'hue-rotate(-40deg) saturate(1.6)';
    ctx.drawImage(layer.canvas, jx - 20 * g, (glitchRand(seed, 2) - 0.5) * 10 * g);
    ctx.filter = 'hue-rotate(40deg) saturate(1.6)';
    ctx.drawImage(layer.canvas, jx + 20 * g, (glitchRand(seed, 3) - 0.5) * 10 * g);
    ctx.filter = 'none';
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = Math.max(0, Math.min(1, state.alpha));
    // Horizontal slice displacement
    const slices = 3 + Math.floor(glitchRand(seed, 4) * 4);
    for (let i = 0; i < slices; i++) {
      const sy = Math.floor(glitchRand(seed, 10 + i) * Math.max(1, H - 10));
      const sh = 4 + Math.floor(glitchRand(seed, 20 + i) * 20);
      const off = (glitchRand(seed, 30 + i) - 0.5) * 100 * g;
      ctx.drawImage(layer.canvas, 0, sy, W, sh, off, sy, W, sh);
    }
  } else {
    ctx.translate(W / 2 + state.tx, H / 2 + state.ty);
    ctx.scale(state.scale, state.scale);
    ctx.translate(-W / 2, -H / 2);
    ctx.drawImage(layer.canvas, 0, 0);
  }
  ctx.restore();
}

export function renderFrame(
  ctx: CanvasRenderingContext2D,
  project: Project,
  assets: Asset[],
  t: number,
  opts: RenderOptions = {}
): RenderResult {
  const W = project.width;
  const H = project.height;
  renderPending = false;
  renderAnimated = false;
  ctx.save();
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = project.bgColor || '#0b0b0f';
  ctx.fillRect(0, 0, W, H);

  // Bottom track first (the array is top -> bottom)
  for (let ti = project.tracks.length - 1; ti >= 0; ti--) {
    const track = project.tracks[ti];
    if (!track.visible) continue;
    const clip = activeClipAt(track, t);
    if (!clip) continue;
    if (track.muted && clip.type === 'audio') continue;
    if (clip.type === 'audio') continue; // no visuals

    const tin = computeTransitionIn(project, track, clip, t);
    const tout = tin ? null : computeTransitionOut(project, clip, t);
    const state = tin?.state ?? tout;

    // Cross-dissolve underlay: the previous clip held at its last visible frame
    if (tin?.under) {
      drawClipContent(ctx, project, tin.under, assets, tin.underT, opts);
    }

    if (!state || isIdentityTransition(state)) {
      drawClipContent(ctx, project, clip, assets, t, opts);
    } else {
      drawWithTransition(ctx, project, clip, assets, t, opts, state);
    }
  }
  ctx.restore();
  return { settled: !renderPending, animated: renderAnimated };
}

/* --------------------------- Media clips --------------------------- */

function applyGrade(ctx: CanvasRenderingContext2D, clip: TimelineClip) {
  const fx = clip.fx;
  if (!fx) return;
  const g = fx.grade;
  const filters: string[] = [];
  if (g.brightness !== 100) filters.push(`brightness(${g.brightness}%)`);
  if (g.contrast !== 100) filters.push(`contrast(${g.contrast}%)`);
  if (g.saturation !== 100) filters.push(`saturate(${g.saturation}%)`);
  if (g.hue !== 0) filters.push(`hue-rotate(${g.hue}deg)`);
  if (fx.blur > 0) filters.push(`blur(${fx.blur}px)`);
  if (filters.length) ctx.filter = filters.join(' ');
}

function drawMediaClip(
  ctx: CanvasRenderingContext2D,
  project: Project,
  clip: TimelineClip,
  assets: Asset[],
  t: number,
  opts: RenderOptions
) {
  const asset = assets.find((a) => a.id === clip.assetId);
  if (!asset) return;

  let source: CanvasImageSource | null = null;
  let sw = 0;
  let sh = 0;

  if (asset.kind === 'video') {
    const el = AudioEngine.getVideoEl(asset);
    if (!el || !el.videoWidth) {
      if (asset.url) renderPending = true;
      return;
    }
    if (el.seeking || el.readyState < 2) renderPending = true;
    // Sync playback position with timeline (drift-corrected)
    const targetSrcTime = Math.max(0, Math.min(clip.inPointSec + (t - clip.startSec) * (clip.speed || 1), (asset.durationSec ?? 0) - 0.01));
    const drift = Math.abs(el.currentTime - targetSrcTime);
    try {
      if (opts.playing) {
        // Let the element decode continuously; only re-seek when it strays from the audio clock
        el.playbackRate = clip.speed || 1;
        if (el.paused) {
          el.currentTime = targetSrcTime;
          void el.play().catch(() => undefined);
        } else if (drift > 0.25) {
          el.currentTime = targetSrcTime;
        }
      } else {
        if (!el.paused) el.pause();
        if (drift > (opts.seekTolerance ?? 0.12) && !(opts.scrubbing && el.seeking)) {
          el.currentTime = targetSrcTime;
        }
      }
    } catch {
      /* seeking not ready */
    }
    source = el;
    sw = el.videoWidth;
    sh = el.videoHeight;
  } else if (asset.kind === 'image' && asset.url) {
    const el = imageCache(asset);
    if (!el) {
      renderPending = true;
      return;
    }
    source = el;
    sw = el.naturalWidth;
    sh = el.naturalHeight;
  }
  if (!source || !sw || !sh) return;

  // Subject cutout (alpha matte): swap the raw source for the masked canvas
  if (clip.cutout?.enabled) {
    const frameKey = asset.kind === 'video' ? Math.round((source as HTMLVideoElement).currentTime * 30) : 0;
    const cut = getCutoutCanvas(clip.id, asset, source as HTMLImageElement | HTMLVideoElement, sw, sh, clip.cutout, frameKey, Boolean(opts.exact));
    if (cut) {
      source = cut;
      sw = cut.width;
      sh = cut.height;
    } else if (!cutoutFailed()) {
      renderPending = true; // matte still computing; draw nothing rather than the un-matted frame
      return;
    } // model failed to load: show the original so the clip is not silently missing
  }
  // Two-tone look wash (applied inside an isolated canvas so lower layers stay untouched)
  if (clip.fx?.tint && clip.fx.tint.amount > 0) {
    source = tintedSource(clip.id, source, sw, sh, clip.fx.tint);
  }

  const tr = evalTransform(clip.transform, t - clip.startSec);
  const energy = clip.audioReactive?.enabled && opts.energyProvider
    ? opts.energyProvider(clip.audioReactive.bandMinHz, clip.audioReactive.bandMaxHz)
    : 0;
  const beat = usesBeatFx(clip) ? beatEnvelope(clip.id, t, opts.energyProvider) : 0;
  const audioScale = 1 + energy * (clip.audioReactive?.amount ?? 0) + (clip.fx?.punch ?? 0) * 0.14 * beat;
  const scalePct = (tr.scale * audioScale) / 100;

  ctx.save();
  // Shake FX (audio-gated, FR-5.1)
  let shakeX = 0;
  let shakeY = 0;
  if (clip.fx && clip.fx.shake > 0 && opts.wallTime !== undefined) {
    const gate = clip.fx.shakeAudioGate ?? 0.5;
    const triggered = !clip.fx || gate <= 0 || energy >= gate;
    if (triggered) {
      const amp = clip.fx.shake * 12 * (gate > 0 ? energy : 1);
      shakeX = (Math.random() - 0.5) * amp;
      shakeY = (Math.random() - 0.5) * amp;
    }
  }

  const cx = project.width / 2 + (tr.x / 100) * (project.width / 2) + shakeX;
  const cy = project.height / 2 + (tr.y / 100) * (project.height / 2) + shakeY;
  ctx.translate(cx, cy);
  ctx.rotate((tr.rotation * Math.PI) / 180);
  ctx.scale((tr.flipH ? -1 : 1) * scalePct, (tr.flipV ? -1 : 1) * scalePct);
  ctx.globalAlpha = tr.opacity / 100;

  applyGrade(ctx, clip);

  // Cover-fit the source into the project frame
  // 'rect' crop = square-cropped photo (short side fills the square), used for cover art / framed photos
  const squareSide = Math.min(project.width, project.height);
  const cover = tr.crop === 'rect'
    ? Math.max(squareSide / sw, squareSide / sh)
    : Math.max(project.width / sw, project.height / sh);
  const dw = sw * cover;
  const dh = sh * cover;

  // Crop masking (FR-2.4)
  if (tr.crop === 'rect') {
    ctx.beginPath();
    ctx.rect(-squareSide / 2, -squareSide / 2, squareSide, squareSide);
    ctx.clip();
  }
  if (tr.crop === 'circle') {
    const r = Math.min(project.width, project.height) / 2;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.clip();
  }

  // Fire aura: flames hugging the subject silhouette, behind it
  if ((clip.fx?.fireAura ?? 0) > 0) {
    renderAnimated = true;
    const bass = opts.energyProvider ? Math.min(1, opts.energyProvider(20, 150)) : 0;
    const prevFilter = ctx.filter;
    ctx.filter = 'none';
    drawFireAura(ctx, clip.id, source, sw, sh, dw, dh, (clip.fx!.fireAura ?? 0) * (tr.opacity / 100), bass, t);
    ctx.filter = prevFilter;
    ctx.globalAlpha = tr.opacity / 100;
  }

  // Chromatic aberration (FR-5.1) + beat-driven RGB split - offset multi-draw
  const chroma = (clip.fx?.chroma ?? 0) + (clip.fx?.rgbSplit ?? 0) * beat * 4;
  if (chroma > 0 && clip.fx) {
    const off = chroma * 6;
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = (tr.opacity / 100) * 0.5;
    ctx.filter = `${gradeFilterOnly(clip)} hue-rotate(-25deg)`;
    ctx.drawImage(source, -dw / 2 - off, -dh / 2, dw, dh);
    ctx.filter = `${gradeFilterOnly(clip)} hue-rotate(25deg)`;
    ctx.drawImage(source, -dw / 2 + off, -dh / 2, dw, dh);
    ctx.filter = gradeFilterOnly(clip);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = tr.opacity / 100;
  }

  ctx.drawImage(source, -dw / 2, -dh / 2, dw, dh);

  // Temperature overlay (FR-5.2): warm orange / cool teal tint
  const temp = clip.fx?.grade.temperature ?? 0;
  if (Math.abs(temp) >= 1) {
    ctx.globalCompositeOperation = 'overlay';
    ctx.fillStyle =
      temp > 0 ? `rgba(255,160,60,${Math.min(0.35, temp / 100 * 0.35)})` : `rgba(60,170,220,${Math.min(0.35, (-temp / 100) * 0.35)})`;
    ctx.fillRect(-dw / 2, -dh / 2, dw, dh);
    ctx.globalCompositeOperation = 'source-over';
  }

  ctx.filter = 'none';

  // Beat flash: additive re-draw of the subject
  if ((clip.fx?.flash ?? 0) > 0 && beat > 0.02) {
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = (tr.opacity / 100) * Math.min(1, clip.fx!.flash! * beat * 0.9);
    ctx.filter = 'brightness(2.2)';
    ctx.drawImage(source, -dw / 2, -dh / 2, dw, dh);
    ctx.filter = 'none';
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = tr.opacity / 100;
  }

  // Glow (FR-5.1) via shadow overlay pass
  if (clip.fx?.glow && clip.fx.glow > 0) {
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = (tr.opacity / 100) * Math.min(0.6, clip.fx.glow * 0.35);
    ctx.drawImage(source, -dw / 2, -dh / 2, dw, dh);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = tr.opacity / 100;
  }

  ctx.restore();

  // Post effects applied over full frame region of this layer
  if (clip.fx) {
    drawPostFX(ctx, project, clip, t);
  }
}

/** Isolated per-clip canvas with a two-tone wash applied only over the drawn pixels. */
const tintCanvases = new Map<string, HTMLCanvasElement>();

function tintedSource(
  clipId: string,
  source: CanvasImageSource,
  sw: number,
  sh: number,
  tint: { from: string; to: string; amount: number }
): CanvasImageSource {
  const scale = Math.min(1, 1280 / Math.max(sw, sh));
  const cw = Math.max(2, Math.round(sw * scale));
  const ch = Math.max(2, Math.round(sh * scale));
  let c = tintCanvases.get(clipId);
  if (!c) {
    c = document.createElement('canvas');
    tintCanvases.set(clipId, c);
  }
  if (c.width !== cw || c.height !== ch) {
    c.width = cw;
    c.height = ch;
  }
  const g = c.getContext('2d');
  if (!g) return source;
  g.globalCompositeOperation = 'source-over';
  g.globalAlpha = 1;
  g.clearRect(0, 0, cw, ch);
  g.drawImage(source, 0, 0, cw, ch);
  g.globalCompositeOperation = 'source-atop';
  const grad = g.createLinearGradient(0, 0, 0, ch);
  grad.addColorStop(0, tint.to);
  grad.addColorStop(1, tint.from);
  g.globalAlpha = Math.min(0.8, tint.amount);
  g.fillStyle = grad;
  g.fillRect(0, 0, cw, ch);
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-over';
  return c;
}

function gradeFilterOnly(clip: TimelineClip): string {
  const g = clip.fx?.grade;
  if (!g) return 'none';
  const parts: string[] = [];
  if (g.brightness !== 100) parts.push(`brightness(${g.brightness}%)`);
  if (g.contrast !== 100) parts.push(`contrast(${g.contrast}%)`);
  if (g.saturation !== 100) parts.push(`saturate(${g.saturation}%)`);
  return parts.length ? parts.join(' ') : 'none';
}

/** Blur + color-grade filter for text/visualizer layers (temperature is media-only). */
function visualFxFilter(fx?: ClipFX): string {
  if (!fx) return 'none';
  const g = fx.grade;
  const parts: string[] = [];
  if (fx.blur > 0) parts.push(`blur(${fx.blur}px)`);
  if (g.brightness !== 100) parts.push(`brightness(${g.brightness}%)`);
  if (g.contrast !== 100) parts.push(`contrast(${g.contrast}%)`);
  if (g.saturation !== 100) parts.push(`saturate(${g.saturation}%)`);
  if (g.hue !== 0) parts.push(`hue-rotate(${g.hue}deg)`);
  return parts.length ? parts.join(' ') : 'none';
}

/* ------------------------- Font resolution ------------------------- */

let cachedBodyFont = '';

export function resolveFontFamily(family: string): string {
  if (family === 'geist-sans' || family === 'geist-mono') {
    if (!cachedBodyFont && typeof document !== 'undefined') {
      cachedBodyFont = getComputedStyle(document.body).fontFamily || 'sans-serif';
    }
    return cachedBodyFont || 'sans-serif';
  }
  return `"${family}", sans-serif`;
}

/* ------------------------------ Post FX ------------------------------ */

function drawPostFX(ctx: CanvasRenderingContext2D, project: Project, clip: TimelineClip, t: number) {
  const fx = clip.fx!;
  const W = project.width;
  const H = project.height;

  // VHS scanlines (FR-5.1)
  if (fx.vhs > 0) {
    ctx.save();
    ctx.globalAlpha = Math.min(0.35, fx.vhs * 0.3);
    ctx.fillStyle = '#000';
    const step = Math.max(3, Math.round(H / 240));
    for (let y = (Math.floor(t * 120) % step); y < H; y += step * 2) {
      ctx.fillRect(0, y, W, step);
    }
    // RGB split tint band
    ctx.globalAlpha = Math.min(0.2, fx.vhs * 0.18);
    ctx.fillStyle = 'rgba(255,0,110,0.35)';
    ctx.fillRect(0, ((t * 260) % H), W, 6);
    ctx.restore();
  }

  // Vignette (FR-5.1)
  if (fx.vignette > 0) {
    const grad = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.72);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, `rgba(0,0,0,${Math.min(0.9, fx.vignette)})`);
    ctx.save();
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  // Film grain (FR-5.1)
  if (fx.grain > 0) {
    const pattern = getGrainPattern(ctx);
    if (pattern) {
      ctx.save();
      ctx.globalAlpha = Math.min(0.5, fx.grain * 0.5);
      ctx.translate(Math.random() * 64, Math.random() * 64);
      ctx.fillStyle = pattern;
      ctx.fillRect(-64, -64, W + 128, H + 128);
      ctx.restore();
    }
  }
}

/* ------------------------------ Images ------------------------------ */

const images = new Map<string, HTMLImageElement>();

function imageCache(asset: Asset): HTMLImageElement | null {
  if (!asset.url) return null;
  let el = images.get(asset.id);
  if (!el) {
    el = new Image();
    el.src = asset.url;
    images.set(asset.id, el);
  }
  return el.complete && el.naturalWidth > 0 ? el : null;
}

export function disposeImageCache(assetId: string) {
  images.delete(assetId);
}

/* ------------------------------- Text ------------------------------- */

function drawTextClip(
  ctx: CanvasRenderingContext2D,
  project: Project,
  clip: TimelineClip,
  t: number,
  opts: RenderOptions
) {
  const cfg = clip.text;
  if (!cfg) return;
  const tr = evalTransform(clip.transform, t - clip.startSec);
  const energy = clip.audioReactive?.enabled && opts.energyProvider
    ? opts.energyProvider(clip.audioReactive.bandMinHz, clip.audioReactive.bandMaxHz)
    : 0;
  const beat = usesBeatFx(clip) ? beatEnvelope(clip.id, t, opts.energyProvider) : 0;
  const scalePct = (tr.scale * (1 + energy * (clip.audioReactive?.amount ?? 0) + (clip.fx?.punch ?? 0) * 0.14 * beat)) / 100;

  // Shake FX (same audio-gated pattern as media clips, FR-5.1)
  let shakeX = 0;
  let shakeY = 0;
  if (clip.fx && clip.fx.shake > 0 && opts.wallTime !== undefined) {
    const gate = clip.fx.shakeAudioGate ?? 0.5;
    const triggered = gate <= 0 || energy >= gate;
    if (triggered) {
      const amp = clip.fx.shake * 12 * (gate > 0 ? energy : 1);
      shakeX = (Math.random() - 0.5) * amp;
      shakeY = (Math.random() - 0.5) * amp;
    }
  }

  const fxFilter = visualFxFilter(clip.fx);
  const glow = clip.fx?.glow ?? 0;

  ctx.save();
  const cx = project.width / 2 + (tr.x / 100) * (project.width / 2) + shakeX;
  const cy = project.height / 2 + (tr.y / 100) * (project.height / 2) + shakeY;
  ctx.translate(cx, cy);
  ctx.rotate((tr.rotation * Math.PI) / 180);
  ctx.scale(scalePct, scalePct);
  ctx.globalAlpha = tr.opacity / 100;
  if (fxFilter !== 'none') ctx.filter = fxFilter;

  const lines = cfg.content.split('\n');
  const fontSize = cfg.fontSize;
  const font = `${cfg.italic ? 'italic ' : ''}${cfg.bold ? '700 ' : '400 '}${fontSize}px ${resolveFontFamily(cfg.fontFamily)}`;
  ctx.font = font;
  ctx.textBaseline = 'middle';
  ctx.textAlign = cfg.align;

  const lineHeight = fontSize * 1.25;
  const totalH = lines.length * lineHeight;

  lines.forEach((line, i) => {
    const y = -totalH / 2 + lineHeight * (i + 0.5);
    const metrics = ctx.measureText(line || ' ');
    const tw = metrics.width;

    // Background pill
    if (cfg.bgColor && cfg.bgColor !== 'transparent') {
      ctx.save();
      ctx.fillStyle = cfg.bgColor;
      const pad = cfg.bgPadding;
      const bx = cfg.align === 'center' ? -tw / 2 - pad : cfg.align === 'right' ? -tw - pad : -pad;
      ctx.beginPath();
      const rx = bx;
      const ry = y - fontSize * 0.62 - pad * 0.4;
      const rw = tw + pad * 2;
      const rh = fontSize * 1.24 + pad * 0.8;
      const rr = Math.min(rh / 2, 16);
      ctx.moveTo(rx + rr, ry);
      ctx.arcTo(rx + rw, ry, rx + rw, ry + rh, rr);
      ctx.arcTo(rx + rw, ry + rh, rx, ry + rh, rr);
      ctx.arcTo(rx, ry + rh, rx, ry, rr);
      ctx.arcTo(rx, ry, rx + rw, ry, rr);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    if (glow > 0) {
      // Neon glow (FR-5.1) via colored shadow
      ctx.shadowColor = cfg.color;
      ctx.shadowBlur = glow * 30;
      ctx.shadowOffsetY = 0;
    } else if (cfg.shadowBlur > 0) {
      ctx.shadowColor = 'rgba(0,0,0,0.65)';
      ctx.shadowBlur = cfg.shadowBlur;
      ctx.shadowOffsetY = 2;
    }

    let fill: string | CanvasGradient = cfg.color;
    if (cfg.gradient) {
      const grad = ctx.createLinearGradient(-tw / 2, y - fontSize / 2, tw / 2, y + fontSize / 2);
      grad.addColorStop(0, cfg.color);
      grad.addColorStop(1, cfg.gradientColor);
      fill = grad;
    }

    if (cfg.strokeWidth > 0) {
      ctx.lineJoin = 'round';
      ctx.strokeStyle = cfg.strokeColor;
      ctx.lineWidth = cfg.strokeWidth;
      ctx.strokeText(line, 0, y);
    }
    ctx.fillStyle = fill;
    ctx.fillText(line, 0, y);
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    if ((cfg.glint ?? 0) > 0) {
      renderAnimated = true;
      const bass = opts.energyProvider ? Math.min(1, opts.energyProvider(20, 150)) : 0;
      drawTextGlint(ctx, line, 0, y, tw, fontSize, cfg.align, cfg.glint ?? 0, t, bass);
    }
  });

  ctx.restore();

  if (clip.fx) drawPostFX(ctx, project, clip, t);
}

/* ---------------------------- Visualizers ---------------------------- */

let lastWallTime = 0;

function drawVisualizerClip(
  ctx: CanvasRenderingContext2D,
  project: Project,
  clip: TimelineClip,
  t: number,
  opts: RenderOptions
) {
  const cfg = clip.visualizer ?? DEFAULT_VISUALIZER;
  renderAnimated = true;
  const engine = AudioEngine;
  engine.ensureAnalyser(cfg.fftSize);
  // Analyser only exists after the first play; until then draw the idle (silent) visualizer
  const fftSize = Math.max(512, Math.min(8192, cfg.fftSize));
  const freq = engine.getFreqData() ?? idleFreq(fftSize / 2);
  const time = engine.getTimeData() ?? idleTime(fftSize);
  const energy = engine.bandEnergy(cfg.minHz, cfg.maxHz);

  const wallTime = opts.wallTime ?? performance.now() / 1000;
  const dt = lastWallTime ? Math.min(0.1, Math.max(0.001, wallTime - lastWallTime)) : 0.016;
  lastWallTime = wallTime;

  const tr = evalTransform(clip.transform, t - clip.startSec);
  const beat = usesBeatFx(clip) ? beatEnvelope(clip.id, t, opts.energyProvider) : 0;
  const scalePct = (tr.scale * (1 + (clip.fx?.punch ?? 0) * 0.14 * beat)) / 100;
  const fxFilter = visualFxFilter(clip.fx);
  ctx.save();
  // Visualizers draw in absolute frame coordinates, so transform about the frame center
  ctx.translate(
    project.width / 2 + (tr.x / 100) * (project.width / 2),
    project.height / 2 + (tr.y / 100) * (project.height / 2)
  );
  ctx.rotate((tr.rotation * Math.PI) / 180);
  ctx.scale((tr.flipH ? -1 : 1) * scalePct, (tr.flipV ? -1 : 1) * scalePct);
  ctx.translate(-project.width / 2, -project.height / 2);
  ctx.globalAlpha = tr.opacity / 100;
  if (fxFilter !== 'none') ctx.filter = fxFilter;
  renderVisualizer(ctx, project.width, project.height, {
    clipId: clip.id,
    cfg,
    freqData: freq,
    timeData: time,
    sampleRateHz: engine.sampleHz(),
    analyserFftSize: engine.analyserSize(),
    energy,
    dt,
    t,
  });
  ctx.restore();

  if (clip.fx) drawPostFX(ctx, project, clip, t);
}

/* ------------------------------ Duration ------------------------------ */

export function computeDuration(project: Project): number {
  const end = projectEndSec(project);
  return Math.max(1, end);
}

/** Free per-clip scratch canvases/state for clips that were deleted. */
export function pruneClipCaches(project: Project) {
  const live = new Set(project.tracks.flatMap((t) => t.clips.map((c) => c.id)));
  for (const id of tintCanvases.keys()) if (!live.has(id)) tintCanvases.delete(id);
  pruneCutoutClips(live);
  pruneVfxState(live);
  pruneVisualizerStates(live);
}

export function resetCompositorCaches() {
  lastWallTime = 0;
  resetVfxState();
}
