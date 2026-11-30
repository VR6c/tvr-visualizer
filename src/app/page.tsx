'use client';

import dynamic from 'next/dynamic';

// The editor is a heavy client-only studio (Web Audio, WebGL canvases,
// IndexedDB) - it must never render on the server.
const EditorApp = dynamic(() => import('@/components/editor/editor-app'), {
  ssr: false,
  loading: () => (
    <div className="flex h-[100dvh] w-full flex-col items-center justify-center gap-3 bg-zinc-950 text-zinc-400">
      <div className="flex h-12 w-12 animate-pulse items-center justify-center rounded-xl bg-gradient-to-br from-violet-600 to-fuchsia-600">
        <svg viewBox="0 0 24 24" className="h-6 w-6 text-white" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2 13a2 2 0 0 0 2-2v-1a2 2 0 0 1 4 0v5a2 2 0 0 0 4 0v-3a2 2 0 0 1 4 0v1a2 2 0 0 0 2 2h2" />
        </svg>
      </div>
      <p className="text-xs tracking-widest text-zinc-500">LOADING STUDIO</p>
    </div>
  ),
});

export default function Home() {
  return <EditorApp />;
}
