'use client';

import { useEffect, useRef, useState } from 'react';
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels';
import { Toaster } from 'sonner';
import Header from './header';
import MediaBin from './media-bin';
import PreviewCanvas from './preview-canvas';
import Timeline from './timeline';
import PropertiesPanel from './properties-panel';
import StatusBar from './status-bar';
import ExportDialog from './export-dialog';
import MobileTabBar from './mobile-tabbar';
import TabletShell from './tablet-shell';
import { useViewportMode } from '@/hooks/use-viewport-mode';
import { useEditor, clearHistory } from '@/lib/editor/store';
import { AudioEngine } from '@/lib/editor/audio-engine';
import { loadProjectWithAssets, saveProjectSlot, persistAllAssets, hydrateAssets } from '@/lib/editor/persistence';
import { decodeAudio } from '@/lib/editor/media';
import { projectEndSec } from '@/lib/editor/types';

/**
 * Editor shell. Responsive by design, with three purpose-built layouts:
 *  - Desktop (>= 1280px wide): 3-column resizable workspace
 *    (Media | Preview+Timeline | Inspector).
 *  - Tablet (768-1279px wide, or any viewport shorter than 480px such as
 *    landscape phones): icon rail plus a vertical Preview+Timeline split with
 *    Media / Inspector slide-over sheets (TabletShell).
 *  - Compact (< 768px wide with height >= 480): single-view shell driven by
 *    the store's `mobileView` with a bottom tab bar
 *    (Media / Preview / Timeline / Edit).
 * Global keyboard shortcuts, autosave to IndexedDB (FR-1.3) and clean
 * hydration of persisted projects.
 */
