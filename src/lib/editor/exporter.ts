'use client';

import { Asset, ExportSettings, Project } from './types';
import { AudioEngine } from './audio-engine';
import { renderFrame, resetCompositorCaches } from './compositor';
import { resetVisualizerStates } from './visualizer';
import { OfflineSpectrum } from './offline-audio';
import { prepareCutout } from './cutout';
import { useEditor } from './store';

export interface ExportHandle {
  cancel: () => void;
  promise: Promise<Blob | null>;
}

function pickMimeType(container: ExportSettings['container']): { mime: string; ext: string } {
  const candidates =
    container === 'webm'
      ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
      : container === 'mp4'
        ? ['video/mp4;codecs=avc1.64001f,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4']
        : [
          'video/mp4;codecs=avc1.64001f,mp4a.40.2',
          'video/mp4;codecs=avc1,mp4a.40.2',
          'video/mp4',
          'video/webm;codecs=vp9,opus',
          'video/webm;codecs=vp8,opus',
          'video/webm',
        ];
  for (const mime of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(mime)) {
      return { mime, ext: mime.startsWith('video/mp4') ? 'mp4' : 'webm' };
    }
  }
  return { mime: '', ext: 'webm' };
}

function exportRealtime(
  project: Project,
  assets: Asset[],
  settings: ExportSettings,
  onProgress: (p: number, elapsed: number, remaining: number) => void
): ExportHandle {
  const cancelled = { value: false };
  let cleanupFns: Array<() => void> = [];

  const promise = (async (): Promise<Blob | null> => {
    await AudioEngine.ensureCtx();
    // Warm up subject mattes so the first exported frames are not missing their cutouts
    await prewarmCutouts(project, assets);
    const aspect = project.width / project.height;
    let exportW: number;
    let exportH: number;
    if (aspect >= 1) {
      exportH = settings.resolution;
      exportW = Math.round((settings.resolution * aspect) / 2) * 2;
    } else {
      exportW = settings.resolution;
      exportH = Math.round(settings.resolution / aspect / 2) * 2;
    }

    const canvas = document.createElement('canvas');
    canvas.width = exportW;
    canvas.height = exportH;
    const ctx2d = canvas.getContext('2d', { alpha: false });
    if (!ctx2d) return null;

    const drawScaled = (t: number) => {
      ctx2d.save();
      ctx2d.setTransform(exportW / project.width, 0, 0, exportH / project.height, 0, 0);
      renderFrame(ctx2d, project, assets, t, {
        quality: 1,
        energyProvider: (minHz, maxHz) => AudioEngine.bandEnergy(minHz, maxHz),
        wallTime: performance.now() / 1000,
      });
      ctx2d.restore();
    };

    // Manual frame capture: one encoded frame per rendered frame (no duplicates/drops from the capture timer)
    let videoStream = canvas.captureStream(0);
    const captureTrack = videoStream.getVideoTracks()[0] as MediaStreamTrack & { requestFrame?: () => void };
    if (typeof captureTrack?.requestFrame !== 'function') videoStream = canvas.captureStream(settings.fps);
    const requestCapture = () => {
      const trk = videoStream.getVideoTracks()[0] as MediaStreamTrack & { requestFrame?: () => void };
      trk?.requestFrame?.();
    };
    const audioTracks = AudioEngine.streamDest?.stream.getAudioTracks() ?? [];
    const combined = new MediaStream([...videoStream.getVideoTracks(), ...audioTracks]);

    const { mime } = pickMimeType(settings.container);
    const recorder = new MediaRecorder(combined, {
      ...(mime ? { mimeType: mime } : {}),
      videoBitsPerSecond: settings.bitrateMbps * 1_000_000,
      audioBitsPerSecond: 320_000,
    });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };

    const duration = project.durationSec;
    let raf = 0;
    const startTime = performance.now();

    const stopEverything = () => {
      if (raf) cancelAnimationFrame(raf);
      try {
        if (recorder.state !== 'inactive') recorder.stop();
      } catch {
        /* noop */
      }
      AudioEngine.stopAll();
      const st = useEditor.getState();
      st.setPlaying(false);
      for (const fn of cleanupFns) fn();
      cleanupFns = [];
    };

    return new Promise<Blob | null>((resolve) => {
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: mime || 'video/webm' });
        resolve(cancelled.value ? null : blob);
      };

      // Start transport from 0 with audio scheduling
      const st0 = useEditor.getState();
      st0.setPlayhead(0);
      st0.setPlaying(true);
      const playingClips = project.tracks
        .filter((tr) => !tr.muted)
        .flatMap((tr) => tr.clips.filter((c) => c.type === 'audio' || (c.type === 'video' && c.assetId)));
      AudioEngine.scheduleFrom(0, playingClips, assets);
      recorder.start(1000);

      let lastTick = performance.now();
      const loop = () => {
        if (cancelled.value) {
          stopEverything();
          return;
        }
        const now = performance.now();
        const dt = (now - lastTick) / 1000;
        lastTick = now;
        const st = useEditor.getState();
        if (!st.isPlaying) {
          stopEverything();
          return;
        }
        const next = Math.min(duration, st.playhead + dt);
        st.setPlayhead(next);
        drawScaled(next);
        requestCapture();
        const elapsed = (now - startTime) / 1000;
        onProgress(Math.min(1, next / duration), elapsed, Math.max(0, duration - next));
        if (next >= duration) {
          stopEverything();
          return;
        }
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
    }).finally(() => {
      for (const fn of cleanupFns) fn();
      cleanupFns = [];
    });
  })();

  return {
    cancel: () => {
      cancelled.value = true;
    },
    promise,
  };
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9-_ ]/g, '_').trim() || 'export';
}


