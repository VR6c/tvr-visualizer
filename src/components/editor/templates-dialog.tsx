'use client';

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { LayoutTemplate, Loader2, X } from 'lucide-react';
import { renderFrame } from '@/lib/editor/compositor';
import type { Asset, Project } from '@/lib/editor/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { useEditor } from '@/lib/editor/store';
import {
  ORIENTATIONS,
  SLOT_LABELS,
  TEMPLATES,
  applyTemplate,
  buildTemplate,
  type Orientation,
  type SlotKey,
} from '@/lib/editor/templates';

type Files = Partial<Record<SlotKey, File | null>>;

const PREVIEW_MAX = 640;
const PREVIEW_TIME = 1.5;

/** Renders the chosen template with the current inputs onto a canvas, without touching the project. */
function TemplatePreview({
  templateId,
  files,
  title,
  subtitle,
  orientation,
}: {
  templateId: string;
  files: Files;
  title: string;
  subtitle: string;
  orientation: Orientation;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [built, setBuilt] = useState<{ project: Project; assets: Asset[] } | null>(null);
  const [settledKey, setSettledKey] = useState<string | null>(null);

  const def = TEMPLATES.find((t) => t.id === templateId) ?? TEMPLATES[0];
  const fileKey = def.slots.map((s) => files[s]?.name ?? '').join('|');
  const buildKey = [templateId, fileKey, title, subtitle, orientation].join('\u0000');
  const loading = settledKey !== buildKey;

  // Rebuild (debounced) whenever the template or its inputs change
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const used: Files = {};
        for (const slot of def.slots) used[slot] = files[slot];
        const res = await buildTemplate(templateId, { ...used, title, subtitle, orientation }, true);
        if (!cancelled && res) setBuilt(res);
      } catch (err) {
        console.error(err);
      } finally {
        if (!cancelled) setSettledKey(buildKey);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [buildKey]);

  // Draw, and keep redrawing while video frames / cutout mattes are still loading
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !built) return;
    const { project, assets } = built;
    const k = Math.min(1, PREVIEW_MAX / Math.max(project.width, project.height));
    canvas.width = Math.round(project.width * k);
    canvas.height = Math.round(project.height * k);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    let stop = false;
    const t = Math.min(PREVIEW_TIME, project.durationSec);
    const draw = () => {
      if (stop) return;
      ctx.save();
      ctx.setTransform(k, 0, 0, k, 0, 0);
      const r = renderFrame(ctx, project, assets, t, { quality: 1, wallTime: performance.now() / 1000, seekTolerance: 0.01, scrubbing: true });
      ctx.restore();
      raf = window.setTimeout(draw, r.settled ? (r.animated ? 100 : 400) : 80) as unknown as number;
    };
    draw();
    return () => {
      stop = true;
      clearTimeout(raf);
    };
  }, [built]);

  const o = ORIENTATIONS[orientation];
  return (
    <div className="relative flex items-center justify-center rounded-md border border-zinc-800 bg-black p-2">
      <canvas
        ref={canvasRef}
        aria-label={`${def.label} preview`}
        className="max-h-[34dvh] max-w-full rounded-sm"
        style={{ aspectRatio: `${o.w} / ${o.h}` }}
      />
      {loading ? (
        <Loader2 className="absolute right-3 top-3 size-4 animate-spin text-zinc-400" aria-label="Updating preview" />
      ) : null}
    </div>
  );
}

