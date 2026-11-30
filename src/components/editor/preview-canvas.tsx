'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Gauge, Pause, Play, Repeat, SkipBack, Square } from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { useEditor, pauseHistory, resumeHistory, PREVIEW_QUALITY_SCALE, type PreviewQuality } from '@/lib/editor/store';
import { AudioEngine } from '@/lib/editor/audio-engine';
import { pruneClipCaches, renderFrame } from '@/lib/editor/compositor';
import { formatTime } from '@/lib/editor/media';
import { projectEndSec } from '@/lib/editor/types';

/**
 * Live Studio Canvas (NFR-1): letterboxed preview at project aspect ratio,
 * driven by a single rAF loop. While playing, the audio clock is the master
 * timeline clock (NFR-2). During export the exporter owns the transport.
 */

const MAX_PREVIEW_DIM = 1600;

export default function PreviewCanvas() {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<{ clipId: string; startX: number; startY: number; origX: number; origY: number } | null>(null);
  const [displaySize, setDisplaySize] = useState({ w: 0, h: 0 });

  const project = useEditor((s) => s.project);
  const assets = useEditor((s) => s.assets);
  const isPlaying = useEditor((s) => s.isPlaying);
  const isExporting = useEditor((s) => s.isExporting);
  const loop = useEditor((s) => s.loop);
  const selectedClipIds = useEditor((s) => s.selectedClipIds);
  const previewQuality = useEditor((s) => s.previewQuality);

  // Keep latest values in refs for the rAF loop (avoids re-creating the loop)
  const stateRef = useRef({ project, assets, isPlaying, isExporting, loop });
  useEffect(() => {
    stateRef.current = { project, assets, isPlaying, isExporting, loop };
  }, [project, assets, isPlaying, isExporting, loop]);

  const duration = Math.max(project.durationSec, projectEndSec(project));

  /* ------------------------- Transport actions ------------------------- */

  const startPlayback = useCallback(async () => {
    const store = useEditor.getState();
    const ctx = await AudioEngine.ensureCtx();
    await AudioEngine.ensureWorklet();
    AudioEngine.setMasterVolume(store.masterVolume);
    let from = store.playhead;
    const total = Math.max(store.project.durationSec, projectEndSec(store.project));
    if (from >= total - 0.02) from = 0;
    const clips = store.project.tracks
      .filter((tr) => {
        if (tr.type === 'text' || tr.type === 'visualizer') return false;
        const anySolo = store.project.tracks.some((t) => t.solo);
        if (anySolo) return tr.solo;
        return !tr.muted;
      })
      .flatMap((tr) => tr.clips);
    AudioEngine.scheduleFrom(from, clips, store.assets);
    store.setPlayhead(from);
    store.setPlaying(true);
  }, []);

  const pausePlayback = useCallback(() => {
    AudioEngine.stopAll();
    useEditor.getState().setPlaying(false);
  }, []);

  const togglePlay = useCallback(() => {
    if (useEditor.getState().isExporting) return;
    if (useEditor.getState().isPlaying) pausePlayback();
    else void startPlayback();
  }, [pausePlayback, startPlayback]);

  const stopPlayback = useCallback(() => {
    AudioEngine.stopAll();
    const store = useEditor.getState();
    store.setPlaying(false);
    store.setPlayhead(0);
  }, []);

  const seek = useCallback((t: number) => {
    const store = useEditor.getState();
    const clamped = Math.max(0, t);
    store.setPlayhead(clamped);
    if (store.isPlaying) {
      const clips = store.project.tracks
        .filter((tr) => {
          if (tr.type === 'text' || tr.type === 'visualizer') return false;
          const anySolo = store.project.tracks.some((x) => x.solo);
          if (anySolo) return tr.solo;
          return !tr.muted;
        })
        .flatMap((tr) => tr.clips);
      AudioEngine.scheduleFrom(clamped, clips, store.assets);
    }
  }, []);

  // Expose transport to other components (timeline scrubbing, keyboard) via a global handle
  useEffect(() => {
    (window as unknown as { __tvrTransport?: unknown }).__tvrTransport = {
      togglePlay,
      pause: pausePlayback,
      stop: stopPlayback,
      seek,
      start: startPlayback,
    };
    return () => {
      delete (window as unknown as { __tvrTransport?: unknown }).__tvrTransport;
    };
  }, [togglePlay, pausePlayback, stopPlayback, seek, startPlayback]);

  // Master volume live sync
  useEffect(() => {
    AudioEngine.setMasterVolume(useEditor.getState().masterVolume);
  }, [isPlaying]);

  /* --------------------------- Render loop --------------------------- */

  useEffect(() => {
    let raf = 0;
    let lastPlayheadWrite = 0;

    // Paused redraw bookkeeping: only repaint when something changed (or a frame is still loading)
    let lastSig = '';
    let lastSettled = false;
    let lastAnimated = false;
    let lastDrawMs = 0;
    let frameCount = 0;
    const onFontsDone = () => {
      lastSig = '';
    };
    document.fonts?.addEventListener?.('loadingdone', onFontsDone);

    const loopFn = () => {
      raf = requestAnimationFrame(loopFn);
      const canvas = canvasRef.current;
      if (!canvas) return;

      const { project: proj, assets: currentAssets, isPlaying: playing, isExporting: exporting, loop: looping } = stateRef.current;
      // The exporter owns the compositor while it runs; drawing here too would fight over video seeks and effect state
      if (exporting) {
        lastSig = ''; // force a repaint when the export ends
        return;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const total = Math.max(proj.durationSec, projectEndSec(proj));

      let t = useEditor.getState().playhead;

      if (playing && !exporting) {
        // Audio clock is the master clock
        t = AudioEngine.now();
        if (t >= total) {
          if (looping) {
            AudioEngine.stopAll();
            const clips = useEditor
              .getState()
              .project.tracks.filter((tr) => tr.type === 'audio' || tr.type === 'video')
              .flatMap((tr) => tr.clips);
            AudioEngine.scheduleFrom(0, clips, currentAssets);
            t = 0;
          } else {
            AudioEngine.stopAll();
            useEditor.getState().setPlaying(false);
            t = total;
          }
        }
        const nowMs = performance.now();
        if (nowMs - lastPlayheadWrite > 12) {
          useEditor.getState().setPlayhead(t);
          lastPlayheadWrite = nowMs;
        }
      }

      // Sync canvas internal resolution to project dimensions (capped, scaled by the preview quality setting)
      const qualityScale = PREVIEW_QUALITY_SCALE[useEditor.getState().previewQuality];
      const scaleCap = Math.min(1, MAX_PREVIEW_DIM / Math.max(proj.width, proj.height)) * qualityScale;
      const cw = Math.round(proj.width * scaleCap);
      const ch = Math.round(proj.height * scaleCap);
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }

      if (!playing) {
        const sig = `${t}|${cw}x${ch}|${proj.updatedAt}|${proj.tracks.length}|${currentAssets.length}`;
        const nowMs = performance.now();
        const changed = sig !== lastSig || canvas.dataset.dirty === '1';
        // Static, fully loaded frames are not redrawn; animated content (visualizers) idles at ~15 fps
        const idleRedraw = lastAnimated && nowMs - lastDrawMs > 66;
        if (!changed && lastSettled && !idleRedraw) return;
        lastSig = sig;
        canvas.dataset.dirty = '0';
      }
      lastDrawMs = performance.now();
      if (++frameCount % 600 === 0) pruneClipCaches(proj);

      // Draw in project coordinate space scaled to the (capped) preview canvas
      ctx.save();
      ctx.setTransform(cw / proj.width, 0, 0, ch / proj.height, 0, 0);
      const result = renderFrame(ctx, proj, currentAssets, t, {
        quality: 1,
        energyProvider: (minHz, maxHz) => AudioEngine.bandEnergy(minHz, maxHz),
        wallTime: performance.now() / 1000,
        // Paused/scrubbing: follow the playhead frame by frame instead of tolerating playback drift
        seekTolerance: 0.01,
        playing: playing && !exporting,
        scrubbing: !playing && !exporting,
      });
      ctx.restore();
      lastSettled = result.settled;
      lastAnimated = result.animated;
    };
    raf = requestAnimationFrame(loopFn);
    return () => {
      cancelAnimationFrame(raf);
      document.fonts?.removeEventListener?.('loadingdone', onFontsDone);
    };
  }, []);

  /* ----------------------- Display size fitting ----------------------- */

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const ro = new ResizeObserver(() => {
      const rect = container.getBoundingClientRect();
      const aspect = project.width / project.height;
      let w = rect.width - 24;
      let h = w / aspect;
      if (h > rect.height - 24) {
        h = rect.height - 24;
        w = h * aspect;
      }
      setDisplaySize({ w: Math.max(0, Math.floor(w)), h: Math.max(0, Math.floor(h)) });
    });
    ro.observe(container);
    return () => ro.disconnect();
  }, [project.width, project.height]);

  /* ------------------ Drag to move selected clip ------------------ */

  const findSelectedVisualClip = useCallback(() => {
    const store = useEditor.getState();
    const id = store.selectedClipIds[0];
    if (!id) return null;
    for (const track of store.project.tracks) {
      for (const clip of track.clips) {
        if (clip.id === id && (clip.type === 'video' || clip.type === 'text' || clip.type === 'visualizer')) {
          return clip;
        }
      }
    }
    return null;
  }, []);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const clip = findSelectedVisualClip();
    if (!clip) return;
    const tr = clip.transform;
    const tLocal = useEditor.getState().playhead - clip.startSec;
    const origX = tr.x.keyframes.length ? evalKV(tr.x, tLocal) : tr.x.defaultValue;
    const origY = tr.y.keyframes.length ? evalKV(tr.y, tLocal) : tr.y.defaultValue;
    dragRef.current = { clipId: clip.id, startX: e.clientX, startY: e.clientY, origX, origY };
    pauseHistory();
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    // transform x/y are expressed as percent of half the frame size
    const newX = drag.origX + ((e.clientX - drag.startX) / Math.max(1, displaySize.w)) * 200;
    const newY = drag.origY + ((e.clientY - drag.startY) / Math.max(1, displaySize.h)) * 200;
    useEditor.getState().updateTransformProp(drag.clipId, 'x', Math.round(Math.max(-200, Math.min(200, newX))));
    useEditor.getState().updateTransformProp(drag.clipId, 'y', Math.round(Math.max(-200, Math.min(200, newY))));
  };

  const onPointerUp = () => {
    if (dragRef.current) {
      dragRef.current = null;
      resumeHistory();
    }
  };

  /* ------------------------------ Render ------------------------------ */

  return (
    <div className="flex h-full min-h-0 flex-col bg-zinc-950">
      {/* Canvas area */}
      <div
        ref={containerRef}
        className="relative flex min-h-0 flex-1 touch-none items-center justify-center overflow-hidden p-2 sm:p-3"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        aria-label="Preview canvas"
        role="region"
      >
        <canvas
          ref={canvasRef}
          style={{ width: displaySize.w || undefined, height: displaySize.h || undefined }}
          className="max-h-full max-w-full rounded-md border border-zinc-800 shadow-lg shadow-black/40"
          aria-label="Video preview"
        />
        {!selectedClipIds.length && (
          <div className="pointer-events-none absolute bottom-4 left-1/2 hidden -translate-x-1/2 rounded-full border border-zinc-800 bg-zinc-900/90 px-3 py-1 text-[10px] text-zinc-500 sm:block">
            Select a clip, then drag on canvas to reposition
          </div>
        )}
      </div>

      {/* Transport bar */}
      <TooltipProvider delayDuration={250}>
        <div className="flex h-12 shrink-0 items-center gap-1 border-t border-zinc-800/80 bg-zinc-900/60 px-2 sm:h-11 sm:gap-1.5 sm:px-3">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon" className="h-9 w-9 sm:h-7 sm:w-7" onClick={() => seek(0)} aria-label="Back to start">
                <SkipBack className="h-4 w-4 text-zinc-300" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Back to start</TooltipContent>
          </Tooltip>
          <Button
            variant="secondary"
            size="icon"
            className="h-10 w-10 rounded-full bg-zinc-800 sm:h-8 sm:w-8 hover:bg-zinc-700"
            onClick={togglePlay}
            disabled={isExporting}
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? <Pause className="h-5 w-5 text-zinc-100 sm:h-4 sm:w-4" /> : <Play className="h-5 w-5 text-zinc-100 sm:h-4 sm:w-4" />}
          </Button>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon" className="h-9 w-9 sm:h-7 sm:w-7" onClick={stopPlayback} disabled={isExporting} aria-label="Stop">
                <Square className="h-3.5 w-3.5 text-zinc-300" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Stop</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className={`h-9 w-9 sm:h-7 sm:w-7 ${loop ? 'text-brand-400' : 'text-zinc-400'}`}
                onClick={() => useEditor.getState().setLoop(!loop)}
                aria-label="Toggle loop"
              >
                <Repeat className="h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Loop playback</TooltipContent>
          </Tooltip>

          <Select value={previewQuality} onValueChange={(v) => useEditor.getState().setPreviewQuality(v as PreviewQuality)}>
            <SelectTrigger
              aria-label="Preview quality"
              title="Preview quality (export is always full resolution)"
              className="h-9 w-[74px] gap-1 border-zinc-800 bg-zinc-950/60 px-2 text-[11px] sm:h-7"
            >
              <Gauge className="h-3 w-3 shrink-0 text-zinc-400" aria-hidden="true" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="border-zinc-800 bg-zinc-900 text-zinc-100">
              <SelectItem value="full">Full</SelectItem>
              <SelectItem value="half">Half</SelectItem>
              <SelectItem value="quarter">Quarter</SelectItem>
            </SelectContent>
          </Select>

          <TimeDisplay duration={duration} fps={project.fps} />

          <div className="ml-auto hidden items-center gap-2 text-[11px] text-zinc-500 sm:flex">
            <span className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 font-mono">
              {project.width}x{project.height}
            </span>
            <span className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 font-mono">{project.fps}fps</span>
            {isExporting && (
              <span className="animate-pulse rounded border border-brand-700/50 bg-brand-500/10 px-1.5 py-0.5 font-mono text-brand-300">
                RENDERING
              </span>
            )}
          </div>
          {isExporting && (
            <span className="ml-auto animate-pulse rounded border border-brand-700/50 bg-brand-500/10 px-1.5 py-0.5 font-mono text-[10px] text-brand-300 sm:hidden">
              RENDERING
            </span>
          )}
        </div>
      </TooltipProvider>
    </div>
  );
}

