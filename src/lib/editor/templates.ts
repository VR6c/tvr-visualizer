'use client';

import { AudioEngine } from './audio-engine';
import { generateDemoBeat, importFile } from './media';
import { LOOKS, lookPatch } from './looks';
import { persistAssetBlob } from './persistence';
import { makeTrack, useEditor } from './store';
import {
  Asset,
  ClipFX,
  DEFAULT_CUTOUT,
  DEFAULT_FX,
  DEFAULT_TEXT,
  DEFAULT_VISUALIZER,
  Project,
  TextConfig,
  TimelineClip,
  Track,
  VisualizerConfig,
  defaultDSP,
  defaultTransform,
} from './types';

/**
 * One-click templates: pick a look, drop in your background / subject / logo / title / music,
 * and a complete multi-layer project (cutout, ring behind the subject, FX, text) is built for you.
 */

export type SlotKey = 'background' | 'subject' | 'subject2' | 'cover' | 'logo' | 'music';
export type Orientation = 'landscape' | 'portrait' | 'square';

export const ORIENTATIONS: Record<Orientation, { label: string; w: number; h: number }> = {
  landscape: { label: '16:9 YouTube', w: 1920, h: 1080 },
  portrait: { label: '9:16 Reels / TikTok', w: 1080, h: 1920 },
  square: { label: '1:1 Square', w: 1080, h: 1080 },
};

export interface TemplateInputs {
  background?: File | null;
  subject?: File | null;
  subject2?: File | null;
  cover?: File | null;
  logo?: File | null;
  music?: File | null;
  title: string;
  subtitle: string;
  orientation: Orientation;
}

export interface TemplateDef {
  id: string;
  label: string;
  description: string;
  swatch: [string, string];
  slots: SlotKey[];
  defaults: { title: string; subtitle: string };
}

const S_FULL: SlotKey[] = ['background', 'subject', 'logo', 'music'];

export const TEMPLATES: TemplateDef[] = [
  { id: 'fire-remix', label: 'Fire Remix', description: 'Cutout subject with flames, lyric ring and embers behind, gold title.', swatch: ['#f97316', '#7a0a00'], slots: S_FULL, defaults: { title: 'COME ON BAIANA', subtitle: 'ARS REMIX 2K26' } },
  { id: 'cyber-neon', label: 'Cyberpunk Neon', description: 'Teal/magenta grade, LED EQ tower, HUD bar, RGB split on every kick.', swatch: ['#00e5ff', '#ff2bd6'], slots: S_FULL, defaults: { title: 'ZERD ZERD', subtitle: 'LAY REMIX 2025' } },
  { id: 'chrome-space', label: 'Chrome Space', description: 'Cold chrome look, radial ring, star flares, glinting chrome title.', swatch: ['#d6e8ff', '#1a3350'], slots: S_FULL, defaults: { title: 'ARS x DJZ', subtitle: 'BANGBANGBANG MASHUP' } },
  { id: 'title-bar', label: 'Title + Thin Bar', description: 'Clean lyric lockup: big title, thin audio bar with mini EQ, soft sparkles.', swatch: ['#a78bfa', '#f472b6'], slots: S_FULL, defaults: { title: 'RISE UP', subtitle: 'ARS REMIX 2K26' } },
  { id: 'ticker-city', label: 'Street Ticker', description: 'Punchy city edit: centred subject, zoom-punch bg and a red scrolling ticker band.', swatch: ['#e11d2e', '#8ec5ff'], slots: S_FULL, defaults: { title: 'I AM THE BEST', subtitle: 'LAY REMIX' } },
  { id: 'ghost-duo', label: 'Ghost Duo (Hard Dance)', description: 'Black stage, glowing ghost double behind the subject, giant white title, red accent.', swatch: ['#ffffff', '#ff1f3d'], slots: ['background', 'subject', 'subject2', 'logo', 'music'], defaults: { title: 'LAY REMIX', subtitle: '得到' } },
  { id: 'caption-bar', label: 'Caption Bar', description: 'Full-frame photo or video, black letterbox and a yellow caption bar.', swatch: ['#ffe600', '#111111'], slots: S_FULL, defaults: { title: 'LAY REMIX - MAY DOMBON (BAILEFUNK)', subtitle: '' } },
  { id: 'lava-letterbox', label: 'Lava Cinematic', description: 'Letterbox, orange ember particles, fire grade and a peach title strip.', swatch: ['#ff8a2a', '#1a0500'], slots: S_FULL, defaults: { title: 'LAY REMIX 2026', subtitle: 'MEN SOMEONE' } },
  { id: 'chrome-duo', label: 'Chrome Duo', description: 'Two subjects flank a giant chrome title with a ring and star flares.', swatch: ['#cfe3ff', '#ff9a3c'], slots: ['background', 'subject', 'subject2', 'logo', 'music'], defaults: { title: 'LAY REMIX', subtitle: 'TOKYO DRAFT x MY HUMP' } },
  { id: 'album-wave', label: 'Album Cover Wave', description: 'Square cover art, side equalizers, glowing bottom wave and bokeh on a blurred cover.', swatch: ['#4fd0ff', '#031a66'], slots: ['cover', 'background', 'logo', 'music'], defaults: { title: 'LAY REMIX', subtitle: 'ORIGINAL TRACK' } },
  { id: 'info-card', label: 'Music Info Card', description: 'Cover card on the left, track info lines on the right, small waveform.', swatch: ['#ff4f8b', '#2a1450'], slots: ['cover', 'background', 'logo', 'music'], defaults: { title: '4 A MINUTE ( REMIX )', subtitle: 'Original music by: Meezy 24K\nRemix by: LAY REMIX\nRequest:' } },
  { id: 'neon-rain', label: 'Neon Rain', description: 'Purple neon grade with stacked white caption boxes beside a big subject.', swatch: ['#b45cff', '#12002a'], slots: S_FULL, defaults: { title: 'ANGKOR WORRIES', subtitle: 'LAY REMIX' } },
  { id: 'gear-ring', label: 'Gear Ring', description: 'Vertical title pill, thin lyric ring and sparks around the subject.', swatch: ['#ffb48a', '#3a0d00'], slots: S_FULL, defaults: { title: 'ARS', subtitle: 'LIHO x INDRA' } },
  { id: 'triple-green', label: 'Triple Green', description: 'Centre subject plus two mirrored side copies, giant title behind, side waveforms.', swatch: ['#8dff4a', '#003b1a'], slots: S_FULL, defaults: { title: 'LOVE AGAIN', subtitle: 'ARS REMIX  +  RITH REGAIN' } },
  { id: 'electric-blue', label: 'Electric Blue', description: 'Outlined giant title behind the subject, blue grade, glitch bars and sparks.', swatch: ['#4fd0ff', '#031a66'], slots: S_FULL, defaults: { title: 'UR LOVE', subtitle: 'I NEED YOUR LOVE TONIGHT' } },
  { id: 'golden-wedding', label: 'Golden Wedding', description: 'Warm gold grade, glowing heart frame on your photo, heart sparkles, script title.', swatch: ['#ffd36b', '#5a3300'], slots: ['background', 'logo', 'music'], defaults: { title: 'Be With You', subtitle: 'ARS Remix' } },
  { id: 'pink-y2k', label: 'Pink Y2K Frame', description: 'Glowing neon square around your photo, hearts and stars, bold script title.', swatch: ['#ff7ad9', '#4a0a3a'], slots: ['cover', 'background', 'logo', 'music'], defaults: { title: "It's You", subtitle: 'ARS Remix' } },
];

