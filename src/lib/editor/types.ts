/**
 * TVR-Visualizer - Core Data Model
 * Based on SRS v1.1 section 7 (Core Data Schema)
 */

export type TrackType = 'video' | 'visualizer' | 'text' | 'audio';

export type AssetKind = 'video' | 'audio' | 'image' | 'font' | 'lyrics';

export type Easing = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut';

export interface Keyframe {
  /** Time in seconds, relative to clip start */
  timeSec: number;
  value: number;
  easing: Easing;
}

export interface KeyframedValue {
  defaultValue: number;
  keyframes: Keyframe[];
}

export type CropShape = 'none' | 'rect' | 'circle';

export interface Transform {
  x: KeyframedValue;
  y: KeyframedValue;
  scale: KeyframedValue;
  rotation: KeyframedValue;
  opacity: KeyframedValue;
  flipH: boolean;
  flipV: boolean;
  crop: CropShape;
}

export const EQ_BAND_FREQS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;

export interface EQBand {
  freq: number;
  gainDb: number;
  q: number;
}

export type BiquadTypeName = 'lowpass' | 'highpass' | 'bandpass' | 'notch';

export interface SweepFilter {
  type: BiquadTypeName;
  cutoffHz: KeyframedValue;
  q: number;
}

export interface AudioDSP {
  gainDb: number;
  fadeInSec: number;
  fadeOutSec: number;
  pitchSemitones: number;
  eqBands: EQBand[];
  filter?: SweepFilter;
}

export type VisualizerPreset =
  | 'bars'
  | 'radial'
  | 'waveform'
  | 'particles'
  | 'mesh3d'
  | 'lyricRing'
  | 'sparkles'
  | 'eqTower'
  | 'hud'
  | 'ticker'
  | 'frame';

export type FrameStyle = 'letterbox' | 'brackets' | 'square' | 'heart' | 'beatBars';
export type SparkShape = 'star' | 'heart';

export type WaveStyle = 'line' | 'filled' | 'mirror';

export type BlendMode = 'source-over' | 'screen' | 'lighter' | 'overlay';

export interface VisualizerConfig {
  preset: VisualizerPreset;
  minHz: number;
  maxHz: number;
  fftSize: 512 | 1024 | 2048 | 4096;
  smoothing: number;
  sensitivity: number;
  barCount: number;
  barSpacing: number;
  cornerRadius: number;
  colors: string[];
  glow: number;
  blendMode: BlendMode;
  mirrored: boolean;
  lineWidth: number;
  /** Waveform preset render style (FR-4.1 preset 3 styling) */
  waveStyle: WaveStyle;
  particleCount: number;
  rotationSpeed: number;
  fillOpacity: number;
  /** Lyric Ring preset: text repeated around the glowing ring */
  ringText: string;
  /** Lyric Ring preset: ring radius as a fraction (0.1..0.45) of min(width,height) */
  ringRadiusPct: number;
  /** Lyric Ring preset: seconds per full text revolution (negative = reverse) */
  ringSpinSec: number;
  /** Lyric Ring preset: full-frame flash intensity on detected beats (0..1) */
  beatFlash: number;
  /** Lyric Ring preset: FFT-driven spikes around the ring (0..1) */
  ringSpikes: number;
  /** Lyric Ring preset: rising fire ember particles (0..1) */
  ringEmbers: number;
  /** Frame preset: which overlay to draw */
  frameStyle?: FrameStyle;
  /** Sparkles preset: particle shape */
  sparkShape?: SparkShape;
}

export interface TextConfig {
  content: string;
  fontFamily: string;
  fontSize: number;
  color: string;
  bold: boolean;
  italic: boolean;
  align: 'left' | 'center' | 'right';
  strokeColor: string;
  strokeWidth: number;
  shadowBlur: number;
  bgColor: string;
  bgPadding: number;
  gradient: boolean;
  gradientColor: string;
  /** Chrome-title glint sweep with star flare (0..1, 0 = off) */
  glint?: number;
}

export interface ColorGrade {
  brightness: number;
  contrast: number;
  saturation: number;
  temperature: number;
  hue: number;
}

export interface ClipFX {
  glow: number;
  blur: number;
  vignette: number;
  grain: number;
  vhs: number;
  chroma: number;
  shake: number;
  shakeAudioGate: number;
  grade: ColorGrade;
  /** Beat-driven zoom punch (0..1) */
  punch?: number;
  /** Beat-driven white flash (0..1) */
  flash?: number;
  /** Beat-driven RGB split (0..1) */
  rgbSplit?: number;
  /** Audio-reactive flame aura around the subject silhouette (0..1) */
  fireAura?: number;
  /** Two-tone wash used by look presets (media clips) */
  tint?: ColorTint;
}

