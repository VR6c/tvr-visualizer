'use client';

import { ShieldCheck } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { formatTime } from '@/lib/editor/media';
import { useEditor } from '@/lib/editor/store';

export default function StatusBar() {
  const dims = useEditor(
    useShallow((s) => ({
      width: s.project.width,
      height: s.project.height,
      fps: s.project.fps,
      durationSec: s.project.durationSec,
    }))
  );
  const trackCount = useEditor((s) => s.project.tracks.length);
  const clipCount = useEditor((s) => s.project.tracks.reduce((n, t) => n + t.clips.length, 0));
  const pxPerSec = useEditor((s) => s.pxPerSec);

  return (
    <footer className="flex h-7 shrink-0 items-center gap-3 overflow-hidden whitespace-nowrap border-t border-zinc-800 bg-zinc-950 px-3 text-[11px] text-zinc-500 sm:gap-4">
      <span className="flex shrink-0 items-center gap-1.5">
        <ShieldCheck className="h-3 w-3 text-emerald-400" aria-hidden="true" />
        <span>100% local - media never leaves your device</span>
      </span>
      <span className="hidden shrink-0 sm:inline">
        {dims.width}x{dims.height} - {dims.fps}fps
      </span>
      <span className="hidden shrink-0 lg:inline">Duration {formatTime(dims.durationSec, dims.fps)}</span>
      <span className="hidden shrink-0 md:inline">
        {trackCount} tracks - {clipCount} clips
      </span>
      <span className="hidden shrink-0 xl:inline">Zoom {Math.round(pxPerSec)}px/s</span>
      <span className="ml-auto flex shrink-0 items-center gap-1.5">
        <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-violet-500" />
        <span>Saved</span>
      </span>
    </footer>
  );
}