/* ======================= Offline (WebCodecs) export ======================= */

interface CodecPlan {
  container: 'mp4' | 'webm';
  video: string;
  audio: string;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Yield to the event loop without the 1 s timer throttling of background tabs. */
function yieldNow(): Promise<void> {
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => resolve();
    ch.port2.postMessage(0);
  });
}

/**
 * Some Safari builds emit AAC wrapped in ADTS headers even when raw AAC is requested. MP4 needs raw frames,
 * otherwise players decode the track as silence.
 */
function stripAdts(chunk: EncodedAudioChunk): EncodedAudioChunk {
  const data = new Uint8Array(chunk.byteLength);
  chunk.copyTo(data);
  if (data.length < 7 || data[0] !== 0xff || (data[1] & 0xf0) !== 0xf0) return chunk;
  const headerLen = data[1] & 0x01 ? 7 : 9; // protection_absent=1 -> no CRC
  return new EncodedAudioChunk({
    type: chunk.type,
    timestamp: chunk.timestamp,
    duration: chunk.duration ?? undefined,
    data: data.subarray(headerLen),
  });
}

function webCodecsAvailable(): boolean {
  return (
    typeof VideoEncoder !== 'undefined' &&
    typeof AudioEncoder !== 'undefined' &&
    typeof VideoFrame !== 'undefined' &&
    typeof AudioData !== 'undefined' &&
    typeof OfflineAudioContext !== 'undefined'
  );
}

async function planCodecs(settings: ExportSettings, w: number, h: number): Promise<CodecPlan | null> {
  const pixels = w * h;
  const avc = pixels > 2560 * 1440 ? ['avc1.640034', 'avc1.640033'] : pixels > 1920 * 1088 ? ['avc1.640033', 'avc1.640032'] : ['avc1.64002A', 'avc1.640028', 'avc1.4d0028'];
  const vp9 = pixels > 1920 * 1088 ? ['vp09.00.52.08', 'vp09.00.51.08'] : ['vp09.00.41.08', 'vp09.00.40.08'];
  const bitrate = settings.bitrateMbps * 1_000_000;
  const tryVideo = async (codecs: string[]) => {
    for (const codec of codecs) {
      try {
        const r = await VideoEncoder.isConfigSupported({ codec, width: w, height: h, bitrate, framerate: settings.fps });
        if (r.supported) return codec;
      } catch {
        /* try next */
      }
    }
    return null;
  };
  const tryAudio = async (codec: string) => {
    try {
      const r = await AudioEncoder.isConfigSupported({ codec, numberOfChannels: 2, sampleRate: 48000, bitrate: 192_000 });
      return Boolean(r.supported);
    } catch {
      return false;
    }
  };
  const order: Array<'mp4' | 'webm'> = settings.container === 'webm' ? ['webm', 'mp4'] : ['mp4', 'webm'];
  for (const container of order) {
    const video = await tryVideo(container === 'mp4' ? avc : vp9);
    const audioCodec = container === 'mp4' ? 'mp4a.40.2' : 'opus';
    if (video && (await tryAudio(audioCodec))) return { container, video, audio: audioCodec };
  }
  return null;
}