/** Effects + Color Grading values that can be keyframed over a clip. */
export const FX_KEY_PROPS = [
  'glow',
  'blur',
  'vignette',
  'grain',
  'vhs',
  'chroma',
  'shake',
  'brightness',
  'contrast',
  'saturation',
  'temperature',
  'hue',
] as const;
export type FxKeyProp = (typeof FX_KEY_PROPS)[number];
export type FxKeys = Partial<Record<FxKeyProp, Keyframe[]>>;

const GRADE_KEY_PROPS: ReadonlySet<string> = new Set(['brightness', 'contrast', 'saturation', 'temperature', 'hue']);

export function isFxKeyProp(prop: string): prop is FxKeyProp {
  return (FX_KEY_PROPS as readonly string[]).includes(prop);
}

export interface ColorTint {
  /** Color washed over the shadows (bottom of the frame) */
  from: string;
  /** Color washed over the highlights (top of the frame) */
  to: string;
  amount: number;
}

/** In-browser subject segmentation (alpha matte) for image/video clips. */
export interface CutoutConfig {
  enabled: boolean;
  invert: boolean;
  /** Edge softness in source pixels (0..8) */
  feather: number;
}

export interface AudioReactiveBinding {
  enabled: boolean;
  bandMinHz: number;
  bandMaxHz: number;
  amount: number;
}

/* --------------------------- Transitions (FR-2.6) --------------------------- */

export type TransitionType =
  | 'none'
  | 'crossDissolve'
  | 'fadeBlack'
  | 'zoomIn'
  | 'zoomOut'
  | 'whipPan'
  | 'glitch';

export interface ClipTransition {
  type: TransitionType;
  durationSec: number;
}

export const DEFAULT_TRANSITION_SEC = 0.5;

export const TRANSITION_LABELS: Record<TransitionType, string> = {
  none: 'None',
  crossDissolve: 'Cross Dissolve',
  fadeBlack: 'Fade to Black',
  zoomIn: 'Zoom In',
  zoomOut: 'Zoom Out',
  whipPan: 'Whip Pan',
  glitch: 'Glitch',
};

/** Styles available as a transition-IN (crossDissolve reads the previous clip). */
export const TRANSITION_IN_TYPES: TransitionType[] = [
  'none',
  'crossDissolve',
  'fadeBlack',
  'zoomIn',
  'zoomOut',
  'whipPan',
  'glitch',
];

/** Styles available as a transition-OUT (self-contained on the outgoing clip). */
export const TRANSITION_OUT_TYPES: TransitionType[] = [
  'none',
  'fadeBlack',
  'zoomIn',
  'zoomOut',
  'whipPan',
  'glitch',
];

export interface TimelineClip {
  id: string;
  trackId: string;
  assetId?: string;
  type: TrackType;
  name: string;
  /** Position on the timeline in seconds */
  startSec: number;
  /** Visible duration on the timeline in seconds */
  durationSec: number;
  /** Trim offset inside the source media in seconds */
  inPointSec: number;
  speed: number;
  transform: Transform;
  dsp?: AudioDSP;
  visualizer?: VisualizerConfig;
  text?: TextConfig;
  fx?: ClipFX;
  audioReactive?: AudioReactiveBinding;
  cutout?: CutoutConfig;
  /** Transition applied when this clip appears (start of the clip). */
  transitionIn?: ClipTransition;
  /** Transition applied when this clip disappears (end of the clip). */
  transitionOut?: ClipTransition;
  /** Keyframe tracks for Effects / Color Grading values; the static `fx` value is the fallback when a track is empty. */
  fxKeys?: FxKeys;
}

export interface Track {
  id: string;
  type: TrackType;
  name: string;
  muted: boolean;
  solo: boolean;
  locked: boolean;
  visible: boolean;
  clips: TimelineClip[];
}

export interface TextItem {
  startSec: number;
  endSec: number;
  text: string;
}

