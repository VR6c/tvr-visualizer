'use client';

import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { toast } from 'sonner';
import {
  Activity,
  AudioLines,
  Captions,
  Film,
  Flame,
  FolderOpen,
  Image as ImageIcon,
  Music4,
  Plus,
  Trash2,
  Type,
  Upload,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { AudioEngine } from '@/lib/editor/audio-engine';
import { formatBytes, formatTime, generateDemoBeat, importFile } from '@/lib/editor/media';
import { loadVfxDemoScene } from '@/lib/editor/demo-scene';
import TemplatesDialog from '@/components/editor/templates-dialog';
import { deleteAssetBlob, persistAssetBlob } from '@/lib/editor/persistence';
import { useEditor } from '@/lib/editor/store';
import type { Asset } from '@/lib/editor/types';

const SCROLLBAR_CLASSES =
  '[&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-zinc-700 [&::-webkit-scrollbar-thumb:hover]:bg-zinc-600';

function WaveformThumb({ peaks }: { peaks: number[] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { width, height } = canvas;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#fbbf24';
    ctx.globalAlpha = 0.9;
    const bars = 26;
    const step = Math.max(1, Math.floor(peaks.length / bars));
    const barW = width / bars;
    for (let i = 0; i < bars; i++) {
      let peak = 0;
      const start = i * step;
      const end = Math.min(peaks.length, (i + 1) * step);
      for (let j = start; j < end; j++) {
        peak = Math.max(peak, peaks[j] ?? 0);
      }
      const h = Math.max(2, peak * (height - 6));
      ctx.fillRect(i * barW + barW * 0.25, (height - h) / 2, barW * 0.5, h);
    }
  }, [peaks]);

  return <canvas ref={canvasRef} width={120} height={44} className="h-full w-full opacity-80" aria-hidden="true" />;
}

function AssetThumb({ asset }: { asset: Asset }) {
  if (asset.thumbUrl) {
    return (
      <img src={asset.thumbUrl} alt={asset.name} draggable={false} className="h-full w-full object-cover" />
    );
  }
  if (asset.kind === 'audio') {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-1">
        <AudioLines className="h-5 w-5 text-amber-400" aria-hidden="true" />
        {asset.waveformPeaks?.length ? (
          <div className="h-8 w-3/4">
            <WaveformThumb peaks={asset.waveformPeaks} />
          </div>
        ) : null}
      </div>
    );
  }
  if (asset.kind === 'lyrics') return <Captions className="h-5 w-5 text-brand-300" aria-hidden="true" />;
  if (asset.kind === 'font') return <Type className="h-5 w-5 text-emerald-300" aria-hidden="true" />;
  if (asset.kind === 'image') return <ImageIcon className="h-5 w-5 text-zinc-400" aria-hidden="true" />;
  return <Film className="h-5 w-5 text-zinc-400" aria-hidden="true" />;
}

function badgeText(asset: Asset): string {
  if (asset.kind === 'audio' || asset.kind === 'video') return formatTime(asset.durationSec ?? 0);
  if (asset.kind === 'lyrics') return `${asset.textItems?.length ?? 0} lines`;
  if (asset.kind === 'font') return (asset.fontFamily ?? 'Font').slice(0, 14);
  return '';
}

interface AssetCardProps {
  asset: Asset;
  selected: boolean;
  onSelect: () => void;
  onAdd: () => void;
  onDelete: () => void;
}

function AssetCard({ asset, selected, onSelect, onAdd, onDelete }: AssetCardProps) {
  const badge = badgeText(asset);
  return (
    <div
      role="button"
      tabIndex={0}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData('application/x-tvr-asset', asset.id);
        e.dataTransfer.setData('text/plain', asset.id);
        e.dataTransfer.effectAllowed = 'copy';
      }}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') onSelect();
      }}
      onDoubleClick={onAdd}
      className={`group relative cursor-grab select-none overflow-hidden rounded-md border bg-zinc-900 transition active:cursor-grabbing ${
        selected ? 'border-transparent ring-1 ring-brand-500' : 'border-zinc-800 hover:border-zinc-600'
      }`}
    >
      <div className="relative aspect-video bg-zinc-950">
        <AssetThumb asset={asset} />
        {badge ? (
          <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1 text-[10px] leading-4 text-zinc-300">
            {badge}
          </span>
        ) : null}
        <div className="absolute right-1 top-1 flex gap-1 opacity-0 transition group-hover:opacity-100 [@media(pointer:coarse)]:opacity-100">
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Add ${asset.name} to timeline`}
            className="h-6 w-6 bg-black/70 text-zinc-200 hover:bg-black/90 hover:text-white [@media(pointer:coarse)]:h-8 [@media(pointer:coarse)]:w-8"
            onClick={(e) => {
              e.stopPropagation();
              onAdd();
            }}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Delete ${asset.name}`}
            className="h-6 w-6 bg-black/70 text-zinc-400 hover:bg-black/90 hover:text-red-400 [@media(pointer:coarse)]:h-8 [@media(pointer:coarse)]:w-8"
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>
      <div className="px-1.5 py-1">
        <div className="truncate text-[11px] text-zinc-300" title={asset.name}>
          {asset.name}
        </div>
        <div className="text-[10px] text-zinc-500">{formatBytes(asset.sizeBytes)}</div>
      </div>
    </div>
  );
}

