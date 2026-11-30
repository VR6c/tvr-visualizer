'use client';

import { create } from 'zustand';
import { temporal } from 'zundo';
import { nanoid } from 'nanoid';
import {
  Asset,
  AudioDSP,
  ClipFX,
  ClipTransition,
  DEFAULT_VISUALIZER,
  Easing,
  Fps,
  Keyframe,
  FxKeyProp,
  FxKeys,
  KeyframedValue,
  Project,
  TextConfig,
  TimelineClip,
  Track,
  TrackType,
  Transform,
  VisualizerConfig,
  defaultDSP,
  defaultTransform,
  evalKeyframed,
  isFxKeyProp,
} from './types';

export type TrimEdge = 'start' | 'end';

/** Any value that can carry keyframes: Transform, the audio sweep filter cutoff, or an Effects / Color Grading value. */
export type KeyframeProp = 'x' | 'y' | 'scale' | 'rotation' | 'opacity' | 'cutoffHz' | FxKeyProp;

/** Layer-stack reorder modes. Index 0 in `project.tracks` is the front-most layer. */
export type TrackOrderMode = 'front' | 'back' | 'forward' | 'backward';

export function newId(): string {
  return nanoid(10);
}

/**
 * Valid stacking positions for a track, keeping audio tracks grouped after
 * visual tracks (audio never renders, so it cannot sit in front of visuals).
 * Visual tracks: [0 .. firstAudioIndex - 1]. Audio tracks: [firstAudioIndex .. end].
 */
export function trackOrderBounds(tracks: Track[], trackId: string): { current: number; min: number; max: number } {
  const current = tracks.findIndex((t) => t.id === trackId);
  const firstAudio = tracks.findIndex((t) => t.type === 'audio');
  if (current === -1) return { current, min: -1, max: -1 };
  if (tracks[current].type === 'audio') {
    return { current, min: firstAudio === -1 ? 0 : firstAudio, max: tracks.length - 1 };
  }
  return { current, min: 0, max: firstAudio === -1 ? tracks.length - 1 : firstAudio - 1 };
}

export function makeTrack(type: TrackType, index: number): Track {
  const names: Record<TrackType, string> = {
    video: 'Video',
    visualizer: 'Visualizer',
    text: 'Text',
    audio: 'Audio',
  };
  return {
    id: newId(),
    type,
    name: `${names[type]} ${index}`,
    muted: false,
    solo: false,
    locked: false,
    visible: true,
    clips: [],
  };
}

function makeDefaultTracks(): Track[] {
  // Order top -> bottom. Render order is the reverse (bottom track = background).
  return [makeTrack('text', 1), makeTrack('visualizer', 1), makeTrack('video', 1), makeTrack('audio', 1)];
}