export interface Asset {
  id: string;
  name: string;
  kind: AssetKind;
  mimeType: string;
  sizeBytes: number;
  durationSec?: number;
  width?: number;
  height?: number;
  /** Runtime-only: blob object URL. Not serialized to JSON. */
  url?: string;
  /** Downsampled 0..1 peaks for waveform drawing */
  waveformPeaks?: number[];
  /** Detected beat times in seconds (source-relative) */
  beats?: number[];
  /** Data-URL thumbnail */
  thumbUrl?: string;
  /** Parsed lyric entries for lyrics assets */
  textItems?: TextItem[];
  /** Font family name registered at runtime for font assets */
  fontFamily?: string;
  /** True if the binary blob is persisted in IndexedDB */
  persisted?: boolean;
}

export type Fps = 24 | 30 | 60;

export interface Project {
  id: string;
  name: string;
  width: number;
  height: number;
  fps: Fps;
  durationSec: number;
  bgColor: string;
  tracks: Track[];
  createdAt: number;
  updatedAt: number;
}

export interface ExportSettings {
  resolution: 720 | 1080 | 1440 | 2160;
  fps: Fps;
  bitrateMbps: number;
  container: 'auto' | 'mp4' | 'webm';
}

/* ---------------------------- Runtime state ---------------------------- */

export interface Selection {
  clipIds: string[];
}

/* ------------------------------ Defaults ------------------------------ */

export const DEFAULT_VISUALIZER: VisualizerConfig = {
  preset: 'bars',
  minHz: 20,
  maxHz: 16000,
  fftSize: 2048,
  smoothing: 0.8,
  sensitivity: 1.0,
  barCount: 64,
  barSpacing: 2,
  cornerRadius: 3,
  colors: ['#a78bfa', '#e879f9', '#f472b6'],
  glow: 0.6,
  blendMode: 'lighter',
  mirrored: false,
  lineWidth: 2,
  waveStyle: 'line',
  particleCount: 120,
  rotationSpeed: 0.15,
  fillOpacity: 0.85,
  ringText: 'PYRAMIDS & PARADOX - ARS REMIX - ',
  ringRadiusPct: 0.3,
  ringSpinSec: 14,
  beatFlash: 0.55,
  ringSpikes: 0.7,
  ringEmbers: 0.5,
};

export const DEFAULT_CUTOUT: CutoutConfig = { enabled: false, invert: false, feather: 1.5 };

export const DEFAULT_TEXT: TextConfig = {
  content: 'Double-click to edit',
  fontFamily: 'geist-sans',
  fontSize: 64,
  color: '#ffffff',
  bold: true,
  italic: false,
  align: 'center',
  strokeColor: '#000000',
  strokeWidth: 0,
  shadowBlur: 8,
  bgColor: 'transparent',
  bgPadding: 12,
  gradient: false,
  gradientColor: '#e879f9',
  glint: 0,
};

export const DEFAULT_GRADE: ColorGrade = {
  brightness: 100,
  contrast: 100,
  saturation: 100,
  temperature: 0,
  hue: 0,
};

export const DEFAULT_FX: ClipFX = {
  glow: 0,
  blur: 0,
  vignette: 0,
  grain: 0,
  vhs: 0,
  chroma: 0,
  shake: 0,
  shakeAudioGate: 0.5,
  grade: DEFAULT_GRADE,
};

export function defaultTransform(scale = 100): Transform {
  return {
    x: { defaultValue: 0, keyframes: [] },
    y: { defaultValue: 0, keyframes: [] },
    scale: { defaultValue: scale, keyframes: [] },
    rotation: { defaultValue: 0, keyframes: [] },
    opacity: { defaultValue: 100, keyframes: [] },
    flipH: false,
    flipV: false,
    crop: 'none',
  };
}

export function defaultDSP(): AudioDSP {
  return {
    gainDb: 0,
    fadeInSec: 0,
    fadeOutSec: 0,
    pitchSemitones: 0,
    eqBands: EQ_BAND_FREQS.map((freq) => ({ freq, gainDb: 0, q: 1 })),
  };
}

export const TRACK_HEIGHTS: Record<TrackType, number> = {
  video: 56,
  audio: 48,
  text: 36,
  visualizer: 36,
};

export const TRACK_LABELS: Record<TrackType, string> = {
  video: 'Video / Image',
  visualizer: 'Visualizer',
  text: 'Text / Lyrics',
  audio: 'Audio',
};

export const TRACK_ACCENTS: Record<TrackType, string> = {
  video: '#34d399',
  visualizer: '#e879f9',
  text: '#a78bfa',
  audio: '#fbbf24',
};