function SlotPicker({
  slot,
  file,
  onChange,
}: {
  slot: SlotKey;
  file: File | null | undefined;
  onChange: (f: File | null) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const meta = SLOT_LABELS[slot];
  return (
    <div className="flex items-center gap-2 rounded-md border border-zinc-800 bg-zinc-950/50 p-2">
      <div className="min-w-0 flex-1">
        <div className="text-xs font-medium text-zinc-200">{meta.label}</div>
        <div className="truncate text-[10px] text-zinc-500">{file ? file.name : meta.hint}</div>
      </div>
      <input
        ref={ref}
        type="file"
        accept={meta.accept}
        className="sr-only"
        aria-label={`Choose ${meta.label}`}
        onChange={(e) => {
          onChange(e.target.files?.[0] ?? null);
          e.target.value = '';
        }}
      />
      {file ? (
        <Button variant="ghost" size="icon" className="size-7" aria-label={`Clear ${meta.label}`} onClick={() => onChange(null)}>
          <X className="size-3.5" />
        </Button>
      ) : null}
      <Button variant="secondary" size="sm" className="h-7 text-[11px]" onClick={() => ref.current?.click()}>
        {file ? 'Replace' : 'Choose'}
      </Button>
    </div>
  );
}

export default function TemplatesDialog() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [templateId, setTemplateId] = useState(TEMPLATES[0].id);
  const [files, setFiles] = useState<Files>({});
  const [title, setTitle] = useState<string | null>(null);
  const [subtitle, setSubtitle] = useState<string | null>(null);
  const [orientation, setOrientation] = useState<Orientation>('landscape');

  const def = TEMPLATES.find((t) => t.id === templateId) ?? TEMPLATES[0];
  const titleValue = title ?? def.defaults.title;
  const subtitleValue = subtitle ?? def.defaults.subtitle;

  const pickTemplate = (id: string) => {
    setTemplateId(id);
    setTitle(null);
    setSubtitle(null);
  };

  const create = async () => {
    if (useEditor.getState().project.tracks.some((t) => t.clips.length > 0)) {
      if (!window.confirm('This replaces the current project. Continue?')) return;
    }
    setBusy(true);
    try {
      const used: Files = {};
      for (const slot of def.slots) used[slot] = files[slot];
      const res = await applyTemplate(def.id, {
        ...used,
        title: titleValue,
        subtitle: subtitleValue,
        orientation,
      });
      if (res.ok) {
        toast.success(`${def.label} ready - press Space to play`);
        useEditor.getState().setMobileView('preview');
        setOpen(false);
      } else {
        toast.error(res.reason ?? 'Could not build template');
      }
    } catch (err) {
      console.error(err);
      toast.error('Could not build template');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          variant="secondary"
          size="sm"
          className="h-8 w-full gap-1.5 border border-fuchsia-500/40 bg-gradient-to-r from-fuchsia-500/15 to-violet-500/15 text-[11px] text-fuchsia-200 hover:from-fuchsia-500/25 hover:to-violet-500/25 [@media(pointer:coarse)]:h-10"
        >
          <LayoutTemplate className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 truncate">Templates</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto border-zinc-800 bg-zinc-900 text-zinc-100 sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Start from a template</DialogTitle>
          <DialogDescription>
            Pick a look, drop in your media and text. Everything is built as normal tracks you can edit afterwards.
          </DialogDescription>
        </DialogHeader>

        <div className="grid max-h-[38dvh] grid-cols-2 gap-2 overflow-y-auto pr-1 sm:grid-cols-3">
          {TEMPLATES.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => pickTemplate(t.id)}
              aria-pressed={t.id === templateId}
              className={cn(
                'overflow-hidden rounded-md border text-left transition-colors',
                t.id === templateId ? 'border-fuchsia-400 ring-1 ring-fuchsia-400/60' : 'border-zinc-800 hover:border-zinc-600'
              )}
            >
              <div className="h-10 shrink-0" style={{ background: `linear-gradient(135deg, ${t.swatch[0]}, ${t.swatch[1]})` }} />
              <div className="space-y-0.5 p-2">
                <div className="text-xs font-semibold">{t.label}</div>
                <div className="text-[10px] leading-tight text-zinc-400">{t.description}</div>
              </div>
            </button>
          ))}
        </div>

        <TemplatePreview
          templateId={def.id}
          files={files}
          title={titleValue}
          subtitle={subtitleValue}
          orientation={orientation}
        />

        <div className="space-y-2">
          {def.slots.map((slot) => (
            <SlotPicker key={slot} slot={slot} file={files[slot]} onChange={(f) => setFiles((p) => ({ ...p, [slot]: f }))} />
          ))}
        </div>

        <div className="space-y-2">
          <label className="block space-y-1">
            <span className="text-xs text-zinc-300">Title</span>
            <Input
              value={titleValue}
              onChange={(e) => setTitle(e.target.value)}
              className="h-8 border-zinc-800 bg-zinc-950/60 text-xs"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs text-zinc-300">Subtitle</span>
            <Input
              value={subtitleValue}
              onChange={(e) => setSubtitle(e.target.value)}
              className="h-8 border-zinc-800 bg-zinc-950/60 text-xs"
            />
          </label>
          <div className="space-y-1">
            <span className="text-xs text-zinc-300">Format</span>
            <Select value={orientation} onValueChange={(v) => setOrientation(v as Orientation)}>
              <SelectTrigger aria-label="Format" className="h-8 border-zinc-800 bg-zinc-950/60 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="border-zinc-800 bg-zinc-900 text-zinc-100">
                {Object.entries(ORIENTATIONS).map(([k, v]) => (
                  <SelectItem key={k} value={k}>
                    {v.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void create()} disabled={busy} className="gap-1.5">
            {busy ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
            {busy ? 'Building…' : 'Create project'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
