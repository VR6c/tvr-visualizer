'use client';

import { Asset, ExportSettings, Project } from './types';
import { AudioEngine } from './audio-engine';
import { renderFrame } from './compositor';
import { useEditor } from './store';

/**
 * Export pipeline (FR-6):
 * Renders the compositor to an offscreen canvas at the requested resolution
 * while the audio engine plays the mix, capturing both into a MediaRecorder.
 * Progress + cancellation (FR-6.3) supported.
 */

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

export function exportVideo(
  project: Project,
  assets: Asset[],
  settings: ExportSettings,
  onProgress: (p: number, elapsed: number, remaining: number) => void
): ExportHandle {
  const cancelled = { value: false };
  let cleanupFns: Array<() => void> = [];

  const promise = (async (): Promise<Blob | null> => {
    await AudioEngine.ensureCtx();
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

    const videoStream = canvas.captureStream(settings.fps);
    const audioTracks = AudioEngine.streamDest?.stream.getAudioTracks() ?? [];
    const combined = new MediaStream([...videoStream.getVideoTracks(), ...audioTracks]);

    const { mime, ext } = pickMimeType(settings.container);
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
