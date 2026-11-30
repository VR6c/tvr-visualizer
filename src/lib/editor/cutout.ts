'use client';

import { Asset, CutoutConfig } from './types';

/**
 * In-browser subject cutout (alpha matte) via MediaPipe selfie segmentation.
 * Wasm + model are served from /public/mediapipe, so nothing is uploaded or fetched from third parties.
 *
 * Images are segmented once; videos are re-segmented at most every ~40 ms while the frame changes.
 */

interface MaskEntry {
  /** Raw foreground alpha matte (white + alpha) at model resolution */
  mask: HTMLCanvasElement;
  /** Feathered copy of `mask` (blurred once at the tiny model resolution instead of per frame at full size) */
  soft: HTMLCanvasElement;
  softKey: string;
  /** Bumps whenever the mask content changes */
  version: number;
  lastKey: number;
  lastRunMs: number;
}

type Segmenter = {
  segment: (img: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement) => {
    confidenceMasks?: Array<{ getAsFloat32Array: () => Float32Array; width: number; height: number; close: () => void }>;
    close?: () => void;
  };
  getLabels?: () => string[];
};

export type CutoutStatus = 'idle' | 'loading' | 'ready' | 'error';

let segmenter: Segmenter | null = null;
let loading: Promise<boolean> | null = null;
let status: CutoutStatus = 'idle';
let personIdx = 0;
const entries = new Map<string, MaskEntry>();
const composed = new Map<string, { canvas: HTMLCanvasElement; key: string }>();
const listeners = new Set<() => void>();

export function getCutoutStatus(): CutoutStatus {
  return status;
}

/** True when the model could not be loaded; callers should fall back to the un-matted source. */
export function cutoutFailed(): boolean {
  return status === 'error';
}

/** Drop per-clip canvases for clips that no longer exist. */
export function pruneCutoutClips(liveClipIds: Set<string>) {
  for (const id of composed.keys()) if (!liveClipIds.has(id)) composed.delete(id);
}

export function subscribeCutout(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function setStatus(s: CutoutStatus) {
  status = s;
  listeners.forEach((fn) => fn());
}

/** Loads the segmentation model once. Resolves false if it cannot be initialised. */
export function ensureSegmenter(): Promise<boolean> {
  if (segmenter) return Promise.resolve(true);
  if (loading) return loading;
  setStatus('loading');
  loading = (async () => {
    try {
      const { FilesetResolver, ImageSegmenter } = await import('@mediapipe/tasks-vision');
      const fileset = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
      const make = (delegate: 'GPU' | 'CPU') =>
        ImageSegmenter.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: '/mediapipe/selfie_segmenter.tflite', delegate },
          runningMode: 'IMAGE',
          outputConfidenceMasks: true,
          outputCategoryMask: false,
        });
      let seg;
      try {
        seg = await make('GPU');
      } catch {
        seg = await make('CPU');
      }
      segmenter = seg as unknown as Segmenter;
      const labels = segmenter.getLabels?.() ?? [];
      const idx = labels.findIndex((l) => /person|foreground/i.test(l));
      personIdx = idx >= 0 ? idx : labels.length > 1 ? 1 : 0;
      setStatus('ready');
      return true;
    } catch (err) {
      console.error('[cutout] segmenter init failed', err);
      setStatus('error');
      return false;
    }
  })();
  return loading;
}

function entryFor(assetId: string): MaskEntry {
  let e = entries.get(assetId);
  if (!e) {
    e = { mask: document.createElement('canvas'), soft: document.createElement('canvas'), softKey: '', version: 0, lastKey: -1, lastRunMs: 0 };
    entries.set(assetId, e);
  }
  return e;
}

function runSegmentation(entry: MaskEntry, source: HTMLImageElement | HTMLVideoElement) {
  if (!segmenter) return;
  try {
    const res = segmenter.segment(source);
    const masks = res.confidenceMasks;
    const m = masks?.[Math.min(personIdx, (masks?.length ?? 1) - 1)];
    if (!m) return;
    const w = m.width;
    const h = m.height;
    const data = m.getAsFloat32Array();
    if (entry.mask.width !== w || entry.mask.height !== h) {
      entry.mask.width = w;
      entry.mask.height = h;
    }
    const mctx = entry.mask.getContext('2d');
    if (!mctx) return;
    const img = mctx.createImageData(w, h);
    for (let i = 0, p = 0; i < data.length; i++, p += 4) {
      // Smoothstep the confidence around 0.5 for crisp-but-soft edges
      const c = Math.min(1, Math.max(0, (data[i] - 0.3) / 0.4));
      const a = c * c * (3 - 2 * c);
      img.data[p] = 255;
      img.data[p + 1] = 255;
      img.data[p + 2] = 255;
      img.data[p + 3] = Math.round(a * 255);
    }
    mctx.putImageData(img, 0, 0);
    entry.version++;
    masks?.forEach((x) => x.close());
    res.close?.();
  } catch (err) {
    console.error('[cutout] segmentation failed', err);
  }
}