export const SLOT_LABELS: Record<SlotKey, { label: string; accept: string; hint: string }> = {
  background: { label: 'Background', accept: 'image/*,video/*', hint: 'Image or video, fills the frame' },
  subject: { label: 'Subject / Artist', accept: 'image/*,video/*', hint: 'Background is removed automatically' },
  subject2: { label: 'Second Subject', accept: 'image/*,video/*', hint: 'Optional: reuses the first if empty' },
  cover: { label: 'Cover / Photo', accept: 'image/*', hint: 'Album art or framed photo (square-cropped)' },
  logo: { label: 'Logo', accept: 'image/*', hint: 'PNG with transparency works best' },
  music: { label: 'Music', accept: 'audio/*,video/*', hint: 'Leave empty to use the demo beat' },
};

/* ------------------------------ Helpers ------------------------------ */

let seq = 0;
const cid = (p: string) => `tpl-${p}-${Date.now().toString(36)}-${seq++}`;

/** Scale % so the cover-fitted asset ends up `frac` of the frame along `axis`. */
function fitScale(asset: Asset | null, W: number, H: number, frac: number, axis: 'width' | 'height'): number {
  const sw = asset?.width || 1000;
  const sh = asset?.height || 1000;
  const cover = Math.max(W / sw, H / sh);
  const base = axis === 'width' ? sw * cover : sh * cover;
  return Math.max(5, Math.min(300, ((axis === 'width' ? W : H) * frac * 100) / base));
}

function baseClip(track: Track, type: TimelineClip['type'], name: string, dur: number): TimelineClip {
  return {
    id: cid(type),
    trackId: track.id,
    type,
    name,
    startSec: 0,
    durationSec: dur,
    inPointSec: 0,
    speed: 1,
    transform: defaultTransform(),
  };
}

function fxWith(patch: Partial<ClipFX>): ClipFX {
  return { ...DEFAULT_FX, grade: { ...DEFAULT_FX.grade }, ...patch };
}

function applyLookTo(look: string, patch: Partial<ClipFX> = {}): ClipFX {
  const l = LOOKS.find((x) => x.id === look);
  return fxWith({ ...(l ? lookPatch(l) : {}), ...patch });
}

function textCfg(patch: Partial<TextConfig>): TextConfig {
  return { ...DEFAULT_TEXT, ...patch };
}

function vizCfg(patch: Partial<VisualizerConfig>): VisualizerConfig {
  return { ...DEFAULT_VISUALIZER, colors: [...DEFAULT_VISUALIZER.colors], ...patch };
}

async function importSlot(file: File | null | undefined, preview = false): Promise<Asset | null> {
  if (!file) return null;
  const result = await importFile(file);
  if (!result) return null;
  const { asset, audioBuffer } = result;
  if (preview) return asset;
  if (audioBuffer && (asset.kind === 'audio' || asset.kind === 'video')) {
    AudioEngine.putBuffer(asset.id, audioBuffer);
  }
  void persistAssetBlob(asset, file).then((ok) => {
    if (ok) useEditor.getState().updateAsset(asset.id, { persisted: true });
  });
  return asset;
}

/* ------------------------------ Builder ------------------------------ */

/* ------------------------------ Builder ------------------------------ */

interface Ctx {
  W: number;
  H: number;
  portrait: boolean;
  dur: number;
  bg: Asset | null;
  subject: Asset | null;
  subject2: Asset | null;
  cover: Asset | null;
  logo: Asset | null;
  hasMusic: boolean;
  title: string;
  subtitle: string;
}

/** landscape/square vs portrait value picker */
const pick = <T,>(ctx: Ctx, land: T, port: T): T => (ctx.portrait ? port : land);

function mediaClip(track: Track, asset: Asset, name: string, ctx: Ctx): TimelineClip {
  const c = baseClip(track, 'video', name, ctx.dur);
  c.assetId = asset.id;
  if (asset.kind === 'video') {
    const dsp = defaultDSP();
    if (ctx.hasMusic) dsp.gainDb = -60; // keep the supplied music as the only audible track
    c.dsp = dsp;
  }
  return c;
}

interface TF {
  x?: number;
  y?: number;
  scale?: number;
  rotation?: number;
  opacity?: number;
}