function TimeDisplay({ duration, fps }: { duration: number; fps: number }) {
  const playhead = usePlayhead();
  return (
    <div className="ml-2 flex items-center gap-1 font-mono text-xs" aria-live="off">
      <span className="rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-brand-300">{formatTime(playhead, fps)}</span>
      <span className="text-zinc-600 min-[360px]:inline hidden" aria-hidden="true">/</span>
      <span className="hidden min-[360px]:inline text-zinc-500">{formatTime(duration, fps)}</span>
    </div>
  );
}

function usePlayhead(): number {
  const [playhead, setPlayhead] = useState(0);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      setPlayhead(useEditor.getState().playhead);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  return playhead;
}

function evalKV(
  kv: { defaultValue: number; keyframes: Array<{ timeSec: number; value: number }> },
  t: number
): number {
  const kfs = [...kv.keyframes].sort((a, b) => a.timeSec - b.timeSec);
  if (!kfs.length) return kv.defaultValue;
  if (t <= kfs[0].timeSec) return kfs[0].value;
  const last = kfs[kfs.length - 1];
  if (t >= last.timeSec) return last.value;
  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i];
    const b = kfs[i + 1];
    if (t >= a.timeSec && t <= b.timeSec) {
      const raw = b.timeSec - a.timeSec <= 0 ? 1 : (t - a.timeSec) / (b.timeSec - a.timeSec);
      return a.value + (b.value - a.value) * raw;
    }
  }
  return kv.defaultValue;
}
