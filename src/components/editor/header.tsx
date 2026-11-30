'use client';

import { useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  AudioWaveform,
  Clapperboard,
  EllipsisVertical,
  FilePlus2,
  FolderOpen,
  Redo2,
  Save,
  Trash2,
  Undo2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { Slider } from '@/components/ui/slider';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { undo, redo, useEditor } from '@/lib/editor/store';
import {
  deleteProjectSlot,
  hydrateAssets,
  listProjects,
  loadProjectWithAssets,
  parseProjectFile,
  persistAllAssets,
  saveProjectSlot,
} from '@/lib/editor/persistence';

interface ProjectSlot {
  id: string;
  name: string;
  updatedAt: number;
}

function relativeTime(ts: number): string {
  const diff = Date.now() - ts;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

const SLOT_CONTENT_CLASSES = 'w-60 max-w-[80vw] border-zinc-800 bg-zinc-900';

function SlotList({
  slots,
  onOpen,
  onDelete,
}: {
  slots: ProjectSlot[];
  onOpen: (slot: ProjectSlot) => void;
  onDelete: (slot: ProjectSlot) => void;
}) {
  if (slots.length === 0) {
    return <div className="px-2 py-3 text-xs text-zinc-500">No saved projects yet</div>;
  }
  return (
    <>
      {slots.map((slot) => (
        <DropdownMenuItem
          key={slot.id}
          onClick={() => void onOpen(slot)}
          className="group flex cursor-pointer items-center justify-between gap-2"
        >
          <div className="min-w-0">
            <div className="truncate text-xs font-medium text-zinc-200">{slot.name}</div>
            <div className="text-[10px] text-zinc-500">{relativeTime(slot.updatedAt)}</div>
          </div>
          <button
            type="button"
            aria-label={`Delete ${slot.name}`}
            className="rounded p-1.5 text-zinc-500 transition hover:bg-zinc-800 hover:text-red-400 md:opacity-0 md:focus:opacity-100 md:group-hover:opacity-100"
            onClick={(e) => {
              e.stopPropagation();
              void onDelete(slot);
            }}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </DropdownMenuItem>
      ))}
    </>
  );
}

export default function Header() {
  const projectName = useEditor((s) => s.project.name);
  const setName = useEditor((s) => s.setName);
  const masterVolume = useEditor((s) => s.masterVolume);
  const setMasterVolume = useEditor((s) => s.setMasterVolume);
  const setExportOpen = useEditor((s) => s.setExportOpen);

  const [slots, setSlots] = useState<ProjectSlot[]>([]);
  const importProjectRef = useRef<HTMLInputElement>(null);

  const muted = masterVolume === 0;

  const toggleMute = () => {
    const v = useEditor.getState().masterVolume;
    setMasterVolume(v > 0 ? 0 : 0.9);
  };

  const handleNewProject = () => {
    useEditor.getState().resetProject();
    toast.success('New project created');
  };

  const handleImportProject = async (file: File) => {
    try {
      const text = await file.text();
      const portable = parseProjectFile(text);
      if (!portable) {
        toast.error('Invalid project file');
        return;
      }
      const hydrated = await hydrateAssets(portable.assets);
      useEditor.getState().loadProject(portable.project, hydrated);
      toast.success(`Imported "${portable.project.name}"`);
    } catch {
      toast.error('Invalid project file');
    }
  };

  const handleSave = async () => {
    const { project, assets, updateAsset } = useEditor.getState();
    try {
      const updated = await persistAllAssets(assets);
      updated.forEach((a, i) => {
        if (a.persisted !== assets[i]?.persisted) {
          updateAsset(a.id, { persisted: a.persisted });
        }
      });
      await saveProjectSlot(project, updated);
      toast.success('Project saved locally');
    } catch {
      toast.error('Failed to save project');
    }
  };

  const refreshSlots = () => {
    listProjects()
      .then(setSlots)
      .catch(() => setSlots([]));
  };

  const handleOpenSlot = async (slot: ProjectSlot) => {
    try {
      const loaded = await loadProjectWithAssets(slot.id);
      if (!loaded) {
        toast.error('Project could not be loaded');
        return;
      }
      useEditor.getState().loadProject(loaded.project, loaded.assets);
      // Copy the opened slot into the autosave slot so a reload restores it.
      await saveProjectSlot(loaded.project, loaded.assets, 'current');
      toast.success(`Opened "${slot.name}"`);
      // Reload so audio buffers and blob URLs re-hydrate cleanly on mount.
      setTimeout(() => window.location.reload(), 300);
    } catch {
      toast.error('Project could not be loaded');
    }
  };

  const handleDeleteSlot = async (slot: ProjectSlot) => {
    try {
      await deleteProjectSlot(slot.id);
      setSlots((prev) => prev.filter((s) => s.id !== slot.id));
      toast.success(`Deleted "${slot.name}"`);
    } catch {
      toast.error('Failed to delete project');
    }
  };

  const openProjectsSub = (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger className="gap-2 text-xs">
        <FolderOpen className="h-3.5 w-3.5 text-zinc-400" aria-hidden="true" />
        Open saved projects
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className={SLOT_CONTENT_CLASSES}>
        <SlotList slots={slots} onOpen={handleOpenSlot} onDelete={handleDeleteSlot} />
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );

  return (
    <TooltipProvider delayDuration={300}>
      <header className="flex h-[calc(3rem+env(safe-area-inset-top))] shrink-0 items-center gap-1 border-b border-zinc-800 bg-zinc-950/95 px-2 pt-[env(safe-area-inset-top)] sm:gap-2 sm:px-3">
        {/* Logo */}
        <button
          type="button"
          className="flex shrink-0 items-center gap-2 rounded-md focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-violet-500"
          aria-label="TVR-Visualizer studio"
          onClick={() => useEditor.getState().setMobileView('preview')}
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-md bg-gradient-to-br from-violet-600 to-fuchsia-600 shadow-sm">
            <AudioWaveform className="h-3.5 w-3.5 text-white" aria-hidden="true" />
          </span>
          <span className="hidden text-sm font-semibold tracking-tight text-zinc-100 sm:block">
            TVR-Visualizer
          </span>
          <span className="hidden rounded border border-zinc-800 px-1 py-px text-[9px] font-medium tracking-widest text-zinc-500 lg:block">
            STUDIO
          </span>
        </button>

        <Separator orientation="vertical" className="hidden h-6 sm:block" />

        {/* Project name - shrinks on narrow screens */}
        <Input
          value={projectName}
          onChange={(e) => setName(e.target.value)}
          aria-label="Project name"
          className="h-7 min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1.5 text-sm font-medium text-zinc-100 shadow-none hover:border-zinc-700 focus-visible:border-violet-500/70 focus-visible:ring-0 sm:w-44 sm:flex-none lg:w-52"
        />

        {/* Undo / Redo */}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 shrink-0 text-zinc-400 hover:text-zinc-100 md:h-7 md:w-7"
              onClick={() => undo()}
              aria-label="Undo"
            >
              <Undo2 className="h-4 w-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Undo</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 shrink-0 text-zinc-400 hover:text-zinc-100 md:h-7 md:w-7"
              onClick={() => redo()}
              aria-label="Redo"
            >
              <Redo2 className="h-4 w-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Redo</TooltipContent>
        </Tooltip>

        {/* ------------ Desktop cluster (>= lg) ------------ */}
        <div className="ml-auto hidden items-center gap-1.5 lg:flex">
          {/* Volume controls fit from lg up; narrower tablets use the project menu */}
          <div className="hidden items-center gap-1.5 lg:flex">
            <Volume2 className="h-3.5 w-3.5 shrink-0 text-zinc-500" aria-hidden="true" />
            <Slider
              value={[masterVolume * 100]}
              onValueChange={(v) => setMasterVolume(v[0] / 100)}
              min={0}
              max={100}
              step={1}
              className="w-24"
              aria-label="Master volume"
            />
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-zinc-400 hover:text-zinc-100"
                  onClick={toggleMute}
                  aria-label={muted ? 'Unmute master volume' : 'Mute master volume'}
                >
                  {muted ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{muted ? 'Unmute' : 'Mute'}</TooltipContent>
            </Tooltip>
          </div>

          <Separator orientation="vertical" className="hidden h-6 lg:block" />

          {/* New project menu */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 gap-1.5 px-2 text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100"
              >
                <FilePlus2 className="h-3.5 w-3.5" aria-hidden="true" />
                New
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56 border-zinc-800 bg-zinc-900">
              <DropdownMenuItem onClick={handleNewProject} className="text-xs">
                New blank project
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => importProjectRef.current?.click()}
                className="text-xs"
              >
                Import project (.json)
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {/* Save */}
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1.5 border-zinc-800 bg-zinc-900 px-2 text-xs text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100"
            onClick={() => void handleSave()}
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            Save
          </Button>

          {/* Open saved projects */}
          <DropdownMenu onOpenChange={(open) => { if (open) refreshSlots(); }}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 gap-1.5 px-2 text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100"
              >
                <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                Open
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className={SLOT_CONTENT_CLASSES}>
              <DropdownMenuLabel className="text-xs text-zinc-400">Saved projects</DropdownMenuLabel>
              <DropdownMenuSeparator className="bg-zinc-800" />
              <SlotList slots={slots} onOpen={handleOpenSlot} onDelete={handleDeleteSlot} />
            </DropdownMenuContent>
          </DropdownMenu>

          {/* Export */}
          <Button
            size="sm"
            className="h-7 gap-1.5 bg-gradient-to-r from-violet-600 to-fuchsia-600 px-3 text-xs font-medium text-white shadow-sm hover:from-violet-500 hover:to-fuchsia-500"
            onClick={() => setExportOpen(true)}
          >
            <Clapperboard className="h-3.5 w-3.5" aria-hidden="true" />
            Export
          </Button>
        </div>

        {/* ------------ Compact cluster (< lg) ------------ */}
        <div className="ml-auto flex shrink-0 items-center gap-1 lg:hidden">
          <Button
            size="sm"
            className="h-8 gap-1.5 bg-gradient-to-r from-violet-600 to-fuchsia-600 px-2.5 text-xs font-medium text-white shadow-sm hover:from-violet-500 hover:to-fuchsia-500"
            onClick={() => setExportOpen(true)}
            aria-label="Export video"
          >
            <Clapperboard className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden min-[400px]:inline">Export</span>
          </Button>

          <DropdownMenu onOpenChange={(open) => { if (open) refreshSlots(); }}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100"
                aria-label="More project actions"
              >
                <EllipsisVertical className="h-5 w-5" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64 max-w-[86vw] border-zinc-800 bg-zinc-900">
              <DropdownMenuLabel className="text-xs text-zinc-400">Project</DropdownMenuLabel>
              <DropdownMenuItem onClick={handleNewProject} className="gap-2 text-xs">
                <FilePlus2 className="h-3.5 w-3.5 text-zinc-400" aria-hidden="true" />
                New blank project
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => importProjectRef.current?.click()}
                className="gap-2 text-xs"
              >
                <FolderOpen className="h-3.5 w-3.5 text-zinc-400" aria-hidden="true" />
                Import project (.json)
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => void handleSave()} className="gap-2 text-xs">
                <Save className="h-3.5 w-3.5 text-zinc-400" aria-hidden="true" />
                Save locally
              </DropdownMenuItem>
              {openProjectsSub}

              <DropdownMenuSeparator className="bg-zinc-800" />
              <DropdownMenuLabel className="text-xs text-zinc-400">Master volume</DropdownMenuLabel>
              <div className="flex items-center gap-2 px-2 pb-1.5">
                <VolumeX className="h-3.5 w-3.5 shrink-0 text-zinc-500" aria-hidden="true" />
                <Slider
                  value={[masterVolume * 100]}
                  onValueChange={(v) => setMasterVolume(v[0] / 100)}
                  min={0}
                  max={100}
                  step={1}
                  className="min-w-0 flex-1"
                  aria-label="Master volume"
                />
                <Volume2 className="h-3.5 w-3.5 shrink-0 text-zinc-500" aria-hidden="true" />
              </div>
              <DropdownMenuItem
                onClick={toggleMute}
                className="gap-2 text-xs"
                aria-label={muted ? 'Unmute master volume' : 'Mute master volume'}
              >
                {muted ? <Volume2 className="h-3.5 w-3.5 text-zinc-400" aria-hidden="true" /> : <VolumeX className="h-3.5 w-3.5 text-zinc-400" aria-hidden="true" />}
                {muted ? 'Unmute' : 'Mute'}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {/* Hidden input for importing portable project files */}
        <input
          ref={importProjectRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleImportProject(f);
            e.target.value = '';
          }}
        />
      </header>
    </TooltipProvider>
  );
}
