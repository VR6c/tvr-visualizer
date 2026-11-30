'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { clearHistory, useEditor } from '@/lib/editor/store';
import type { Fps } from '@/lib/editor/types';

const ASPECT_PRESETS = [
  { label: '16:9', w: 1920, h: 1080 },
  { label: '9:16', w: 1080, h: 1920 },
  { label: '1:1', w: 1080, h: 1080 },
  { label: '4:5', w: 1080, h: 1350 },
];

const BG_SWATCHES = ['#0b0b0f', '#000000', '#111827', '#1a1a2e', '#1f141b', '#12211d'];

const DIM_MIN = 240;
const DIM_MAX = 4096;

function clampDim(v: number): number {
  return Math.max(DIM_MIN, Math.min(DIM_MAX, Math.round(v)));
}

export default function ProjectSettings() {
  const width = useEditor((s) => s.project.width);
  const height = useEditor((s) => s.project.height);
  const fps = useEditor((s) => s.project.fps);
  const durationSec = useEditor((s) => s.project.durationSec);
  const bgColor = useEditor((s) => s.project.bgColor);
  const setSize = useEditor((s) => s.setSize);
  const setFps = useEditor((s) => s.setFps);
  const setDuration = useEditor((s) => s.setDuration);
  const setBgColor = useEditor((s) => s.setBgColor);

  const [wText, setWText] = useState(String(width));
  const [hText, setHText] = useState(String(height));
  const [durText, setDurText] = useState(String(durationSec));

  const [syncedSize, setSyncedSize] = useState({ width, height });
  if (syncedSize.width !== width || syncedSize.height !== height) {
    setSyncedSize({ width, height });
    setWText(String(width));
    setHText(String(height));
  }

  const [syncedDuration, setSyncedDuration] = useState(durationSec);
  if (syncedDuration !== durationSec) {
    setSyncedDuration(durationSec);
    setDurText(String(durationSec));
  }

  const activePreset = ASPECT_PRESETS.find((p) => p.w === width && p.h === height);

  const applySize = () => {
    const nw = clampDim(Number(wText) || 0);
    const nh = clampDim(Number(hText) || 0);
    if (nw < DIM_MIN || nh < DIM_MIN) return;
    setSize(nw, nh);
  };

  const commitDuration = () => {
    const v = Math.max(1, Math.round(Number(durText) || 0));
    setDuration(v);
    setDurText(String(v));
  };

  const handleReset = () => {
    useEditor.getState().resetProject();
    clearHistory();
  };

  return (
    <div className="space-y-4 text-sm">
      {/* Aspect presets */}
      <section className="space-y-2">
        <h3 className="text-xs font-medium uppercase tracking-wider text-zinc-400">Presets</h3>
        <div className="grid grid-cols-2 gap-2 @min-[360px]:grid-cols-5">
          {ASPECT_PRESETS.map((p) => {
            const isActive = activePreset?.label === p.label;
            return (
              <button
                key={p.label}
                type="button"
                aria-label={`Set canvas to ${p.label} ${p.w}x${p.h}`}
                onClick={() => setSize(p.w, p.h)}
                className={`flex flex-col items-center gap-1 rounded-md border p-2 text-[10px] transition ${
                  isActive
                    ? 'border-brand-500 bg-brand-500/10 text-zinc-100'
                    : 'border-zinc-800 text-zinc-400 hover:border-zinc-600 hover:text-zinc-200'
                }`}
              >
                <span className="flex h-10 w-10 items-center justify-center">
                  <span
                    aria-hidden="true"
                    className={`block rounded-sm ${p.h > p.w ? 'h-10' : 'w-10'} ${
                      isActive ? 'bg-brand-400/70' : 'bg-zinc-600'
                    }`}
                    style={{ aspectRatio: `${p.w} / ${p.h}` }}
                  />
                </span>
                <span>{p.label}</span>
              </button>
            );
          })}
          <div
            aria-hidden="true"
            className={`flex flex-col items-center gap-1 rounded-md border p-2 text-[10px] ${
              !activePreset ? 'border-brand-500 bg-brand-500/10 text-zinc-100' : 'border-zinc-800 text-zinc-400'
            }`}
          >
            <span className="flex h-10 w-10 items-center justify-center">
              <span className="block h-5 w-5 rounded-sm border border-dashed border-zinc-500" />
            </span>
            <span>Custom</span>
          </div>
        </div>
      </section>

      {/* Custom dimensions */}
      <section className="space-y-2">
        <h3 className="text-xs font-medium uppercase tracking-wider text-zinc-400">Custom dimensions</h3>
        <div className="flex items-end gap-2">
          <div className="space-y-1">
            <Label htmlFor="ps-width" className="text-[11px] text-zinc-500">
              Width
            </Label>
            <Input
              id="ps-width"
              type="number"
              min={DIM_MIN}
              max={DIM_MAX}
              value={wText}
              onChange={(e) => setWText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') applySize();
              }}
              className="h-7 w-20 border-zinc-800 bg-zinc-950 text-xs [@media(pointer:coarse)]:h-9"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ps-height" className="text-[11px] text-zinc-500">
              Height
            </Label>
            <Input
              id="ps-height"
              type="number"
              min={DIM_MIN}
              max={DIM_MAX}
              value={hText}
              onChange={(e) => setHText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') applySize();
              }}
              className="h-7 w-20 border-zinc-800 bg-zinc-950 text-xs [@media(pointer:coarse)]:h-9"
            />
          </div>
          <Button variant="secondary" size="sm" className="h-7 text-xs [@media(pointer:coarse)]:h-9" onClick={applySize}>
            Apply
          </Button>
        </div>
        <p className="text-[10px] text-zinc-500">
          {DIM_MIN}-{DIM_MAX} px per side
        </p>
      </section>

      {/* Frame rate */}
      <section className="space-y-2">
        <h3 className="text-xs font-medium uppercase tracking-wider text-zinc-400">Frame rate</h3>
        <Select value={String(fps)} onValueChange={(v) => setFps(Number(v) as Fps)}>
          <SelectTrigger className="h-7 w-28 border-zinc-800 bg-zinc-950 text-xs [@media(pointer:coarse)]:h-9">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="border-zinc-800 bg-zinc-900">
            <SelectItem value="24" className="text-xs">
              24 fps
            </SelectItem>
            <SelectItem value="30" className="text-xs">
              30 fps
            </SelectItem>
            <SelectItem value="60" className="text-xs">
              60 fps
            </SelectItem>
          </SelectContent>
        </Select>
      </section>

      {/* Duration */}
      <section className="space-y-2">
        <h3 className="text-xs font-medium uppercase tracking-wider text-zinc-400">Duration</h3>
        <div className="flex items-center gap-2">
          <Input
            id="ps-duration"
            type="number"
            min={1}
            value={durText}
            onChange={(e) => setDurText(e.target.value)}
            onBlur={commitDuration}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitDuration();
            }}
            aria-label="Timeline duration in seconds"
            className="h-7 w-24 border-zinc-800 bg-zinc-950 text-xs [@media(pointer:coarse)]:h-9"
          />
          <span className="text-xs text-zinc-500">seconds</span>
        </div>
        <p className="text-[10px] text-zinc-500">Auto-extends to fit clips</p>
      </section>

      {/* Background color */}
      <section className="space-y-2">
        <h3 className="text-xs font-medium uppercase tracking-wider text-zinc-400">Background color</h3>
        <div className="flex flex-wrap items-center gap-1.5">
          {BG_SWATCHES.map((c) => {
            const isActive = bgColor.toLowerCase() === c;
            return (
              <button
                key={c}
                type="button"
                aria-label={`Set background color ${c}`}
                onClick={() => setBgColor(c)}
                style={{ backgroundColor: c }}
                className={`h-7 w-7 rounded-md border transition [@media(pointer:coarse)]:h-9 [@media(pointer:coarse)]:w-9 ${
                  isActive
                    ? 'border-brand-500 ring-1 ring-brand-500'
                    : 'border-zinc-700 hover:border-zinc-500'
                }`}
              />
            );
          })}
          <input
            type="color"
            aria-label="Custom background color"
            value={bgColor}
            onChange={(e) => setBgColor(e.target.value)}
            className="h-7 w-9 cursor-pointer rounded-md border border-zinc-700 bg-transparent p-0.5 [@media(pointer:coarse)]:h-9"
          />
        </div>
      </section>

      {/* Danger zone */}
      <section className="space-y-2">
        <h3 className="text-xs font-medium uppercase tracking-wider text-zinc-400">Danger zone</h3>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className="h-7 border-red-500/40 text-xs text-red-400 hover:bg-red-500/10 hover:text-red-300 [@media(pointer:coarse)]:h-9"
            >
              Reset project
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent className="max-h-[85dvh] overflow-y-auto border-zinc-800 bg-zinc-900">
            <AlertDialogHeader>
              <AlertDialogTitle className="text-zinc-100">Reset project?</AlertDialogTitle>
              <AlertDialogDescription className="text-zinc-400">
                This clears the timeline, all assets and undo history. This action cannot be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel className="border-zinc-700 bg-transparent text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100 [@media(pointer:coarse)]:h-10">
                Cancel
              </AlertDialogCancel>
              <AlertDialogAction
                onClick={handleReset}
                className="bg-red-600 text-white hover:bg-red-500 [@media(pointer:coarse)]:h-10"
              >
                Reset
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </section>
    </div>
  );
}