function EmptyState() {
  return (
    <div className="flex h-full min-h-[140px] flex-col items-center justify-center gap-2 p-6 text-center">
      <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900">
        <FolderOpen className="h-5 w-5 text-zinc-500" aria-hidden="true" />
      </div>
      <p className="text-xs font-medium text-zinc-400">Drop media here</p>
      <p className="text-[10px] text-zinc-500">MP4 MOV WEBM MP3 WAV FLAC PNG JPG SRT LRC TTF</p>
    </div>
  );
}

export default function MediaBin() {
  const assets = useEditor((s) => s.assets);
  const selectedAssetId = useEditor((s) => s.selectedAssetId);
  const addAsset = useEditor((s) => s.addAsset);
  const updateAsset = useEditor((s) => s.updateAsset);
  const removeAsset = useEditor((s) => s.removeAsset);
  const selectAsset = useEditor((s) => s.selectAsset);
  const addClipFromAsset = useEditor((s) => s.addClipFromAsset);
  const addLyricClips = useEditor((s) => s.addLyricClips);
  const addVisualizerClip = useEditor((s) => s.addVisualizerClip);
  const addTextClip = useEditor((s) => s.addTextClip);

  const [dndActive, setDndActive] = useState(false);
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const lyricsInputRef = useRef<HTMLInputElement>(null);
  const fontInputRef = useRef<HTMLInputElement>(null);

  const handleFiles = async (files: FileList | File[]) => {
    for (const file of Array.from(files)) {
      try {
        const result = await importFile(file);
        if (!result) {
          toast.error(`Unsupported file: ${file.name}`);
          continue;
        }
        const { asset, audioBuffer } = result;
        if (audioBuffer && (asset.kind === 'audio' || asset.kind === 'video')) {
          AudioEngine.putBuffer(asset.id, audioBuffer);
        }
        addAsset(asset);
        const persisted = await persistAssetBlob(asset, file);
        if (persisted) updateAsset(asset.id, { persisted: true });
        toast.success(`Imported ${asset.name}`);
      } catch {
        toast.error(`Failed to import ${file.name}`);
      }
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDndActive(false);
    if (e.dataTransfer.files.length > 0) void handleFiles(e.dataTransfer.files);
  };

  const addToTimeline = (asset: Asset) => {
    if (asset.kind === 'lyrics') {
      const n = addLyricClips(asset.id);
      toast.success(`${n} lyric clips added`);
      useEditor.getState().setMobileView('timeline');
      return;
    }
    const clipId = addClipFromAsset(asset.id);
    if (clipId) {
      toast.success(`Added "${asset.name}" to timeline`);
      useEditor.getState().setMobileView('timeline');
    } else {
      toast.error(`Could not add "${asset.name}"`);
    }
  };

  const deleteAsset = (asset: Asset) => {
    AudioEngine.disposeAsset(asset.id);
    removeAsset(asset.id);
    if (asset.persisted) void deleteAssetBlob(asset.id);
    toast.success(`Removed ${asset.name}`);
  };

  const handleDemoBeat = async () => {
    try {
      const { asset, audioBuffer } = await generateDemoBeat();
      if (audioBuffer) AudioEngine.putBuffer(asset.id, audioBuffer);
      addAsset(asset);
      if (asset.url) {
        const blob = await fetch(asset.url).then((r) => r.blob());
        const persisted = await persistAssetBlob(asset, blob);
        if (persisted) updateAsset(asset.id, { persisted: true });
      }
      toast.success('Demo beat added - add it to the timeline');
    } catch {
      toast.error('Failed to generate demo beat');
    }
  };

  const handleAddVisualizer = () => {
    addVisualizerClip();
    toast.success('Visualizer clip added');
    useEditor.getState().setMobileView('timeline');
  };

  const handleAddText = () => {
    addTextClip();
    toast.success('Text clip added - edit it in the inspector');
    useEditor.getState().setMobileView('inspector');
  };

  const handleVfxDemo = async () => {
    const res = await loadVfxDemoScene();
    if (res.ok) {
      toast.success('VFX demo scene loaded - press Space to play');
      useEditor.getState().setMobileView('preview');
    } else {
      toast.error(res.reason ?? 'Failed to load demo scene');
    }
  };

  const onImportInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files?.length) void handleFiles(e.target.files);
    e.target.value = '';
  };

  return (
    <div className="flex h-full w-full flex-col bg-zinc-900/40">
      {/* Panel header */}
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-zinc-800 px-3">
        <span className="text-xs font-medium uppercase tracking-wider text-zinc-400">Media</span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className="h-7 gap-1.5 border-zinc-800 bg-transparent px-2 text-xs text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100 [@media(pointer:coarse)]:h-9"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              Import
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44 border-zinc-800 bg-zinc-900">
            <DropdownMenuItem onClick={() => mediaInputRef.current?.click()} className="text-xs">
              Media files
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => lyricsInputRef.current?.click()} className="text-xs">
              Lyrics (.srt/.lrc)
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => fontInputRef.current?.click()} className="text-xs">
              Fonts (.ttf/.otf/.woff2)
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Drop zone + asset grid (container query root so the grid adapts to
          the panel width, not the viewport width) */}
      <div
        className={`@container relative min-h-0 flex-1 overflow-y-auto ${SCROLLBAR_CLASSES} ${
          dndActive ? 'bg-brand-500/5 ring-1 ring-inset ring-brand-500/60' : ''
        }`}
        onDragOver={(e) => {
          e.preventDefault();
          if (e.dataTransfer.types.includes('Files')) setDndActive(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDndActive(false);
        }}
        onDrop={handleDrop}
      >
        {assets.length === 0 ? (
          <EmptyState />
        ) : (
          <div className="grid grid-cols-2 gap-2 p-2 @min-[320px]:grid-cols-3 @min-[500px]:grid-cols-4">
            {assets.map((asset) => (
              <AssetCard
                key={asset.id}
                asset={asset}
                selected={selectedAssetId === asset.id}
                onSelect={() => selectAsset(asset.id)}
                onAdd={() => addToTimeline(asset)}
                onDelete={() => deleteAsset(asset)}
              />
            ))}
          </div>
        )}
      </div>

      {/* Bottom actions */}
      <div className="shrink-0 space-y-1.5 border-t border-zinc-800 p-2">
        <TemplatesDialog />
        <Button
          variant="secondary"
          size="sm"
          className="h-8 w-full gap-1.5 border border-amber-500/40 bg-gradient-to-r from-amber-500/15 to-orange-500/15 text-[11px] text-amber-300 hover:from-amber-500/25 hover:to-orange-500/25 hover:text-amber-200 [@media(pointer:coarse)]:h-10"
          onClick={() => void handleVfxDemo()}
        >
          <Flame className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 truncate">Load VFX Demo Scene</span>
        </Button>
        <div className="grid grid-cols-3 gap-1.5">
          <Button
            variant="secondary"
            size="sm"
            className="h-8 gap-1 px-1.5 text-[11px] [@media(pointer:coarse)]:h-10"
            onClick={() => void handleDemoBeat()}
          >
            <Music4 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 truncate">Demo beat</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            className="h-8 gap-1 px-1.5 text-[11px] [@media(pointer:coarse)]:h-10"
            onClick={handleAddVisualizer}
          >
            <Activity className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 truncate">Visualizer</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            className="h-8 gap-1 px-1.5 text-[11px] [@media(pointer:coarse)]:h-10"
            onClick={handleAddText}
          >
            <Type className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 truncate">Text</span>
          </Button>
        </div>
      </div>

      {/* Hidden import inputs */}
      <input
        ref={mediaInputRef}
        type="file"
        accept="video/*,audio/*,image/*"
        multiple
        className="hidden"
        onChange={onImportInputChange}
      />
      <input
        ref={lyricsInputRef}
        type="file"
        accept=".srt,.lrc,.vtt,application/x-subrip,text/plain"
        multiple
        className="hidden"
        onChange={onImportInputChange}
      />
      <input
        ref={fontInputRef}
        type="file"
        accept=".ttf,.otf,.woff,.woff2,font/*"
        multiple
        className="hidden"
        onChange={onImportInputChange}
      />
    </div>
  );
}
