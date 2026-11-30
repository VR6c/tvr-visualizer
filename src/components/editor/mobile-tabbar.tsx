'use client';

import { FolderOpen, MonitorPlay, Rows3, SlidersHorizontal } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useEditor } from '@/lib/editor/store';
import type { MobileView } from '@/lib/editor/store';

/**
 * Bottom navigation for the compact single-view shell (narrow viewports with
 * sufficient height). Switches between Media, Preview, Timeline and Inspector.
 * Safe-area aware so it never clashes with iOS home indicator.
 */

interface TabDef {
  id: MobileView;
  label: string;
  icon: LucideIcon;
}

const TABS: TabDef[] = [
  { id: 'media', label: 'Media', icon: FolderOpen },
  { id: 'preview', label: 'Preview', icon: MonitorPlay },
  { id: 'timeline', label: 'Timeline', icon: Rows3 },
  { id: 'inspector', label: 'Edit', icon: SlidersHorizontal },
];

export default function MobileTabBar() {
  const mobileView = useEditor((s) => s.mobileView);
  const setMobileView = useEditor((s) => s.setMobileView);
  const clipCount = useEditor((s) => s.project.tracks.reduce((n, t) => n + t.clips.length, 0));
  const selectedCount = useEditor((s) => s.selectedClipIds.length);

  return (
    <nav
      aria-label="Editor sections"
      className="flex h-14 shrink-0 items-stretch border-t border-zinc-800 bg-zinc-950 pb-[env(safe-area-inset-bottom)]"
    >
      {TABS.map(({ id, label, icon: Icon }) => {
        const active = mobileView === id;
        return (
          <button
            key={id}
            type="button"
            aria-current={active ? 'page' : undefined}
            onClick={() => setMobileView(id)}
            className={cn(
              'relative flex min-w-0 flex-1 touch-manipulation flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors active:bg-zinc-900',
              active ? 'text-violet-300' : 'text-zinc-500 active:text-zinc-300'
            )}
          >
            <span className="relative">
              <Icon
                size={20}
                strokeWidth={active ? 2.2 : 1.8}
                aria-hidden="true"
                className={active ? 'drop-shadow-[0_0_6px_rgba(167,139,250,0.45)]' : undefined}
              />
              {id === 'timeline' && clipCount > 0 ? (
                <span
                  aria-hidden="true"
                  className="absolute -right-2 -top-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-violet-500 px-1 text-[8px] font-semibold leading-none text-white"
                >
                  {clipCount > 99 ? '99+' : clipCount}
                </span>
              ) : null}
              {id === 'inspector' && mobileView !== 'inspector' && selectedCount > 0 ? (
                <span aria-hidden="true" className="absolute -right-1.5 -top-1 h-2 w-2 rounded-full bg-amber-400" />
              ) : null}
            </span>
            {label}
            {active ? (
              <span aria-hidden="true" className="absolute inset-x-6 top-0 h-0.5 rounded-full bg-violet-400" />
            ) : null}
          </button>
        );
      })}
    </nav>
  );
}
