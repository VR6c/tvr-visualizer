'use client';

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentType, KeyboardEvent as ReactKeyboardEvent, DragEvent as ReactDragEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import {
  Activity,
  ArrowLeftToLine,
  ArrowRightToLine,
  AudioLines,
  BringToFront,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  EyeOff,
  Film,
  Layers,
  ListPlus,
  Lock,
  LockOpen,
  Magnet,
  Maximize2,
  Scissors,
  SendToBack,
  Trash2,
  Type,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Separator } from '@/components/ui/separator';
import { Slider } from '@/components/ui/slider';
import { Toggle } from '@/components/ui/toggle';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { formatTime } from '@/lib/editor/media';
import { pauseHistory, resumeHistory, trackOrderBounds, useEditor } from '@/lib/editor/store';
import type { KeyframeProp, TrackOrderMode, TrimEdge } from '@/lib/editor/store';
import { useViewportMode } from '@/hooks/use-viewport-mode';
import { FX_KEY_PROPS, TRACK_ACCENTS, TRACK_HEIGHTS, TRACK_LABELS, TRANSITION_LABELS, projectEndSec } from '@/lib/editor/types';
import type { Asset, Project, TimelineClip, Track, TrackType, VisualizerPreset } from '@/lib/editor/types';

/* ------------------------------------------------------------------ */
/* Constants                                                           */
/* ------------------------------------------------------------------ */

const HEADER_W = 176; // must match the w-44 track header / ruler corner width
const HEADER_W_MOBILE = 132; // compact track header below md viewport
const RULER_H = 36; // h-9
const TICK_STEPS: number[] = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60];
const MINOR_TICKS_PER_MAJOR = 5;
const SNAP_THRESHOLD_PX = 8;
const MAX_MINOR_TICKS = 4000;
const MAX_BEAT_MARKERS = 3000;

const SCROLLBAR_CLASSES =
  '[&::-webkit-scrollbar]:h-2 [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-zinc-700 [&::-webkit-scrollbar-thumb:hover]:bg-zinc-600';

const TRACK_ICONS: Record<TrackType, LucideIcon> = {
  video: Film,
  visualizer: Activity,
  text: Type,
  audio: AudioLines,
};

/** Layer-stack actions shared by the track-header menu and the clip context menu. */
const TRACK_ORDER_ACTIONS: Array<{
  mode: TrackOrderMode;
  label: string;
  icon: LucideIcon;
  edge: 'front' | 'back';
}> = [
  { mode: 'front', label: 'Bring to Front', icon: BringToFront, edge: 'front' },
  { mode: 'forward', label: 'Bring Forward', icon: ChevronUp, edge: 'front' },
  { mode: 'backward', label: 'Send Backward', icon: ChevronDown, edge: 'back' },
  { mode: 'back', label: 'Send to Back', icon: SendToBack, edge: 'back' },
];

const PRESET_LABELS: Record<VisualizerPreset, string> = {
  bars: 'Bars',
  radial: 'Radial',
  waveform: 'Waveform',
  particles: 'Particles',
  mesh3d: '3D Mesh',
  lyricRing: 'Lyric Ring',
  sparkles: 'Sparkles',
  eqTower: 'EQ Tower',
  hud: 'HUD',
  ticker: 'Ticker',
  frame: 'Frame',
};

const EMPTY_PEAKS: number[] = [];

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function findClipIn(project: Project, clipId: string): TimelineClip | undefined {
  for (const track of project.tracks) {
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip) return clip;
  }
  return undefined;
}

/**
 * Snap candidates: timeline start, playhead, every other clip's start/end,
 * and beat times mapped from source media into timeline time.
 */
function getSnapCandidates(
  project: Project,
  playhead: number,
  excludeClipId: string,
  assets: Asset[],
  showBeats: boolean
): number[] {
  const candidates: number[] = [0, playhead];
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      if (clip.id === excludeClipId) continue;
      candidates.push(clip.startSec, clip.startSec + clip.durationSec);
    }
  }
  if (showBeats) {
    const byId = new Map<string, Asset>();
    for (const a of assets) byId.set(a.id, a);
    for (const track of project.tracks) {
      for (const clip of track.clips) {
        if (clip.id === excludeClipId || !clip.assetId) continue;
        if (clip.type !== 'audio' && clip.type !== 'video') continue;
        const asset = byId.get(clip.assetId);
        if (!asset?.beats?.length) continue;
        const clipEnd = clip.startSec + clip.durationSec;
        for (const b of asset.beats) {
          const mapped = clip.startSec + (b - clip.inPointSec) / clip.speed;
          if (mapped >= clip.startSec - 1e-6 && mapped <= clipEnd + 1e-6) candidates.push(mapped);
        }
      }
    }
  }
  return candidates;
}

interface DragGesture {
  clipId: string;
  type: TrackType;
  startX: number;
  origStartSec: number;
  origTrackId: string;
}

interface TrimGesture {
  clipId: string;
  trackId: string;
  edge: TrimEdge;
  origStartSec: number;
  origEndSec: number;
  lastT: number;
}

/* ------------------------------------------------------------------ */
/* Waveform canvas (mirrored amber bars, DPR aware)                    */
/* ------------------------------------------------------------------ */

const WaveformCanvas = memo(function WaveformCanvas({
  peaks,
  width,
  height,
  color,
}: {
  peaks: number[];
  width: number;
  height: number;
  color: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    const dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (peaks.length === 0) return;
    ctx.fillStyle = color;
    const barWidth = 2;
    const gap = 1;
    const count = Math.max(1, Math.floor(w / (barWidth + gap)));
    const mid = h / 2;
    for (let i = 0; i < count; i++) {
      const start = Math.floor((i / count) * peaks.length);
      const end = Math.max(start + 1, Math.floor(((i + 1) / count) * peaks.length));
      let peak = 0;
      for (let j = start; j < end && j < peaks.length; j++) {
        if (peaks[j] > peak) peak = peaks[j];
      }
      const amp = Math.max(1, peak * (mid - 1));
      ctx.fillRect(i * (barWidth + gap), mid - amp, barWidth, amp * 2);
    }
  }, [peaks, width, height, color]);

  return <canvas ref={canvasRef} className="pointer-events-none absolute left-0 top-1/2 -translate-y-1/2" />;
});

