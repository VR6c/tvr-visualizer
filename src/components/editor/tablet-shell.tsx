'use client';

import { useState } from 'react';
import { FolderOpen, SlidersHorizontal } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import MediaBin from './media-bin';
import PreviewCanvas from './preview-canvas';
import PropertiesPanel from './properties-panel';
import StatusBar from './status-bar';
import Timeline from './timeline';

type TabletPanel = 'media' | 'inspector';

const RAIL_BUTTON_ACTIVE =
  'bg-violet-500/10 text-violet-300 ring-1 ring-inset ring-violet-500/40';
const RAIL_BUTTON_INACTIVE = 'text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100';

function RailButton({
  icon: Icon,
  label,
  active,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          aria-pressed={active}
          onClick={onClick}
          className={cn(
            'flex h-11 w-11 items-center justify-center rounded-lg transition-colors',
            active ? RAIL_BUTTON_ACTIVE : RAIL_BUTTON_INACTIVE
          )}
        >
          <Icon className="h-5 w-5" aria-hidden="true" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

const SHEET_TITLE_CLASSES =
  'flex h-10 shrink-0 items-center border-b border-zinc-800 px-3 text-xs font-medium uppercase tracking-wider text-zinc-400';

/**
 * Tablet / landscape-phone shell. A slim icon rail toggles the Media and
 * Inspector panels as slide-over sheets over a vertical Preview + Timeline
 * split, with the status bar pinned underneath the workspace.
 */
export default function TabletShell() {
  const [panel, setPanel] = useState<TabletPanel | null>(null);

  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <div className="flex min-h-0 flex-1">
        <nav
          aria-label="Editor panels"
          className="flex w-12 shrink-0 flex-col items-center gap-1 border-r border-zinc-800 bg-zinc-900/60 py-2"
        >
          <RailButton
            icon={FolderOpen}
            label="Media"
            active={panel === 'media'}
            onClick={() => setPanel((prev) => (prev === 'media' ? null : 'media'))}
          />
          <RailButton
            icon={SlidersHorizontal}
            label="Edit"
            active={panel === 'inspector'}
            onClick={() => setPanel((prev) => (prev === 'inspector' ? null : 'inspector'))}
          />
          <div className="flex-1" aria-hidden="true" />
        </nav>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <PanelGroup direction="vertical" autoSaveId="tvr-tablet-v">
            <Panel defaultSize={55} minSize={25}>
              <PreviewCanvas />
            </Panel>
            <PanelResizeHandle className="h-1 bg-zinc-800/60 transition-colors hover:bg-violet-600/50" />
            <Panel defaultSize={45} minSize={25}>
              <Timeline />
            </Panel>
          </PanelGroup>
          <StatusBar />
        </div>
      </div>

      <Sheet
        open={panel === 'media'}
        onOpenChange={(open) => setPanel(open ? 'media' : null)}
      >
        <SheetContent
          side="left"
          aria-describedby={undefined}
          className="w-[86vw] max-w-md gap-0 border-zinc-800 bg-zinc-950 p-0"
        >
          <SheetTitle className={SHEET_TITLE_CLASSES}>Media</SheetTitle>
          <div className="h-full overflow-hidden">
            <MediaBin />
          </div>
        </SheetContent>
      </Sheet>

      <Sheet
        open={panel === 'inspector'}
        onOpenChange={(open) => setPanel(open ? 'inspector' : null)}
      >
        <SheetContent
          side="right"
          aria-describedby={undefined}
          className="w-[86vw] max-w-sm gap-0 border-zinc-800 bg-zinc-950 p-0"
        >
          <SheetTitle className={SHEET_TITLE_CLASSES}>Inspector</SheetTitle>
          <div className="h-full overflow-hidden">
            <PropertiesPanel />
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