function applyTF(c: TimelineClip, tf?: TF) {
  if (!tf) return;
  if (tf.x !== undefined) c.transform.x.defaultValue = tf.x;
  if (tf.y !== undefined) c.transform.y.defaultValue = tf.y;
  if (tf.scale !== undefined) c.transform.scale.defaultValue = tf.scale;
  if (tf.rotation !== undefined) c.transform.rotation.defaultValue = tf.rotation;
  if (tf.opacity !== undefined) c.transform.opacity.defaultValue = tf.opacity;
}

/** A single-clip visualizer track. */
function viz(ctx: Ctx, name: string, cfg: Partial<VisualizerConfig>, tf?: TF, fx?: Partial<ClipFX>): Track {
  const tr = makeTrack('visualizer', 1);
  const c = baseClip(tr, 'visualizer', name, ctx.dur);
  c.visualizer = vizCfg(cfg);
  applyTF(c, tf);
  if (fx) c.fx = fxWith(fx);
  tr.clips = [c];
  return tr;
}

interface SubjectSpec {
  slot: 'subject' | 'subject2';
  x: number;
  y: number;
  /** Fraction of frame height */
  frac: number;
  flipH?: boolean;
  opacity?: number;
  fx?: Partial<ClipFX>;
  /** Draw below the title/effects instead of above them (ghost double) */
  ghost?: boolean;
  look?: string;
}

interface TextSpec {
  text: string;
  x?: number;
  y: number;
  size: number;
  style?: Partial<TextConfig>;
  fx?: Partial<ClipFX>;
}

interface Spec {
  look: string;
  projectBg?: string;
  bgFx?: Partial<ClipFX>;
  bgScale?: number;
  /** When no background file is given, blur the cover art into the background */
  bgFromCover?: boolean;
  subjects?: SubjectSpec[];
  cover?: { x: number; y: number; scale: number; fx?: Partial<ClipFX> };
  title?: TextSpec & { behind?: boolean };
  subtitle?: TextSpec;
  extraTexts?: TextSpec[];
  /** Effects above the text (frames, tickers, sparkles) */
  top?: Track[];
  /** Effects between subject and background */
  behind?: Track[];
}

interface Composed {
  tracks: Track[];
  bgFx: ClipFX;
  bgScale: number;
  bgFromCover: boolean;
  projectBg: string;
}

function textClip(ctx: Ctx, name: string, spec: TextSpec): { track: Track; clip: TimelineClip } {
  const track = makeTrack('text', 1);
  const c = baseClip(track, 'text', name, ctx.dur);
  c.transform.x.defaultValue = spec.x ?? 0;
  c.transform.y.defaultValue = spec.y;
  c.text = textCfg({ content: spec.text, fontSize: Math.round(spec.size * (ctx.portrait ? 0.82 : 1)), ...spec.style });
  c.fx = fxWith({ glow: 0.4, ...spec.fx });
  track.clips = [c];
  return { track, clip: c };
}

function compose(ctx: Ctx, sp: Spec): Composed {
  const front: Track[] = [];
  const mid: Track[] = [];
  const back: Track[] = [];

  // Logo
  if (ctx.logo) {
    const tr = makeTrack('video', 1);
    const c = mediaClip(tr, ctx.logo, 'Logo', ctx);
    c.transform.scale.defaultValue = fitScale(ctx.logo, ctx.W, ctx.H, ctx.portrait ? 0.3 : 0.14, 'width');
    c.transform.x.defaultValue = ctx.portrait ? -62 : -84;
    c.transform.y.defaultValue = ctx.portrait ? -90 : -78;
    c.fx = fxWith({ glow: 0.25 });
    tr.clips = [c];
    front.push(tr);
  }

  front.push(...(sp.top ?? []));

  if (sp.title && !sp.title.behind) front.push(textClip(ctx, 'Title', { ...sp.title, fx: { punch: 0.5, ...sp.title.fx } }).track);
  if (sp.subtitle) front.push(textClip(ctx, 'Subtitle', sp.subtitle).track);
  (sp.extraTexts ?? []).forEach((t, i) => front.push(textClip(ctx, `Text ${i + 1}`, t).track));

  // Subjects
  const subjectTrack = (s: SubjectSpec): Track | null => {
    const asset = s.slot === 'subject2' ? ctx.subject2 ?? ctx.subject : ctx.subject;
    if (!asset) return null;
    const tr = makeTrack('video', 1);
    const c = mediaClip(tr, asset, s.ghost ? 'Ghost' : 'Subject (cutout)', ctx);
    c.cutout = { ...DEFAULT_CUTOUT, enabled: true };
    c.transform.scale.defaultValue = fitScale(asset, ctx.W, ctx.H, ctx.portrait ? Math.min(s.frac, 0.62) : s.frac, 'height');
    c.transform.x.defaultValue = ctx.portrait ? s.x * 0.55 : s.x;
    c.transform.y.defaultValue = s.y;
    c.transform.flipH = Boolean(s.flipH);
    if (s.opacity !== undefined) c.transform.opacity.defaultValue = s.opacity;
    c.fx = applyLookTo(s.look ?? sp.look, { punch: 0.35, ...s.fx });
    c.audioReactive = { enabled: true, bandMinHz: 20, bandMaxHz: 150, amount: 0.03 };
    tr.clips = [c];
    return tr;
  };
  const ghosts: Track[] = [];
  for (const s of sp.subjects ?? []) {
    const tr = subjectTrack(s);
    if (!tr) continue;
    (s.ghost ? ghosts : mid).push(tr);
  }

  // Cover art / framed photo
  if (sp.cover && ctx.cover) {
    const tr = makeTrack('video', 1);
    const c = mediaClip(tr, ctx.cover, 'Cover', ctx);
    c.transform.crop = 'rect';
    applyTF(c, { x: sp.cover.x, y: sp.cover.y, scale: sp.cover.scale });
    c.fx = fxWith({ glow: 0.15, punch: 0.25, ...sp.cover.fx });
    c.audioReactive = { enabled: true, bandMinHz: 20, bandMaxHz: 150, amount: 0.025 };
    tr.clips = [c];
    mid.push(tr);
  }

  if (sp.title?.behind) back.push(textClip(ctx, 'Title (behind)', { ...sp.title, fx: { punch: 0.4, ...sp.title.fx } }).track);
  back.push(...(sp.behind ?? []), ...ghosts);

  return {
    tracks: [...front, ...mid, ...back],
    bgFx: applyLookTo(sp.look, sp.bgFx),
    bgScale: sp.bgScale ?? 108,
    bgFromCover: Boolean(sp.bgFromCover),
    projectBg: sp.projectBg ?? '#05050a',
  };
}