/* ------------------------------------------------------------------ */
/* Playhead line + time display (isolated subscriptions)               */
/* ------------------------------------------------------------------ */

function PlayheadLine({ pxPerSec, headerW }: { pxPerSec: number; headerW: number }) {
  const ref = useRef<HTMLDivElement | null>(null);
  // Position is written straight to the DOM (no React render) so it stays in lockstep with scroll-follow
  useEffect(() => {
    const place = (playhead: number, px: number) => {
      if (ref.current) ref.current.style.left = `${headerW + playhead * px}px`;
    };
    const st = useEditor.getState();
    place(st.playhead, st.pxPerSec);
    return useEditor.subscribe((s) => place(s.playhead, s.pxPerSec));
  }, [pxPerSec, headerW]);
  return (
    <div ref={ref} className="pointer-events-none absolute inset-y-0 z-30 w-0">
      <div className="absolute inset-y-0 w-[2px] -translate-x-1/2 bg-rose-500" />
      <div className="absolute top-0 size-0 -translate-x-1/2 border-x-[5px] border-t-[7px] border-x-transparent border-t-rose-500" />
    </div>
  );
}

/** Arrow/Home/End move focus between enabled toolbar controls (WAI-ARIA toolbar pattern). */
function onToolbarKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
  const target = e.target as HTMLElement;
  if (target.getAttribute('role') === 'slider') return; // sliders own their arrow keys
  const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
  if (!keys.includes(e.key)) return;
  const items = Array.from(
    e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), [role="slider"]')
  );
  const i = items.indexOf(target);
  if (i === -1) return;
  const next =
    e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length;
  e.preventDefault();
  e.stopPropagation(); // keep the global playhead-nudge shortcut from also firing
  items[next]?.focus();
}