export const PRESET_BANDS: Array<{ label: string; min: number; max: number }> = [
  { label: 'Full Mix', min: 20, max: 16000 },
  { label: 'Kick / Bass', min: 20, max: 120 },
  { label: 'Low-Mid', min: 120, max: 500 },
  { label: 'Vocals', min: 250, max: 3000 },
  { label: 'Hi-Hats', min: 4000, max: 16000 },
];

export const EASING_FN: Record<Easing, (t: number) => number> = {
  linear: (t) => t,
  easeIn: (t) => t * t,
  easeOut: (t) => 1 - (1 - t) * (1 - t),
  easeInOut: (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
};

/** Evaluate a KeyframedValue at clip-relative time (seconds) */
export function evalKeyframed(kv: KeyframedValue | undefined, tSec: number): number {
  if (!kv) return 0;
  const kfs = kv.keyframes;
  if (!kfs || kfs.length === 0) return kv.defaultValue;
  // Keyframes are normally already ordered; only copy + sort when they are not (this runs every frame)
  let sorted = kfs;
  for (let i = 1; i < kfs.length; i++) {
    if (kfs[i].timeSec < kfs[i - 1].timeSec) {
      sorted = [...kfs].sort((a, b) => a.timeSec - b.timeSec);
      break;
    }
  }
  if (tSec <= sorted[0].timeSec) return sorted[0].value;
  const last = sorted[sorted.length - 1];
  if (tSec >= last.timeSec) return last.value;
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (tSec >= a.timeSec && tSec <= b.timeSec) {
      const span = b.timeSec - a.timeSec;
      const raw = span <= 0 ? 1 : (tSec - a.timeSec) / span;
      const eased = EASING_FN[b.easing ?? 'linear'](raw);
      return a.value + (b.value - a.value) * eased;
    }
  }
  return kv.defaultValue;
}

export function evalTransform(tr: Transform, clipT: number) {
  return {
    x: evalKeyframed(tr.x, clipT),
    y: evalKeyframed(tr.y, clipT),
    scale: evalKeyframed(tr.scale, clipT),
    rotation: evalKeyframed(tr.rotation, clipT),
    opacity: Math.max(0, Math.min(100, evalKeyframed(tr.opacity, clipT))),
    flipH: tr.flipH,
    flipV: tr.flipV,
    crop: tr.crop ?? 'none',
  };
}

export function projectEndSec(project: Project): number {
  let end = 0;
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      end = Math.max(end, clip.startSec + clip.durationSec);
    }
  }
  return end;
}

/** Static (un-keyframed) value of an Effects / Color Grading property. */
export function fxStaticValue(fx: ClipFX | undefined, prop: FxKeyProp): number {
  if (!fx) return DEFAULT_FX_VALUES[prop];
  return GRADE_KEY_PROPS.has(prop) ? fx.grade[prop as keyof ColorGrade] : (fx[prop as keyof ClipFX] as number);
}

const DEFAULT_FX_VALUES: Record<FxKeyProp, number> = {
  glow: 0,
  blur: 0,
  vignette: 0,
  grain: 0,
  vhs: 0,
  chroma: 0,
  shake: 0,
  brightness: 100,
  contrast: 100,
  saturation: 100,
  temperature: 0,
  hue: 0,
};

/** Value of an Effects / Color Grading property at clip-relative time, honoring keyframes. */
export function evalFxProp(clip: TimelineClip, prop: FxKeyProp, tSec: number): number {
  const kfs = clip.fxKeys?.[prop];
  const base = fxStaticValue(clip.fx, prop);
  if (!kfs || kfs.length === 0) return base;
  return evalKeyframed({ defaultValue: base, keyframes: kfs }, tSec);
}

/** Returns the clip with every keyframed fx value replaced by its value at `t` (the clip itself if nothing is keyed). */
export function resolveClipFx(clip: TimelineClip, t: number): TimelineClip {
  const keys = clip.fxKeys;
  if (!keys || !clip.fx) return clip;
  const tLocal = t - clip.startSec;
  const fx: ClipFX = { ...clip.fx, grade: { ...clip.fx.grade } };
  let keyed = false;
  for (const prop of FX_KEY_PROPS) {
    const kfs = keys[prop];
    if (!kfs || kfs.length === 0) continue;
    keyed = true;
    const v = evalKeyframed({ defaultValue: fxStaticValue(clip.fx, prop), keyframes: kfs }, tLocal);
    if (GRADE_KEY_PROPS.has(prop)) fx.grade[prop as keyof ColorGrade] = v;
    else (fx as unknown as Record<string, number>)[prop] = v;
  }
  return keyed ? { ...clip, fx } : clip;
}
