'use client';

import { Asset, AssetKind, TextItem } from './types';
import { newId } from './store';

/* ------------------------------ Helpers ------------------------------ */

export function formatTime(t: number, fps = 30): string {
  const sign = t < 0 ? '-' : '';
  t = Math.abs(t);
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  const f = Math.floor((t % 1) * fps);
  return `${sign}${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}:${String(f).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

const VIDEO_EXT = ['mp4', 'mov', 'webm', 'm4v', 'mkv'];
const AUDIO_EXT = ['mp3', 'wav', 'flac', 'ogg', 'm4a', 'aac', 'aiff', 'opus'];
const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp'];
const FONT_EXT = ['ttf', 'otf', 'woff', 'woff2'];
const LYRIC_EXT = ['srt', 'lrc', 'vtt'];

function extOf(name: string): string {
  return name.split('.').pop()?.toLowerCase() ?? '';
}

export function detectKind(name: string, mime: string): AssetKind | null {
  const ext = extOf(name);
  if (VIDEO_EXT.includes(ext) || mime.startsWith('video/')) return 'video';
  if (AUDIO_EXT.includes(ext) || mime.startsWith('audio/')) return 'audio';
  if (IMAGE_EXT.includes(ext) || mime.startsWith('image/')) return 'image';
  if (FONT_EXT.includes(ext) || mime.startsWith('font/')) return 'font';
  if (LYRIC_EXT.includes(ext) || mime === 'application/x-subrip' || mime === 'text/plain') {
    if (['srt', 'lrc', 'vtt'].includes(ext)) return 'lyrics';
  }
  return null;
}

/* --------------------------- Lyrics parsing --------------------------- */

function srtTimeToSec(raw: string): number {
  const m = raw.trim().match(/(\d+):(\d+):(\d+)[,.](\d+)/);
  if (m) {
    return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, '0')) / 1000;
  }
  const m2 = raw.trim().match(/(\d+):(\d+)[,.](\d+)/);
  if (m2) {
    return Number(m2[1]) * 60 + Number(m2[2]) + Number(m2[3].padEnd(3, '0')) / 1000;
  }
  return 0;
}

export function parseSRT(content: string): TextItem[] {
  const items: TextItem[] = [];
  const blocks = content.replace(/\r/g, '').split(/\n\s*\n/);
  for (const block of blocks) {
    const lines = block.split('\n').filter((l) => l.trim().length > 0);
    if (lines.length < 2) continue;
    const timeLineIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeLineIdx === -1) continue;
    const [a, b] = lines[timeLineIdx].split('-->');
    const text = lines.slice(timeLineIdx + 1).join('\n').trim();
    if (!text) continue;
    items.push({ startSec: srtTimeToSec(a), endSec: srtTimeToSec(b), text });
  }
  return items;
}

export function parseLRC(content: string): TextItem[] {
  const items: Array<{ startSec: number; text: string }> = [];
  for (const raw of content.replace(/\r/g, '').split('\n')) {
    const matches = [...raw.matchAll(/\[(\d+):(\d+(?:[.:]\d+)?)\]/g)];
    if (!matches.length) continue;
    const text = raw.replace(/\[[^\]]*\]/g, '').trim();
    if (!text) continue;
    for (const m of matches) {
      const min = Number(m[1]);
      const sec = Number(m[2].replace(':', '.'));
      items.push({ startSec: min * 60 + sec, text });
    }
  }
  items.sort((a, b) => a.startSec - b.startSec);
  return items.map((it, i) => ({
    startSec: it.startSec,
    endSec: i + 1 < items.length ? items[i + 1].startSec : it.startSec + 4,
    text: it.text,
  }));
}

export function parseLyrics(content: string, name: string): TextItem[] {
  if (name.toLowerCase().endsWith('.lrc')) return parseLRC(content);
  return parseSRT(content);
}

/* ------------------------------ FontFace ------------------------------ */

const registeredFonts = new Set<string>();

export async function registerFontAsset(name: string, buffer: ArrayBuffer): Promise<string> {
  const family = `TVR-${name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_')}-${newId().slice(0, 4)}`;
  const face = new FontFace(family, buffer);
  await face.load();
  (document.fonts as unknown as Set<FontFace>).add(face);
  registeredFonts.add(family);
  return family;
}

export function getRegisteredFonts(): string[] {
  return [...registeredFonts];
}

/* --------------------------- Audio analysis --------------------------- */

let sharedCtx: AudioContext | null = null;
export function getSharedAudioCtx(): AudioContext {
  if (!sharedCtx) {
    sharedCtx = new AudioContext();
  }
  return sharedCtx;
}

/** Decode any media file into an AudioBuffer (works for mp4 containers too in Chromium/Safari). */
export async function decodeAudio(buffer: ArrayBuffer): Promise<AudioBuffer | null> {
  try {
    const ctx = getSharedAudioCtx();
    return await ctx.decodeAudioData(buffer.slice(0));
  } catch {
    return null;
  }
}

/** Downsample to N peak values in 0..1 range for waveform drawing. */
export function computePeaks(buffer: AudioBuffer, target = 1400): number[] {
  const ch = buffer.getChannelData(0);
  const block = Math.max(1, Math.floor(ch.length / target));
  const peaks: number[] = [];
  let maxSoFar = 0.0001;
  for (let i = 0; i < ch.length; i += block) {
    let peak = 0;
    const end = Math.min(i + block, ch.length);
    for (let j = i; j < end; j++) {
      const v = Math.abs(ch[j]);
      if (v > peak) peak = v;
    }
    if (peak > maxSoFar) maxSoFar = peak;
    peaks.push(peak);
  }
  return peaks.map((p) => Math.min(1, p / maxSoFar));
}

/**
 * FR-3.5 Auto beat / transient detection via spectral-flux-style onset energy.
 * Uses band-limited energy (low frequencies emphasized) + adaptive threshold.
 */
export function detectBeats(buffer: AudioBuffer): number[] {
  const sr = buffer.sampleRate;
  const ch = buffer.getChannelData(0);
  const hop = Math.floor(sr / 200); // 5ms hops
  const win = Math.floor(sr / 50); // 20ms window
  const energies: number[] = [];
  for (let i = 0; i + win < ch.length; i += hop) {
    let e = 0;
    // Emphasize low band via simple one-pole low-pass
    let lp = 0;
    const alpha = 0.12;
    for (let j = i; j < i + win; j++) {
      lp += alpha * (ch[j] - lp);
      e += lp * lp;
    }
    energies.push(Math.sqrt(e / win));
  }
  // Spectral-flux-ish: positive difference of energy
  const flux: number[] = energies.map((e, i) => (i > 0 ? Math.max(0, e - energies[i - 1]) : 0));
  const beats: number[] = [];
  const minInterval = 0.22; // seconds between beats
  let lastBeat = -1;
  // Adaptive threshold: local mean over +/- window
  const W = 60; // 300ms context
  for (let i = 0; i < flux.length; i++) {
    let sum = 0;
    let n = 0;
    for (let j = Math.max(0, i - W); j < Math.min(flux.length, i + W); j++) {
      sum += flux[j];
      n++;
    }
    const mean = sum / Math.max(1, n);
    const t = (i * hop) / sr;
    if (flux[i] > mean * 1.7 && flux[i] > 0.04 && t - lastBeat >= minInterval) {
      beats.push(Number(t.toFixed(3)));
      lastBeat = t;
    }
  }
  return beats;
}

/* ---------------------------- Thumbnails ---------------------------- */

async function videoThumb(file: Blob): Promise<{ url: string; w: number; h: number; duration: number } | null> {
  const url = URL.createObjectURL(file);
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.muted = true;
    video.preload = 'metadata';
    video.src = url;
    const cleanup = () => URL.revokeObjectURL(url);
    const fail = setTimeout(() => {
      video.removeEventListener('loadeddata', onLoaded);
      cleanup();
      resolve(null);
    }, 8000);
    const onLoaded = () => {
      try {
        const w = video.videoWidth || 640;
        const h = video.videoHeight || 360;
        const c = document.createElement('canvas');
        c.width = 160;
        c.height = Math.max(1, Math.round((160 * h) / w));
        const cx = c.getContext('2d');
        video.currentTime = Math.min(0.5, (video.duration || 1) / 3);
        video.addEventListener('seeked', () => {
          cx?.drawImage(video, 0, 0, c.width, c.height);
          const thumb = c.toDataURL('image/jpeg', 0.7);
          const duration = video.duration || 5;
          clearTimeout(fail);
          cleanup();
          resolve({ url: thumb, w, h, duration });
        }, { once: true });
      } catch {
        clearTimeout(fail);
        cleanup();
        resolve(null);
      }
    };
    video.addEventListener('loadeddata', onLoaded, { once: true });
    video.addEventListener('error', () => {
      clearTimeout(fail);
      cleanup();
      resolve(null);
    }, { once: true });
  });
}