type Builder = (ctx: Ctx) => Composed;

const PILL = { bgColor: '#ffffff', color: '#0a0a14', bold: true, shadowBlur: 0, strokeWidth: 0, bgPadding: 14 } as const;

const BUILDERS: Record<string, Builder> = {
  'fire-remix': (ctx) => {
    const sx = pick(ctx, 38, 0);
    return compose(ctx, {
      look: 'fire',
      bgFx: { shake: 0.35, shakeAudioGate: 0.5, vignette: 0.5, grain: 0.2, chroma: 0.12 },
      subjects: [{ slot: 'subject', x: sx, y: pick(ctx, 4, 14), frac: 0.94, fx: { fireAura: 0.85, glow: 0.25 } }],
      title: { text: ctx.title, y: pick(ctx, 62, 60), size: 120, style: { color: '#ffe9a0', gradient: true, gradientColor: '#f97316', strokeColor: '#2a0a00', strokeWidth: 6, glint: 0.5 } },
      subtitle: { text: ctx.subtitle, y: pick(ctx, 79, 71), size: 54, style: { color: '#ffd9b0', strokeColor: '#2a0a00', strokeWidth: 3 }, fx: { glow: 0.2 } },
      behind: [
        viz(ctx, 'Lyric Ring', { preset: 'lyricRing', colors: ['#ffe9a0', '#f97316', '#ef4444'], glow: 0.9, ringText: `${ctx.title} - ${ctx.subtitle} - `, ringRadiusPct: pick(ctx, 0.34, 0.38), ringSpinSec: -16, beatFlash: 0.6, ringSpikes: 0.75, ringEmbers: 0.6 }, { x: sx, y: pick(ctx, 2, 12) }, { punch: 0.3 }),
      ],
    });
  },

  'cyber-neon': (ctx) =>
    compose(ctx, {
      look: 'cyberpunk',
      bgFx: { rgbSplit: 0.4, punch: 0.25, vhs: 0.25, vignette: 0.4, grain: 0.15 },
      subjects: [{ slot: 'subject', x: pick(ctx, 38, 0), y: pick(ctx, 4, 14), frac: 0.94, fx: { rgbSplit: 0.7, flash: 0.15 } }],
      title: { text: ctx.title, y: pick(ctx, 60, 58), size: 120, style: { color: '#ffffff', gradient: true, gradientColor: '#00e5ff', strokeColor: '#ff2bd6', strokeWidth: 4, italic: true, glint: 0.6 } },
      subtitle: { text: ctx.subtitle, y: pick(ctx, 77, 70), size: 54, style: { color: '#ff7be9', strokeColor: '#12002a', strokeWidth: 3 }, fx: { glow: 0.2 } },
      top: [viz(ctx, 'HUD Bar', { preset: 'hud', colors: ['#00e5ff', '#ff2bd6', '#ffffff'], glow: 0.9 })],
      behind: [
        viz(ctx, 'Sparkles', { preset: 'sparkles', colors: ['#00e5ff', '#ff2bd6', '#ffffff'], particleCount: 80, glow: 0.8 }),
        viz(ctx, 'EQ Tower', { preset: 'eqTower', barCount: 56, glow: 0.8, blendMode: 'lighter' }, { scale: pick(ctx, 42, 60), x: pick(ctx, -48, 0), y: pick(ctx, 6, -28) }),
      ],
    }),

  'chrome-space': (ctx) => {
    const sx = pick(ctx, 38, 0);
    return compose(ctx, {
      look: 'chrome',
      bgFx: { punch: 0.3, vignette: 0.45, shake: 0.2, shakeAudioGate: 0.55 },
      subjects: [{ slot: 'subject', x: sx, y: pick(ctx, 4, 14), frac: 0.94, fx: { flash: 0.2, glow: 0.15 } }],
      title: { text: ctx.title, y: pick(ctx, 62, 58), size: 120, style: { color: '#f2f7ff', gradient: true, gradientColor: '#6f8fb8', strokeColor: '#0a1626', strokeWidth: 7, glint: 1 } },
      subtitle: { text: ctx.subtitle, y: pick(ctx, 79, 70), size: 52, style: { color: '#ffb36b', strokeColor: '#0a1626', strokeWidth: 3 }, fx: { glow: 0.2 } },
      behind: [
        viz(ctx, 'Star Flares', { preset: 'sparkles', colors: ['#ffffff', '#cfe3ff', '#ffb36b'], particleCount: 140, glow: 0.9 }),
        viz(ctx, 'Radial Ring', { preset: 'radial', colors: ['#d6e8ff', '#7fb2ff', '#ff9a3c'], glow: 0.85, rotationSpeed: 0.2, sensitivity: 1.2 }, { x: sx, y: pick(ctx, 4, 14), scale: pick(ctx, 105, 120) }),
      ],
    });
  },

  'title-bar': (ctx) =>
    compose(ctx, {
      look: 'neon',
      bgFx: { punch: 0.2, vignette: 0.4, grain: 0.1 },
      subjects: [{ slot: 'subject', x: pick(ctx, 38, 0), y: pick(ctx, 4, 14), frac: 0.94, fx: { glow: 0.2 } }],
      title: { text: ctx.title, y: pick(ctx, 40, 50), size: 120, style: { color: '#ffffff', gradient: true, gradientColor: '#f472b6', strokeColor: '#1a0a38', strokeWidth: 5, glint: 0.4 } },
      subtitle: { text: ctx.subtitle, y: pick(ctx, 57, 61), size: 54, style: { color: '#e9d5ff', strokeColor: '#1a0a38', strokeWidth: 3 }, fx: { glow: 0.2 } },
      top: [viz(ctx, 'Thin Bar', { preset: 'hud', colors: ['#a78bfa', '#f472b6', '#ffffff'], glow: 0.7 })],
      behind: [viz(ctx, 'Sparkles', { preset: 'sparkles', colors: ['#f9a8d4', '#a78bfa', '#ffffff'], particleCount: 50, glow: 0.7 })],
    }),

  'ticker-city': (ctx) =>
    compose(ctx, {
      look: 'redcity',
      bgScale: 114,
      bgFx: { punch: 0.55, rgbSplit: 0.5, shake: 0.4, shakeAudioGate: 0.5, vignette: 0.25 },
      subjects: [{ slot: 'subject', x: 0, y: pick(ctx, 6, 14), frac: 0.98, fx: { punch: 0.3, flash: 0.1 } }],
      top: [viz(ctx, 'Ticker', { preset: 'ticker', blendMode: 'source-over', fillOpacity: 1, colors: ['#e11d2e', '#ffffff'], rotationSpeed: 0.35, glow: 0, ringText: `${ctx.title}  \u2726  ${ctx.subtitle}  \u2726  ` })],
    }),

  'ghost-duo': (ctx) =>
    compose(ctx, {
      look: 'noir',
      projectBg: '#000000',
      bgFx: { punch: 0.3, vignette: 0.6, grain: 0.3 },
      subjects: [
        { slot: 'subject2', x: pick(ctx, -30, -10), y: 0, frac: 1.06, flipH: true, opacity: 55, ghost: true, look: 'noir', fx: { glow: 0.9, blur: 5, punch: 0.5, grade: { brightness: 230, contrast: 100, saturation: 0, temperature: 0, hue: 0 } } },
        { slot: 'subject', x: pick(ctx, 16, 0), y: pick(ctx, 4, 12), frac: 0.96, look: 'redcity', fx: { rgbSplit: 0.6, flash: 0.15 } },
      ],
      title: { text: ctx.title, y: pick(ctx, 56, 62), size: 200, style: { color: '#ffffff', strokeColor: '#000000', strokeWidth: 10, italic: false, glint: 0.7 } },
      subtitle: { text: ctx.subtitle, x: pick(ctx, 38, 0), y: pick(ctx, -52, -74), size: 96, style: { color: '#ff1f3d', italic: true, strokeColor: '#1a0000', strokeWidth: 4 }, fx: { glow: 0.8 } },
      top: [viz(ctx, 'Brackets', { preset: 'frame', frameStyle: 'brackets', colors: ['#ffffff', '#ff1f3d'], glow: 0.5, blendMode: 'source-over' })],
      behind: [viz(ctx, 'Sparkles', { preset: 'sparkles', colors: ['#ffffff', '#ffd0d6'], particleCount: 40, glow: 0.6 })],
    }),

  'caption-bar': (ctx) =>
    compose(ctx, {
      look: 'redcity',
      bgFx: { punch: 0.35, rgbSplit: 0.2, vignette: 0.2 },
      subjects: [{ slot: 'subject', x: pick(ctx, 30, 0), y: 4, frac: 0.9 }],
      title: { text: ctx.title, y: pick(ctx, 76, 78), size: 52, style: { bgColor: '#ffe600', color: '#0d0d0d', shadowBlur: 0, strokeWidth: 0, bgPadding: 22, glint: 0 }, fx: { glow: 0 } },
      subtitle: ctx.subtitle.trim() ? { text: ctx.subtitle, y: pick(ctx, 66, 70), size: 40, style: { color: '#ffffff', strokeColor: '#000', strokeWidth: 3 }, fx: { glow: 0 } } : undefined,
      top: [viz(ctx, 'Letterbox', { preset: 'frame', frameStyle: 'letterbox', colors: ['#ffe600'], glow: 0.3, blendMode: 'source-over', fillOpacity: 1 })],
    }),

  'lava-letterbox': (ctx) =>
    compose(ctx, {
      look: 'fire',
      bgFx: { shake: 0.45, shakeAudioGate: 0.5, vignette: 0.55, grain: 0.2, punch: 0.3 },
      subjects: [{ slot: 'subject', x: pick(ctx, 22, 0), y: pick(ctx, 4, 12), frac: 0.92, fx: { glow: 0.2, flash: 0.15 } }],
      title: { text: ctx.title, x: pick(ctx, 26, 0), y: pick(ctx, 74, 76), size: 58, style: { bgColor: '#ffc27a', color: '#1a0a00', shadowBlur: 0, strokeWidth: 0, bgPadding: 20 }, fx: { glow: 0 } },
      subtitle: { text: ctx.subtitle, x: pick(ctx, -46, 0), y: pick(ctx, 74, 66), size: 44, style: { color: '#ffffff', strokeColor: '#000', strokeWidth: 3 }, fx: { glow: 0.3 } },
      top: [viz(ctx, 'Letterbox', { preset: 'frame', frameStyle: 'letterbox', colors: ['#ff8a2a'], glow: 0.7, blendMode: 'source-over', fillOpacity: 1 })],
      behind: [viz(ctx, 'Embers', { preset: 'particles', colors: ['#ffd27a', '#ff8a2a', '#e02a0a'], particleCount: 180, glow: 0.8, blendMode: 'lighter' })],
    }),

  'chrome-duo': (ctx) =>
    compose(ctx, {
      look: 'chrome',
      bgFx: { punch: 0.3, vignette: 0.45, shake: 0.2, shakeAudioGate: 0.55 },
      subjects: [
        { slot: 'subject', x: pick(ctx, -40, -30), y: pick(ctx, 4, 10), frac: 0.95, fx: { flash: 0.15 } },
        { slot: 'subject2', x: pick(ctx, 40, 30), y: pick(ctx, 4, 10), frac: 0.95, fx: { flash: 0.15 } },
      ],
      title: { behind: true, text: ctx.title, y: pick(ctx, 0, -8), size: 250, style: { color: '#f2f7ff', gradient: true, gradientColor: '#6f8fb8', strokeColor: '#0a1626', strokeWidth: 8, glint: 1 } },
      subtitle: { text: ctx.subtitle, y: pick(ctx, 80, 66), size: 46, style: { color: '#ffb36b', strokeColor: '#0a1626', strokeWidth: 3 }, fx: { glow: 0.2 } },
      behind: [
        viz(ctx, 'Star Flares', { preset: 'sparkles', colors: ['#ffffff', '#cfe3ff', '#ffb36b'], particleCount: 160, glow: 0.9 }),
        viz(ctx, 'Radial Ring', { preset: 'radial', colors: ['#d6e8ff', '#7fb2ff', '#ff9a3c'], glow: 0.8, rotationSpeed: 0.15, sensitivity: 1.1 }, { scale: 92 }),
      ],
    }),

  'album-wave': (ctx) =>
    compose(ctx, {
      look: 'electric',
      bgFromCover: true,
      bgFx: { blur: 16, grade: { brightness: 55, contrast: 110, saturation: 120, temperature: 0, hue: 0 }, punch: 0.25 },
      bgScale: 135,
      cover: { x: 0, y: pick(ctx, -8, -14), scale: pick(ctx, 56, 78), fx: { glow: 0.25 } },
      title: { text: ctx.title, y: pick(ctx, 52, 48), size: 78, style: { color: '#ffffff', strokeWidth: 0 }, fx: { glow: 0.5 } },
      subtitle: { text: ctx.subtitle, y: pick(ctx, 62, 55), size: 36, style: { color: '#bfe9ff', strokeWidth: 0, bold: false }, fx: { glow: 0.2 } },
      behind: [
        viz(ctx, 'Bokeh', { preset: 'particles', colors: ['#4fd0ff', '#ffffff', '#7fb2ff'], particleCount: 90, glow: 0.8, blendMode: 'lighter', fillOpacity: 0.7 }),
        viz(ctx, 'Wave', { preset: 'waveform', waveStyle: 'filled', colors: ['#ffffff', '#4fd0ff'], glow: 0.8, lineWidth: 3, blendMode: 'lighter' }, { y: pick(ctx, 52, 60), scale: 100 }),
        ...(ctx.portrait
          ? []
          : [
              viz(ctx, 'Side EQ L', { preset: 'bars', barCount: 24, colors: ['#ffffff', '#cfefff'], glow: 0.9, mirrored: false, blendMode: 'lighter' }, { rotation: 90, x: -58, y: 0, scale: 46 }),
              viz(ctx, 'Side EQ R', { preset: 'bars', barCount: 24, colors: ['#ffffff', '#cfefff'], glow: 0.9, mirrored: false, blendMode: 'lighter' }, { rotation: -90, x: 58, y: 0, scale: 46 }),
            ]),
      ],
    }),

  'info-card': (ctx) =>
    compose(ctx, {
      look: 'cyberpunk',
      bgFromCover: true,
      bgFx: { blur: 18, grade: { brightness: 50, contrast: 115, saturation: 125, temperature: 0, hue: 0 }, punch: 0.2 },
      bgScale: 135,
      cover: { x: pick(ctx, -46, 0), y: pick(ctx, 0, -30), scale: pick(ctx, 58, 72), fx: { glow: 0.2 } },
      title: { text: ctx.title, x: pick(ctx, 4, 0), y: pick(ctx, -20, 30), size: 70, style: { align: pick(ctx, 'left', 'center') as TextConfig['align'], color: '#ffffff', strokeWidth: 0, shadowBlur: 10 }, fx: { glow: 0.2 } },
      subtitle: { text: ctx.subtitle, x: pick(ctx, 4, 0), y: pick(ctx, 8, 48), size: 34, style: { align: pick(ctx, 'left', 'center') as TextConfig['align'], color: '#e7e7f2', bold: false, strokeWidth: 0, shadowBlur: 6 }, fx: { glow: 0 } },
      behind: [viz(ctx, 'Wave', { preset: 'waveform', waveStyle: 'line', colors: ['#ffffff', '#ff4f8b'], glow: 0.6, lineWidth: 2 }, { x: pick(ctx, 34, 0), y: pick(ctx, 34, 74), scale: pick(ctx, 42, 70) })],
    }),

  'neon-rain': (ctx) =>
    compose(ctx, {
      look: 'neon',
      bgFx: { punch: 0.3, vignette: 0.45, rgbSplit: 0.3 },
      subjects: [{ slot: 'subject', x: pick(ctx, -30, 0), y: pick(ctx, 6, 14), frac: 1.0, fx: { rgbSplit: 0.4 } }],
      extraTexts: [
        { text: ctx.title, x: pick(ctx, 34, 0), y: pick(ctx, -26, 34), size: 46, style: PILL, fx: { glow: 0, punch: 0.4 } },
        { text: ctx.subtitle, x: pick(ctx, 38, 0), y: pick(ctx, 0, 46), size: 40, style: PILL, fx: { glow: 0 } },
        { text: ctx.title, x: pick(ctx, 30, 0), y: pick(ctx, 26, 58), size: 46, style: PILL, fx: { glow: 0, punch: 0.4 } },
      ],
      top: [viz(ctx, 'Sparkles', { preset: 'sparkles', colors: ['#ffffff', '#e0b3ff'], particleCount: 60, glow: 0.7 })],
      behind: [viz(ctx, 'Rain', { preset: 'particles', colors: ['#c58bff', '#ffffff'], particleCount: 200, glow: 0.5, blendMode: 'lighter', fillOpacity: 0.55 })],
    }),

  'gear-ring': (ctx) => {
    const sx = pick(ctx, 24, 0);
    const vertical = ctx.title.replace(/\s+/g, '').slice(0, 8).split('').join('\n') || ' ';
    return compose(ctx, {
      look: 'fire',
      bgFx: { shake: 0.5, shakeAudioGate: 0.5, vignette: 0.5, punch: 0.3, grain: 0.15 },
      subjects: [{ slot: 'subject', x: sx, y: pick(ctx, 4, 12), frac: 0.94, fx: { chroma: 0.1, flash: 0.1 } }],
      title: { text: vertical, x: pick(ctx, -44, -38), y: 0, size: 110, style: { color: '#ffb48a', strokeWidth: 0, shadowBlur: 14 }, fx: { glow: 0.5 } },
      subtitle: { text: ctx.subtitle, x: pick(ctx, -8, 0), y: pick(ctx, 76, 74), size: 40, style: { color: '#ffd9c2', strokeColor: '#2a0a00', strokeWidth: 3 }, fx: { glow: 0.2 } },
      behind: [viz(ctx, 'Text Ring', { preset: 'lyricRing', colors: ['#ffb48a', '#ff7a3a', '#ff3a1a'], glow: 0.7, ringText: `${ctx.title} ${ctx.subtitle} `, ringRadiusPct: 0.3, ringSpinSec: 20, beatFlash: 0.3, ringSpikes: 0.2, ringEmbers: 0.75 }, { x: sx, y: pick(ctx, 2, 10) })],
    });
  },

  'triple-green': (ctx) =>
    compose(ctx, {
      look: 'green',
      bgFx: { punch: 0.3, vignette: 0.45, chroma: 0.15 },
      subjects: [
        { slot: 'subject', x: 0, y: pick(ctx, 6, 14), frac: 0.98, fx: { flash: 0.15, glow: 0.2 } },
        { slot: 'subject', x: pick(ctx, -34, -30), y: pick(ctx, 8, 16), frac: 0.72, flipH: true, opacity: 92 },
        { slot: 'subject', x: pick(ctx, 34, 30), y: pick(ctx, 8, 16), frac: 0.72, opacity: 92 },
      ],
      title: { behind: true, text: ctx.title, y: pick(ctx, -32, -52), size: 250, style: { color: '#9dff5a', strokeWidth: 0, shadowBlur: 24 }, fx: { glow: 0.8 } },
      subtitle: { text: ctx.subtitle, y: pick(ctx, 77, 78), size: 46, style: { bgColor: 'rgba(8,60,25,0.78)', color: '#eaffdb', strokeWidth: 0, shadowBlur: 0, bgPadding: 20 }, fx: { glow: 0 } },
      behind: [
        viz(ctx, 'Sparkles', { preset: 'sparkles', colors: ['#c9ff9a', '#ffffff'], particleCount: 60, glow: 0.8 }),
        viz(ctx, 'Wave L', { preset: 'waveform', waveStyle: 'mirror', colors: ['#ffffff', '#8dff4a'], glow: 0.9, lineWidth: 3, blendMode: 'lighter' }, { rotation: 90, x: pick(ctx, -62, -52), scale: 52 }),
        viz(ctx, 'Wave R', { preset: 'waveform', waveStyle: 'mirror', colors: ['#ffffff', '#8dff4a'], glow: 0.9, lineWidth: 3, blendMode: 'lighter' }, { rotation: -90, x: pick(ctx, 62, 52), scale: 52 }),
      ],
    }),

  'electric-blue': (ctx) =>
    compose(ctx, {
      look: 'electric',
      bgFx: { chroma: 0.3, vhs: 0.2, rgbSplit: 0.6, punch: 0.4, flash: 0.15, vignette: 0.35 },
      subjects: [{ slot: 'subject', x: pick(ctx, 14, 0), y: pick(ctx, 4, 12), frac: 1.0, fx: { rgbSplit: 0.5, flash: 0.15 } }],
      title: { behind: true, text: ctx.title, y: 0, size: 300, style: { color: 'rgba(0,0,0,0)', strokeColor: '#e6f6ff', strokeWidth: 4, shadowBlur: 0 }, fx: { glow: 0 } },
      subtitle: { text: ctx.subtitle, x: pick(ctx, -38, 0), y: pick(ctx, 42, 70), size: 44, style: { color: '#ffffff', italic: true, strokeColor: '#031a66', strokeWidth: 4 }, fx: { glow: 0.5 } },
      top: [viz(ctx, 'Brackets', { preset: 'frame', frameStyle: 'brackets', colors: ['#7fd8ff'], glow: 0.9, blendMode: 'lighter' })],
      behind: [
        viz(ctx, 'Sparkles', { preset: 'sparkles', colors: ['#4fd0ff', '#ffffff'], particleCount: 90, glow: 0.9 }),
        viz(ctx, 'Beat Bars', { preset: 'frame', frameStyle: 'beatBars', colors: ['#2f7bff', '#9fe6ff'], blendMode: 'lighter' }),
      ],
    }),

  'golden-wedding': (ctx) =>
    compose(ctx, {
      look: 'gold',
      bgScale: 106,
      bgFx: { punch: 0.12, vignette: 0.35, grain: 0.05 },
      title: { text: ctx.title, y: pick(ctx, 56, 52), size: 130, style: { color: '#fff1b8', gradient: true, gradientColor: '#ffb52e', italic: true, strokeColor: '#5a3300', strokeWidth: 5, glint: 0.6 } },
      subtitle: { text: ctx.subtitle, y: pick(ctx, 72, 63), size: 44, style: { bgColor: 'rgba(255,255,255,0.88)', color: '#8a5a00', strokeWidth: 0, shadowBlur: 0, bgPadding: 18, bold: true }, fx: { glow: 0 } },
      top: [
        viz(ctx, 'Heart Frame', { preset: 'frame', frameStyle: 'heart', colors: ['#ffd36b', '#fff1b8'], glow: 0.9, blendMode: 'lighter', lineWidth: 3 }, { y: pick(ctx, -8, -12) }),
        viz(ctx, 'Thin Bar', { preset: 'hud', colors: ['#ffd36b', '#fff1b8', '#ffffff'], glow: 0.7 }),
      ],
      behind: [viz(ctx, 'Heart Sparkles', { preset: 'sparkles', sparkShape: 'heart', colors: ['#ffd36b', '#ffb3c8', '#ffffff'], particleCount: 90, glow: 0.8 })],
    }),

  'pink-y2k': (ctx) =>
    compose(ctx, {
      look: 'pink',
      projectBg: '#4a0a3a',
      bgFromCover: true,
      bgFx: { blur: 14, grade: { brightness: 80, contrast: 110, saturation: 130, temperature: 0, hue: -8 }, punch: 0.25 },
      bgScale: 135,
      cover: { x: 0, y: pick(ctx, -4, -14), scale: pick(ctx, 70, 70), fx: { glow: 0.2 } },
      title: { text: ctx.title, y: pick(ctx, 58, 44), size: 140, style: { color: '#ffffff', italic: true, strokeColor: '#ff3fa8', strokeWidth: 8, shadowBlur: 18 }, fx: { glow: 0.8, punch: 0.5 } },
      subtitle: { text: ctx.subtitle, y: pick(ctx, 76, 55), size: 44, style: { color: '#ffffff', strokeColor: '#c2188a', strokeWidth: 4 }, fx: { glow: 0.5 } },
      top: [
        viz(ctx, 'Neon Square', { preset: 'frame', frameStyle: 'square', colors: ['#ff7ad9', '#ffffff'], glow: 1, blendMode: 'lighter', lineWidth: 3 }, { y: pick(ctx, -4, -14) }),
        viz(ctx, 'Hearts', { preset: 'sparkles', sparkShape: 'heart', colors: ['#ff9ae0', '#ffffff', '#ff5fb8'], particleCount: 70, glow: 0.9 }),
        viz(ctx, 'Stars', { preset: 'sparkles', colors: ['#ffffff', '#ffd1f2'], particleCount: 50, glow: 0.9 }),
      ],
    }),
};