function TimeDisplay() {
  const playhead = useEditor((s) => s.playhead);
  const fps = useEditor((s) => s.project.fps);
  return (
    <div className="flex h-full shrink-0 items-center border-r border-zinc-800/80 px-3">
      <div
        role="timer"
        aria-label="Playhead time"
        className="font-mono text-sm tabular-nums tracking-tight text-brand-300"
      >
        {formatTime(playhead, fps)}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Toolbar primitives                                                  */
/* ------------------------------------------------------------------ */

const TOOLTIP_CLASSES = 'border-zinc-800 bg-zinc-900 text-xs text-zinc-200';

const TOOL_BUTTON_BASE =
  'h-8 w-8 shrink-0 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 md:h-7 md:w-7 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10';

function TipLabel({ label, shortcut }: { label: string; shortcut?: string }) {
  return (
    <span className="flex items-center gap-2">
      {label}
      {shortcut ? (
        <kbd className="rounded border border-zinc-700 bg-zinc-800 px-1 font-mono text-[10px] text-zinc-400">
          {shortcut}
        </kbd>
      ) : null}
    </span>
  );
}

function ToolButton({
  icon: Icon,
  label,
  shortcut,
  onClick,
  disabled,
  danger,
}: {
  icon: LucideIcon;
  label: string;
  shortcut?: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={cn(TOOL_BUTTON_BASE, danger && 'hover:bg-red-500/10 hover:text-red-400')}
          onClick={onClick}
          disabled={disabled}
          aria-label={label}
        >
          <Icon size={15} aria-hidden="true" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" className={TOOLTIP_CLASSES}>
        <TipLabel label={label} shortcut={shortcut} />
      </TooltipContent>
    </Tooltip>
  );
}

function ToolToggle({
  icon: Icon,
  label,
  pressed,
  onPressedChange,
}: {
  icon: LucideIcon;
  label: string;
  pressed: boolean;
  onPressedChange: (v: boolean) => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Toggle
          size="sm"
          pressed={pressed}
          onPressedChange={onPressedChange}
          aria-label={label}
          className="h-8 w-8 min-w-8 shrink-0 p-0 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200 data-[state=on]:bg-brand-500/20 data-[state=on]:text-brand-300 md:h-7 md:w-7 md:min-w-7 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10 [@media(pointer:coarse)]:min-w-10"
        >
          <Icon size={15} aria-hidden="true" />
        </Toggle>
      </TooltipTrigger>
      <TooltipContent side="bottom" className={TOOLTIP_CLASSES}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

function ToolbarSeparator() {
  return (
    <div className="mx-1 flex h-5 items-center" aria-hidden="true">
      <Separator orientation="vertical" className="bg-zinc-800" />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Keyframe markers                                                    */
/* ------------------------------------------------------------------ */

const TRANSFORM_KEY_PROPS = ['x', 'y', 'scale', 'rotation', 'opacity'] as const;

interface KeyMarker {
  timeSec: number;
  props: KeyframeProp[];
}

/** Every keyframe on the clip (Transform, Effects, Color Grading, filter cutoff), grouped by time. */
function collectKeyMarkers(clip: TimelineClip): KeyMarker[] {
  const byTime = new Map<number, KeyMarker>();
  const add = (prop: KeyframeProp, timeSec: number) => {
    const key = Math.round(timeSec * 1000);
    const m = byTime.get(key);
    if (m) m.props.push(prop);
    else byTime.set(key, { timeSec, props: [prop] });
  };
  for (const prop of TRANSFORM_KEY_PROPS) for (const k of clip.transform[prop].keyframes) add(prop, k.timeSec);
  for (const k of clip.dsp?.filter?.cutoffHz.keyframes ?? []) add('cutoffHz', k.timeSec);
  for (const prop of FX_KEY_PROPS) for (const k of clip.fxKeys?.[prop] ?? []) add(prop, k.timeSec);
  return [...byTime.values()].sort((a, b) => a.timeSec - b.timeSec);
}

function KeyframeMarkers({ clip, pxPerSec }: { clip: TimelineClip; pxPerSec: number }) {
  const markers = collectKeyMarkers(clip);
  if (markers.length === 0) return null;

  const beginMarkerDrag = (e: ReactPointerEvent<HTMLButtonElement>, marker: KeyMarker) => {
    if (e.button !== 0) return;
    e.stopPropagation(); // keep the clip itself from starting a move-drag
    const s = useEditor.getState();
    s.selectClip(clip.id);
    s.setPlayhead(clip.startSec + marker.timeSec);
    const startX = e.clientX;
    const startT = marker.timeSec;
    let curT = marker.timeSec;
    let moved = false;
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      if (!moved && Math.abs(dx) < 3) return;
      if (!moved) {
        moved = true;
        pauseHistory();
      }
      const nextT = Math.min(clip.durationSec, Math.max(0, startT + dx / pxPerSec));
      if (Math.abs(nextT - curT) < 1e-4) return;
      const st = useEditor.getState();
      for (const prop of marker.props) st.updateKeyframe(clip.id, prop, curT, { timeSec: nextT });
      curT = nextT;
      st.setPlayhead(clip.startSec + nextT);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (moved) resumeHistory();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  return (
    <>
      {markers.map((m) => (
        <button
          key={Math.round(m.timeSec * 1000)}
          type="button"
          aria-label={`Keyframe at ${m.timeSec.toFixed(2)}s: ${m.props.join(', ')}`}
          title={`${m.props.join(', ')} @ ${m.timeSec.toFixed(2)}s (drag to move, double-click to delete)`}
          className="absolute bottom-0.5 z-20 flex h-3 w-3 -translate-x-1/2 cursor-ew-resize touch-none items-center justify-center text-amber-300 drop-shadow-[0_0_2px_rgba(0,0,0,0.9)] hover:text-amber-100 [@media(pointer:coarse)]:h-5 [@media(pointer:coarse)]:w-5"
          style={{ left: Math.min(clip.durationSec * pxPerSec - 4, Math.max(4, m.timeSec * pxPerSec)) }}
          onPointerDown={(e) => beginMarkerDrag(e, m)}
          onDoubleClick={(e) => {
            e.stopPropagation();
            const st = useEditor.getState();
            for (const prop of m.props) st.removeKeyframe(clip.id, prop, m.timeSec);
          }}
        >
          <svg viewBox="0 0 10 10" className="size-2.5 fill-current stroke-black/70" strokeWidth={0.8} aria-hidden="true">
            <path d="M5 0.5 9.5 5 5 9.5 0.5 5z" />
          </svg>
        </button>
      ))}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Clip view                                                           */
/* ------------------------------------------------------------------ */

interface ClipViewProps {
  clip: TimelineClip;
  track: Track;
  asset: Asset | undefined;
  pxPerSec: number;
  selected: boolean;
  onDragStart: (e: ReactPointerEvent<HTMLDivElement>, clip: TimelineClip, track: Track) => void;
  onTrimStart: (e: ReactPointerEvent<HTMLDivElement>, clip: TimelineClip, track: Track, edge: TrimEdge) => void;
}

const ClipView = memo(function ClipView({
  clip,
  track,
  asset,
  pxPerSec,
  selected,
  onDragStart,
  onTrimStart,
}: ClipViewProps) {
  const accent = TRACK_ACCENTS[clip.type];
  const isAudio = clip.type === 'audio';
  const width = Math.max(6, clip.durationSec * pxPerSec);
  const background = isAudio
    ? `color-mix(in srgb, ${accent} ${selected ? 18 : 8}%, rgba(24, 24, 27, 0.8))`
    : `color-mix(in srgb, ${accent} ${selected ? 32 : 22}%, transparent)`;
  const borderColor = `color-mix(in srgb, ${accent} 55%, transparent)`;

  const subPeaks = useMemo(() => {
    const peaks = asset?.waveformPeaks;
    if (!peaks || peaks.length === 0) return EMPTY_PEAKS;
    const srcDuration = asset?.durationSec && asset.durationSec > 0 ? asset.durationSec : peaks.length / 100;
    const startIdx = Math.max(0, Math.min(peaks.length - 1, Math.floor((clip.inPointSec / srcDuration) * peaks.length)));
    const endIdx = Math.max(
      startIdx + 1,
      Math.min(peaks.length, Math.ceil(((clip.inPointSec + clip.durationSec * clip.speed) / srcDuration) * peaks.length))
    );
    return peaks.slice(startIdx, endIdx);
  }, [asset, clip.inPointSec, clip.durationSec, clip.speed]);

  const openClipTab = () => {
    const s = useEditor.getState();
    s.selectClip(clip.id);
    s.setRightTab('clip');
    s.setMobileView('inspector');
  };

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          className="group relative cursor-grab touch-none overflow-hidden rounded-md active:cursor-grabbing"
          style={{
            position: 'absolute',
            left: clip.startSec * pxPerSec,
            width,
            top: 3,
            bottom: 3,
            background,
            border: `1px solid ${borderColor}`,
            outline: selected ? '2px solid #a78bfa' : undefined,
            zIndex: selected ? 5 : undefined,
          }}
          onPointerDown={(e) => onDragStart(e, clip, track)}
          onDoubleClick={clip.type === 'text' ? openClipTab : undefined}
        >
          {clip.type === 'video' && asset?.thumbUrl && (
            <img
              src={asset.thumbUrl}
              alt={clip.name}
              draggable={false}
              className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-80"
            />
          )}

          {isAudio && (
            <WaveformCanvas
              peaks={subPeaks}
              width={Math.max(1, Math.round(width))}
              height={TRACK_HEIGHTS.audio - 12}
              color="#fbbf24"
            />
          )}

          {clip.type === 'visualizer' && (
            <div className="absolute inset-0 flex items-center gap-1.5 px-2">
              <Activity size={12} style={{ color: accent }} className="shrink-0" />
              <span className="truncate text-[10px] text-zinc-200">
                {PRESET_LABELS[clip.visualizer?.preset ?? 'bars']}
              </span>
            </div>
          )}

          {clip.type === 'text' && (
            <div className="absolute inset-0 flex items-center gap-1.5 px-2">
              <Type size={12} style={{ color: accent }} className="shrink-0" />
              <span className="truncate text-[10px] text-zinc-100">{clip.text?.content || clip.name}</span>
            </div>
          )}

          {clip.type === 'video' && (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 flex h-5 items-end bg-gradient-to-t from-black/70 to-transparent px-1 pb-0.5">
              <span className="truncate text-[10px] leading-none text-zinc-100">{clip.name}</span>
            </div>
          )}

          {/* Trim handles */}
          <div
            className="absolute inset-y-0 left-0 z-10 flex w-2 cursor-ew-resize items-center opacity-0 transition-opacity group-hover:opacity-100 [@media(pointer:coarse)]:w-3.5 [@media(pointer:coarse)]:opacity-100"
            onPointerDown={(e) => onTrimStart(e, clip, track, 'start')}
          >
            <div className="mx-auto h-3/5 w-0.5 rounded bg-zinc-200/90" />
          </div>
          <div
            className="absolute inset-y-0 right-0 z-10 flex w-2 cursor-ew-resize items-center opacity-0 transition-opacity group-hover:opacity-100 [@media(pointer:coarse)]:w-3.5 [@media(pointer:coarse)]:opacity-100"
            onPointerDown={(e) => onTrimStart(e, clip, track, 'end')}
          >
            <div className="mx-auto h-3/5 w-0.5 rounded bg-zinc-200/90" />
          </div>

          <KeyframeMarkers clip={clip} pxPerSec={pxPerSec} />

          {/* Transition badges (FR-2.6) */}
          {clip.transitionIn && clip.transitionIn.type !== 'none' ? (
            <span
              aria-hidden="true"
              title={`Transition in: ${TRANSITION_LABELS[clip.transitionIn.type]}`}
              className="pointer-events-none absolute left-1 top-1 z-10 flex h-4 w-4 items-center justify-center rounded bg-black/60 text-brand-300"
            >
              <ArrowRightToLine size={9} />
            </span>
          ) : null}
          {clip.transitionOut && clip.transitionOut.type !== 'none' ? (
            <span
              aria-hidden="true"
              title={`Transition out: ${TRANSITION_LABELS[clip.transitionOut.type]}`}
              className="pointer-events-none absolute right-1 top-1 z-10 flex h-4 w-4 items-center justify-center rounded bg-black/60 text-brand-300"
            >
              <ArrowLeftToLine size={9} />
            </span>
          ) : null}
        </div>
      </ContextMenuTrigger>

      <ContextMenuContent className="w-52 border-zinc-800 bg-zinc-900 text-zinc-200">
        <ContextMenuItem
          className="gap-2 text-xs focus:bg-zinc-800 focus:text-zinc-100"
          onSelect={() => {
            const s = useEditor.getState();
            s.splitClipAt(clip.id, s.playhead);
          }}
        >
          <Scissors size={13} className="text-zinc-400" />
          Split at playhead
        </ContextMenuItem>
        <ContextMenuItem
          className="gap-2 text-xs focus:bg-zinc-800 focus:text-zinc-100"
          onSelect={() => {
            const s = useEditor.getState();
            s.selectClip(clip.id);
            s.duplicateSelected();
          }}
        >
          <Copy size={13} className="text-zinc-400" />
          Duplicate
        </ContextMenuItem>
        {track.type !== 'audio' ? (
          <>
            <ContextMenuSeparator className="bg-zinc-800" />
            {TRACK_ORDER_ACTIONS.map(({ mode, label, icon: OrderIcon }) => (
              <ContextMenuItem
                key={mode}
                className="gap-2 text-xs focus:bg-zinc-800 focus:text-zinc-100"
                onSelect={() => useEditor.getState().reorderTrack(track.id, mode)}
              >
                <OrderIcon size={13} className="text-zinc-400" />
                {label}
              </ContextMenuItem>
            ))}
          </>
        ) : null}
        <ContextMenuSeparator className="bg-zinc-800" />
        <ContextMenuItem
          className="gap-2 text-xs focus:bg-zinc-800 focus:text-zinc-100"
          onSelect={() => {
            useEditor.getState().rippleDeleteClip(clip.id);
          }}
        >
          <ArrowLeftToLine size={13} className="text-zinc-400" />
          Ripple delete
        </ContextMenuItem>
        <ContextMenuItem
          className="gap-2 text-xs focus:bg-zinc-800 focus:text-rose-300"
          onSelect={() => {
            useEditor.getState().deleteClips([clip.id]);
          }}
        >
          <Trash2 size={13} className="text-zinc-400" />
          Delete
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
});

/* ------------------------------------------------------------------ */
/* Timeline                                                            */
/* ------------------------------------------------------------------ */

export default function Timeline() {
  const viewportMode = useViewportMode();
  const isCompactViewport = viewportMode === 'compact';
  // Compact track headers on compact phones; full 176px headers on tablet/desktop panels.
  const headerW = isCompactViewport ? HEADER_W_MOBILE : HEADER_W;
  const headerWRef = useRef(headerW);
  useEffect(() => {
    headerWRef.current = headerW;
  }, [headerW]);

  const project = useEditor((s) => s.project);
  const assets = useEditor((s) => s.assets);
  const pxPerSec = useEditor((s) => s.pxPerSec);
  const snapEnabled = useEditor((s) => s.snapEnabled);
  const showBeats = useEditor((s) => s.showBeats);
  const fps = useEditor((s) => s.project.fps);
  const selectedClipIds = useEditor((s) => s.selectedClipIds);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const rulerSurfaceRef = useRef<HTMLDivElement | null>(null);
  const scrubbingRef = useRef(false);
  const laneRefs = useRef(new Map<string, HTMLDivElement>());

  const [snapGuideSec, setSnapGuideSec] = useState<number | null>(null);
  const [laneHoverTrackId, setLaneHoverTrackId] = useState<string | null>(null);

  const selectedSet = useMemo(() => new Set(selectedClipIds), [selectedClipIds]);
  const assetById = useMemo(() => {
    const map = new Map<string, Asset>();
    for (const a of assets) map.set(a.id, a);
    return map;
  }, [assets]);

  const endSec = useMemo(() => Math.max(project.durationSec, projectEndSec(project), 10), [project]);
  const totalW = endSec * pxPerSec + 120;

  /* ------------------------- ruler ticks ------------------------- */

  const ticks = useMemo(() => {
    const step = TICK_STEPS.find((s) => s * pxPerSec >= 64) ?? 60;
    const majors: number[] = [];
    for (let i = 0; ; i++) {
      const sec = i * step;
      if (sec > endSec + step * 0.5) break;
      majors.push(Number(sec.toFixed(4)));
    }
    const minors: number[] = [];
    const minorStep = step / MINOR_TICKS_PER_MAJOR;
    const minorCount = Math.floor(endSec / minorStep);
    if (minorCount <= MAX_MINOR_TICKS) {
      for (let i = 1; i <= minorCount; i++) {
        const sec = Number((i * minorStep).toFixed(4));
        if (!majors.includes(sec)) minors.push(sec);
      }
    }
    return { majors, minors };
  }, [pxPerSec, endSec]);

  const rulerBeats = useMemo(() => {
    if (!showBeats) return [];
    const out: number[] = [];
    for (const track of project.tracks) {
      for (const clip of track.clips) {
        if (clip.type !== 'audio' && clip.type !== 'video') continue;
        const asset = clip.assetId ? assetById.get(clip.assetId) : undefined;
        if (!asset?.beats?.length) continue;
        const clipEnd = clip.startSec + clip.durationSec;
        for (const b of asset.beats) {
          const mapped = clip.startSec + (b - clip.inPointSec) / clip.speed;
          if (mapped >= clip.startSec - 1e-6 && mapped <= clipEnd + 1e-6 && mapped <= endSec) {
            out.push(mapped);
          }
        }
      }
    }
    return out.slice(0, MAX_BEAT_MARKERS);
  }, [showBeats, project, assetById, endSec]);

  /* --------------------- ctrl/cmd + wheel zoom ------------------- */

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const st = useEditor.getState();
      const rect = el.getBoundingClientRect();
      const cursorViewportX = e.clientX - rect.left;
      const tAtCursor = (el.scrollLeft + cursorViewportX - headerWRef.current) / st.pxPerSec;
      const newPx = Math.max(10, Math.min(400, st.pxPerSec * (e.deltaY < 0 ? 1.15 : 0.87)));
      st.setPxPerSec(newPx);
      el.scrollLeft = Math.max(0, tAtCursor * newPx + headerWRef.current - cursorViewportX);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  /* ------------------ follow playhead during playback ------------- */

  useEffect(() => {
    // Once the playhead passes mid-viewport, lock it there and scroll the content under it
    return useEditor.subscribe((s, prev) => {
      if (!s.isPlaying || s.playhead === prev.playhead || scrubbingRef.current) return;
      const el = scrollRef.current;
      if (!el) return;
      const visibleW = el.clientWidth - headerWRef.current;
      const playheadX = s.playhead * s.pxPerSec;
      const target = Math.max(0, playheadX - visibleW / 2);
      const jumped = Math.abs(playheadX - el.scrollLeft) > visibleW * 2 || playheadX < el.scrollLeft;
      if (playheadX > visibleW / 2 || jumped) el.scrollLeft = target;
    });
  }, []);

  /* --------------------------- scrubbing ------------------------- */

  const seekFromClientX = useCallback((clientX: number) => {
    const el = rulerSurfaceRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const t = Math.max(0, (clientX - rect.left) / useEditor.getState().pxPerSec);
    useEditor.getState().setPlayhead(t);
  }, []);

  const onRulerPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      const st = useEditor.getState();
      pauseHistory();
      st.setPlaying(false);
      e.currentTarget.setPointerCapture(e.pointerId);
      scrubbingRef.current = true;
      seekFromClientX(e.clientX);
    },
    [seekFromClientX]
  );

  const onRulerPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (!scrubbingRef.current) return;
      seekFromClientX(e.clientX);
    },
    [seekFromClientX]
  );

  const endScrub = useCallback(() => {
    if (!scrubbingRef.current) return;
    scrubbingRef.current = false;
    resumeHistory();
  }, []);

  /* ------------------------ clip dragging ------------------------ */

  const beginDrag = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>, clip: TimelineClip, track: Track) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const st = useEditor.getState();
      pauseHistory();
      st.selectClip(clip.id, e.shiftKey);
      if (track.locked) {
        resumeHistory();
        return;
      }
      const gesture: DragGesture = {
        clipId: clip.id,
        type: clip.type,
        startX: e.clientX,
        origStartSec: clip.startSec,
        origTrackId: track.id,
      };

      const onMove = (ev: PointerEvent) => {
        const s = useEditor.getState();
        const dt = (ev.clientX - gesture.startX) / s.pxPerSec;
        let newStart = Math.max(0, gesture.origStartSec + dt);
        if (s.snapEnabled) {
          const threshold = SNAP_THRESHOLD_PX / s.pxPerSec;
          const candidates = getSnapCandidates(s.project, s.playhead, gesture.clipId, s.assets, s.showBeats);
          let best: number | null = null;
          let bestDist = threshold;
          for (const cand of candidates) {
            const dist = Math.abs(newStart - cand);
            if (dist < bestDist) {
              bestDist = dist;
              best = cand;
            }
          }
          if (best !== null) newStart = Math.max(0, best);
          setSnapGuideSec(best);
        }
        // Vertical lane detection among tracks compatible with the clip type.
        let targetTrackId: string | undefined;
        for (const t of s.project.tracks) {
          if (t.type !== gesture.type) continue;
          const laneEl = laneRefs.current.get(t.id);
          if (!laneEl) continue;
          const rect = laneEl.getBoundingClientRect();
          if (ev.clientY >= rect.top && ev.clientY <= rect.bottom) {
            targetTrackId = t.id;
            break;
          }
        }
        s.moveClip(gesture.clipId, newStart, targetTrackId);
      };

      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        setSnapGuideSec(null);
        const s = useEditor.getState();
        const cur = findClipIn(s.project, gesture.clipId);
        if (cur && (cur.startSec !== gesture.origStartSec || cur.trackId !== gesture.origTrackId)) {
          // Restore the pre-drag state while history is paused, then resume and
          // re-apply the final position: history captures exactly one net change.
          s.moveClip(gesture.clipId, gesture.origStartSec, gesture.origTrackId);
          resumeHistory();
          s.moveClip(gesture.clipId, cur.startSec, cur.trackId);
        } else {
          resumeHistory();
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
    },
    [setSnapGuideSec]
  );

  /* ------------------------- clip trimming ----------------------- */

  const beginTrim = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>, clip: TimelineClip, track: Track, edge: TrimEdge) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();
      if (track.locked) return;
      const st = useEditor.getState();
      pauseHistory();
      st.selectClip(clip.id);
      const gesture: TrimGesture = {
        clipId: clip.id,
        trackId: track.id,
        edge,
        origStartSec: clip.startSec,
        origEndSec: clip.startSec + clip.durationSec,
        lastT: edge === 'start' ? clip.startSec : clip.startSec + clip.durationSec,
      };

      const onMove = (ev: PointerEvent) => {
        const s = useEditor.getState();
        const laneEl = laneRefs.current.get(gesture.trackId);
        if (!laneEl) return;
        const rect = laneEl.getBoundingClientRect();
        let t = Math.max(0, (ev.clientX - rect.left) / s.pxPerSec);
        if (s.snapEnabled) {
          const threshold = SNAP_THRESHOLD_PX / s.pxPerSec;
          const candidates = getSnapCandidates(s.project, s.playhead, gesture.clipId, s.assets, s.showBeats);
          let best: number | null = null;
          let bestDist = threshold;
          for (const cand of candidates) {
            const dist = Math.abs(t - cand);
            if (dist < bestDist) {
              bestDist = dist;
              best = cand;
            }
          }
          if (best !== null) t = best;
          setSnapGuideSec(best);
        }
        gesture.lastT = t;
        s.trimClip(gesture.clipId, gesture.edge, t);
      };

      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        setSnapGuideSec(null);
        const s = useEditor.getState();
        const origT = gesture.edge === 'start' ? gesture.origStartSec : gesture.origEndSec;
        if (Math.abs(gesture.lastT - origT) > 1e-9) {
          s.trimClip(gesture.clipId, gesture.edge, origT); // restore while paused
          resumeHistory();
          s.trimClip(gesture.clipId, gesture.edge, gesture.lastT); // tracked final apply
        } else {
          resumeHistory();
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
    },
    [setSnapGuideSec]
  );

  /* ------------------------ lane drag & drop --------------------- */

  const handleLaneDragOver = useCallback((e: ReactDragEvent<HTMLDivElement>, trackId: string) => {
    const types = e.dataTransfer.types;
    if (!types.includes('application/x-tvr-asset') && !types.includes('text/plain')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    setLaneHoverTrackId(trackId);
  }, []);

  const handleLaneDragLeave = useCallback((trackId: string) => {
    setLaneHoverTrackId((cur) => (cur === trackId ? null : cur));
  }, []);

  const handleLaneDrop = useCallback((e: ReactDragEvent<HTMLDivElement>, track: Track) => {
    e.preventDefault();
    setLaneHoverTrackId(null);
    const assetId = e.dataTransfer.getData('application/x-tvr-asset') || e.dataTransfer.getData('text/plain');
    if (!assetId || track.locked) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const time = Math.max(0, (e.clientX - rect.left) / useEditor.getState().pxPerSec);
    useEditor.getState().addClipFromAsset(assetId, track.id, time);
  }, []);

  /* -------------------------- toolbar ---------------------------- */

  const handleSplit = useCallback(() => useEditor.getState().splitAtPlayhead(), []);
  const handleDelete = useCallback(() => useEditor.getState().deleteSelected(), []);
  const handleDuplicate = useCallback(() => useEditor.getState().duplicateSelected(), []);
  const handleRipple = useCallback(() => {
    const st = useEditor.getState();
    const firstId = st.selectedClipIds[0];
    if (firstId) st.rippleDeleteClip(firstId);
  }, []);
  const handleZoomIn = useCallback(() => {
    const st = useEditor.getState();
    st.setPxPerSec(st.pxPerSec * 1.25);
  }, []);
  const handleZoomOut = useCallback(() => {
    const st = useEditor.getState();
    st.setPxPerSec(st.pxPerSec * 0.8);
  }, []);
  const handleFit = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const st = useEditor.getState();
    const end = Math.max(5, projectEndSec(st.project));
    st.setPxPerSec((el.clientWidth - headerWRef.current - 24) / end);
  }, []);

  /* --------------------------- render ---------------------------- */

  return (
    <section
      aria-label="Timeline editor"
      className="flex h-full min-h-0 flex-col overflow-hidden border-t border-zinc-800 bg-zinc-950"
    >
      {/* Toolbar: time readout stays pinned; tool groups scroll on narrow screens */}
      <div
        role="toolbar"
        aria-label="Timeline tools"
        onKeyDown={onToolbarKeyDown}
        className="flex h-10 shrink-0 items-center border-b border-zinc-800/80 bg-zinc-900/60"
      >
        <TimeDisplay />
        <div
          className={cn(
            'flex h-full min-w-0 flex-1 items-center gap-1 overflow-x-auto px-2',
            'max-md:[mask-image:linear-gradient(to_right,black_calc(100%-20px),transparent)]',
            '[&::-webkit-scrollbar]:h-0 [scrollbar-width:none]'
          )}
        >
        <ToolButton icon={Scissors} label="Split at playhead" shortcut="S" onClick={handleSplit} />
        <ToolButton
          icon={Copy}
          label="Duplicate selected"
          shortcut="Ctrl D"
          onClick={handleDuplicate}
          disabled={selectedClipIds.length === 0}
        />
        <ToolButton
          icon={ArrowLeftToLine}
          label="Ripple delete"
          onClick={handleRipple}
          disabled={selectedClipIds.length === 0}
        />
        <ToolButton
          icon={Trash2}
          label="Delete selected"
          shortcut="Del"
          danger
          onClick={handleDelete}
          disabled={selectedClipIds.length === 0}
        />

        <ToolbarSeparator />

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 shrink-0 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 md:h-7 md:w-7 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10"
              aria-label="Add track"
            >
              <ListPlus size={15} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-44 border-zinc-800 bg-zinc-900 text-zinc-200">
            {(Object.keys(TRACK_LABELS) as TrackType[]).map((type) => {
              const Icon = TRACK_ICONS[type];
              return (
                <DropdownMenuItem
                  key={type}
                  className="gap-2 text-xs focus:bg-zinc-800 focus:text-zinc-100"
                  onSelect={() => useEditor.getState().addTrack(type)}
                >
                  <Icon size={13} style={{ color: TRACK_ACCENTS[type] }} />
                  {TRACK_LABELS[type]}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>

        <ToolToggle
          icon={Magnet}
          label="Snapping"
          pressed={snapEnabled}
          onPressedChange={(v) => useEditor.getState().setSnapEnabled(v)}
        />
        <ToolToggle
          icon={Activity}
          label="Show beat markers"
          pressed={showBeats}
          onPressedChange={(v) => useEditor.getState().setShowBeats(v)}
        />

        <ToolbarSeparator />

        <div className="ml-auto flex shrink-0 items-center gap-2 pl-2">
          {/* Zoom stepper: one grouped control instead of four loose icons */}
          <div role="group" aria-label="Timeline zoom" className="flex items-center rounded-lg border border-zinc-800 bg-zinc-950 p-0.5">
            <ToolButton icon={ZoomOut} label="Zoom out" shortcut="-" onClick={handleZoomOut} />
            <Slider
              value={[pxPerSec]}
              min={10}
              max={400}
              step={1}
              aria-label="Zoom level"
              className="mx-2 hidden h-5 w-28 shrink-0 md:flex [&_[data-slot=slider-range]]:bg-brand-400 [&_[data-slot=slider-thumb]]:size-3.5 [&_[data-slot=slider-thumb]]:border-2 [&_[data-slot=slider-thumb]]:border-brand-300 [&_[data-slot=slider-thumb]]:bg-zinc-950 [&_[data-slot=slider-track]]:bg-zinc-700"
              onValueChange={(v) => {
                const st = useEditor.getState();
                st.setPxPerSec(v[0] ?? st.pxPerSec);
              }}
            />
            <ToolButton icon={ZoomIn} label="Zoom in" shortcut="+" onClick={handleZoomIn} />
          </div>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                onClick={handleFit}
                aria-label="Fit project"
                className="h-8 shrink-0 gap-1.5 rounded-lg border border-zinc-800 px-2.5 text-xs text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100 md:h-7 [@media(pointer:coarse)]:h-10"
              >
                <Maximize2 size={14} aria-hidden="true" />
                <span className="hidden lg:inline">Fit</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" className={TOOLTIP_CLASSES}>
              Fit project
            </TooltipContent>
          </Tooltip>
        </div>
        </div>
      </div>

      {/* Scrollable timeline surface */}
      <div
        ref={scrollRef}
        className={cn('relative min-h-0 flex-1 select-none overflow-auto overscroll-contain', SCROLLBAR_CLASSES)}
      >
        <div className="relative" style={{ width: totalW + headerW, minWidth: '100%' }}>
          {/* Ruler */}
          <div className="sticky top-0 z-20 flex h-9 border-b border-zinc-800 bg-zinc-900/95 backdrop-blur">
            <div
              className="sticky left-0 z-30 flex shrink-0 items-center border-r border-zinc-800/80 bg-zinc-900/95 px-2"
              style={{ width: headerW }}
            >
              <span className="hidden text-[10px] font-medium uppercase tracking-widest text-zinc-500 sm:block">
                Timeline
              </span>
              <span className="text-[10px] font-medium uppercase tracking-widest text-zinc-500 sm:hidden">TL</span>
            </div>
            <div
              ref={rulerSurfaceRef}
              className="relative h-9 cursor-pointer touch-none"
              style={{ width: totalW }}
              onPointerDown={onRulerPointerDown}
              onPointerMove={onRulerPointerMove}
              onPointerUp={endScrub}
              onPointerCancel={endScrub}
              aria-label="Timeline ruler: drag to scrub"
            >
              {ticks.minors.map((sec) => (
                <div
                  key={`mn-${sec}`}
                  className="absolute bottom-0 h-1.5 w-px bg-zinc-700"
                  style={{ left: sec * pxPerSec }}
                />
              ))}
              {ticks.majors.map((sec) => (
                <div key={`mj-${sec}`} className="absolute inset-y-0" style={{ left: sec * pxPerSec }}>
                  <div className="absolute bottom-0 h-3 w-px bg-zinc-500" />
                  <div className="absolute bottom-3.5 left-0 whitespace-nowrap pl-1 font-mono text-[10px] leading-none text-zinc-400">
                    {formatTime(sec, fps)}
                  </div>
                </div>
              ))}
              {rulerBeats.map((t, i) => (
                <div
                  key={`bt-${i}`}
                  className="absolute bottom-0 h-2 w-[2px] bg-rose-400/70"
                  style={{ left: t * pxPerSec }}
                />
              ))}
            </div>
          </div>

          {/* Track rows */}
          {project.tracks.map((track, index) => {
            const Icon = TRACK_ICONS[track.type];
            const accent = TRACK_ACCENTS[track.type];
            const canMute = track.type === 'audio' || track.type === 'video';
            const canHide = track.type === 'video' || track.type === 'visualizer' || track.type === 'text';
            const canReorder = track.type !== 'audio';
            const bounds = trackOrderBounds(project.tracks, track.id);
            const atFront = bounds.current === -1 || bounds.current <= bounds.min;
            const atBack = bounds.current === -1 || bounds.current >= bounds.max;
            /** Renders the layer-order items for either Radix menu (context or dropdown). */
            const orderMenuItems = (
              Item: ComponentType<{
                disabled?: boolean;
                className?: string;
                onSelect?: (event: Event) => void;
                children?: ReactNode;
              }>
            ) =>
              TRACK_ORDER_ACTIONS.map(({ mode, label, icon: OrderIcon, edge }) => (
                <Item
                  key={mode}
                  disabled={edge === 'front' ? atFront : atBack}
                  className="gap-2 text-xs focus:bg-zinc-800 focus:text-zinc-100"
                  onSelect={() => useEditor.getState().reorderTrack(track.id, mode)}
                >
                  <OrderIcon size={13} className="text-zinc-400" />
                  {label}
                </Item>
              ));
            return (
              <div key={track.id} className="flex" style={{ height: TRACK_HEIGHTS[track.type] }}>
                {/* Track header */}
                <ContextMenu>
                  <ContextMenuTrigger asChild>
                    <div
                      className="group/trackhead sticky left-0 z-20 flex h-full shrink-0 items-center gap-1 border-b border-r border-zinc-800/80 bg-zinc-900/95 px-2 backdrop-blur transition-colors hover:bg-zinc-800/70"
                      style={{ width: headerW }}
                    >
                  <Icon size={14} style={{ color: accent }} className="shrink-0" />
                  <span
                    className={cn(
                      'min-w-0 flex-1 truncate text-[11px] text-zinc-300',
                      isCompactViewport && 'hidden'
                    )}
                  >
                    {track.name}
                  </span>
                  {canMute && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className={cn(
                        'h-7 w-7 shrink-0 [@media(pointer:coarse)]:h-8 [@media(pointer:coarse)]:w-8',
                        track.muted ? 'text-rose-400 hover:text-rose-300' : 'text-zinc-500 hover:text-zinc-200'
                      )}
                      onClick={() => useEditor.getState().updateTrack(track.id, { muted: !track.muted })}
                      title={track.muted ? 'Unmute track' : 'Mute track'}
                      aria-label={track.muted ? 'Unmute track' : 'Mute track'}
                    >
                      {track.muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
                    </Button>
                  )}
                  {canHide && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className={cn(
                        'h-7 w-7 shrink-0 [@media(pointer:coarse)]:h-8 [@media(pointer:coarse)]:w-8',
                        track.visible ? 'text-zinc-500 hover:text-zinc-200' : 'text-zinc-400 hover:text-zinc-200'
                      )}
                      onClick={() => useEditor.getState().updateTrack(track.id, { visible: !track.visible })}
                      title={track.visible ? 'Hide track' : 'Show track'}
                      aria-label={track.visible ? 'Hide track' : 'Show track'}
                    >
                      {track.visible ? <Eye size={13} /> : <EyeOff size={13} />}
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    className={cn(
                      'h-7 w-7 shrink-0 [@media(pointer:coarse)]:h-8 [@media(pointer:coarse)]:w-8',
                      track.locked ? 'text-amber-400 hover:text-amber-300' : 'text-zinc-500 hover:text-zinc-200'
                    )}
                    onClick={() => useEditor.getState().updateTrack(track.id, { locked: !track.locked })}
                    title={track.locked ? 'Unlock track' : 'Lock track'}
                    aria-label={track.locked ? 'Unlock track' : 'Lock track'}
                  >
                    {track.locked ? <Lock size={13} /> : <LockOpen size={13} />}
                  </Button>
                  {canReorder && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 shrink-0 text-zinc-500 hover:text-zinc-200 [@media(pointer:coarse)]:h-8 [@media(pointer:coarse)]:w-8"
                          title="Layer order"
                          aria-label="Layer order options"
                        >
                          <Layers size={13} />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start" className="w-44 border-zinc-800 bg-zinc-900 text-zinc-200">
                        {orderMenuItems(DropdownMenuItem)}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                  {track.clips.length === 0 && !isCompactViewport && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6 shrink-0 text-zinc-500 opacity-0 transition-opacity hover:bg-zinc-800 hover:text-rose-400 focus-visible:opacity-100 group-hover/trackhead:opacity-100"
                      onClick={() => useEditor.getState().removeTrack(track.id)}
                      title="Remove track"
                      aria-label="Remove track"
                    >
                      <X size={13} />
                    </Button>
                  )}
                    </div>
                  </ContextMenuTrigger>
                  <ContextMenuContent className="w-44 border-zinc-800 bg-zinc-900 text-zinc-200">
                    {orderMenuItems(ContextMenuItem)}
                  </ContextMenuContent>
                </ContextMenu>

                {/* Lane */}
                <div
                  ref={(el) => {
                    if (el) laneRefs.current.set(track.id, el);
                    else laneRefs.current.delete(track.id);
                  }}
                  className={cn(
                    'relative h-full min-w-0 flex-1 border-b border-zinc-800/60',
                    index % 2 === 0 ? 'bg-zinc-950/60' : 'bg-zinc-900/30',
                    laneHoverTrackId === track.id && 'bg-brand-500/5 ring-1 ring-inset ring-brand-500/60'
                  )}
                  onPointerDown={(e) => {
                    if (e.button === 0 && e.target === e.currentTarget) useEditor.getState().selectClip(null);
                  }}
                  onDragOver={(e) => handleLaneDragOver(e, track.id)}
                  onDragLeave={() => handleLaneDragLeave(track.id)}
                  onDrop={(e) => handleLaneDrop(e, track)}
                >
                  {track.clips.map((clip) => (
                    <ClipView
                      key={clip.id}
                      clip={clip}
                      track={track}
                      asset={clip.assetId ? assetById.get(clip.assetId) : undefined}
                      pxPerSec={pxPerSec}
                      selected={selectedSet.has(clip.id)}
                      onDragStart={beginDrag}
                      onTrimStart={beginTrim}
                    />
                  ))}
                </div>
              </div>
            );
          })}

          {/* Snap guide */}
          {snapGuideSec !== null && (
            <div
              className="pointer-events-none absolute bottom-0 z-[15] w-px bg-brand-400/80"
              style={{ left: headerW + snapGuideSec * pxPerSec, top: RULER_H }}
            />
          )}

          {/* Playhead */}
          <PlayheadLine pxPerSec={pxPerSec} headerW={headerW} />
        </div>
      </div>
    </section>
  );
}
