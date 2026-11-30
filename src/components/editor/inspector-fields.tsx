'use client';

import * as React from 'react';
import { Diamond } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Slider } from '@/components/ui/slider';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { pauseHistory, resumeHistory } from '@/lib/editor/store';

export function trimNum(v: number): string {
  return String(Math.round(v * 100) / 100);
}

export function Section({ title, icon, children }: { title: string; icon?: React.ReactNode; children: React.ReactNode }) {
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

export function SubTitle({ children }: { children: React.ReactNode }) {
  return <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">{children}</div>;
}

export function Hint({ children }: { children: React.ReactNode }) {
  return <p className="text-[10px] leading-tight text-zinc-500">{children}</p>;
}

export function Row({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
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

export function NumRow({ label, value, min, max, step, onChange, unit, compact, leading }: NumRowProps) {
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

export function KfButton({ active, onClick, label }: { active: boolean; onClick: () => void; label: string }) {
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

export function ColorSwatch({ value, onChange, ariaLabel }: { value: string; onChange: (v: string) => void; ariaLabel: string }) {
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
