'use client';

import { AudioEngine } from './audio-engine';
import { generateDemoBeat, importFile } from './media';
import { makeTrack, useEditor } from './store';
import {
  Asset,
  DEFAULT_FX,
  DEFAULT_VISUALIZER,
  Project,
  TimelineClip,
  Track,
  defaultTransform,
} from './types';

/**
 * One-click "Pyramids & Paradox (Remix VFX)" demo scene.
 *
 * Recreates the signature look of the analysed YouTube VFX inside
 * TVR-Visualizer using only existing engine features:
 *  - Cinematic fire/pyramid background image with glow, chromatic aberration,
 *    audio-gated camera shake, vignette, grain and warm color grading
 *  - The new `lyricRing` visualizer preset: glowing ring with lyrics scrolling
 *    around it, FFT spikes, beat flash and rising fire embers
 *  - Gold gradient title text with neon glow
 *  - A generated royalty-free demo beat driving everything (Web Audio FFT)
 */

const DEMO_BG_URL = '/demo/pyramids-bg.jpg';
const DEMO_DURATION = 24;

async function imageAssetFromUrl(url: string, name: string): Promise<Asset | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    const file = new File([blob], name, { type: blob.type || 'image/jpeg' });
    const result = await importFile(file);
    return result?.asset ?? null;
  } catch {
    return null;
  }
}

export interface DemoSceneResult {
  ok: boolean;
  reason?: string;
}

export async function loadVfxDemoScene(): Promise<DemoSceneResult> {
  const store = useEditor.getState();

  /* ---------------- Assets ---------------- */
  const bgAsset = await imageAssetFromUrl(DEMO_BG_URL, 'pyramids-bg.jpg');
  if (!bgAsset) return { ok: false, reason: 'Demo background not available' };

  let audioAsset: Asset | null = null;
  try {
    const beat = await generateDemoBeat();
    if (beat.audioBuffer) AudioEngine.putBuffer(beat.asset.id, beat.audioBuffer);
    audioAsset = beat.asset;
  } catch {
    /* demo still works silently without audio */
  }

  /* ---------------- Tracks (top -> bottom) ---------------- */
  const textTrack: Track = makeTrack('text', 1);
  const vizTrack: Track = makeTrack('visualizer', 1);
  const videoTrack: Track = makeTrack('video', 1);
  const audioTrack: Track = makeTrack('audio', 1);

  /* ---------------- Gold title text clip ---------------- */
  const titleClip: TimelineClip = {
    id: `demo-title-${Date.now().toString(36)}`,
    trackId: textTrack.id,
    type: 'text',
    name: 'Title',
    startSec: 0,
    durationSec: DEMO_DURATION,
    inPointSec: 0,
    speed: 1,
    transform: { ...defaultTransform(), y: { defaultValue: -30, keyframes: [] } },
    text: {
      content: 'PYRAMIDS & PARADOX\nAARON SZ (ARS REMIX)',
      fontFamily: 'geist-sans',
      fontSize: 96,
      color: '#fbbf24',
      bold: true,
      italic: false,
      align: 'center',
      strokeColor: '#1a0b02',
      strokeWidth: 5,
      shadowBlur: 14,
      bgColor: 'transparent',
      bgPadding: 12,
      gradient: true,
      gradientColor: '#f97316',
    },
    fx: { ...DEFAULT_FX, glow: 0.7 },
  };

  /* ---------------- Lyric Ring visualizer clip ---------------- */
  const ringClip: TimelineClip = {
    id: `demo-ring-${Date.now().toString(36)}`,
    trackId: vizTrack.id,
    type: 'visualizer',
    name: 'Lyric Ring VFX',
    startSec: 0,
    durationSec: DEMO_DURATION,
    inPointSec: 0,
    speed: 1,
    transform: defaultTransform(),
    visualizer: {
      ...DEFAULT_VISUALIZER,
      preset: 'lyricRing',
      colors: ['#fbbf24', '#f97316', '#ef4444'],
      glow: 0.9,
      blendMode: 'lighter',
      smoothing: 0.72,
      sensitivity: 1.15,
      minHz: 20,
      maxHz: 16000,
      ringText: 'PYRAMIDS & PARADOX - AARON SZ - ARS REMIX - ',
      ringRadiusPct: 0.33,
      ringSpinSec: -16,
      beatFlash: 0.6,
      ringSpikes: 0.75,
      ringEmbers: 0.55,
    },
  };

  /* ---------------- Cinematic background clip ---------------- */
  const bgClip: TimelineClip = {
    id: `demo-bg-${Date.now().toString(36)}`,
    trackId: videoTrack.id,
    assetId: bgAsset.id,
    type: 'video',
    name: 'Pyramids BG',
    startSec: 0,
    durationSec: DEMO_DURATION,
    inPointSec: 0,
    speed: 1,
    transform: {
      ...defaultTransform(),
      scale: { defaultValue: 108, keyframes: [] },
    },
    fx: {
      ...DEFAULT_FX,
      glow: 0.35,
      chroma: 0.14,
      shake: 0.4,
      shakeAudioGate: 0.55,
      vignette: 0.55,
      grain: 0.22,
      grade: {
        brightness: 96,
        contrast: 110,
        saturation: 118,
        temperature: 55,
        hue: 0,
      },
    },
    audioReactive: { enabled: true, bandMinHz: 20, bandMaxHz: 120, amount: 0.08 },
  };

  /* ---------------- Audio clip ---------------- */
  const audioClip: TimelineClip | null = audioAsset
    ? {
        id: `demo-audio-${Date.now().toString(36)}`,
        trackId: audioTrack.id,
        assetId: audioAsset.id,
        type: 'audio',
        name: 'Demo Beat 120bpm',
        startSec: 0,
        durationSec: Math.min(DEMO_DURATION, audioAsset.durationSec ?? DEMO_DURATION),
        inPointSec: 0,
        speed: 1,
        transform: defaultTransform(),
        dsp: undefined,
      }
    : null;

  if (audioClip) audioTrack.clips = [audioClip];
  videoTrack.clips = [bgClip];
  vizTrack.clips = [ringClip];
  textTrack.clips = [titleClip];

  const tracks = audioClip ? [textTrack, vizTrack, videoTrack, audioTrack] : [textTrack, vizTrack, videoTrack];

  const project: Project = {
    id: `demo-${Date.now().toString(36)}`,
    name: 'Pyramids & Paradox - VFX Demo',
    width: 1920,
    height: 1080,
    fps: 30,
    durationSec: DEMO_DURATION,
    bgColor: '#0a0502',
    tracks,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  store.loadProject(project, audioAsset ? [bgAsset, audioAsset] : [bgAsset]);
  useEditor.getState().setPlayhead(0);
  return { ok: true };
}
