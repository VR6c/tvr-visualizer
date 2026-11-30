'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Mic, Server, Split } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { newId, useEditor } from '@/lib/editor/store';
import { parseLyrics } from '@/lib/editor/media';
import type { Asset } from '@/lib/editor/types';

const BASE_KEY = 'tvr-ai-base';
const ENABLED_KEY = 'tvr-ai-enabled';
const DEFAULT_BASE = 'http://localhost:8000';

type BridgeStatus = 'online' | 'offline' | 'unknown';

export default function AIBridgePanel() {
  const audioAssets = useEditor(
    useShallow((s) => s.assets.filter((a) => a.kind === 'audio'))
  );

  const [baseUrl, setBaseUrl] = useState<string>(() =>
    typeof window !== 'undefined' ? localStorage.getItem(BASE_KEY) ?? DEFAULT_BASE : DEFAULT_BASE
  );
  const [enabled, setEnabled] = useState<boolean>(
    () => typeof window !== 'undefined' && localStorage.getItem(ENABLED_KEY) === '1'
  );
  const [selectedAssetId, setSelectedAssetId] = useState<string>('');
  const [status, setStatus] = useState<BridgeStatus>('unknown');

  const cleanBase = baseUrl.replace(/\/+$/, '');
  const selected = audioAssets.find((a) => a.id === selectedAssetId) ?? audioAssets[0];

  const [checkedUrl, setCheckedUrl] = useState(cleanBase);
  if (checkedUrl !== cleanBase) {
    setCheckedUrl(cleanBase);
    setStatus('unknown');
  }

  // Health check: degrade gracefully - most sandboxes will block this and show Offline.
  useEffect(() => {
    let active = true;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2000);
    fetch(`${cleanBase}/health`, { signal: ctrl.signal })
      .then((res) => {
        if (active) setStatus(res.ok ? 'online' : 'offline');
      })
      .catch(() => {
        if (active) setStatus('offline');
      });
    return () => {
      active = false;
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [cleanBase]);

  const updateBase = (v: string) => {
    setBaseUrl(v);
    try {
      localStorage.setItem(BASE_KEY, v);
    } catch {
      /* storage unavailable */
    }
  };

  const updateEnabled = (v: boolean) => {
    setEnabled(v);
    try {
      localStorage.setItem(ENABLED_KEY, v ? '1' : '0');
    } catch {
      /* storage unavailable */
    }
  };

  const bridgeUnavailable = () => {
    toast.error(`AI bridge unavailable at ${cleanBase} - start the local Docker service first`);
  };

  const runStems = async () => {
    if (!selected) return;
    try {
      const res = await fetch(`${cleanBase}/stems`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assetId: selected.id, name: selected.name }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      toast.success('Stem separation started - stems appear as new assets when ready');
    } catch {
      bridgeUnavailable();
    }
  };

  const runTranscribe = async () => {
    if (!selected) return;
    try {
      const res = await fetch(`${cleanBase}/transcribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assetId: selected.id, name: selected.name }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      toast.success('Transcription started - lyrics will appear when ready');
      const data = (await res.json().catch(() => null)) as { srt?: string } | null;
      if (data && typeof data.srt === 'string' && data.srt.trim().length > 0) {
        const items = parseLyrics(data.srt, 'whisper.srt');
        if (items.length > 0) {
          const asset: Asset = {
            id: newId(),
            name: 'Transcription.srt',
            kind: 'lyrics',
            mimeType: 'application/x-subrip',
            sizeBytes: data.srt.length,
            textItems: items,
            durationSec: items[items.length - 1]?.endSec ?? 0,
            persisted: false,
          };
          useEditor.getState().addAsset(asset);
          toast.success('Transcription ready - lyrics asset added to the media bin');
        }
      }
    } catch {
      bridgeUnavailable();
    }
  };

  const statusColor =
    status === 'online' ? 'bg-emerald-400' : status === 'offline' ? 'bg-red-400' : 'bg-zinc-500';
  const statusLabel = status === 'online' ? 'Connected' : status === 'offline' ? 'Offline' : 'Unknown';

  return (
    <div className="space-y-4 text-sm">
      {/* Info */}
      <Alert className="border-zinc-800 bg-zinc-900/60 text-zinc-300">
        <Server className="h-4 w-4 text-brand-400" aria-hidden="true" />
        <AlertTitle className="text-xs font-medium text-zinc-200">Local AI bridge</AlertTitle>
        <AlertDescription className="text-[11px] leading-4 text-zinc-400">
          Connect a local Docker service (Demucs + Faster-Whisper) to split stems and auto-transcribe
          lyrics. Media never leaves your machine.
        </AlertDescription>
      </Alert>

      {/* Base URL + enable toggle */}
      <section className="space-y-2">
        <div className="space-y-1.5">
          <Label htmlFor="ai-base" className="text-[11px] text-zinc-500">
            Service base URL
          </Label>
          <div className="flex items-center gap-2">
            <Input
              id="ai-base"
              value={baseUrl}
              onChange={(e) => updateBase(e.target.value)}
              placeholder={DEFAULT_BASE}
              className="h-7 min-w-0 flex-1 border-zinc-800 bg-zinc-950 text-xs [@media(pointer:coarse)]:h-9"
            />
            <div className="flex shrink-0 items-center gap-1.5">
              <Switch id="ai-enabled" checked={enabled} onCheckedChange={updateEnabled} />
              <Label htmlFor="ai-enabled" className="text-[11px] text-zinc-400">
                Enable
              </Label>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
          <span aria-hidden="true" className={`h-2 w-2 rounded-full ${statusColor}`} />
          <span>{statusLabel}</span>
        </div>
      </section>

      {/* Separate stems */}
      <section className="space-y-2 rounded-lg border border-zinc-800 bg-zinc-900/60 p-3">
        <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-200">
          <Split className="h-3.5 w-3.5 text-brand-300" aria-hidden="true" />
          Separate stems
        </div>
        <Select value={selected?.id ?? ''} onValueChange={setSelectedAssetId}>
          <SelectTrigger
            disabled={audioAssets.length === 0}
            className="h-7 w-full border-zinc-800 bg-zinc-950 text-xs [@media(pointer:coarse)]:h-9"
            aria-label="Audio asset for stem separation"
          >
            <SelectValue placeholder="No audio assets" />
          </SelectTrigger>
          <SelectContent className="max-h-48 border-zinc-800 bg-zinc-900">
            {audioAssets.map((a) => (
              <SelectItem key={a.id} value={a.id} className="text-xs">
                {a.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          variant="secondary"
          size="sm"
          className="h-7 w-full text-xs [@media(pointer:coarse)]:h-10"
          disabled={!enabled || !selected}
          onClick={() => void runStems()}
        >
          Run separation
        </Button>
      </section>

      {/* Transcribe lyrics */}
      <section className="space-y-2 rounded-lg border border-zinc-800 bg-zinc-900/60 p-3">
        <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-200">
          <Mic className="h-3.5 w-3.5 text-brand-400" aria-hidden="true" />
          Transcribe lyrics
        </div>
        <Button
          variant="secondary"
          size="sm"
          className="h-7 w-full text-xs [@media(pointer:coarse)]:h-10"
          disabled={!enabled || !selected}
          onClick={() => void runTranscribe()}
        >
          Transcribe selected audio
        </Button>
        <p className="text-[10px] leading-4 text-zinc-500">
          Uses the same selected audio asset. When the service returns an SRT payload it is added to
          the media bin automatically.
        </p>
      </section>
    </div>
  );
}