/** Kick off model loading and the first mask for an asset (used when the user enables Cutout / before export). */
export async function prepareCutout(asset: Asset, source: HTMLImageElement | HTMLVideoElement | null): Promise<boolean> {
  const ok = await ensureSegmenter();
  if (!ok || !source) return ok;
  const e = entryFor(asset.id);
  if (e.version === 0) runSegmentation(e, source);
  return e.version > 0;
}

export function cutoutReady(assetId: string): boolean {
  return (entries.get(assetId)?.version ?? 0) > 0;
}

/**
 * Returns a canvas holding `source` with the subject matte applied, or null until the first mask is ready.
 * `maxDim` caps the working resolution.
 */
export function getCutoutCanvas(
  clipId: string,
  asset: Asset,
  source: HTMLImageElement | HTMLVideoElement,
  sw: number,
  sh: number,
  cfg: CutoutConfig,
  frameKey: number,
  exact = false
): HTMLCanvasElement | null {
  if (!segmenter) {
    if (status !== 'error') void ensureSegmenter(); // a failed load is not retried every frame
    return null;
  }
  const entry = entryFor(asset.id);
  const isVideo = asset.kind === 'video';
  const now = performance.now();
  // Live preview re-mattes at most every ~66 ms; offline export mattes every distinct frame
  if (entry.version === 0 || (isVideo && frameKey !== entry.lastKey && (exact || now - entry.lastRunMs > 66))) {
    runSegmentation(entry, source);
    entry.lastKey = frameKey;
    entry.lastRunMs = now;
  }
  if (entry.version === 0) return null;

  const scale = Math.min(1, 1280 / Math.max(sw, sh));
  const cw = Math.max(2, Math.round(sw * scale));
  const ch = Math.max(2, Math.round(sh * scale));
  // Feather once on the tiny matte (feather is in output pixels, so scale it to the matte size)
  const softKey = `${entry.version}|${cfg.feather}|${cw}`;
  if (entry.softKey !== softKey) {
    const mw = entry.mask.width;
    const mh = entry.mask.height;
    if (entry.soft.width !== mw || entry.soft.height !== mh) {
      entry.soft.width = mw;
      entry.soft.height = mh;
    }
    const sctx = entry.soft.getContext('2d');
    if (sctx) {
      sctx.clearRect(0, 0, mw, mh);
      if (cfg.feather > 0) sctx.filter = `blur(${Math.max(0.3, (cfg.feather * mw) / cw)}px)`;
      sctx.drawImage(entry.mask, 0, 0);
      sctx.filter = 'none';
    }
    entry.softKey = softKey;
  }
  const key = `${entry.version}|${cfg.invert}|${cfg.feather}|${cw}x${ch}|${isVideo ? frameKey : 0}`;
  let out = composed.get(clipId);
  if (!out) {
    out = { canvas: document.createElement('canvas'), key: '' };
    composed.set(clipId, out);
  }
  if (out.key === key && !isVideo) return out.canvas;
  if (out.canvas.width !== cw || out.canvas.height !== ch) {
    out.canvas.width = cw;
    out.canvas.height = ch;
  }
  const c = out.canvas.getContext('2d');
  if (!c) return null;
  c.clearRect(0, 0, cw, ch);
  c.globalCompositeOperation = 'source-over';
  c.drawImage(source, 0, 0, cw, ch);
  c.globalCompositeOperation = cfg.invert ? 'destination-out' : 'destination-in';
  c.drawImage(entry.soft, 0, 0, cw, ch);
  c.globalCompositeOperation = 'source-over';
  out.key = key;
  return out.canvas;
}

export function disposeCutout(assetId: string) {
  entries.delete(assetId);
}

export function disposeCutoutClip(clipId: string) {
  composed.delete(clipId);
}