async function prewarmCutouts(project: Project, assets: Asset[]) {
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      if (!clip.cutout?.enabled) continue;
      const asset = assets.find((a) => a.id === clip.assetId);
      if (!asset) continue;
      let el: HTMLImageElement | HTMLVideoElement | null = null;
      if (asset.kind === 'video') el = AudioEngine.getVideoEl(asset);
      else if (asset.url) {
        el = new Image();
        el.src = asset.url;
        await el.decode().catch(() => undefined);
      }
      await prepareCutout(asset, el);
    }
  }
}

function seekEl(el: HTMLVideoElement, time: number): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      el.removeEventListener('seeked', finish);
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish, 3000);
    el.addEventListener('seeked', finish);
    try {
      el.currentTime = time;
    } catch {
      finish();
    }
  });
}

async function waitVideoReady(el: HTMLVideoElement) {
  if (el.readyState >= 2) return;
  await new Promise<void>((resolve) => {
    const done = () => {
      el.removeEventListener('loadeddata', done);
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(done, 5000);
    el.addEventListener('loadeddata', done);
    el.load();
  });
}

/** Seek every video that can be visible at `t` to its exact source frame, in parallel, and wait for decode. */
async function seekVideosTo(project: Project, assets: Asset[], t: number, fps: number) {
  const jobs: Promise<void>[] = [];
  const tol = 0.5 / fps;
  for (const track of project.tracks) {
    if (!track.visible) continue;
    for (const clip of track.clips) {
      if (clip.type !== 'video' || !clip.assetId) continue;
      const end = clip.startSec + clip.durationSec;
      if (t < clip.startSec - 0.001 || t > end + 2) continue; // +2 s covers cross-dissolve underlays
      const asset = assets.find((a) => a.id === clip.assetId);
      if (!asset || asset.kind !== 'video') continue;
      const el = AudioEngine.getVideoEl(asset);
      if (!el) continue;
      const held = Math.min(t, end - 0.001);
      const target = Math.max(0, Math.min(clip.inPointSec + (held - clip.startSec) * (clip.speed || 1), (asset.durationSec ?? 0) - 0.01));
      if (Math.abs(el.currentTime - target) <= tol && el.readyState >= 2 && !el.seeking) continue;
      jobs.push(seekEl(el, target));
    }
  }
  if (jobs.length) await Promise.all(jobs);
}

async function exportOffline(
  project: Project,
  assets: Asset[],
  settings: ExportSettings,
  onProgress: (p: number, elapsed: number, remaining: number) => void,
  isCancelled: () => boolean
): Promise<Blob | null | 'unsupported'> {
  if (!webCodecsAvailable()) return 'unsupported';

  const aspect = project.width / project.height;
  let exportW: number;
  let exportH: number;
  if (aspect >= 1) {
    exportH = settings.resolution;
    exportW = Math.round((settings.resolution * aspect) / 2) * 2;
  } else {
    exportW = settings.resolution;
    exportH = Math.round(settings.resolution / aspect / 2) * 2;
  }
  const plan = await planCodecs(settings, exportW, exportH);
  if (!plan) return 'unsupported';

  const fps = settings.fps;
  const duration = Math.max(0.1, project.durationSec);
  const totalFrames = Math.max(1, Math.ceil(duration * fps));
  const sampleRate = 48000;
  const started = performance.now();
  const report = (frac: number) => {
    const elapsed = (performance.now() - started) / 1000;
    const p = Math.max(0, Math.min(1, frac));
    onProgress(p, elapsed, p > 0.02 ? (elapsed * (1 - p)) / p : duration);
  };

  const store = useEditor.getState();
  AudioEngine.stopAll();
  store.setPlaying(false);

  /* ---- 1. Audio mixdown (same graph as live playback, rendered offline) ---- */
  report(0);
  const anySolo = project.tracks.some((t) => t.solo);
  const audioClips = project.tracks
    .filter((tr) => {
      if (tr.type === 'text' || tr.type === 'visualizer') return false;
      return anySolo ? tr.solo : !tr.muted;
    })
    .flatMap((tr) => tr.clips);
  const mix = await AudioEngine.renderMix(audioClips, assets, duration, store.masterVolume, sampleRate);
  if (isCancelled()) return null;
  const hasAudioSource = audioClips.some((c) => AudioEngine.getBuffer(c.assetId ?? '') !== undefined);
  if (audioClips.some((c) => c.assetId && (c.type === 'audio' || c.type === 'video')) && !hasAudioSource) {
    console.warn('[export] audio clips exist but none have a decoded buffer; the export will be silent');
  }
  const spectrum = new OfflineSpectrum(mix, 4096);
  report(0.03);

  await prewarmCutouts(project, assets);
  for (const clip of project.tracks.flatMap((t) => t.clips)) {
    const asset = clip.type === 'video' ? assets.find((a) => a.id === clip.assetId) : undefined;
    if (asset?.kind === 'video') {
      const el = AudioEngine.getVideoEl(asset);
      if (el) {
        el.pause();
        await waitVideoReady(el);
      }
    }
  }
  if (isCancelled()) return null;

  /* ---- 2. Muxer + encoders ---- */
  const failure: { error: Error | null } = { error: null };
  let finalize: () => Blob;
  let addVideo: (chunk: EncodedVideoChunk, meta?: EncodedVideoChunkMetadata) => void;
  let addAudio: (chunk: EncodedAudioChunk, meta?: EncodedAudioChunkMetadata) => void;
  if (plan.container === 'mp4') {
    const { Muxer, ArrayBufferTarget } = await import('mp4-muxer');
    const target = new ArrayBufferTarget();
    const muxer = new Muxer({
      target,
      video: { codec: 'avc', width: exportW, height: exportH, frameRate: fps },
      audio: { codec: 'aac', numberOfChannels: 2, sampleRate },
      fastStart: 'in-memory',
      firstTimestampBehavior: 'offset',
    });
    addVideo = (c, m) => muxer.addVideoChunk(c, m);
    addAudio = (c, m) => muxer.addAudioChunk(c, m);
    finalize = () => {
      muxer.finalize();
      return new Blob([target.buffer], { type: 'video/mp4' });
    };
  } else {
    const { Muxer, ArrayBufferTarget } = await import('webm-muxer');
    const target = new ArrayBufferTarget();
    const muxer = new Muxer({
      target,
      video: { codec: 'V_VP9', width: exportW, height: exportH, frameRate: fps },
      audio: { codec: 'A_OPUS', numberOfChannels: 2, sampleRate },
      firstTimestampBehavior: 'offset',
    });
    addVideo = (c, m) => muxer.addVideoChunk(c, m);
    addAudio = (c, m) => muxer.addAudioChunk(c, m);
    finalize = () => {
      muxer.finalize();
      return new Blob([target.buffer], { type: 'video/webm' });
    };
  }

  const venc = new VideoEncoder({
    output: (chunk, meta) => addVideo(chunk, meta),
    error: (e) => {
      failure.error = e instanceof Error ? e : new Error(String(e));
    },
  });
  venc.configure({
    codec: plan.video,
    width: exportW,
    height: exportH,
    bitrate: settings.bitrateMbps * 1_000_000,
    framerate: fps,
    latencyMode: 'quality',
  });
  const aenc = new AudioEncoder({
    output: (chunk, meta) => addAudio(plan.container === 'mp4' ? stripAdts(chunk) : chunk, meta),
    error: (e) => {
      failure.error = e instanceof Error ? e : new Error(String(e));
    },
  });
  aenc.configure({
    codec: plan.audio,
    numberOfChannels: 2,
    sampleRate,
    bitrate: 192_000,
    ...(plan.container === 'mp4' ? { aac: { format: 'aac' } } : {}),
  } as AudioEncoderConfig);

  const closeAll = () => {
    for (const enc of [venc, aenc]) {
      try {
        if (enc.state !== 'closed') enc.close();
      } catch {
        /* noop */
      }
    }
  };

  /* ---- 3. Frame loop ---- */
  const canvas = document.createElement('canvas');
  canvas.width = exportW;
  canvas.height = exportH;
  const ctx2d = canvas.getContext('2d', { alpha: false });
  if (!ctx2d) {
    closeAll();
    return 'unsupported';
  }

  // Audio is fed in step with the video so the muxer receives both tracks roughly interleaved
  const left = mix.getChannelData(0);
  const right = mix.numberOfChannels > 1 ? mix.getChannelData(1) : left;
  let audioPos = 0;
  const AUDIO_CHUNK = 4800;
  const feedAudio = async (untilSec: number) => {
    const until = Math.min(left.length, Math.floor(untilSec * sampleRate));
    while (audioPos < until) {
      const n = Math.min(AUDIO_CHUNK, until - audioPos);
      const data = new Float32Array(n * 2);
      data.set(left.subarray(audioPos, audioPos + n), 0);
      data.set(right.subarray(audioPos, audioPos + n), n);
      const ad = new AudioData({
        format: 'f32-planar',
        sampleRate,
        numberOfFrames: n,
        numberOfChannels: 2,
        timestamp: Math.round((audioPos / sampleRate) * 1e6),
        data,
      });
      aenc.encode(ad);
      ad.close();
      audioPos += n;
      if (aenc.encodeQueueSize > 16) await yieldNow();
    }
  };

  resetCompositorCaches();
  resetVisualizerStates();
  let stuckFrames = 0;
  const frameUs = Math.round(1e6 / fps);
  const keyEvery = Math.max(1, Math.round(fps * 2));

  try {
    for (let i = 0; i < totalFrames; i++) {
      if (isCancelled()) {
        closeAll();
        return null;
      }
      if (failure.error) throw failure.error;
      const t = i / fps;

      await seekVideosTo(project, assets, t, fps);
      AudioEngine.setSpectrumOverride(spectrum.update(t));

      const draw = () => {
        ctx2d.save();
        ctx2d.setTransform(exportW / project.width, 0, 0, exportH / project.height, 0, 0);
        const res = renderFrame(ctx2d, project, assets, t, {
          quality: 1,
          energyProvider: (minHz, maxHz) => AudioEngine.bandEnergy(minHz, maxHz),
          wallTime: t,
          seekTolerance: 1,
          playing: false,
          exact: true,
        });
        ctx2d.restore();
        return res;
      };
      let res = draw();
      // Images / mattes / seeks still resolving: wait and redraw instead of exporting a half-loaded frame
      // (after a few frames that never settle, e.g. a dead asset URL, stop waiting so the export still finishes)
      const maxTries = stuckFrames > 2 ? 2 : 60;
      for (let tries = 0; !res.settled && tries < maxTries; tries++) {
        await sleep(20);
        res = draw();
      }
      if (!res.settled) stuckFrames++;

      const frame = new VideoFrame(canvas, { timestamp: i * frameUs, duration: frameUs });
      venc.encode(frame, { keyFrame: i % keyEvery === 0 });
      frame.close();

      await feedAudio(t + 1 / fps);
      // Back-pressure: bounded waits so an encoder error or Cancel can never leave this loop stuck
      while (venc.encodeQueueSize > 6 && !failure.error && !isCancelled()) {
        await Promise.race([new Promise<void>((r) => venc.addEventListener('dequeue', () => r(), { once: true })), sleep(100)]);
      }
      if (i % 4 === 0) {
        report(0.03 + 0.95 * (i / totalFrames));
        await yieldNow();
      }
      if (i % 6 === 0) useEditor.getState().setPlayhead(t);
    }
    await feedAudio(duration);
    await Promise.all([venc.flush(), aenc.flush()]);
    if (failure.error) throw failure.error;
    const blob = finalize();
    report(1);
    return blob;
  } catch (err) {
    closeAll();
    throw err;
  } finally {
    AudioEngine.setSpectrumOverride(null);
    closeAll();
    useEditor.getState().setPlayhead(0);
  }
}

/** Public entry: offline WebCodecs export when available, real-time MediaRecorder otherwise. */
export function exportVideo(
  project: Project,
  assets: Asset[],
  settings: ExportSettings,
  onProgress: (p: number, elapsed: number, remaining: number) => void
): ExportHandle {
  let cancelled = false;
  let inner: ExportHandle | null = null;
  const promise = (async (): Promise<Blob | null> => {
    const offline = await exportOffline(project, assets, settings, onProgress, () => cancelled);
    if (offline !== 'unsupported') return offline;
    if (cancelled) return null;
    inner = exportRealtime(project, assets, settings, onProgress);
    return inner.promise;
  })();
  return {
    cancel: () => {
      cancelled = true;
      inner?.cancel();
    },
    promise,
  };
}