export function makeDefaultProject(): Project {
  return {
    id: newId(),
    name: 'Untitled Project',
    width: 1920,
    height: 1080,
    fps: 30,
    durationSec: 30,
    bgColor: '#0b0b0f',
    tracks: makeDefaultTracks(),
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

/** Active panel shown by the mobile single-view shell (< md viewport). */
export type MobileView = 'media' | 'preview' | 'timeline' | 'inspector';
export type PreviewQuality = 'full' | 'half' | 'quarter';
export const PREVIEW_QUALITY_SCALE: Record<PreviewQuality, number> = { full: 1, half: 0.5, quarter: 0.25 };

export interface EditorState {
  project: Project;
  assets: Asset[];

  // Transport (not undoable)
  playhead: number;
  isPlaying: boolean;
  loop: boolean;
  masterVolume: number;

  // View settings (not undoable)
  pxPerSec: number;
  snapEnabled: boolean;
  showBeats: boolean;
  rightTab: string;
  mobileView: MobileView;
  exportOpen: boolean;
  isExporting: boolean;
  exportProgress: number;
  /** Preview render resolution (does not affect export) */
  previewQuality: PreviewQuality;

  // Selection (not undoable)
  selectedClipIds: string[];
  selectedAssetId: string | null;

  // ---------- Project ----------
  setName: (name: string) => void;
  setSize: (width: number, height: number) => void;
  setFps: (fps: Fps) => void;
  setBgColor: (color: string) => void;
  setDuration: (duration: number) => void;
  loadProject: (project: Project, assets?: Asset[]) => void;
  resetProject: () => void;

  // ---------- Tracks ----------
  addTrack: (type: TrackType) => string;
  removeTrack: (trackId: string) => void;
  updateTrack: (trackId: string, patch: Partial<Track>) => void;
  /** Move a track within the layer stack. 'front'/'back' = top/bottom of its group. */
  reorderTrack: (trackId: string, mode: TrackOrderMode) => void;

  // ---------- Clips ----------
  addClip: (clip: TimelineClip) => void;
  addClipFromAsset: (assetId: string, trackId?: string, startSec?: number) => string | null;
  addVisualizerClip: (startSec?: number, durationSec?: number) => string | null;
  addTextClip: (startSec?: number, content?: string) => string | null;
  addLyricClips: (assetId: string) => number;
  updateClip: (clipId: string, patch: Partial<TimelineClip>, opts?: { silent?: boolean }) => void;
  updateTransformProp: (
    clipId: string,
    prop: keyof Pick<Transform, 'x' | 'y' | 'scale' | 'rotation' | 'opacity'>,
    value: number
  ) => void;
  updateTransformField: (clipId: string, field: 'flipH' | 'flipV' | 'crop', value: boolean | string) => void;
  updateDSP: (clipId: string, patch: Partial<AudioDSP>) => void;
  updateVisualizer: (clipId: string, patch: Partial<VisualizerConfig>) => void;
  updateText: (clipId: string, patch: Partial<TextConfig>) => void;
  updateFX: (clipId: string, patch: Partial<ClipFX>) => void;
  setClipTransition: (clipId: string, edge: 'in' | 'out', value: ClipTransition | null) => void;
  moveClip: (clipId: string, startSec: number, targetTrackId?: string) => void;
  trimClip: (clipId: string, edge: TrimEdge, timeSec: number) => void;
  splitAtPlayhead: () => void;
  splitClipAt: (clipId: string, timeSec: number) => void;
  deleteSelected: () => void;
  deleteClips: (clipIds: string[]) => void;
  duplicateSelected: () => void;
  copySelected: () => void;
  pasteAtPlayhead: () => void;
  rippleDeleteClip: (clipId: string) => void;
  selectClip: (clipId: string | null, additive?: boolean) => void;
  selectAsset: (assetId: string | null) => void;

  // ---------- Keyframes ----------
  setKeyframe: (
    clipId: string,
    prop: KeyframeProp,
    timeSec: number,
    value: number,
    easing?: Easing
  ) => void;
  removeKeyframe: (
    clipId: string,
    prop: KeyframeProp,
    timeSec: number
  ) => void;
  updateKeyframe: (
    clipId: string,
    prop: KeyframeProp,
    timeSec: number,
    patch: { timeSec?: number; value?: number; easing?: Easing }
  ) => void;

  // ---------- Assets ----------
  addAsset: (asset: Asset) => void;
  updateAsset: (assetId: string, patch: Partial<Asset>) => void;
  removeAsset: (assetId: string) => void;

  // ---------- Transport / View ----------
  setPlayhead: (t: number) => void;
  setPlaying: (playing: boolean) => void;
  setLoop: (loop: boolean) => void;
  setMasterVolume: (v: number) => void;
  setPxPerSec: (px: number) => void;
  setSnapEnabled: (v: boolean) => void;
  setShowBeats: (v: boolean) => void;
  setRightTab: (tab: string) => void;
  setMobileView: (view: MobileView) => void;
  setExportOpen: (open: boolean) => void;
  setExporting: (exporting: boolean, progress?: number) => void;
  setPreviewQuality: (q: PreviewQuality) => void;
}

function cloneKV(kv: KeyframedValue): KeyframedValue {
  return { defaultValue: kv.defaultValue, keyframes: kv.keyframes.map((k) => ({ ...k })) };
}

function touch(project: Project): Project {
  return { ...project, updatedAt: Date.now() };
}

/** Find a free gap on a track at/after the requested time. */
function resolveOverlap(track: Track, startSec: number, durationSec: number): number {
  const clips = [...track.clips].sort((a, b) => a.startSec - b.startSec);
  let start = Math.max(0, startSec);
  let placed = false;
  while (!placed) {
    placed = true;
    for (const c of clips) {
      const end = c.startSec + c.durationSec;
      if (start < end && start + durationSec > c.startSec) {
        start = end;
        placed = false;
        break;
      }
    }
  }
  return start;
}

/** Clips copied with Cmd/Ctrl+C (kept outside the store so it is not part of undo history). */
let clipClipboard: TimelineClip[] = [];

function createEditorStore() {
  return create<EditorState>()(
  temporal(
    (set, get) => ({
      project: makeDefaultProject(),
      assets: [],

      playhead: 0,
      isPlaying: false,
      loop: false,
      masterVolume: 0.9,

      pxPerSec: 80,
      snapEnabled: true,
      showBeats: true,
      rightTab: 'clip',
      mobileView: 'preview',
      exportOpen: false,
      isExporting: false,
      exportProgress: 0,
      previewQuality: 'full',

      selectedClipIds: [],
      selectedAssetId: null,

      // ---------- Project ----------
      setName: (name) => set((s) => ({ project: touch({ ...s.project, name }) })),
      setSize: (width, height) => set((s) => ({ project: touch({ ...s.project, width, height }) })),
      setFps: (fps) => set((s) => ({ project: touch({ ...s.project, fps }) })),
      setBgColor: (bgColor) => set((s) => ({ project: touch({ ...s.project, bgColor }) })),
      setDuration: (durationSec) => set((s) => ({ project: touch({ ...s.project, durationSec: Math.max(1, durationSec) }) })),
      loadProject: (project, assets) =>
        set({ project, assets: assets ?? [], playhead: 0, isPlaying: false, selectedClipIds: [] }),
      resetProject: () => set({ project: makeDefaultProject(), assets: [], playhead: 0, isPlaying: false, selectedClipIds: [] }),

      // ---------- Tracks ----------
      addTrack: (type) => {
        const id = newId();
        set((s) => {
          const tracks = [...s.project.tracks];
          const count = tracks.filter((t) => t.type === type).length + 1;
          const track: Track = { ...makeTrack(type, count), id };
          // Insert at the top of the same-type group
          let insertAt = tracks.findIndex((t) => t.type === type);
          if (insertAt === -1) {
            const firstAudio = tracks.findIndex((t) => t.type === 'audio');
            insertAt = type === 'audio' ? tracks.length : firstAudio === -1 ? tracks.length : firstAudio;
          }
          tracks.splice(insertAt, 0, track);
          return { project: touch({ ...s.project, tracks }) };
        });
        return id;
      },
      removeTrack: (trackId) =>
        set((s) => ({
          project: touch({ ...s.project, tracks: s.project.tracks.filter((t) => t.id !== trackId) }),
          selectedClipIds: s.selectedClipIds.filter((cid) => {
            const tr = s.project.tracks.find((t) => t.clips.some((c) => c.id === cid));
            return tr ? tr.id !== trackId : true;
          }),
        })),
      updateTrack: (trackId, patch) =>
        set((s) => ({
          project: touch({
            ...s.project,
            tracks: s.project.tracks.map((t) => (t.id === trackId ? { ...t, ...patch } : t)),
          }),
        })),

      reorderTrack: (trackId, mode) =>
        set((s) => {
          const bounds = trackOrderBounds(s.project.tracks, trackId);
          if (bounds.current === -1) return {};
          let target = bounds.current;
          if (mode === 'front') target = bounds.min;
          else if (mode === 'back') target = bounds.max;
          else if (mode === 'forward') target = Math.max(bounds.min, bounds.current - 1);
          else if (mode === 'backward') target = Math.min(bounds.max, bounds.current + 1);
          if (target === bounds.current || target < 0 || target >= s.project.tracks.length) return {};
          // Remove first, then insert: after removal the destination index is exact.
          const tracks = [...s.project.tracks];
          const [track] = tracks.splice(bounds.current, 1);
          tracks.splice(target, 0, track);
          return { project: touch({ ...s.project, tracks }) };
        }),

      // ---------- Clips ----------
      addClip: (clip) =>
        set((s) => ({
          project: touch({
            ...s.project,
            tracks: s.project.tracks.map((t) => (t.id === clip.trackId ? { ...t, clips: [...t.clips, clip] } : t)),
          }),
        })),

      addClipFromAsset: (assetId, trackId, startSec) => {
        const s = get();
        const asset = s.assets.find((a) => a.id === assetId);
        if (!asset) return null;
        if (asset.kind === 'font' || asset.kind === 'lyrics') return null;

        const type: TrackType = asset.kind === 'audio' ? 'audio' : 'video';
        let target = trackId ? s.project.tracks.find((t) => t.id === trackId && t.type === type) : undefined;
        if (!target) target = s.project.tracks.find((t) => t.type === type);
        if (!target) target = s.project.tracks.find((t) => t.type === type);
        if (!target) {
          const newTrackId = get().addTrack(type);
          target = get().project.tracks.find((t) => t.id === newTrackId);
        }
        if (!target) return null;

        const duration =
          asset.kind === 'image' ? 5 : Math.max(0.1, (asset.durationSec ?? 5) / 1);
        const requested = startSec ?? s.playhead;
        const start = resolveOverlap(target, requested, duration);

        const clip: TimelineClip = {
          id: newId(),
          trackId: target.id,
          assetId: asset.id,
          type: target.type,
          name: asset.name,
          startSec: start,
          durationSec: duration,
          inPointSec: 0,
          speed: 1,
          transform: defaultTransform(),
          dsp: asset.kind === 'audio' || asset.kind === 'video' ? defaultDSP() : undefined,
        };
        get().addClip(clip);
        set({ selectedClipIds: [clip.id] });
        return clip.id;
      },

      addVisualizerClip: (startSec, durationSec) => {
        const s = get();
        let target = s.project.tracks.find((t) => t.type === 'visualizer');
        if (!target) {
          const id = get().addTrack('visualizer');
          target = get().project.tracks.find((t) => t.id === id);
        }
        if (!target) return null;
        const dur = durationSec ?? Math.max(8, s.project.durationSec);
        const start = resolveOverlap(target, startSec ?? 0, dur);
        const clip: TimelineClip = {
          id: newId(),
          trackId: target.id,
          type: 'visualizer',
          name: 'Visualizer',
          startSec: start,
          durationSec: dur,
          inPointSec: 0,
          speed: 1,
          transform: defaultTransform(),
          visualizer: { ...DEFAULT_VISUALIZER, colors: [...DEFAULT_VISUALIZER.colors] },
        };
        get().addClip(clip);
        set({ selectedClipIds: [clip.id], rightTab: 'clip' });
        return clip.id;
      },

      addTextClip: (startSec, content) => {
        const s = get();
        let target = s.project.tracks.find((t) => t.type === 'text');
        if (!target) {
          const id = get().addTrack('text');
          target = get().project.tracks.find((t) => t.id === id);
        }
        if (!target) return null;
        const dur = 4;
        const start = resolveOverlap(target, startSec ?? s.playhead, dur);
        const clip: TimelineClip = {
          id: newId(),
          trackId: target.id,
          type: 'text',
          name: (content ?? 'Text').slice(0, 24),
          startSec: start,
          durationSec: dur,
          inPointSec: 0,
          speed: 1,
          transform: defaultTransform(),
          text: {
            content: content ?? 'Double-click to edit',
            fontFamily: 'geist-sans',
            fontSize: 64,
            color: '#ffffff',
            bold: true,
            italic: false,
            align: 'center',
            strokeColor: '#000000',
            strokeWidth: 0,
            shadowBlur: 8,
            bgColor: 'transparent',
            bgPadding: 12,
            gradient: false,
            gradientColor: '#e879f9',
          },
        };
        get().addClip(clip);
        set({ selectedClipIds: [clip.id], rightTab: 'clip' });
        return clip.id;
      },

      addLyricClips: (assetId) => {
        const s = get();
        const asset = s.assets.find((a) => a.id === assetId);
        if (!asset?.textItems?.length) return 0;
        let target = s.project.tracks.find((t) => t.type === 'text');
        if (!target) {
          const id = get().addTrack('text');
          target = get().project.tracks.find((t) => t.id === id);
        }
        if (!target) return 0;
        const base = s.playhead;
        const clips: TimelineClip[] = asset.textItems.map((item) => ({
          id: newId(),
          trackId: target!.id,
          assetId: asset.id,
          type: 'text',
          name: item.text.slice(0, 24),
          startSec: resolveOverlap(target!, base + item.startSec, Math.max(0.4, item.endSec - item.startSec)),
          durationSec: Math.max(0.4, item.endSec - item.startSec),
          inPointSec: 0,
          speed: 1,
          transform: defaultTransform(),
        }));
        // Proper text config
        for (const c of clips) {
          c.text = {
            content: c.name,
            fontFamily: 'geist-sans',
            fontSize: 56,
            color: '#ffffff',
            bold: true,
            italic: false,
            align: 'center',
            strokeColor: '#000000',
            strokeWidth: 2,
            shadowBlur: 6,
            bgColor: 'transparent',
            bgPadding: 10,
            gradient: false,
            gradientColor: '#e879f9',
          };
        }
        set((st) => ({
          project: touch({
            ...st.project,
            tracks: st.project.tracks.map((t) =>
              t.id === target!.id ? { ...t, clips: [...t.clips, ...clips] } : t
            ),
          }),
        }));
        return clips.length;
      },

      updateClip: (clipId, patch) =>
        set((s) => ({
          project: touch({
            ...s.project,
            tracks: s.project.tracks.map((t) => ({
              ...t,
              clips: t.clips.map((c) => (c.id === clipId ? { ...c, ...patch } : c)),
            })),
          }),
        })),

      updateTransformProp: (clipId, prop, value) =>
        set((s) => ({
          project: touch({
            ...s.project,
            tracks: s.project.tracks.map((t) => ({
              ...t,
              clips: t.clips.map((c) =>
                c.id === clipId ? { ...c, transform: { ...c.transform, [prop]: { ...c.transform[prop], defaultValue: value } } } : c
              ),
            })),
          }),
        })),

      updateTransformField: (clipId, field, value) =>
        set((s) => ({
          project: touch({
            ...s.project,
            tracks: s.project.tracks.map((t) => ({
              ...t,
              clips: t.clips.map((c) =>
                c.id === clipId ? { ...c, transform: { ...c.transform, [field]: value } } : c
              ),
            })),
          }),
        })),

      updateDSP: (clipId, patch) =>
        set((s) => ({
          project: touch({
            ...s.project,
            tracks: s.project.tracks.map((t) => ({
              ...t,
              clips: t.clips.map((c) =>
                c.id === clipId && c.dsp ? { ...c, dsp: { ...c.dsp, ...patch } } : c
              ),
            })),
          }),
        })),

      updateVisualizer: (clipId, patch) =>
        set((s) => ({
          project: touch({
            ...s.project,
            tracks: s.project.tracks.map((t) => ({
              ...t,
              clips: t.clips.map((c) =>
                c.id === clipId && c.type === 'visualizer'
                  ? { ...c, visualizer: { ...DEFAULT_VISUALIZER, ...(c.visualizer ?? {}), ...patch } }
                  : c
              ),
            })),
          }),
        })),

      updateText: (clipId, patch) =>
        set((s) => ({
          project: touch({
            ...s.project,
            tracks: s.project.tracks.map((t) => ({
              ...t,
              clips: t.clips.map((c) =>
                c.id === clipId && c.text ? { ...c, text: { ...c.text, ...patch } } : c
              ),
            })),
          }),
        })),

      updateFX: (clipId, patch) =>
        set((s) => ({
          project: touch({
            ...s.project,
            tracks: s.project.tracks.map((t) => ({
              ...t,
              clips: t.clips.map((c) =>
                c.id === clipId ? { ...c, fx: { ...(c.fx ?? DEFAULT_FX_LOCAL()), ...patch } } : c
              ),
            })),
          }),
        })),

      setClipTransition: (clipId, edge, value) =>
        set((s) => ({
          project: touch({
            ...s.project,
            tracks: s.project.tracks.map((t) => ({
              ...t,
              clips: t.clips.map((c) => {
                if (c.id !== clipId) return c;
                const next: TimelineClip = { ...c };
                if (edge === 'in') {
                  if (value && value.type !== 'none') next.transitionIn = value;
                  else delete next.transitionIn;
                } else {
                  if (value && value.type !== 'none') next.transitionOut = value;
                  else delete next.transitionOut;
                }
                return next;
              }),
            })),
          }),
        })),

      moveClip: (clipId, startSec, targetTrackId) => {
        set((s) => {
          let moved: TimelineClip | null = null;
          let tracks = s.project.tracks;
          const srcTrack = tracks.find((t) => t.clips.some((c) => c.id === clipId));
          const clip = srcTrack?.clips.find((c) => c.id === clipId);
          if (!clip || !srcTrack) return {};
          const dstTrack = targetTrackId ? tracks.find((t) => t.id === targetTrackId) : srcTrack;
          if (!dstTrack || dstTrack.locked) return {};
          const compatible = dstTrack.type === clip.type || (clip.type === 'video' && dstTrack.type === 'video');
          if (!compatible) return {};
          const newStart = Math.max(0, startSec);
          if (dstTrack.id === srcTrack.id) {
            tracks = tracks.map((t) =>
              t.id === srcTrack.id
                ? { ...t, clips: t.clips.map((c) => (c.id === clipId ? { ...c, startSec: newStart } : c)) }
                : t
            );
          } else {
            moved = { ...clip, trackId: dstTrack.id, startSec: newStart };
            tracks = tracks.map((t) => {
              if (t.id === srcTrack.id) return { ...t, clips: t.clips.filter((c) => c.id !== clipId) };
              if (t.id === dstTrack.id) return { ...t, clips: [...t.clips, moved!] };
              return t;
            });
          }
          return { project: touch({ ...s.project, tracks }) };
        });
      },

      trimClip: (clipId, edge, timeSec) => {
        set((s) => ({
          project: touch({
            ...s.project,
            tracks: s.project.tracks.map((t) => ({
              ...t,
              clips: t.clips.map((c) => {
                if (c.id !== clipId) return c;
                if (edge === 'start') {
                  const maxShift = c.durationSec - 0.1;
                  const shift = Math.max(-c.startSec, Math.min(maxShift, timeSec - c.startSec));
                  return {
                    ...c,
                    startSec: c.startSec + shift,
                    durationSec: c.durationSec - shift,
                    inPointSec: Math.max(0, c.inPointSec + shift * c.speed),
                  };
                }
                const minDur = 0.1;
                const newDur = Math.max(minDur, timeSec - c.startSec);
                return { ...c, durationSec: newDur };
              }),
            })),
          }),
        }));
      },

      splitClipAt: (clipId, timeSec) => {
        set((s) => {
          const tracks = s.project.tracks.map((t) => {
            const clip = t.clips.find((c) => c.id === clipId);
            if (!clip) return t;
            const localT = timeSec - clip.startSec;
            if (localT <= 0.05 || localT >= clip.durationSec - 0.05) return t;
            const left: TimelineClip = splitClipKeys(
              {
                ...cloneClipSafe(clip),
                durationSec: localT,
              },
              localT,
              'left'
            );
            const right: TimelineClip = splitClipKeys(
              {
              ...cloneClipSafe(clip),
              id: newId(),
              startSec: clip.startSec + localT,
              durationSec: clip.durationSec - localT,
              inPointSec: clip.inPointSec + localT * clip.speed,
              },
              localT,
              'right'
            );
            return { ...t, clips: [...t.clips.filter((c) => c.id !== clipId), left, right] };
          });
          return { project: touch({ ...s.project, tracks }), selectedClipIds: [] };
        });
      },

      splitAtPlayhead: () => {
        const s = get();
        const t = s.playhead;
        const targets = s.selectedClipIds.length
          ? s.selectedClipIds
          : s.project.tracks.flatMap((tr) => tr.clips.filter((c) => t > c.startSec + 0.05 && t < c.startSec + c.durationSec - 0.05).map((c) => c.id));
        for (const id of targets) get().splitClipAt(id, t);
        if (targets.length) set({ selectedClipIds: [] });
      },

      deleteClips: (clipIds) =>
        set((s) => ({
          project: touch({
            ...s.project,
            tracks: s.project.tracks.map((t) => ({ ...t, clips: t.clips.filter((c) => !clipIds.includes(c.id)) })),
          }),
          selectedClipIds: [],
        })),

      deleteSelected: () => {
        const ids = get().selectedClipIds;
        if (ids.length) get().deleteClips(ids);
      },

      duplicateSelected: () => {
        const s = get();
        const ids = s.selectedClipIds;
        if (!ids.length) return;
        const newIds: string[] = [];
        set((st) => ({
          project: touch({
            ...st.project,
            tracks: st.project.tracks.map((t) => {
              const dupes = t.clips
                .filter((c) => ids.includes(c.id))
                .map((c) => {
                  const copy: TimelineClip = {
                    ...cloneClipSafe(c),
                    id: newId(),
                    startSec: c.startSec + c.durationSec,
                  };
                  newIds.push(copy.id);
                  return copy;
                });
              return dupes.length ? { ...t, clips: [...t.clips, ...dupes] } : t;
            }),
          }),
          selectedClipIds: newIds,
        }));
      },

      copySelected: () => {
        const s = get();
        const copied = s.project.tracks.flatMap((t) => t.clips.filter((c) => s.selectedClipIds.includes(c.id)));
        if (copied.length) clipClipboard = copied.map(cloneClipSafe);
      },

      pasteAtPlayhead: () => {
        if (!clipClipboard.length) return;
        const origin = Math.min(...clipClipboard.map((c) => c.startSec));
        const newIds: string[] = [];
        set((st) => {
          const tracks = st.project.tracks.map((t) => {
            const pending = clipClipboard.filter((c) => c.trackId === t.id);
            if (!pending.length || t.locked) return t;
            const clips = [...t.clips];
            for (const c of pending) {
              const startSec = resolveOverlap({ ...t, clips }, st.playhead + (c.startSec - origin), c.durationSec);
              const copy: TimelineClip = { ...cloneClipSafe(c), id: newId(), startSec };
              newIds.push(copy.id);
              clips.push(copy);
            }
            return { ...t, clips };
          });
          return newIds.length ? { project: touch({ ...st.project, tracks }), selectedClipIds: newIds } : {};
        });
      },

      rippleDeleteClip: (clipId) => {
        set((s) => {
          let gap = 0;
          let deletedStart = 0;
          const tracks = s.project.tracks.map((t) => {
            const clip = t.clips.find((c) => c.id === clipId);
            if (!clip) return t;
            gap = clip.durationSec;
            deletedStart = clip.startSec;
            const rest = t.clips
              .filter((c) => c.id !== clipId)
              .map((c) => (c.startSec >= deletedStart ? { ...c, startSec: Math.max(0, c.startSec - gap) } : c));
            return { ...t, clips: rest };
          });
          if (!gap) return {};
          return { project: touch({ ...s.project, tracks }), selectedClipIds: [] };
        });
      },

      selectClip: (clipId, additive) => {
        if (!clipId) {
          set({ selectedClipIds: [] });
          return;
        }
        set((s) => {
          if (additive) {
            return {
              selectedClipIds: s.selectedClipIds.includes(clipId)
                ? s.selectedClipIds.filter((id) => id !== clipId)
                : [...s.selectedClipIds, clipId],
            };
          }
          return { selectedClipIds: [clipId] };
        });
        set({ rightTab: 'clip' });
      },
      selectAsset: (assetId) => set({ selectedAssetId: assetId }),

      // ---------- Keyframes ----------
      setKeyframe: (clipId, prop, timeSec, value, easing = 'easeInOut') => {
        set((s) => ({
          project: touch({
            ...s.project,
            tracks: s.project.tracks.map((t) => ({
              ...t,
              clips: t.clips.map((c) => {
                if (c.id !== clipId) return c;
                if (isFxKeyProp(prop)) {
                  const fx = c.fx ?? DEFAULT_FX_LOCAL();
                  const keys = upsertKF(c.fxKeys?.[prop] ?? [], timeSec, value, easing);
                  return { ...c, fx, fxKeys: { ...c.fxKeys, [prop]: keys } };
                }
                if (prop === 'cutoffHz') {
                  if (!c.dsp?.filter) return c;
                  const kv = c.dsp.filter.cutoffHz;
                  const keyframes = upsertKF(kv.keyframes, timeSec, value, easing);
                  return { ...c, dsp: { ...c.dsp, filter: { ...c.dsp.filter, cutoffHz: { ...kv, keyframes } } } };
                }
                const kv = c.transform[prop];
                const keyframes = upsertKF(kv.keyframes, timeSec, value, easing);
                return { ...c, transform: { ...c.transform, [prop]: { ...kv, keyframes } } };
              }),
            })),
          }),
        }));
      },
      removeKeyframe: (clipId, prop, timeSec) => {
        set((s) => ({
          project: touch({
            ...s.project,
            tracks: s.project.tracks.map((t) => ({
              ...t,
              clips: t.clips.map((c) => {
                if (c.id !== clipId) return c;
                if (isFxKeyProp(prop)) {
                  const keys = (c.fxKeys?.[prop] ?? []).filter((k) => Math.abs(k.timeSec - timeSec) > 1e-4);
                  const { [prop]: _drop, ...rest } = c.fxKeys ?? {};
                  void _drop;
                  const fxKeys = keys.length ? { ...rest, [prop]: keys } : rest;
                  return { ...c, fxKeys: Object.keys(fxKeys).length ? fxKeys : undefined };
                }
                if (prop === 'cutoffHz') {
                  if (!c.dsp?.filter) return c;
                  const kv = c.dsp.filter.cutoffHz;
                  return {
                    ...c,
                    dsp: { ...c.dsp, filter: { ...c.dsp.filter, cutoffHz: { ...kv, keyframes: kv.keyframes.filter((k) => Math.abs(k.timeSec - timeSec) > 1e-4) } } },
                  };
                }
                const kv = c.transform[prop];
                return { ...c, transform: { ...c.transform, [prop]: { ...kv, keyframes: kv.keyframes.filter((k) => Math.abs(k.timeSec - timeSec) > 1e-4) } } };
              }),
            })),
          }),
        }));
      },
      updateKeyframe: (clipId, prop, timeSec, patch) => {
        set((s) => ({
          project: touch({
            ...s.project,
            tracks: s.project.tracks.map((t) => ({
              ...t,
              clips: t.clips.map((c) => {
                if (c.id !== clipId) return c;
                const apply = (kv: KeyframedValue): KeyframedValue => ({
                  ...kv,
                  keyframes: kv.keyframes.map((k) => {
                    if (Math.abs(k.timeSec - timeSec) > 1e-4) return k;
                    return {
                      timeSec: patch.timeSec ?? k.timeSec,
                      value: patch.value ?? k.value,
                      easing: patch.easing ?? k.easing,
                    };
                  }),
                });
                if (isFxKeyProp(prop)) {
                  const cur = c.fxKeys?.[prop];
                  if (!cur) return c;
                  const keys = apply({ defaultValue: 0, keyframes: cur }).keyframes.sort((a, b) => a.timeSec - b.timeSec);
                  return { ...c, fxKeys: { ...c.fxKeys, [prop]: keys } };
                }
                if (prop === 'cutoffHz') {
                  if (!c.dsp?.filter) return c;
                  return { ...c, dsp: { ...c.dsp, filter: { ...c.dsp.filter, cutoffHz: apply(c.dsp.filter.cutoffHz) } } };
                }
                const next = apply(c.transform[prop]);
                next.keyframes.sort((a, b) => a.timeSec - b.timeSec);
                return { ...c, transform: { ...c.transform, [prop]: next } };
              }),
            })),
          }),
        }));
      },

      // ---------- Assets ----------
      addAsset: (asset) => set((s) => ({ assets: [...s.assets, asset] })),
      updateAsset: (assetId, patch) =>
        set((s) => ({ assets: s.assets.map((a) => (a.id === assetId ? { ...a, ...patch } : a)) })),
      removeAsset: (assetId) => {
        const s = get();
        const clips = s.project.tracks.flatMap((t) => t.clips.filter((c) => c.assetId === assetId).map((c) => c.id));
        if (clips.length) get().deleteClips(clips);
        set((st) => ({ assets: st.assets.filter((a) => a.id !== assetId), selectedAssetId: null }));
      },

      // ---------- Transport / View ----------
      setPlayhead: (t) => set({ playhead: Math.max(0, t) }),
      setPlaying: (playing) => set({ isPlaying: playing }),
      setLoop: (loop) => set({ loop }),
      setMasterVolume: (v) => set({ masterVolume: Math.max(0, Math.min(1, v)) }),
      setPxPerSec: (px) => set({ pxPerSec: Math.max(10, Math.min(400, px)) }),
      setSnapEnabled: (v) => set({ snapEnabled: v }),
      setShowBeats: (v) => set({ showBeats: v }),
      setRightTab: (tab) => set({ rightTab: tab }),
      setMobileView: (view) => set({ mobileView: view }),
      setExportOpen: (open) => set({ exportOpen: open }),
      setPreviewQuality: (previewQuality) => set({ previewQuality }),
      setExporting: (exporting, progress) =>
        set((s) => ({ isExporting: exporting, exportProgress: progress ?? s.exportProgress })),
    }),
    {
      limit: 100,
      // Playhead / selection / view changes leave the snapshot identical; don't record them as undo steps
      equality: (past, current) => JSON.stringify(past) === JSON.stringify(current),
      partialize: (state) => {
        // Only persist undoable data (deep-cloned to freeze snapshots)
        const snap = JSON.parse(JSON.stringify({ project: state.project, assets: state.assets.map(stripRuntime) }));
        return snap;
      },
    }
  )
  );
}

/**
 * Keep the store instance across React Fast Refresh (dev only) so editing code
 * never resets project state - which previously let the autosave overwrite a
 * saved project with a blank one.
 */
const storeRef = globalThis as unknown as { __tvrEditorStore?: ReturnType<typeof createEditorStore> };
export const useEditor = storeRef.__tvrEditorStore ?? createEditorStore();
if (process.env.NODE_ENV !== 'production') {
  if (storeRef.__tvrEditorStore) {
    // A hot-reloaded store predates newly added actions/fields: copy only the missing ones (project data is untouched)
    const current = useEditor.getState() as unknown as Record<string, unknown>;
    const fresh = createEditorStore().getState() as unknown as Record<string, unknown>;
    const missing: Record<string, unknown> = {};
    for (const key of Object.keys(fresh)) if (!(key in current)) missing[key] = fresh[key];
    if (Object.keys(missing).length) useEditor.setState(missing as never);
  }
  storeRef.__tvrEditorStore = useEditor;
}

function DEFAULT_FX_LOCAL() {
  return {
    glow: 0,
    blur: 0,
    vignette: 0,
    grain: 0,
    vhs: 0,
    chroma: 0,
    shake: 0,
    shakeAudioGate: 0.5,
    grade: { brightness: 100, contrast: 100, saturation: 100, temperature: 0, hue: 0 },
  };
}

/** Cuts a keyframe list at clip-relative `cutT`, pinning the boundary value so each half keeps its look. */
function splitKFs(kfs: Keyframe[], cutT: number, side: 'left' | 'right'): Keyframe[] {
  if (kfs.length === 0) return kfs;
  const boundary: Keyframe = {
    timeSec: cutT,
    value: evalKeyframed({ defaultValue: kfs[0].value, keyframes: kfs }, cutT),
    easing: kfs.find((k) => k.timeSec > cutT)?.easing ?? 'linear',
  };
  const hasAtCut = kfs.some((k) => Math.abs(k.timeSec - cutT) < 1e-4);
  if (side === 'left') {
    const keep = kfs.filter((k) => k.timeSec <= cutT + 1e-4).map((k) => ({ ...k }));
    return hasAtCut || !kfs.some((k) => k.timeSec > cutT) ? keep : [...keep, boundary];
  }
  const keep = kfs.filter((k) => k.timeSec >= cutT - 1e-4).map((k) => ({ ...k, timeSec: Math.max(0, k.timeSec - cutT) }));
  return hasAtCut || !kfs.some((k) => k.timeSec < cutT) ? keep : [{ ...boundary, timeSec: 0 }, ...keep];
}

function splitClipKeys(clip: TimelineClip, cutT: number, side: 'left' | 'right'): TimelineClip {
  const tr = clip.transform;
  const split = (kv: KeyframedValue): KeyframedValue => ({ ...kv, keyframes: splitKFs(kv.keyframes, cutT, side) });
  const out: TimelineClip = {
    ...clip,
    transform: { ...tr, x: split(tr.x), y: split(tr.y), scale: split(tr.scale), rotation: split(tr.rotation), opacity: split(tr.opacity) },
  };
  if (clip.dsp?.filter) {
    out.dsp = { ...clip.dsp, filter: { ...clip.dsp.filter, cutoffHz: split(clip.dsp.filter.cutoffHz) } };
  }
  if (clip.fxKeys) {
    out.fxKeys = Object.fromEntries(
      Object.entries(clip.fxKeys).map(([k, v]) => [k, splitKFs(v, cutT, side)])
    ) as FxKeys;
  }
  return out;
}

function upsertKF(keyframes: { timeSec: number; value: number; easing: Easing }[], timeSec: number, value: number, easing: Easing) {
  const existing = keyframes.find((k) => Math.abs(k.timeSec - timeSec) < 1e-4);
  if (existing) {
    return keyframes.map((k) => (Math.abs(k.timeSec - timeSec) < 1e-4 ? { ...k, value, easing } : k));
  }
  return [...keyframes, { timeSec, value, easing }].sort((a, b) => a.timeSec - b.timeSec);
}

function cloneClipSafe(c: TimelineClip): TimelineClip {
  return {
    ...c,
    transform: {
      x: cloneKV(c.transform.x),
      y: cloneKV(c.transform.y),
      scale: cloneKV(c.transform.scale),
      rotation: cloneKV(c.transform.rotation),
      opacity: cloneKV(c.transform.opacity),
      flipH: c.transform.flipH,
      flipV: c.transform.flipV,
      crop: c.transform.crop,
    },
    dsp: c.dsp
      ? {
          ...c.dsp,
          eqBands: c.dsp.eqBands.map((b) => ({ ...b })),
          filter: c.dsp.filter
            ? { ...c.dsp.filter, cutoffHz: cloneKV(c.dsp.filter.cutoffHz) }
            : undefined,
        }
      : undefined,
    visualizer: c.visualizer ? { ...c.visualizer, colors: [...c.visualizer.colors] } : undefined,
    text: c.text ? { ...c.text } : undefined,
    fx: c.fx
      ? { ...c.fx, grade: { ...c.fx.grade }, tint: c.fx.tint ? { ...c.fx.tint } : undefined }
      : undefined,
    audioReactive: c.audioReactive ? { ...c.audioReactive } : undefined,
    cutout: c.cutout ? { ...c.cutout } : undefined,
    fxKeys: c.fxKeys
      ? (Object.fromEntries(Object.entries(c.fxKeys).map(([k, v]) => [k, v.map((kf) => ({ ...kf }))])) as FxKeys)
      : undefined,
  };
}

function stripRuntime(a: Asset) {
  const { url, ...rest } = a;
  void url;
  return rest;
}

/* ------------------ History helpers ------------------ */

export function undo() {
  useEditor.temporal.getState().undo();
}

export function redo() {
  useEditor.temporal.getState().redo();
}

export function pauseHistory() {
  useEditor.temporal.getState().pause();
}

export function resumeHistory() {
  useEditor.temporal.getState().resume();
}

export function clearHistory() {
  useEditor.temporal.getState().clear();
}

/** Convenience selector: first selected clip object */
export function useSelectedClip(): TimelineClip | null {
  return useEditor((s) => {
    const id = s.selectedClipIds[0];
    if (!id) return null;
    for (const t of s.project.tracks) {
      const c = t.clips.find((c) => c.id === id);
      if (c) return c;
    }
    return null;
  });
}