export default function EditorApp() {
  const viewportMode = useViewportMode();
  const mobileView = useEditor((s) => s.mobileView);
  const [hydrated, setHydrated] = useState(false);
  const hydratedRef = useRef(false);
  const project = useEditor((s) => s.project);
  const assets = useEditor((s) => s.assets);

  /* ------------------- Initial hydration (once) ------------------- */
  useEffect(() => {
    if (hydratedRef.current) return;
    hydratedRef.current = true;
    (async () => {
      try {
        const loaded = await loadProjectWithAssets('current');
        if (loaded && (loaded.assets.length || loaded.project.tracks.some((t) => t.clips.length))) {
          const withUrls = await hydrateAssets(loaded.assets);
          // Re-decode audio buffers so playback works immediately after reload
          for (const asset of withUrls) {
            if ((asset.kind === 'audio' || asset.kind === 'video') && asset.url) {
              try {
                const buf = await fetch(asset.url)
                  .then((r) => r.arrayBuffer())
                  .then((ab) => decodeAudio(ab));
                if (buf) AudioEngine.putBuffer(asset.id, buf);
              } catch {
                /* skip undecodable asset */
              }
            }
          }
          useEditor.getState().loadProject(loaded.project, withUrls);
        }
      } catch {
        /* fresh start */
      }
      clearHistory();
      setHydrated(true);
    })();
  }, []);

  /* --------------------- Autosave (debounced) --------------------- */
  useEffect(() => {
    if (!hydrated) return;
    const timer = setTimeout(() => {
      (async () => {
        try {
          const updated = await persistAllAssets(useEditor.getState().assets);
          const st = useEditor.getState();
          // Reflect persisted flags without spamming history: direct set via updateAsset is undoable; acceptable minimal noise
          updated.forEach((a, i) => {
            if (a.persisted !== st.assets[i]?.persisted) st.updateAsset(a.id, { persisted: a.persisted });
          });
          await saveProjectSlot(st.project, updated, 'current');
        } catch {
          /* storage full / private mode */
        }
      })();
    }, 1200);
    return () => clearTimeout(timer);
  }, [project, assets, hydrated]);

  /* ------------------- Auto-extend project duration ------------------- */
  useEffect(() => {
    const end = projectEndSec(project);
    const target = Math.max(5, Math.ceil(end));
    if (Math.abs(project.durationSec - target) > 0.51 && end > 0) {
      useEditor.getState().setDuration(target);
    }
  }, [project]);

  /* ------------------------ Keyboard shortcuts ------------------------ */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable || target.tagName === 'SELECT')) {
        return;
      }
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          import('@/lib/editor/store').then((m) => m.redo());
        } else {
          import('@/lib/editor/store').then((m) => m.undo());
        }
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        import('@/lib/editor/store').then((m) => m.redo());
        return;
      }
      if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        useEditor.getState().duplicateSelected();
        return;
      }
      if (mod && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        useEditor.getState().copySelected();
        return;
      }
      if (mod && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        useEditor.getState().pasteAtPlayhead();
        return;
      }
      if (e.key === ' ') {
        // Let Space activate focused buttons, switches, menu items, etc.
        if (target?.closest('button, a[href], [role="button"], [role="switch"], [role="checkbox"], [role="menuitem"], [role="slider"], [role="tab"]')) {
          return;
        }
        e.preventDefault();
        const transport = (window as unknown as { __tvrTransport?: { togglePlay: () => void } }).__tvrTransport;
        transport?.togglePlay();
        return;
      }
      if (e.key.toLowerCase() === 's' && !mod) {
        useEditor.getState().splitAtPlayhead();
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        useEditor.getState().deleteSelected();
        return;
      }
      if (e.key === '+' || e.key === '=') {
        useEditor.getState().setPxPerSec(useEditor.getState().pxPerSec * 1.25);
        return;
      }
      if (e.key === '-' || e.key === '_') {
        useEditor.getState().setPxPerSec(useEditor.getState().pxPerSec / 1.25);
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        const t = useEditor.getState();
        t.setPlayhead(Math.max(0, t.playhead - (e.shiftKey ? 1 : 1 / t.project.fps)));
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        const t = useEditor.getState();
        t.setPlayhead(t.playhead + (e.shiftKey ? 1 : 1 / t.project.fps));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /* ---------------------- Service worker (PWA) ---------------------- */
  useEffect(() => {
    if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    }
  }, []);

  return (
    <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-zinc-950 text-zinc-100">
      <Toaster
        theme="dark"
        position="bottom-center"
        toastOptions={{
          style: { background: '#18181b', border: '1px solid #3f3f46', color: '#e4e4e7' },
        }}
      />
      <Header />

      <div className="min-h-0 flex-1">
        {/* Wait one frame for the viewport mode to avoid a wrong-layout flash. */}
        {viewportMode === null ? (
          <div className="flex h-full items-center justify-center" aria-hidden="true">
            <div className="h-8 w-8 animate-pulse rounded-lg bg-brand-600" />
          </div>
        ) : viewportMode === 'compact' ? (
          /* ------------------------ Compact shell ------------------------ */
          <div className="h-full w-full">
            {mobileView === 'media' && <MediaBin />}
            {mobileView === 'preview' && <PreviewCanvas />}
            {mobileView === 'timeline' && <Timeline />}
            {mobileView === 'inspector' && <PropertiesPanel />}
          </div>
        ) : viewportMode === 'tablet' ? (
          /* ------------------------- Tablet shell ------------------------- */
          <TabletShell />
        ) : (
          /* ------------------------ Desktop shell ------------------------ */
          <PanelGroup direction="horizontal" autoSaveId="tvr-h">
            {/* Media bin */}
            <Panel defaultSize={17} minSize={10} maxSize={32} className="border-r border-zinc-800">
              <MediaBin />
            </Panel>
            <PanelResizeHandle className="w-1 bg-zinc-800/60 transition-colors hover:bg-brand-600/50" />

            {/* Center: preview + timeline */}
            <Panel defaultSize={61} minSize={30}>
              <PanelGroup direction="vertical" autoSaveId="tvr-v">
                <Panel defaultSize={52} minSize={20}>
                  <PreviewCanvas />
                </Panel>
                <PanelResizeHandle className="h-1 bg-zinc-800/60 transition-colors hover:bg-brand-600/50" />
                <Panel defaultSize={48} minSize={25}>
                  <Timeline />
                </Panel>
              </PanelGroup>
            </Panel>

            <PanelResizeHandle className="w-1 bg-zinc-800/60 transition-colors hover:bg-brand-600/50" />
            {/* Inspector */}
            <Panel defaultSize={22} minSize={14} maxSize={36}>
              <PropertiesPanel />
            </Panel>
          </PanelGroup>
        )}
      </div>

      {viewportMode === 'compact' ? <MobileTabBar /> : null}
      {viewportMode === 'desktop' ? <StatusBar /> : null}
      <ExportDialog />
    </div>
  );
}
