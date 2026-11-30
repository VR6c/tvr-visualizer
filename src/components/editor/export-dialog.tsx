'use client';

import * as React from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Download } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';
import { cn } from '@/lib/utils';
import { pauseHistory, resumeHistory, useEditor } from '@/lib/editor/store';
import { downloadBlob, exportVideo, sanitizeFilename, type ExportHandle } from '@/lib/editor/exporter';
import { formatTime } from '@/lib/editor/media';
import { projectEndSec, type ExportSettings, type Fps } from '@/lib/editor/types';

/* ------------------------------ Local helpers ------------------------------ */

function NumRow({
  label,
  value,
  min,
  max,
  step,
  onChange,
  unit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  unit?: string;
}) {
  const [draft, setDraft] = React.useState<string | null>(null);
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  const shown = draft ?? String(Math.round(value * 100) / 100);

  const commit = () => {
    if (draft === null) return;
    const n = parseFloat(draft);
    if (Number.isFinite(n)) onChange(clamp(n));
    setDraft(null);
  };

  return (
    <div className="flex items-center gap-2">
      <span className="w-16 shrink-0 text-xs text-zinc-300">{label}</span>
      <Slider
        className="min-w-0 flex-1"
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
        className="h-7 w-14 shrink-0 border-zinc-800 bg-zinc-950/60 text-right text-xs tabular-nums text-zinc-100 [@media(pointer:coarse)]:h-9"
      />
      {unit ? <span className="w-9 shrink-0 text-[10px] text-zinc-500">{unit}</span> : null}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <span className="block text-xs text-zinc-400">{label}</span>
      {children}
    </div>
  );
}

const selectTriggerCls = 'h-8 w-full border-zinc-800 bg-zinc-950/60 text-xs text-zinc-100 [@media(pointer:coarse)]:h-9';
const selectContentCls = 'border-zinc-800 bg-zinc-900 text-zinc-100';

/* ------------------------------ Export dialog ------------------------------ */