/* ------------------------------ Public API ------------------------------ */

export interface TemplateResult {
  ok: boolean;
  reason?: string;
}

export interface BuiltTemplate {
  project: Project;
  assets: Asset[];
}

/**
 * Builds the project without touching the editor store. With `preview` the assets are kept in memory only:
 * nothing is persisted, no audio is decoded into the engine and the demo beat is skipped.
 */
export async function buildTemplate(templateId: string, inputs: TemplateInputs, preview = false): Promise<BuiltTemplate | null> {
  const builder = BUILDERS[templateId];
  if (!builder) return null;

  const { w: W, h: H } = ORIENTATIONS[inputs.orientation];
  const portrait = inputs.orientation === 'portrait';

  const [bg, subject, subject2, cover, logo, music] = await Promise.all([
    importSlot(inputs.background, preview),
    importSlot(inputs.subject, preview),
    importSlot(inputs.subject2, preview),
    importSlot(inputs.cover, preview),
    importSlot(inputs.logo, preview),
    importSlot(inputs.music, preview),
  ]);

  let audioAsset = music;
  if (!audioAsset && !preview) {
    try {
      const beat = await generateDemoBeat();
      if (beat.audioBuffer) AudioEngine.putBuffer(beat.asset.id, beat.audioBuffer);
      audioAsset = beat.asset;
    } catch {
      /* silent project still works */
    }
  }

  const dur = Math.max(5, Math.min(600, audioAsset?.durationSec ?? bg?.durationSec ?? 24));
  const ctx: Ctx = {
    W,
    H,
    portrait,
    dur,
    bg,
    subject,
    subject2,
    cover,
    logo,
    hasMusic: Boolean(music),
    title: inputs.title.trim() || ' ',
    subtitle: inputs.subtitle.trim() || ' ',
  };

  const layers = builder(ctx);
  const tracks = [...layers.tracks];

  const bgAsset = bg ?? (layers.bgFromCover ? cover : null);
  if (bgAsset) {
    const tr = makeTrack('video', 90);
    tr.name = 'Background';
    const c = mediaClip(tr, bgAsset, 'Background', ctx);
    c.transform.scale.defaultValue = layers.bgScale;
    c.fx = layers.bgFx;
    c.audioReactive = { enabled: true, bandMinHz: 20, bandMaxHz: 150, amount: 0.05 };
    if (bgAsset.kind === 'video') c.durationSec = Math.min(dur, bgAsset.durationSec ?? dur);
    tr.clips = [c];
    tracks.push(tr);
  }

  if (audioAsset) {
    const tr = makeTrack('audio', 1);
    const c = baseClip(tr, 'audio', audioAsset.name, Math.min(dur, audioAsset.durationSec ?? dur));
    c.assetId = audioAsset.id;
    tr.clips = [c];
    tracks.push(tr);
  }

  // Number same-type tracks so the timeline labels read cleanly
  const counters: Record<string, number> = {};
  for (const tr of tracks) {
    if (tr.name === 'Background' || tr.type === 'audio') continue;
    counters[tr.type] = (counters[tr.type] ?? 0) + 1;
    const base = tr.type === 'video' ? 'Video' : tr.type === 'text' ? 'Text' : 'Visualizer';
    tr.name = `${base} ${counters[tr.type]}`;
  }

  const assets = [bg, subject, subject2, cover, logo, audioAsset].filter((a): a is Asset => Boolean(a));
  const def = TEMPLATES.find((t) => t.id === templateId);
  const project: Project = {
    id: `tpl-${Date.now().toString(36)}`,
    name: def ? `${def.label} - ${inputs.title.trim() || 'Untitled'}` : 'Template project',
    width: W,
    height: H,
    fps: 30,
    durationSec: dur,
    bgColor: layers.projectBg,
    tracks,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  return { project, assets };
}

export async function applyTemplate(templateId: string, inputs: TemplateInputs): Promise<TemplateResult> {
  const built = await buildTemplate(templateId, inputs);
  if (!built) return { ok: false, reason: 'Unknown template' };
  useEditor.getState().loadProject(built.project, built.assets);
  useEditor.getState().setPlayhead(0);
  return { ok: true };
}
