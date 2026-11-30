'use client';

import * as React from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
  Activity,
  AlignCenter,
  AlignLeft,
  AlignRight,
  AudioLines,
  Bold,
  BringToFront,
  ChevronDown,
  ChevronUp,
  Diamond,
  Film,
  FlipHorizontal2,
  FlipVertical2,
  Italic,
  Layers,
  MousePointerClick,
  Move,
  RotateCcw,
  SendToBack,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Type,
  Waves,
  X,
  ArrowRightToLine,
  ArrowLeftToLine,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { Toggle } from '@/components/ui/toggle';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { pauseHistory, resumeHistory, trackOrderBounds, useEditor, useSelectedClip } from '@/lib/editor/store';
import ProjectSettings from './project-settings';
import AIBridgePanel from './ai-bridge';
import {
  Asset,
  AudioReactiveBinding,
  BiquadTypeName,
  ColorGrade,
  DEFAULT_TRANSITION_SEC,
  Easing,
  EQ_BAND_FREQS,
  KeyframedValue,
  PRESET_BANDS,
  TextConfig,
  TimelineClip,
  TRACK_ACCENTS,
  TRANSITION_IN_TYPES,
  TRANSITION_LABELS,
  TRANSITION_OUT_TYPES,
  TransitionType,
  VisualizerConfig,
  WaveStyle,
  DEFAULT_CUTOUT,
  DEFAULT_FX,
  DEFAULT_TEXT,
  DEFAULT_VISUALIZER,
  evalKeyframed,
} from '@/lib/editor/types';
import { formatTime } from '@/lib/editor/media';
import { AudioEngine } from '@/lib/editor/audio-engine';
import { getCutoutStatus, prepareCutout, subscribeCutout } from '@/lib/editor/cutout';
import { LOOKS, lookPatch } from '@/lib/editor/looks';

/* ------------------------------ Constants ------------------------------ */

type TransformPropKey = 'x' | 'y' | 'scale' | 'rotation' | 'opacity';
type KfProp = TransformPropKey | 'cutoffHz';

const TRANSFORM_ROWS: Array<{
  prop: TransformPropKey;
  label: string;
  min: number;
  max: number;
  step: number;
  unit: string;
}> = [
  { prop: 'x', label: 'Position X', min: -100, max: 100, step: 0.1, unit: '%' },
  { prop: 'y', label: 'Position Y', min: -100, max: 100, step: 0.1, unit: '%' },
  { prop: 'scale', label: 'Scale', min: 10, max: 400, step: 0.1, unit: '%' },
  { prop: 'rotation', label: 'Rotation', min: -360, max: 360, step: 0.1, unit: 'deg' },
  { prop: 'opacity', label: 'Opacity', min: 0, max: 100, step: 0.1, unit: '%' },
];

const EQ_PRESETS: Record<string, Record<number, number>> = {
  flat: {},
  bass: { 32: 6, 64: 5, 125: 3 },
  vocal: { 500: 2, 1000: 3, 2000: 3, 4000: 2 },
  phone: { 32: -6, 64: -4, 8000: -10, 16000: -12 },
};

const PALETTES: Array<{ name: string; colors: string[] }> = [
  { name: 'Sunset', colors: ['#f97316', '#e879f9', '#f472b6'] },
  { name: 'Violet', colors: ['#a78bfa', '#c084fc', '#e879f9'] },
  { name: 'Ember', colors: ['#fbbf24', '#fb923c', '#ef4444'] },
  { name: 'Mint', colors: ['#34d399', '#a3e635', '#facc15'] },
];

const FONT_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'geist-sans', label: 'Geist Sans' },
  { value: 'geist-mono', label: 'Geist Mono' },
  { value: 'serif', label: 'Serif' },
  { value: 'monospace', label: 'Monospace' },
  { value: 'sans-serif', label: 'Sans Serif' },
];

const selectTriggerCls = 'h-7 border-zinc-800 bg-zinc-950/60 text-xs [@media(pointer:coarse)]:h-9';
const selectContentCls = 'border-zinc-800 bg-zinc-900 text-zinc-100';

const SCROLLBAR_CSS =
  '.inspector-scroll{scrollbar-width:thin;scrollbar-color:#3f3f46 transparent}' +
  '.inspector-scroll::-webkit-scrollbar{width:8px;height:8px}' +
  '.inspector-scroll::-webkit-scrollbar-thumb{background:#3f3f46;border-radius:9999px}' +
  '.inspector-scroll::-webkit-scrollbar-track{background:transparent}';

/* ------------------------------ Tiny helpers ------------------------------ */

function trimNum(v: number): string {
  return String(Math.round(v * 100) / 100);
}

function freqLabel(freq: number): string {
  return freq >= 1000 ? `${freq / 1000}kHz` : `${freq}Hz`;
}

function Section({ title, icon, children }: { title: string; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="space-y-3 rounded-md border border-zinc-800/80 bg-zinc-900/40 p-3">
      <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-zinc-400">
        {icon}
        <span>{title}</span>
      </div>
      {children}
    </div>
  );
}

function SubTitle({ children }: { children: React.ReactNode }) {
  return <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">{children}</div>;
}

function Hint({ children }: { children: React.ReactNode }) {
  return <p className="text-[10px] leading-tight text-zinc-500">{children}</p>;
}

function Row({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('flex items-center gap-2', className)}>
      <span className="w-14 shrink-0 text-xs text-zinc-300 @min-[280px]:w-20">{label}</span>
      {children}
    </div>
  );
}

interface NumRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  unit?: string;
  compact?: boolean;
  /** Optional control rendered between the label and the slider (e.g. keyframe toggle) */
  leading?: React.ReactNode;
}

function NumRow({ label, value, min, max, step, onChange, unit, compact, leading }: NumRowProps) {
  const [draft, setDraft] = React.useState<string | null>(null);
  const clamp = React.useCallback((n: number) => Math.min(max, Math.max(min, n)), [min, max]);
  const shown = draft ?? trimNum(value);

  const commit = () => {
    if (draft === null) return;
    const n = parseFloat(draft);
    if (Number.isFinite(n)) onChange(clamp(n));
    setDraft(null);
  };

  return (
    <div className="flex items-center gap-2 @max-[220px]:gap-1.5">
      <span
        className={cn(
          'shrink-0 text-zinc-300',
          compact ? 'w-10 text-[10px]' : 'w-14 text-xs @min-[300px]:w-20'
        )}
      >
        {label}
      </span>
      {leading}
      <Slider
        className="min-w-0 flex-1 @max-[220px]:hidden [&_[data-slot=slider-thumb]]:[@media(pointer:coarse)]:size-5"
        value={[clamp(value)]}
        min={min}
        max={max}
        step={step}
        aria-label={label}
        onValueChange={(vals) => onChange(clamp(vals[0]))}
        onPointerDown={() => pauseHistory()}
        onPointerUp={() => resumeHistory()}
        onLostPointerCapture={() => resumeHistory()}
      />
      <Input
        type="number"
        value={shown}
        min={min}
        max={max}
        step={step}
        aria-label={`${label} value`}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
          }
        }}
        className={cn(
          'min-w-0 flex-1 border-zinc-800 bg-zinc-950/60 text-right tabular-nums text-zinc-100',
          compact
            ? 'h-6 w-10 shrink-0 px-1 text-[10px]'
            : 'h-7 px-1.5 text-xs @min-[220px]:w-12 @min-[220px]:flex-none @min-[300px]:w-14 [@media(pointer:coarse)]:h-9'
        )}
      />
      {unit && !compact ? (
        <span className="hidden w-5 shrink-0 text-[10px] text-zinc-500 @min-[320px]:block">{unit}</span>
      ) : null}
    </div>
  );
}