async function imageThumb(file: Blob): Promise<{ url: string; w: number; h: number } | null> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url;
    });
    const c = document.createElement('canvas');
    c.width = 160;
    c.height = Math.max(1, Math.round((160 * img.height) / img.width));
    c.getContext('2d')?.drawImage(img, 0, 0, c.width, c.height);
    return { url: c.toDataURL('image/jpeg', 0.75), w: img.width, h: img.height };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/* ------------------------------ Import ------------------------------ */

export interface ImportResult {
  asset: Asset;
  audioBuffer?: AudioBuffer;
}

export async function importFile(file: File): Promise<ImportResult | null> {
  const kind = detectKind(file.name, file.type);
  if (!kind) return null;

  const asset: Asset = {
    id: newId(),
    name: file.name,
    kind,
    mimeType: file.type || `application/${extOf(file.name)}`,
    sizeBytes: file.size,
    persisted: false,
  };

  if (kind === 'lyrics') {
    const text = await file.text();
    asset.textItems = parseLyrics(text, file.name);
    if (!asset.textItems.length) return null;
    asset.durationSec = asset.textItems[asset.textItems.length - 1]?.endSec ?? 0;
    return { asset };
  }

  if (kind === 'font') {
    const buf = await file.arrayBuffer();
    asset.fontFamily = await registerFontAsset(file.name, buf);
    return { asset };
  }

  if (kind === 'image') {
    const thumb = await imageThumb(file);
    if (thumb) {
      asset.thumbUrl = thumb.url;
      asset.width = thumb.w;
      asset.height = thumb.h;
    }
    asset.url = URL.createObjectURL(file);
    return { asset };
  }

  if (kind === 'video') {
    const thumb = await videoThumb(file);
    if (thumb) {
      asset.thumbUrl = thumb.url;
      asset.width = thumb.w;
      asset.height = thumb.h;
      asset.durationSec = thumb.duration;
    }
    asset.url = URL.createObjectURL(file);
    // Also decode the audio track for timeline audio
    const buf = await file.arrayBuffer();
    const audioBuffer = await decodeAudio(buf);
    if (audioBuffer) {
      asset.durationSec = asset.durationSec || audioBuffer.duration;
      asset.waveformPeaks = computePeaks(audioBuffer, 1200);
      asset.beats = detectBeats(audioBuffer);
      return { asset, audioBuffer };
    }
    return { asset };
  }

  // audio
  const buf = await file.arrayBuffer();
  const audioBuffer = await decodeAudio(buf);
  if (!audioBuffer) return null;
  asset.durationSec = audioBuffer.duration;
  asset.waveformPeaks = computePeaks(audioBuffer, 1600);
  asset.beats = detectBeats(audioBuffer);
  asset.url = URL.createObjectURL(file);
  return { asset, audioBuffer };
}

