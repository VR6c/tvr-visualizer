# TVR-Visualizer

A 100% client-side, zero-upload **Multi-Track Video Editor & Real-Time Audio Visualizer Studio** built with Next.js (static export), React, TypeScript, Web Audio API, and HTML5 Canvas 2D.

All media decoding, audio DSP, compositing, project persistence, and video export run locally in your browser—media files never leave your device.

## Features

- **Multi-Track Timeline Editor**
  - Supports stacked **Video / Image**, **Visualizer**, **Text / Lyrics**, and **Audio** tracks.
  - Track mute, solo (audio playback), lock, visibility toggle, and layer-stack reordering (`Bring to Front`, `Bring Forward`, `Send Backward`, `Send to Back`).
  - Split at playhead, trim start/end handles, drag across compatible tracks, duplicate, ripple delete, multi-select, magnetic snapping (to `0s`, playhead, clip edges, and beat markers), and 100-step undo/redo (`zundo`).
- **Real-Time Audio Visualizer Engine (6 Presets)**
  - **Spectrum Bars** (count, spacing, corner radius, mirrored reflection, cap dots)
  - **Radial Ring** (rotation speed, inner pulse, optional mirror)
  - **Waveform** (`Oscilloscope Line`, `Filled Area`, `Mirrored Wave`, configurable line width)
  - **Particle Field** (20–600 beat-reactive particles with radial band acceleration and shockwaves)
  - **3D Mesh** (perspective wireframe terrain scrolling FFT history)
  - **Lyric Ring (Remix VFX)** (glowing neon ring, scrolling ring text, FFT spikes, beat flash, rising fire embers)
  - Logarithmic frequency band isolation (`minHz`–`maxHz` presets: `Full Mix`, `Kick / Bass`, `Low-Mid`, `Vocals`, `Hi-Hats`, `Custom`) without altering the audible master output.
- **Audio DSP & Pitch Shifting**
  - Clip gain (`-60 dB` to `+12 dB`), fade-in / fade-out (`0s` to `10s`), playback speed (`0.1x`–`10x`), and master volume/mute.
  - **10-Band Peaking EQ** (`32 Hz` to `16 kHz`, `±18 dB`) with presets (`Flat`, `Bass Boost`, `Vocal Clarity`, `Telephone`).
  - **Keyframed Sweep Filter** (`lowpass`, `highpass`, `bandpass`, `notch`, `20 Hz`–`20 kHz` cutoff, resonance `Q`).
  - Independent semitone **Pitch Shift** (`-12` to `+12 st`) via a custom granular `AudioWorklet` (`public/pitch-worklet.js`).
  - Automatic onset **Beat Detection** for timeline markers and snapping.
- **Transform, Keyframes, FX & Transitions**
  - Keyframeable Position X/Y, Scale, Rotation, Opacity, and Filter Cutoff with `Linear`, `Ease In`, `Ease Out`, and `Ease In Out` easing, plus direct drag-to-reposition on the preview canvas, Flip H/V, and Circle/Rectangle crop.
  - **Clip Transitions** (`In` / `Out`, `0.1s`–`2.0s`): `Cross Dissolve` (In), `Fade to Black`, `Zoom In`, `Zoom Out`, `Whip Pan`, and deterministic `Glitch`.
  - **Visual FX & Color Grading**: Glow, Blur, Vignette, Film Grain, VHS Scanlines, Chromatic Aberration, Audio-Gated Camera Shake, Brightness, Contrast, Saturation, Temperature, and Hue.
  - **Audio-Reactive Binding**: Drive scale bounce on video/image and text clips from any frequency band.
- **Typography, Synced Lyrics & Built-In Demos**
  - Local font import (`.ttf`, `.otf`, `.woff`, `.woff2`) and synced lyric import (`.srt`, `.lrc`, `.vtt`).
  - Built-in **Demo beat** synthesizer (`OfflineAudioContext` 120 BPM WAV) and one-click **Load VFX Demo Scene**.
- **Local Storage & Video Export**
  - Autosave and named local project slots in IndexedDB (`idb`), plus portable `.json` project export/import.
  - Browser video export via `canvas.captureStream()` + Web Audio `MediaRecorder` at `720p`, `1080p`, `1440p`, or `4K` (`24`/`30`/`60` fps, `2–40 Mbps`, `Auto` / `MP4` / `WebM`).
- **Responsive Studio & PWA**
  - Adaptive layouts for **Desktop** (`>= 1280px`), **Tablet / Landscape Phone**, and **Compact Mobile**, plus Web App Manifest and Service Worker (`public/sw.js`).
- **Optional Local AI Bridge**
  - Inspector **AI** tab connects directly to a user-hosted local service (default `http://localhost:8000`) for `/health`, `/stems`, and `/transcribe` (auto-importing returned SRT lyrics).

## Tech Stack

- **Framework**: Next.js 16 (App Router, `output: "export"`), React 19, TypeScript 5
- **Styling & UI**: Tailwind CSS v4, shadcn/ui (Radix UI), `lucide-react`, `sonner`, `react-resizable-panels`
- **State & Storage**: Zustand, Zundo, IndexedDB (`idb`)
- **Media & Graphics**: Web Audio API (`AudioContext`, `OfflineAudioContext`, `AudioWorklet`), HTML5 Canvas 2D, `MediaRecorder`

## Getting Started

### Prerequisites

- Node.js (v20+ recommended) and `npm`

### Development

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in a modern Chromium or Safari browser.

### Static Production Build

This project is configured with `output: "export"` in `next.config.ts` and requires no backend server or database:

```bash
npm run build
```

Static assets are generated in `out/`. Deploy `out/` to Vercel or any static HTTPS host (HTTPS or `localhost` is required for `AudioWorklet` pitch shifting and PWA Service Worker registration).

### Linting

```bash
npm run lint
```

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Space` | Play / Pause |
| `S` | Split selected or active clip(s) at playhead |
| `Delete` / `Backspace` | Delete selected clip(s) |
| `Cmd/Ctrl + Z` | Undo |
| `Cmd/Ctrl + Shift + Z` or `Cmd/Ctrl + Y` | Redo |
| `Cmd/Ctrl + D` | Duplicate selected clip(s) |
| `+` / `-` | Zoom timeline in / out |
| `Left` / `Right` | Step playhead 1 frame (`Shift` + Arrow for 1 second) |

## Project Structure

```text
├── public/
│   ├── demo/pyramids-bg.jpg      # Demo scene background image
│   ├── icons/                    # PWA icons
│   ├── manifest.webmanifest      # PWA manifest
│   ├── pitch-worklet.js          # Granular AudioWorklet pitch shifter
│   └── sw.js                     # Production PWA service worker
├── src/
│   ├── app/                      # Next.js App Router entry (client-only studio)
│   ├── components/
│   │   ├── editor/               # Timeline, Preview, MediaBin, Inspector (+ inspector-fields), Export, AI Bridge
│   │   └── ui/                   # shadcn/ui primitives actually in use
│   ├── hooks/                    # Viewport mode & UI hooks
│   └── lib/
│       └── editor/               # Store, AudioEngine, Compositor, Visualizers, Exporter, IDB persistence
├── docs/
│   └── software-requirements-spec.txt
├── next.config.ts                # Static export configuration (`output: "export"`)
└── package.json
```