function KfButton({ active, onClick, label }: { active: boolean; onClick: () => void; label: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          onClick={onClick}
          className={cn(
            'flex h-5 w-5 shrink-0 items-center justify-center rounded-sm transition-colors [@media(pointer:coarse)]:h-9 [@media(pointer:coarse)]:w-9',
            active ? 'text-amber-300 hover:text-amber-200' : 'text-zinc-500 hover:bg-zinc-800 hover:text-zinc-300'
          )}
        >
          <Diamond size={12} className={active ? 'fill-current' : undefined} />
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" className="px-2 py-1 text-[10px]">
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

function ColorSwatch({ value, onChange, ariaLabel }: { value: string; onChange: (v: string) => void; ariaLabel: string }) {
  const safe = /^#[0-9a-fA-F]{6}$/.test(value) ? value : '#000000';
  return (
    <input
      type="color"
      aria-label={ariaLabel}
      value={safe}
      onChange={(e) => onChange(e.target.value)}
      className="h-7 w-9 shrink-0 cursor-pointer rounded border border-zinc-700 bg-transparent p-0.5 [@media(pointer:coarse)]:h-9"
    />
  );
}

/* ------------------------------ Clip inspector ------------------------------ */

function ClipInspector({ clip }: { clip: TimelineClip }) {
  const playhead = useEditor((s) => s.playhead);
  const fps = useEditor((s) => s.project.fps);
  const assets = useEditor((s) => s.assets);
  const {
    updateClip,
    updateTransformProp,
    updateTransformField,
    updateDSP,
    updateVisualizer,
    updateText,
    updateFX,
    setClipTransition,
    setKeyframe,
    removeKeyframe,
    updateKeyframe,
    setPlayhead,
    reorderTrack,
  } = useEditor(
    useShallow((s) => ({
      updateClip: s.updateClip,
      updateTransformProp: s.updateTransformProp,
      updateTransformField: s.updateTransformField,
      updateDSP: s.updateDSP,
      updateVisualizer: s.updateVisualizer,
      updateText: s.updateText,
      updateFX: s.updateFX,
      setClipTransition: s.setClipTransition,
      setKeyframe: s.setKeyframe,
      removeKeyframe: s.removeKeyframe,
      updateKeyframe: s.updateKeyframe,
      setPlayhead: s.setPlayhead,
      reorderTrack: s.reorderTrack,
    }))
  );

  const tLocal = Math.max(0, playhead - clip.startSec);
  const isVideo = clip.type === 'video';
  const isAudio = clip.type === 'audio';
  const isTextClip = clip.type === 'text';
  const isVisualizer = clip.type === 'visualizer';
  const dsp = clip.dsp;
  const showAudio = Boolean(dsp) && (isAudio || isVideo);
  const showTransform = isVideo || isTextClip || isVisualizer;
  const showAudioReactive = isVideo || isTextClip;

  const kfChips = (['x', 'y', 'scale', 'rotation', 'opacity'] as const)
    .flatMap((prop) => clip.transform[prop].keyframes.map((k) => ({ prop, timeSec: k.timeSec, easing: k.easing })))
    .sort((a, b) => a.timeSec - b.timeSec || a.prop.localeCompare(b.prop));

  const toggleKf = (prop: KfProp, kv: KeyframedValue, active: boolean) => {
    if (active) removeKeyframe(clip.id, prop, tLocal);
    else setKeyframe(clip.id, prop, tLocal, evalKeyframed(kv, tLocal), 'easeInOut');
  };

  // Visualizer (config may not exist yet on freshly created clips)
  const viz = clip.visualizer ?? DEFAULT_VISUALIZER;
  const updViz = (patch: Partial<VisualizerConfig>) => {
    if (clip.visualizer) updateVisualizer(clip.id, patch);
    else updateClip(clip.id, { visualizer: { ...DEFAULT_VISUALIZER, ...patch } });
  };
  const bandIdx = PRESET_BANDS.findIndex((b) => b.min === viz.minHz && b.max === viz.maxHz);

  // Text (config may not exist yet on freshly created clips)
  const text = clip.text ?? DEFAULT_TEXT;
  const updText = (patch: Partial<TextConfig>) => {
    if (clip.text) updateText(clip.id, patch);
    else updateClip(clip.id, { text: { ...DEFAULT_TEXT, ...patch } });
  };
  const fontAssets = assets.filter((a): a is Asset & { fontFamily: string } => a.kind === 'font' && Boolean(a.fontFamily));

  // FX (defaults applied lazily by updateFX)
  const fx = clip.fx ?? DEFAULT_FX;
  const updGrade = (k: keyof ColorGrade, v: number) => {
    updateFX(clip.id, { grade: { ...(clip.fx?.grade ?? DEFAULT_FX.grade), [k]: v } });
  };

  // Subject cutout (media clips only)
  const clipAsset = clip.assetId ? assets.find((a) => a.id === clip.assetId) : undefined;
  const canCutout = isVideo && Boolean(clipAsset && (clipAsset.kind === 'video' || clipAsset.kind === 'image'));
  const cutout = clip.cutout ?? DEFAULT_CUTOUT;
  const cutoutStatus = React.useSyncExternalStore(subscribeCutout, getCutoutStatus, () => 'idle' as const);
  const updCutout = (patch: Partial<typeof DEFAULT_CUTOUT>) => {
    updateClip(clip.id, { cutout: { ...cutout, ...patch } });
  };
  const toggleCutout = async (enabled: boolean) => {
    updCutout({ enabled });
    if (!enabled || !clipAsset) return;
    let el: HTMLImageElement | HTMLVideoElement | null = null;
    if (clipAsset.kind === 'video') el = AudioEngine.getVideoEl(clipAsset);
    else if (clipAsset.url) {
      el = new Image();
      el.src = clipAsset.url;
      await el.decode().catch(() => undefined);
    }
    await prepareCutout(clipAsset, el);
  };
  const applyLook = (id: string) => {
    const look = LOOKS.find((l) => l.id === id);
    if (look) updateFX(clip.id, lookPatch(look));
  };

  // Transitions (FR-2.6)
  const showTransitions = isVideo || isTextClip || isVisualizer;
  const transitionIn = clip.transitionIn ?? null;
  const transitionOut = clip.transitionOut ?? null;
  const setTransition = (edge: 'in' | 'out', type: TransitionType) => {
    if (type === 'none') {
      setClipTransition(clip.id, edge, null);
      return;
    }
    const current = edge === 'in' ? transitionIn : transitionOut;
    setClipTransition(clip.id, edge, {
      type,
      durationSec: current?.type && current.type !== 'none' ? current.durationSec : DEFAULT_TRANSITION_SEC,
    });
  };

  // Audio DSP helpers
  const setEqGain = (index: number, v: number) => {
    if (!dsp) return;
    const bands = EQ_BAND_FREQS.map((freq, j) => ({
      freq,
      q: dsp.eqBands[j]?.q ?? 1,
      gainDb: j === index ? v : (dsp.eqBands[j]?.gainDb ?? 0),
    }));
    updateDSP(clip.id, { eqBands: bands });
  };
  const applyEqPreset = (key: string) => {
    if (!dsp) return;
    const map = EQ_PRESETS[key] ?? {};
    updateDSP(clip.id, {
      eqBands: dsp.eqBands.map((b) => ({ ...b, gainDb: map[b.freq] ?? 0 })),
    });
  };
  const setFilterType = (v: string) => {
    if (v === 'off') {
      updateDSP(clip.id, { filter: undefined });
      return;
    }
    const type = v as BiquadTypeName;
    if (!dsp?.filter) {
      updateDSP(clip.id, {
        filter: {
          type,
          cutoffHz: { defaultValue: type === 'lowpass' ? 20000 : 20, keyframes: [] },
          q: 1,
        },
      });
    } else {
      updateDSP(clip.id, { filter: { ...dsp.filter, type } });
    }
  };
  const cutoffKv = dsp?.filter?.cutoffHz;
  const cutoffActive = cutoffKv ? cutoffKv.keyframes.some((k) => Math.abs(k.timeSec - tLocal) < 1e-3) : false;

  // Audio-reactive helpers
  const ar = clip.audioReactive;
  const updAR = (patch: Partial<AudioReactiveBinding>) => {
    if (!ar) return;
    updateClip(clip.id, { audioReactive: { ...ar, ...patch } });
  };

  // Layer stacking position of the clip's track (audio tracks never reorder)
  const layerPos = useEditor(
    useShallow((s) => {
      const b = trackOrderBounds(s.project.tracks, clip.trackId);
      return {
        atFront: b.current === -1 || b.current <= b.min,
        atBack: b.current === -1 || b.current >= b.max,
      };
    })
  );

  return (
    <div className="space-y-2">
      {/* 1. Clip */}
      <Section title="Clip" icon={<Film size={12} aria-hidden="true" />}>
        <Row label="Name">
          <Input
            value={clip.name}
            onChange={(e) => updateClip(clip.id, { name: e.target.value })}
            aria-label="Clip name"
            className="h-7 min-w-0 flex-1 border-zinc-800 bg-zinc-950/60 text-xs [@media(pointer:coarse)]:h-9"
          />
          <Badge
            variant="outline"
            style={{ color: TRACK_ACCENTS[clip.type], borderColor: `${TRACK_ACCENTS[clip.type]}66` }}
            className="hidden shrink-0 text-[10px] uppercase @min-[260px]:inline-flex"
          >
            {clip.type}
          </Badge>
        </Row>
        <NumRow
          label="Start"
          value={clip.startSec}
          min={0}
          max={999}
          step={0.1}
          unit="s"
          onChange={(v) => updateClip(clip.id, { startSec: v })}
        />
        <NumRow
          label="Duration"
          value={clip.durationSec}
          min={0.1}
          max={999}
          step={0.1}
          unit="s"
          onChange={(v) => updateClip(clip.id, { durationSec: Math.max(0.1, v) })}
        />
        <Row label="End">
          <div className="flex h-7 min-w-0 flex-1 items-center rounded-md border border-zinc-800/60 bg-zinc-950/40 px-2 text-xs tabular-nums text-zinc-500">
            {formatTime(clip.startSec + clip.durationSec, fps)}
          </div>
        </Row>
        {(isVideo || isAudio) && clip.assetId ? (
          <NumRow
            label="Speed"
            value={clip.speed}
            min={0.1}
            max={10}
            step={0.1}
            unit="x"
            onChange={(v) => updateClip(clip.id, { speed: v })}
          />
        ) : null}
      </Section>

      {/* 1b. Layer order (stacking) — hidden for audio clips */}
      {!isAudio ? (
        <Section title="Layer Order" icon={<Layers size={12} aria-hidden="true" />}>
          <Row label="Arrange" className="flex-wrap @max-[240px]:gap-y-1">
            <div className="flex min-w-0 flex-1 items-center gap-1">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="outline"
                    size="icon"
                    disabled={layerPos.atFront}
                    aria-label="Bring to Front"
                    title="Bring to Front"
                    className="size-7 shrink-0 border-zinc-800 bg-zinc-950/60 text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-40 [@media(pointer:coarse)]:size-9"
                    onClick={() => reorderTrack(clip.trackId, 'front')}
                  >
                    <BringToFront className="size-3.5" aria-hidden="true" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent className="border-zinc-800 bg-zinc-900 text-xs">Bring to Front</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="outline"
                    size="icon"
                    disabled={layerPos.atFront}
                    aria-label="Bring Forward"
                    title="Bring Forward"
                    className="size-7 shrink-0 border-zinc-800 bg-zinc-950/60 text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-40 [@media(pointer:coarse)]:size-9"
                    onClick={() => reorderTrack(clip.trackId, 'forward')}
                  >
                    <ChevronUp className="size-3.5" aria-hidden="true" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent className="border-zinc-800 bg-zinc-900 text-xs">Bring Forward</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="outline"
                    size="icon"
                    disabled={layerPos.atBack}
                    aria-label="Send Backward"
                    title="Send Backward"
                    className="size-7 shrink-0 border-zinc-800 bg-zinc-950/60 text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-40 [@media(pointer:coarse)]:size-9"
                    onClick={() => reorderTrack(clip.trackId, 'backward')}
                  >
                    <ChevronDown className="size-3.5" aria-hidden="true" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent className="border-zinc-800 bg-zinc-900 text-xs">Send Backward</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="outline"
                    size="icon"
                    disabled={layerPos.atBack}
                    aria-label="Send to Back"
                    title="Send to Back"
                    className="size-7 shrink-0 border-zinc-800 bg-zinc-950/60 text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-40 [@media(pointer:coarse)]:size-9"
                    onClick={() => reorderTrack(clip.trackId, 'back')}
                  >
                    <SendToBack className="size-3.5" aria-hidden="true" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent className="border-zinc-800 bg-zinc-900 text-xs">Send to Back</TooltipContent>
              </Tooltip>
            </div>
          </Row>
          <Hint>Top layers render in front of layers below them.</Hint>
        </Section>
      ) : null}

      {/* 2. Transform */}
      {showTransform ? (
        <Section title="Transform" icon={<Move size={12} aria-hidden="true" />}>
          {TRANSFORM_ROWS.map((row) => {
            const kv = clip.transform[row.prop];
            const active = kv.keyframes.some((k) => Math.abs(k.timeSec - tLocal) < 1e-3);
            return (
              <NumRow
                key={row.prop}
                label={row.label}
                value={evalKeyframed(kv, tLocal)}
                min={row.min}
                max={row.max}
                step={row.step}
                unit={row.unit}
                onChange={(v) => updateTransformProp(clip.id, row.prop, v)}
                leading={
                  <KfButton
                    active={active}
                    label={active ? 'Remove keyframe' : 'Add keyframe'}
                    onClick={() => toggleKf(row.prop, kv, active)}
                  />
                }
              />
            );
          })}
          <Row label="Flip" className="flex-wrap @max-[220px]:gap-y-1">
            <Toggle
              size="sm"
              aria-label="Flip horizontal"
              pressed={clip.transform.flipH}
              onPressedChange={(v) => updateTransformField(clip.id, 'flipH', v)}
            >
              <FlipHorizontal2 className="size-3" />
            </Toggle>
            <Toggle
              size="sm"
              aria-label="Flip vertical"
              pressed={clip.transform.flipV}
              onPressedChange={(v) => updateTransformField(clip.id, 'flipV', v)}
            >
              <FlipVertical2 className="size-3" />
            </Toggle>
            <span className="ml-3 w-8 shrink-0 text-xs text-zinc-300 @max-[220px]:hidden">Crop</span>
            <Select value={clip.transform.crop} onValueChange={(v) => updateTransformField(clip.id, 'crop', v)}>
              <SelectTrigger
                aria-label="Crop shape"
                className={cn('min-w-0 flex-1 @max-[220px]:ml-auto', selectTriggerCls)}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent className={selectContentCls}>
                <SelectItem value="none">None</SelectItem>
                <SelectItem value="rect">Rectangle</SelectItem>
                <SelectItem value="circle">Circle</SelectItem>
              </SelectContent>
            </Select>
          </Row>
          {kfChips.length > 0 ? (
            <div className="space-y-1.5 border-t border-zinc-800/70 pt-2">
              <SubTitle>Keyframes ({kfChips.length})</SubTitle>
              <div className="flex flex-wrap gap-1">
                {kfChips.map((k) => (
                  <div key={`${k.prop}-${k.timeSec}`} className="flex items-center gap-0.5 rounded bg-zinc-800/80 py-0.5 pl-1 pr-0.5">
                    <button
                      type="button"
                      className="text-[10px] text-zinc-300 transition-colors hover:text-brand-300"
                      onClick={() => setPlayhead(clip.startSec + k.timeSec)}
                    >
                      {k.prop}@{k.timeSec.toFixed(2)}s
                    </button>
                    <Select
                      value={k.easing}
                      onValueChange={(v) => updateKeyframe(clip.id, k.prop, k.timeSec, { easing: v as Easing })}
                    >
                      <SelectTrigger
                        aria-label={`Easing for ${k.prop} keyframe`}
                        className="h-5 w-[70px] gap-0.5 border-none bg-zinc-950/70 px-1 text-[10px] text-zinc-400 [&>svg]:size-2.5 [&>svg]:text-zinc-500 [@media(pointer:coarse)]:h-9 [@media(pointer:coarse)]:w-[84px]"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className={selectContentCls}>
                        <SelectItem value="linear" className="text-[10px]">Linear</SelectItem>
                        <SelectItem value="easeIn" className="text-[10px]">Ease In</SelectItem>
                        <SelectItem value="easeOut" className="text-[10px]">Ease Out</SelectItem>
                        <SelectItem value="easeInOut" className="text-[10px]">Ease In Out</SelectItem>
                      </SelectContent>
                    </Select>
                    <button
                      type="button"
                      aria-label="Remove keyframe"
                      className="flex h-4 w-4 items-center justify-center rounded-sm text-zinc-500 transition-colors hover:text-red-400 [@media(pointer:coarse)]:h-9 [@media(pointer:coarse)]:w-9"
                      onClick={() => removeKeyframe(clip.id, k.prop, k.timeSec)}
                    >
                      <X size={10} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </Section>
      ) : null}

      {/* 3. Audio */}
      {showAudio && dsp ? (
        <Section title="Audio" icon={<AudioLines size={12} aria-hidden="true" />}>
          <NumRow
            label="Volume"
            value={dsp.gainDb}
            min={-60}
            max={12}
            step={0.5}
            unit="dB"
            onChange={(v) => updateDSP(clip.id, { gainDb: v })}
          />
          <NumRow
            label="Fade In"
            value={dsp.fadeInSec}
            min={0}
            max={10}
            step={0.1}
            unit="s"
            onChange={(v) => updateDSP(clip.id, { fadeInSec: v })}
          />
          <NumRow
            label="Fade Out"
            value={dsp.fadeOutSec}
            min={0}
            max={10}
            step={0.1}
            unit="s"
            onChange={(v) => updateDSP(clip.id, { fadeOutSec: v })}
          />
          <div className="space-y-1">
            <NumRow
              label="Pitch"
              value={dsp.pitchSemitones}
              min={-12}
              max={12}
              step={0.5}
              unit="st"
              onChange={(v) => updateDSP(clip.id, { pitchSemitones: v })}
            />
            <Hint>Granular pitch shift (independent of speed)</Hint>
          </div>

          <div className="space-y-2 rounded border border-zinc-800/70 bg-zinc-950/40 p-2">
            <SubTitle>10-Band EQ</SubTitle>
            <div className="grid grid-cols-1 gap-x-3 gap-y-1 @min-[320px]:grid-cols-2">
              {EQ_BAND_FREQS.map((freq, i) => (
                <NumRow
                  key={freq}
                  compact
                  label={freqLabel(freq)}
                  value={dsp.eqBands[i]?.gainDb ?? 0}
                  min={-18}
                  max={18}
                  step={0.5}
                  onChange={(v) => setEqGain(i, v)}
                />
              ))}
            </div>
            <div className="flex items-center gap-2">
              <span className="w-10 shrink-0 text-[10px] text-zinc-400">Preset</span>
              <Select onValueChange={(v) => applyEqPreset(v)}>
                <SelectTrigger aria-label="EQ preset" className="h-6 min-w-0 flex-1 border-zinc-800 bg-zinc-950/60 text-[10px] [@media(pointer:coarse)]:h-9">
                  <SelectValue placeholder="Choose EQ preset" />
                </SelectTrigger>
                <SelectContent className={selectContentCls}>
                  <SelectItem value="flat">Flat</SelectItem>
                  <SelectItem value="bass">Bass Boost</SelectItem>
                  <SelectItem value="vocal">Vocal Clarity</SelectItem>
                  <SelectItem value="phone">Telephone</SelectItem>
                </SelectContent>
              </Select>
              <Button
                variant="ghost"
                size="sm"
                className="h-6 shrink-0 px-1.5 text-[10px] text-zinc-400 hover:text-zinc-200 [@media(pointer:coarse)]:h-9 [@media(pointer:coarse)]:px-2"
                onClick={() => applyEqPreset('flat')}
              >
                <RotateCcw className="size-3" aria-hidden="true" /> Reset
              </Button>
            </div>
          </div>

          <div className="space-y-2 rounded border border-zinc-800/70 bg-zinc-950/40 p-2">
            <SubTitle>Sweep Filter</SubTitle>
            <Select value={dsp.filter?.type ?? 'off'} onValueChange={setFilterType}>
              <SelectTrigger aria-label="Filter type" className={cn('w-full', selectTriggerCls)}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent className={selectContentCls}>
                <SelectItem value="off">Off</SelectItem>
                <SelectItem value="lowpass">Low-pass</SelectItem>
                <SelectItem value="highpass">High-pass</SelectItem>
                <SelectItem value="bandpass">Band-pass</SelectItem>
                <SelectItem value="notch">Notch</SelectItem>
              </SelectContent>
            </Select>
            {dsp.filter ? (
              <>
                <NumRow
                  label="Cutoff"
                  value={evalKeyframed(dsp.filter.cutoffHz, tLocal)}
                  min={20}
                  max={20000}
                  step={10}
                  unit="Hz"
                  onChange={(v) => {
                    if (!dsp.filter) return;
                    updateDSP(clip.id, { filter: { ...dsp.filter, cutoffHz: { ...dsp.filter.cutoffHz, defaultValue: v } } });
                  }}
                  leading={
                    <KfButton
                      active={cutoffActive}
                      label={cutoffActive ? 'Remove cutoff keyframe' : 'Add cutoff keyframe'}
                      onClick={() => {
                        if (cutoffKv) toggleKf('cutoffHz', cutoffKv, cutoffActive);
                      }}
                    />
                  }
                />
                <NumRow
                  label="Resonance"
                  value={dsp.filter.q}
                  min={0.1}
                  max={18}
                  step={0.1}
                  onChange={(v) => {
                    if (!dsp.filter) return;
                    updateDSP(clip.id, { filter: { ...dsp.filter, q: v } });
                  }}
                />
              </>
            ) : null}
          </div>
        </Section>
      ) : null}

      {/* 4. Visualizer */}
      {isVisualizer ? (
        <Section title="Visualizer" icon={<Waves size={12} aria-hidden="true" />}>
          <Row label="Preset">
            <Select value={viz.preset} onValueChange={(v) => updViz({ preset: v as VisualizerConfig['preset'] })}>
              <SelectTrigger aria-label="Visualizer preset" className={cn('min-w-0 flex-1', selectTriggerCls)}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent className={selectContentCls}>
                <SelectItem value="bars">Spectrum Bars</SelectItem>
                <SelectItem value="radial">Radial Ring</SelectItem>
                <SelectItem value="waveform">Waveform</SelectItem>
                <SelectItem value="particles">Particle Field</SelectItem>
                <SelectItem value="mesh3d">3D Mesh</SelectItem>
                <SelectItem value="lyricRing">Lyric Ring (Remix VFX)</SelectItem>
                <SelectItem value="sparkles">Sparkles (Star Flares)</SelectItem>
                <SelectItem value="eqTower">EQ Tower (LED Columns)</SelectItem>
                <SelectItem value="hud">HUD (Mini EQ + Bar)</SelectItem>
                <SelectItem value="ticker">Ticker (Scrolling Band)</SelectItem>
                <SelectItem value="frame">Frame (Letterbox / Heart / Neon)</SelectItem>
              </SelectContent>
            </Select>
          </Row>
          <Row label="Band">
            <Select
              value={bandIdx >= 0 ? String(bandIdx) : 'custom'}
              onValueChange={(v) => {
                const b = PRESET_BANDS[Number(v)];
                if (b) updViz({ minHz: b.min, maxHz: b.max });
              }}
            >
              <SelectTrigger aria-label="Frequency band preset" className={cn('min-w-0 flex-1', selectTriggerCls)}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent className={selectContentCls}>
                {PRESET_BANDS.map((b, i) => (
                  <SelectItem key={b.label} value={String(i)}>
                    {b.label}
                  </SelectItem>
                ))}
                <SelectItem value="custom">Custom</SelectItem>
              </SelectContent>
            </Select>
          </Row>
          <NumRow
            label="Min Hz"
            value={viz.minHz}
            min={20}
            max={20000}
            step={10}
            unit="Hz"
            onChange={(v) => updViz({ minHz: Math.min(v, viz.maxHz - 10) })}
          />
          <NumRow
            label="Max Hz"
            value={viz.maxHz}
            min={20}
            max={20000}
            step={10}
            unit="Hz"
            onChange={(v) => updViz({ maxHz: Math.max(v, viz.minHz + 10) })}
          />
          <Hint>Reacts only to this band - master audio unchanged</Hint>
          <Row label="FFT Size">
            <Select
              value={String(viz.fftSize)}
              onValueChange={(v) => updViz({ fftSize: Number(v) as 512 | 1024 | 2048 | 4096 })}
            >
              <SelectTrigger aria-label="FFT size" className={cn('min-w-0 flex-1', selectTriggerCls)}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent className={selectContentCls}>
                <SelectItem value="512">512</SelectItem>
                <SelectItem value="1024">1024</SelectItem>
                <SelectItem value="2048">2048</SelectItem>
                <SelectItem value="4096">4096</SelectItem>
              </SelectContent>
            </Select>
          </Row>
          <NumRow
            label="Smoothing"
            value={viz.smoothing}
            min={0}
            max={0.99}
            step={0.01}
            onChange={(v) => updViz({ smoothing: v })}
          />
          <NumRow
            label="Sensitivity"
            value={viz.sensitivity}
            min={0.1}
            max={3}
            step={0.05}
            onChange={(v) => updViz({ sensitivity: v })}
          />
          {viz.preset === 'bars' ? (
            <>
              <NumRow
                label="Bar Count"
                value={viz.barCount}
                min={8}
                max={256}
                step={1}
                onChange={(v) => updViz({ barCount: Math.round(v) })}
              />
              <NumRow
                label="Spacing"
                value={viz.barSpacing}
                min={0}
                max={12}
                step={1}
                onChange={(v) => updViz({ barSpacing: Math.round(v) })}
              />
              <NumRow
                label="Radius"
                value={viz.cornerRadius}
                min={0}
                max={16}
                step={1}
                onChange={(v) => updViz({ cornerRadius: Math.round(v) })}
              />
              <Row label="Mirrored">
                <Switch checked={viz.mirrored} onCheckedChange={(v) => updViz({ mirrored: v })} aria-label="Mirrored bars" />
              </Row>
            </>
          ) : null}
          {viz.preset === 'waveform' ? (
            <>
              <Row label="Wave Style">
                <Select
                  value={viz.waveStyle ?? 'line'}
                  onValueChange={(v) => updViz({ waveStyle: v as WaveStyle })}
                >
                  <SelectTrigger className="h-8 min-w-0 flex-1 border-zinc-800 bg-zinc-900 text-xs [@media(pointer:coarse)]:h-9" aria-label="Wave style">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="border-zinc-800 bg-zinc-900 text-xs">
                    <SelectItem value="line">Oscilloscope Line</SelectItem>
                    <SelectItem value="filled">Filled Area</SelectItem>
                    <SelectItem value="mirror">Mirrored Wave</SelectItem>
                  </SelectContent>
                </Select>
              </Row>
              <NumRow
                label="Line Width"
                value={viz.lineWidth}
                min={1}
                max={8}
                step={0.5}
                onChange={(v) => updViz({ lineWidth: v })}
              />
            </>
          ) : null}
          {viz.preset === 'particles' || viz.preset === 'sparkles' ? (
            <NumRow
              label={viz.preset === 'sparkles' ? 'Sparkles' : 'Particles'}
              value={viz.particleCount}
              min={20}
              max={600}
              step={10}
              onChange={(v) => updViz({ particleCount: Math.round(v) })}
            />
          ) : null}
          {viz.preset === 'radial' ? (
            <NumRow
              label="Rotation"
              value={viz.rotationSpeed}
              min={-2}
              max={2}
              step={0.05}
              onChange={(v) => updViz({ rotationSpeed: v })}
            />
          ) : null}
          {viz.preset === 'frame' ? (
            <Row label="Style">
              <Select value={viz.frameStyle ?? 'letterbox'} onValueChange={(v) => updViz({ frameStyle: v as VisualizerConfig['frameStyle'] })}>
                <SelectTrigger aria-label="Frame style" className={cn('min-w-0 flex-1', selectTriggerCls)}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className={selectContentCls}>
                  <SelectItem value="letterbox">Letterbox bars</SelectItem>
                  <SelectItem value="brackets">Corner brackets</SelectItem>
                  <SelectItem value="square">Neon square</SelectItem>
                  <SelectItem value="heart">Pulsing heart</SelectItem>
                  <SelectItem value="beatBars">Glitch beat bars</SelectItem>
                </SelectContent>
              </Select>
            </Row>
          ) : null}
          {viz.preset === 'sparkles' ? (
            <Row label="Shape">
              <Select value={viz.sparkShape ?? 'star'} onValueChange={(v) => updViz({ sparkShape: v as VisualizerConfig['sparkShape'] })}>
                <SelectTrigger aria-label="Sparkle shape" className={cn('min-w-0 flex-1', selectTriggerCls)}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className={selectContentCls}>
                  <SelectItem value="star">Star flare</SelectItem>
                  <SelectItem value="heart">Heart</SelectItem>
                </SelectContent>
              </Select>
            </Row>
          ) : null}
          {viz.preset === 'ticker' ? (
            <>
              <Row label="Text">
                <Input
                  value={viz.ringText}
                  onChange={(e) => updViz({ ringText: e.target.value })}
                  aria-label="Ticker text"
                  className="h-8 min-w-0 flex-1 border-zinc-800 bg-zinc-900 text-xs [@media(pointer:coarse)]:h-9"
                />
              </Row>
              <NumRow label="Speed" value={viz.rotationSpeed} min={0.05} max={2} step={0.05} onChange={(v) => updViz({ rotationSpeed: v })} />
              <Hint>First colour = band, second colour = text.</Hint>
            </>
          ) : null}
          {viz.preset === 'lyricRing' ? (
            <>
              <Row label="Ring Text">
                <Input
                  value={viz.ringText}
                  onChange={(e) => updViz({ ringText: e.target.value })}
                  placeholder="Lyrics to scroll around the ring"
                  className="h-8 min-w-0 flex-1 border-zinc-800 bg-zinc-900 text-xs [@media(pointer:coarse)]:h-9"
                  aria-label="Ring text"
                />
              </Row>
              <NumRow
                label="Radius"
                value={viz.ringRadiusPct}
                min={0.1}
                max={0.45}
                step={0.01}
                onChange={(v) => updViz({ ringRadiusPct: v })}
              />
              <NumRow
                label="Spin (sec/rev)"
                value={viz.ringSpinSec}
                min={-60}
                max={60}
                step={0.5}
                onChange={(v) => updViz({ ringSpinSec: v === 0 ? 0.5 : v })}
              />
              <NumRow
                label="Beat Flash"
                value={viz.beatFlash}
                min={0}
                max={1}
                step={0.05}
                onChange={(v) => updViz({ beatFlash: v })}
              />
              <NumRow
                label="Spikes"
                value={viz.ringSpikes}
                min={0}
                max={1}
                step={0.05}
                onChange={(v) => updViz({ ringSpikes: v })}
              />
              <NumRow
                label="Embers"
                value={viz.ringEmbers}
                min={0}
                max={1}
                step={0.05}
                onChange={(v) => updViz({ ringEmbers: v })}
              />
            </>
          ) : null}

          <SubTitle>Style</SubTitle>
          <NumRow label="Glow" value={viz.glow} min={0} max={1} step={0.05} onChange={(v) => updViz({ glow: v })} />
          <NumRow
            label="Fill"
            value={viz.fillOpacity}
            min={0.1}
            max={1}
            step={0.05}
            onChange={(v) => updViz({ fillOpacity: v })}
          />
          <Row label="Blend">
            <Select value={viz.blendMode} onValueChange={(v) => updViz({ blendMode: v as VisualizerConfig['blendMode'] })}>
              <SelectTrigger aria-label="Blend mode" className={cn('min-w-0 flex-1', selectTriggerCls)}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent className={selectContentCls}>
                <SelectItem value="source-over">Normal</SelectItem>
                <SelectItem value="screen">Screen</SelectItem>
                <SelectItem value="lighter">Add</SelectItem>
                <SelectItem value="overlay">Overlay</SelectItem>
              </SelectContent>
            </Select>
          </Row>
          <Row label="Colors">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
              {[0, 1, 2].map((i) => (
                <ColorSwatch
                  key={i}
                  ariaLabel={`Visualizer color ${i + 1}`}
                  value={viz.colors[i] ?? '#ffffff'}
                  onChange={(c) => {
                    const colors = [...viz.colors];
                    colors[i] = c;
                    updViz({ colors });
                  }}
                />
              ))}
            </div>
          </Row>
          <div className="flex flex-wrap gap-1.5">
            {PALETTES.map((p) => (
              <button
                key={p.name}
                type="button"
                title={p.name}
                aria-label={`Apply ${p.name} palette`}
                onClick={() => updViz({ colors: [...p.colors] })}
                className="flex items-center gap-1 rounded border border-zinc-700/80 px-1.5 py-1 transition-colors hover:border-brand-500/60 hover:bg-zinc-800/60"
              >
                {p.colors.map((c) => (
                  <span key={c} className="size-2.5 rounded-full" style={{ backgroundColor: c }} />
                ))}
              </button>
            ))}
          </div>
        </Section>
      ) : null}

      {/* 5. Text */}
      {isTextClip ? (
        <Section title="Text" icon={<Type size={12} aria-hidden="true" />}>
          <Textarea
            rows={3}
            value={text.content}
            onChange={(e) => updText({ content: e.target.value })}
            aria-label="Text content"
            className="resize-none border-zinc-800 bg-zinc-950/60 text-xs"
          />
          <Row label="Font">
            <Select value={text.fontFamily} onValueChange={(v) => updText({ fontFamily: v })}>
              <SelectTrigger aria-label="Font family" className={cn('min-w-0 flex-1', selectTriggerCls)}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent className={selectContentCls}>
                {FONT_OPTIONS.map((f) => (
                  <SelectItem key={f.value} value={f.value}>
                    {f.label}
                  </SelectItem>
                ))}
                {fontAssets.map((a) => (
                  <SelectItem key={a.id} value={a.fontFamily}>
                    {a.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Row>
          <NumRow
            label="Size"
            value={text.fontSize}
            min={12}
            max={240}
            step={1}
            unit="px"
            onChange={(v) => updText({ fontSize: Math.round(v) })}
          />
          <Row label="Style">
            <Toggle size="sm" aria-label="Bold" pressed={text.bold} onPressedChange={(v) => updText({ bold: v })}>
              <Bold className="size-3" />
            </Toggle>
            <Toggle size="sm" aria-label="Italic" pressed={text.italic} onPressedChange={(v) => updText({ italic: v })}>
              <Italic className="size-3" />
            </Toggle>
            <span className="mx-1 h-4 w-px bg-zinc-700" aria-hidden="true" />
            <Toggle
              size="sm"
              aria-label="Align left"
              pressed={text.align === 'left'}
              onPressedChange={() => updText({ align: 'left' })}
            >
              <AlignLeft className="size-3" />
            </Toggle>
            <Toggle
              size="sm"
              aria-label="Align center"
              pressed={text.align === 'center'}
              onPressedChange={() => updText({ align: 'center' })}
            >
              <AlignCenter className="size-3" />
            </Toggle>
            <Toggle
              size="sm"
              aria-label="Align right"
              pressed={text.align === 'right'}
              onPressedChange={() => updText({ align: 'right' })}
            >
              <AlignRight className="size-3" />
            </Toggle>
          </Row>
          <Row label="Color">
            <ColorSwatch ariaLabel="Text color" value={text.color} onChange={(c) => updText({ color: c })} />
            <span className="text-[10px] uppercase text-zinc-500">{text.color}</span>
          </Row>
          <Row label="Gradient">
            <Switch checked={text.gradient} onCheckedChange={(v) => updText({ gradient: v })} aria-label="Gradient fill" />
            {text.gradient ? (
              <ColorSwatch ariaLabel="Gradient second color" value={text.gradientColor} onChange={(c) => updText({ gradientColor: c })} />
            ) : null}
          </Row>
          <NumRow label="Glint" value={text.glint ?? 0} min={0} max={1} step={0.05} onChange={(v) => updText({ glint: v })} />
          <Row label="Stroke">
            <ColorSwatch ariaLabel="Stroke color" value={text.strokeColor} onChange={(c) => updText({ strokeColor: c })} />
            <span className="text-[10px] uppercase text-zinc-500">{text.strokeColor}</span>
          </Row>
          <NumRow
            label="Stroke W"
            value={text.strokeWidth}
            min={0}
            max={12}
            step={0.5}
            unit="px"
            onChange={(v) => updText({ strokeWidth: v })}
          />
          <NumRow
            label="Shadow"
            value={text.shadowBlur}
            min={0}
            max={24}
            step={0.5}
            onChange={(v) => updText({ shadowBlur: v })}
          />
          <Row label="Background">
            <ColorSwatch ariaLabel="Background color" value={text.bgColor} onChange={(c) => updText({ bgColor: c })} />
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-[10px] text-zinc-400 hover:text-zinc-200 [@media(pointer:coarse)]:h-9"
              onClick={() => updText({ bgColor: 'transparent' })}
            >
              <RotateCcw className="size-3" aria-hidden="true" /> Transparent
            </Button>
          </Row>
          <NumRow
            label="Bg Pad"
            value={text.bgPadding}
            min={0}
            max={40}
            step={1}
            unit="px"
            onChange={(v) => updText({ bgPadding: Math.round(v) })}
          />
        </Section>
      ) : null}

      {/* 5b. Subject cutout */}
      {canCutout ? (
        <Section title="Cutout" icon={<Sparkles size={12} aria-hidden="true" />}>
          <Row label="Remove BG">
            <Switch checked={cutout.enabled} onCheckedChange={(v) => void toggleCutout(v)} aria-label="Remove background" />
            <span className="text-[10px] text-zinc-500">
              {cutout.enabled
                ? cutoutStatus === 'loading'
                  ? 'Loading model…'
                  : cutoutStatus === 'error'
                    ? 'Model failed to load'
                    : 'Subject isolated'
                : 'Off'}
            </span>
          </Row>
          {cutout.enabled ? (
            <>
              <Row label="Invert">
                <Switch checked={cutout.invert} onCheckedChange={(v) => updCutout({ invert: v })} aria-label="Invert cutout" />
              </Row>
              <NumRow label="Feather" value={cutout.feather} min={0} max={8} step={0.5} unit="px" onChange={(v) => updCutout({ feather: v })} />
            </>
          ) : null}
          <Hint>
            Runs on-device. To put a ring or text behind the subject: duplicate the clip on a lower track (no cutout),
            keep the cutout copy on top, and place the visualizer/text track between them.
          </Hint>
        </Section>
      ) : null}

      {/* 6. Effects */}
      {isVideo || isTextClip || isVisualizer ? (
        <Section title="Effects" icon={<Sparkles size={12} aria-hidden="true" />}>
          <NumRow label="Glow" value={fx.glow} min={0} max={1} step={0.05} onChange={(v) => updateFX(clip.id, { glow: v })} />
          <NumRow
            label="Blur"
            value={fx.blur}
            min={0}
            max={20}
            step={0.5}
            unit="px"
            onChange={(v) => updateFX(clip.id, { blur: v })}
          />
          <NumRow
            label="Vignette"
            value={fx.vignette}
            min={0}
            max={1}
            step={0.05}
            onChange={(v) => updateFX(clip.id, { vignette: v })}
          />
          <NumRow label="Grain" value={fx.grain} min={0} max={1} step={0.05} onChange={(v) => updateFX(clip.id, { grain: v })} />
          <NumRow label="VHS" value={fx.vhs} min={0} max={1} step={0.05} onChange={(v) => updateFX(clip.id, { vhs: v })} />
          {isVideo ? (
            <NumRow
              label="Chroma"
              value={fx.chroma}
              min={0}
              max={1}
              step={0.05}
              onChange={(v) => updateFX(clip.id, { chroma: v })}
            />
          ) : null}
          {isVideo ? <NumRow label="Shake" value={fx.shake} min={0} max={1} step={0.05} onChange={(v) => updateFX(clip.id, { shake: v })} /> : null}
          {isVideo ? (
            <div className="space-y-1">
              <NumRow
                label="Shk Gate"
                value={fx.shakeAudioGate}
                min={0}
                max={1}
                step={0.05}
                onChange={(v) => updateFX(clip.id, { shakeAudioGate: v })}
              />
              <Hint>Trigger shake when audio energy exceeds</Hint>
            </div>
          ) : null}
          <div className="space-y-2 rounded border border-zinc-800/70 bg-zinc-950/40 p-2">
            <SubTitle>Beat FX (kick-driven)</SubTitle>
            <NumRow label="Punch" value={fx.punch ?? 0} min={0} max={1} step={0.05} onChange={(v) => updateFX(clip.id, { punch: v })} />
            {isVideo ? (
              <>
                <NumRow label="Flash" value={fx.flash ?? 0} min={0} max={1} step={0.05} onChange={(v) => updateFX(clip.id, { flash: v })} />
                <NumRow label="RGB Split" value={fx.rgbSplit ?? 0} min={0} max={1} step={0.05} onChange={(v) => updateFX(clip.id, { rgbSplit: v })} />
                <NumRow label="Fire Aura" value={fx.fireAura ?? 0} min={0} max={1} step={0.05} onChange={(v) => updateFX(clip.id, { fireAura: v })} />
                <Hint>Fire Aura follows the subject's alpha: use with Cutout or a transparent PNG.</Hint>
              </>
            ) : null}
          </div>
          <div className="space-y-2 rounded border border-zinc-800/70 bg-zinc-950/40 p-2">
            <SubTitle>Color Grading</SubTitle>
            <Row label="Look">
              <Select value="" onValueChange={applyLook}>
                <SelectTrigger aria-label="Color look preset" className={cn('min-w-0 flex-1', selectTriggerCls)}>
                  <SelectValue placeholder="Apply a look…" />
                </SelectTrigger>
                <SelectContent className={selectContentCls}>
                  {LOOKS.map((l) => (
                    <SelectItem key={l.id} value={l.id}>
                      {l.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Row>
            <NumRow
              label="Bright"
              value={fx.grade.brightness}
              min={0}
              max={200}
              step={1}
              unit="%"
              onChange={(v) => updGrade('brightness', v)}
            />
            <NumRow
              label="Contrast"
              value={fx.grade.contrast}
              min={0}
              max={200}
              step={1}
              unit="%"
              onChange={(v) => updGrade('contrast', v)}
            />
            <NumRow
              label="Saturate"
              value={fx.grade.saturation}
              min={0}
              max={200}
              step={1}
              unit="%"
              onChange={(v) => updGrade('saturation', v)}
            />
            {isVideo ? (
              <NumRow
                label="Temp"
                value={fx.grade.temperature}
                min={-100}
                max={100}
                step={1}
                onChange={(v) => updGrade('temperature', v)}
              />
            ) : null}
            <NumRow
              label="Hue"
              value={fx.grade.hue}
              min={-180}
              max={180}
              step={1}
              unit="deg"
              onChange={(v) => updGrade('hue', v)}
            />
          </div>
        </Section>
      ) : null}

      {/* 6b. Transitions (FR-2.6) */}
      {showTransitions ? (
        <Section title="Transitions" icon={<ArrowRightToLine size={12} aria-hidden="true" />}>
          <Row label="In">
            <Select
              value={transitionIn?.type ?? 'none'}
              onValueChange={(v) => setTransition('in', v as TransitionType)}
            >
              <SelectTrigger className={cn(selectTriggerCls, 'min-w-0 flex-1')} aria-label="Transition in style">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className={selectContentCls}>
                {TRANSITION_IN_TYPES.map((type) => (
                  <SelectItem key={type} value={type} className="text-xs">
                    {TRANSITION_LABELS[type]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Row>
          {transitionIn ? (
            <NumRow
              label="In Len"
              value={transitionIn.durationSec}
              min={0.1}
              max={2}
              step={0.1}
              unit="s"
              onChange={(v) => setClipTransition(clip.id, 'in', { type: transitionIn.type, durationSec: v })}
            />
          ) : null}
          <Row label="Out">
            <Select
              value={transitionOut?.type ?? 'none'}
              onValueChange={(v) => setTransition('out', v as TransitionType)}
            >
              <SelectTrigger className={cn(selectTriggerCls, 'min-w-0 flex-1')} aria-label="Transition out style">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className={selectContentCls}>
                {TRANSITION_OUT_TYPES.map((type) => (
                  <SelectItem key={type} value={type} className="text-xs">
                    {TRANSITION_LABELS[type]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Row>
          {transitionOut ? (
            <NumRow
              label="Out Len"
              value={transitionOut.durationSec}
              min={0.1}
              max={2}
              step={0.1}
              unit="s"
              onChange={(v) => setClipTransition(clip.id, 'out', { type: transitionOut.type, durationSec: v })}
            />
          ) : null}
          <Hint>
            In styles play at the clip start; Cross Dissolve blends from the previous clip on this track. Out styles play at the clip end.
          </Hint>
        </Section>
      ) : null}

      {/* 7. Audio-Reactive */}
      {showAudioReactive ? (
        <Section title="Audio-Reactive" icon={<Activity size={12} aria-hidden="true" />}>
          <Row label="Enabled">
            <Switch
              checked={ar?.enabled ?? false}
              onCheckedChange={(v) =>
                updateClip(clip.id, {
                  audioReactive: {
                    enabled: v,
                    bandMinHz: ar?.bandMinHz ?? 20,
                    bandMaxHz: ar?.bandMaxHz ?? 120,
                    amount: ar?.amount ?? 0.15,
                  },
                })
              }
              aria-label="Enable audio reactive"
            />
          </Row>
          {ar?.enabled ? (
            <>
              <NumRow
                label="Band Min"
                value={ar.bandMinHz}
                min={20}
                max={20000}
                step={10}
                unit="Hz"
                onChange={(v) => updAR({ bandMinHz: Math.min(v, ar.bandMaxHz - 10) })}
              />
              <NumRow
                label="Band Max"
                value={ar.bandMaxHz}
                min={20}
                max={20000}
                step={10}
                unit="Hz"
                onChange={(v) => updAR({ bandMaxHz: Math.max(v, ar.bandMinHz + 10) })}
              />
              <div className="space-y-1">
                <NumRow
                  label="Amount"
                  value={ar.amount}
                  min={0}
                  max={1}
                  step={0.01}
                  onChange={(v) => updAR({ amount: v })}
                />
                <Hint>Scale pulse on beat</Hint>
              </div>
            </>
          ) : null}
        </Section>
      ) : null}
    </div>
  );
}

/* ------------------------------ Main panel ------------------------------ */

export default function PropertiesPanel() {
  const selectedIds = useEditor((s) => s.selectedClipIds);
  const selectedClip = useSelectedClip();
  const selectedNames = useEditor(
    useShallow((s) => {
      if (s.selectedClipIds.length < 2) return [];
      const names: string[] = [];
      for (const t of s.project.tracks) {
        for (const c of t.clips) {
          if (s.selectedClipIds.includes(c.id)) names.push(c.name);
        }
      }
      return names;
    })
  );
  const deleteSelected = useEditor((s) => s.deleteSelected);
  const { rightTab, setRightTab } = useEditor(
    useShallow((s) => ({ rightTab: s.rightTab, setRightTab: s.setRightTab }))
  );

  const multi = selectedIds.length > 1;

  return (
    <TooltipProvider delayDuration={250}>
      <style dangerouslySetInnerHTML={{ __html: SCROLLBAR_CSS }} />
      <div className="@container flex h-full min-h-0 flex-col bg-zinc-900/40">
        <header className="flex h-10 shrink-0 items-center border-b border-zinc-800/80 px-3">
          <span className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-zinc-400">
            <SlidersHorizontal size={12} aria-hidden="true" />
            Inspector
          </span>
          {multi ? (
            <Badge
              variant="outline"
              className="ml-auto border-brand-500/40 bg-brand-500/10 text-[10px] font-medium text-brand-300"
            >
              {selectedIds.length} selected
            </Badge>
          ) : null}
        </header>
        <Tabs value={rightTab} onValueChange={setRightTab} className="flex min-h-0 flex-1 flex-col gap-0">
          <TabsList className="mx-2 mt-2 grid w-full shrink-0 grid-cols-3 bg-zinc-950/60">
            <TabsTrigger value="clip" className="text-xs">
              Clip
            </TabsTrigger>
            <TabsTrigger value="project" className="text-xs">
              Project
            </TabsTrigger>
            <TabsTrigger value="ai" className="text-xs">
              AI
            </TabsTrigger>
          </TabsList>

          <TabsContent value="clip" className="inspector-scroll min-h-0 flex-1 overflow-y-auto outline-none">
            {multi && selectedClip ? (
              <div className="space-y-2 p-2">
                <div className="space-y-3 rounded-md border border-zinc-800/80 bg-zinc-900/40 p-3">
                  <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                    {selectedIds.length} clips selected
                  </div>
                  <div className="inspector-scroll max-h-40 space-y-0.5 overflow-y-auto rounded bg-zinc-950/50 p-1.5 text-xs text-zinc-300">
                    {selectedNames.map((name, i) => (
                      <div key={`${name}-${i}`} className="truncate">
                        {name}
                      </div>
                    ))}
                  </div>
                  <Button variant="destructive" size="sm" className="w-full" onClick={() => deleteSelected()}>
                    <Trash2 className="size-3" aria-hidden="true" /> Delete selected
                  </Button>
                </div>
              </div>
            ) : selectedClip ? (
              <div className="space-y-2 p-2">
                <ClipInspector clip={selectedClip} />
              </div>
            ) : (
              <div className="m-auto flex flex-col items-center gap-2 px-4 py-10 text-center">
                <MousePointerClick size={28} className="text-zinc-600" aria-hidden="true" />
                <p className="text-xs text-zinc-500">Select a clip to edit</p>
              </div>
            )}
          </TabsContent>

          <TabsContent value="project" className="inspector-scroll min-h-0 flex-1 overflow-y-auto outline-none">
            <div className="p-2">
              <ProjectSettings />
            </div>
          </TabsContent>

          <TabsContent value="ai" className="inspector-scroll min-h-0 flex-1 overflow-y-auto outline-none">
            <div className="p-2">
              <AIBridgePanel />
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </TooltipProvider>
  );
}