export default function ExportDialog() {
  const {
    project,
    assets,
    exportOpen,
    isExporting,
    exportProgress,
    setExportOpen,
    setExporting,
  } = useEditor(
    useShallow((s) => ({
      project: s.project,
      assets: s.assets,
      exportOpen: s.exportOpen,
      isExporting: s.isExporting,
      exportProgress: s.exportProgress,
      setExportOpen: s.setExportOpen,
      setExporting: s.setExporting,
    }))
  );

  const [resolution, setResolution] = React.useState<ExportSettings['resolution']>(1080);
  const [fps, setFps] = React.useState<Fps>(project.fps);
  const [bitrateMbps, setBitrateMbps] = React.useState<number>(12);
  const [container, setContainer] = React.useState<ExportSettings['container']>('auto');
  const [stats, setStats] = React.useState<{ elapsed: number; remaining: number; frame: number }>({
    elapsed: 0,
    remaining: 0,
    frame: 0,
  });
  const handleRef = React.useRef<ExportHandle | null>(null);

  const endSec = projectEndSec(project);
  const empty = endSec < 0.3;
  const totalFrames = Math.max(1, Math.round(project.durationSec * fps));
  const estimateMb = (bitrateMbps * endSec) / 8;

  const handleExport = async () => {
    if (empty || isExporting) return;
    const ext = container === 'webm' ? 'webm' : 'mp4';
    setExporting(true, 0);
    setStats({ elapsed: 0, remaining: endSec, frame: 0 });

    const handle = exportVideo(project, assets, { resolution, fps, bitrateMbps, container }, (p, elapsed, remaining) => {
      setExporting(true, p);
      setStats({ elapsed, remaining, frame: Math.floor(p * project.durationSec * fps) });
    });
    handleRef.current = handle;

    try {
      const blob = await handle.promise;
      if (blob) {
        downloadBlob(blob, `${sanitizeFilename(project.name)}-${resolution}p.${ext}`);
        toast.success('Export complete - file downloaded');
        setExportOpen(false);
      } else {
        toast.info('Export cancelled');
      }
    } catch {
      toast.error('Export failed - try a lower resolution or bitrate');
    } finally {
      handleRef.current = null;
      setExporting(false);
    }
  };

  return (
    <Dialog open={exportOpen} onOpenChange={(v) => { if (!isExporting) setExportOpen(v); }}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto border-zinc-800 bg-zinc-900 text-zinc-100 sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-sm font-medium uppercase tracking-wider text-zinc-200">Export Video</DialogTitle>
          <DialogDescription className="text-xs text-zinc-500">
            Render the timeline to a video file and download it.
          </DialogDescription>
        </DialogHeader>

        <fieldset
          disabled={isExporting}
          className={cn('min-w-0 space-y-3 border-0 p-0', isExporting && 'pointer-events-none opacity-50')}
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Resolution">
              <Select
                value={String(resolution)}
                onValueChange={(v) => setResolution(Number(v) as ExportSettings['resolution'])}
              >
                <SelectTrigger aria-label="Export resolution" className={selectTriggerCls}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className={selectContentCls}>
                  <SelectItem value="720">720p</SelectItem>
                  <SelectItem value="1080">1080p</SelectItem>
                  <SelectItem value="1440">1440p</SelectItem>
                  <SelectItem value="2160">4K</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label="Frame Rate">
              <Select value={String(fps)} onValueChange={(v) => setFps(Number(v) as Fps)}>
                <SelectTrigger aria-label="Frame rate" className={selectTriggerCls}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className={selectContentCls}>
                  <SelectItem value="24">24 fps</SelectItem>
                  <SelectItem value="30">30 fps</SelectItem>
                  <SelectItem value="60">60 fps</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </div>

          <NumRow
            label="Bitrate"
            value={bitrateMbps}
            min={2}
            max={40}
            step={0.5}
            unit="Mbps"
            onChange={(v) => setBitrateMbps(v)}
          />

          <Field label="Format">
            <Select value={container} onValueChange={(v) => setContainer(v as ExportSettings['container'])}>
              <SelectTrigger aria-label="Container format" className={selectTriggerCls}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent className={selectContentCls}>
                <SelectItem value="auto">Auto (recommended)</SelectItem>
                <SelectItem value="mp4">MP4 (H.264)</SelectItem>
                <SelectItem value="webm">WebM (VP9)</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-[10px] leading-tight text-zinc-500">
              Auto picks MP4 (H.264) when the browser supports it, else WebM.
            </p>
          </Field>
        </fieldset>

        <div className="flex items-center justify-between rounded-md border border-zinc-800/80 bg-zinc-950/50 px-3 py-2 text-xs text-zinc-400">
          <span>~{estimateMb.toFixed(1)} MB estimated</span>
          <span className="tabular-nums">Duration {formatTime(endSec, fps)}</span>
        </div>

        {empty ? (
          <p className="text-xs text-amber-400">Timeline is empty - add clips first</p>
        ) : null}

        {isExporting ? (
          <div className="space-y-2 rounded-md border border-zinc-800 bg-zinc-950/60 p-3">
            <Progress
              value={Math.min(100, exportProgress * 100)}
              aria-label="Export progress"
              className="h-2 bg-zinc-800 [&>div]:bg-gradient-to-r [&>div]:from-violet-500 [&>div]:to-fuchsia-500"
            />
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-zinc-100">{Math.round(exportProgress * 100)}%</span>
              <span className="tabular-nums text-zinc-400">
                Frame {stats.frame} of {totalFrames}
              </span>
            </div>
            <div className="text-xs tabular-nums text-zinc-400">
              Elapsed {formatTime(stats.elapsed, fps)} - Remaining ~{formatTime(stats.remaining, fps)}
            </div>
            <p className="text-[10px] text-zinc-500">
              Rendering in real time - keep this tab visible for best results
            </p>
          </div>
        ) : null}

        <DialogFooter className="gap-2 sm:justify-end">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              if (isExporting) handleRef.current?.cancel();
              else setExportOpen(false);
            }}
            className={cn(
              'border-zinc-700 bg-transparent text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100 [@media(pointer:coarse)]:h-10',
              isExporting && 'border-red-500/40 text-red-400 hover:bg-red-500/10 hover:text-red-300'
            )}
          >
            {isExporting ? 'Cancel export' : 'Cancel'}
          </Button>
          <Button
            type="button"
            disabled={isExporting || empty}
            onClick={() => void handleExport()}
            className="bg-gradient-to-r from-violet-600 to-fuchsia-600 text-white hover:from-violet-500 hover:to-fuchsia-500 [@media(pointer:coarse)]:h-10"
          >
            <Download aria-hidden="true" /> Export
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