/* --------------------- Demo beat generator --------------------- */

/**
 * Generates a royalty-free 24s electronic beat entirely offline via
 * OfflineAudioContext so the visualizer can be tried without any user files.
 */
export async function generateDemoBeat(): Promise<ImportResult> {
  const sr = 44100;
  const dur = 24;
  const offline = new OfflineAudioContext(2, sr * dur, sr);
  const master = offline.createGain();
  master.gain.value = 0.85;
  master.connect(offline.destination);

  const kick = (t: number) => {
    const osc = offline.createOscillator();
    const gain = offline.createGain();
    osc.frequency.setValueAtTime(150, t);
    osc.frequency.exponentialRampToValueAtTime(45, t + 0.12);
    gain.gain.setValueAtTime(1.0, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
    osc.connect(gain).connect(master);
    osc.start(t);
    osc.stop(t + 0.3);
  };

  const hat = (t: number, open = false) => {
    const len = open ? 0.18 : 0.05;
    const buffer = offline.createBuffer(1, Math.ceil(sr * len), sr);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / data.length, 2);
    }
    const src = offline.createBufferSource();
    src.buffer = buffer;
    const hp = offline.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 7500;
    const gain = offline.createGain();
    gain.gain.value = open ? 0.32 : 0.22;
    src.connect(hp).connect(gain).connect(master);
    src.start(t);
  };

  const snare = (t: number) => {
    const buffer = offline.createBuffer(1, Math.ceil(sr * 0.16), sr);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / data.length, 1.4);
    }
    const src = offline.createBufferSource();
    src.buffer = buffer;
    const bp = offline.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1800;
    bp.Q.value = 0.9;
    const gain = offline.createGain();
    gain.gain.value = 0.5;
    src.connect(bp).connect(gain).connect(master);
    src.start(t);
  };

  const bassNote = (t: number, freq: number, len: number) => {
    const osc = offline.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = freq;
    const lp = offline.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(900, t);
    lp.frequency.exponentialRampToValueAtTime(220, t + len);
    const gain = offline.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.34, t + 0.02);
    gain.gain.setValueAtTime(0.34, t + len * 0.7);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + len);
    osc.connect(lp).connect(gain).connect(master);
    osc.start(t);
    osc.stop(t + len + 0.05);
  };

  const chordStab = (t: number, freqs: number[]) => {
    for (const f of freqs) {
      const osc = offline.createOscillator();
      osc.type = 'square';
      osc.frequency.value = f;
      const gain = offline.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.06, t + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
      const lp = offline.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 3200;
      osc.connect(lp).connect(gain).connect(master);
      osc.start(t);
      osc.stop(t + 0.4);
    }
  };

  const bpm = 120;
  const beat = 60 / bpm; // 0.5s
  const bassLine = [55, 55, 65.4, 49]; // A1 A1 C2 G1
  const chords = [
    [220, 261.6, 329.6], // Am
    [220, 261.6, 329.6],
    [246.9, 293.7, 349.2], // Bdim-ish
    [196, 246.9, 293.7], // G
  ];

  for (let bar = 0; bar < dur / (beat * 4); bar++) {
    const barT = bar * beat * 4;
    kick(barT);
    kick(barT + beat * 2);
    if (bar % 2 === 1) kick(barT + beat * 3.5);
    snare(barT + beat);
    snare(barT + beat * 3);
    for (let i = 0; i < 8; i++) {
      hat(barT + i * beat * 0.5, i === 7);
    }
    bassNote(barT, bassLine[bar % 4], beat * 2);
    bassNote(barT + beat * 2, bassLine[bar % 4] * 1.5, beat * 1.5);
    chordStab(barT + beat * 1.75, chords[bar % 4]);
    chordStab(barT + beat * 3.5, chords[bar % 4]);
  }

  const buffer = await offline.startRendering();
  const peaks = computePeaks(buffer, 1600);
  const beats = detectBeats(buffer);

  // Render to a WAV blob so the asset behaves like a normal imported file
  const wavBlob = audioBufferToWavBlob(buffer);
  const asset: Asset = {
    id: newId(),
    name: 'Demo Beat 120bpm.wav',
    kind: 'audio',
    mimeType: 'audio/wav',
    sizeBytes: wavBlob.size,
    durationSec: buffer.duration,
    waveformPeaks: peaks,
    beats,
    url: URL.createObjectURL(wavBlob),
    persisted: false,
  };
  return { asset, audioBuffer: buffer };
}

export function audioBufferToWavBlob(buffer: AudioBuffer): Blob {
  const numCh = Math.min(2, buffer.numberOfChannels);
  const len = buffer.length;
  const sr = buffer.sampleRate;
  const bytesPerSample = 2;
  const blockAlign = numCh * bytesPerSample;
  const dataSize = len * blockAlign;
  const arrayBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(arrayBuffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numCh, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);
  const channels: Float32Array[] = [];
  for (let c = 0; c < numCh; c++) channels.push(buffer.getChannelData(c));
  let offset = 44;
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < numCh; c++) {
      const v = Math.max(-1, Math.min(1, channels[c][i]));
      view.setInt16(offset, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([arrayBuffer], { type: 'audio/wav' });
}
