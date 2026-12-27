# StageDesk Web Studio

StageDesk is a full-fledged **web-first live presentation, worship/lyric, scripture, studio compositing, and production control application** — combining the core workflows of **FreeShow / ProPresenter**, **PowerPoint**, and **OBS Studio** in a single unified operator console. It runs standalone in any modern browser and continues to work with Electron when packaged as a desktop app.

## Workspaces

### 1. Live Desk
- Side-by-side **On Air Slides** and **Up Next** monitors with private stage notes.
- Transport controls (Previous, Next, Auto-Advance timer, search-filtered rundown).
- Instant output switches: **Blackout (`B`)**, **Clear Text (`C`)**, **Clear Background**, **Clear Overlays**, **Freeze**, **Logo Screen (`L`)**, **Clear All**, and **Restore**.
- Built-in **Live Camera Switcher** showing live thumbnails from your Cameras page — click any camera tile or press keys **`1`–`9`** to cut live.
- Quick toggles for live layouts, element visibility, persistent overlays, and private **Stage Monitor flash messages**.

### 2. Cameras (Multi-Camera Management)
- Dedicated multi-camera tally grid (**`PGM`** red / **`PVW`** green) powered by a shared `CameraHub` so one physical stream feeds Cameras, Live Desk, and Studio Mixer scenes simultaneously with zero duplicate webcam locks.
- **Auto-Detect Webcams** (USB webcams, capture cards), plus add **Screen/Window Shares** (with optional audio routed into Studio Mixer), **Video Loops / Direct URLs**, and **Color Bars Test Feeds**.
- Per-camera label, hardware device selector, resolution/FPS, mirror/flip, live **PTZ & exposure sliders** (`pan`/`tilt`/`zoom`/`brightness`/`contrast`/`saturation` when exposed by driver), **per-camera angle presets**, and one-click **`+ Scene`** to create a Studio Mixer scene from any camera.

### 3. Presentations & Library
- Unified library for **Slides**, **Songs**, **Scripture**, and **Themes**.
- Drag-and-drop cue reordering, duplicate, delete, live trigger, search, and **Undo / Redo** (`Ctrl+Z` / `Ctrl+Y`).
- **Song Studio**: grouped songs with Verse/Chorus/Bridge templates, author/key/BPM metadata, and **Arrangements** that expand into playback order.
- **Scripture Browser**: includes public-domain KJV sample chapters plus a **Bible Importer** for JSON, Zefania XML, or CSV (`Book,Chapter,Verse,Text`) files, with verse-range selection and single-slide or per-verse splitting.
- **Reusable Themes**: save styles from any cue and apply to the active slide or the entire show.
- **Rich Cue Editor**: font family, size, weight, alignment, colors, gradients + angle, text shadow, slide transitions (`cut`, `fade`, `slide`, `zoom`), auto-advance seconds, background dim/blur, speaker notes, and image/video backgrounds (upload or pick from IndexedDB Media Bin).
- **Importers**: `.pptx` (extracts slide text, background colors, speaker notes, and embedded images), ChordPro/OpenSong (`.cho`, `.chopro`, `.pro`, `.onsong`), `.txt`, and `.md`.
- **Exporters**: `.stagedesk.json`, standalone offline `.html` deck, printable `.txt` cue sheet, and `.csv` rundown.

### 3. Studio Mixer & Broadcast (In-Browser Compositor)
- Real-time **HTML5 Canvas2D Compositor** running **Studio Mode** (Preview + Program monitors, Cut, Auto-Transition, manual **T-Bar**, Fade/Cut/Wipe/Zoom transitions).
- **Scene Collections & Source Stack**: Webcam (`getUserMedia`), Screen/Window/Tab capture (`getDisplayMedia`, including system audio), StageDesk live slide layer, Overlays layer, Image, Video, Color/Gradient, Text, and Digital Clock.
- **Transforms, Filters & Chroma Key**: position/scale/opacity/rotation/flip, brightness/contrast/saturation/blur/grayscale/hue-rotate, and pixel-level green/blue-screen **Chroma Key**.
- **Web Audio API Mixer**: Mic, screen audio, media bin audio cues, and test tone with **live animated VU/peak meters**, Mute, Solo, Pan, 90 Hz High-Pass, Dynamics Compressor, Master Bus limiter, and operator monitoring.
- **Recording, Replay Buffer & Streaming**: in-browser `MediaRecorder` recording (with Pause/Resume and live byte/time counters), rolling **Replay Buffer** with one-click clip save, PNG snapshot capture, and **WebRTC WHIP** live streaming.
- **Output Profiles**: configurable resolution, FPS, video/audio bitrate, replay window, and canvas background.

### 4. Media, Timers & Overlays
- **IndexedDB Media Bin**: upload and persist images, videos, and audio cues locally across reloads. Assign to live slide backgrounds or play audio straight into the broadcast mixer.
- **Timers & Clocks**: Countdown, Stopwatch, and Count-to-Target-Time with start/pause/reset/`±1m`, urgent threshold alerts, and independent Stage / Audience visibility toggles.
- **Overlays Designer**: Lower Thirds, Scrolling News/Announcement Tickers, Badges, Banners, and Corner Logos toggled independently of slides.
- **Private Stage Message**: instant alert banner pushed exclusively to the Stage / Confidence Monitor.

### 5. OBS Studio Bridge (Optional External Control)
- Connect via WebSocket (`ws://127.0.0.1:4455` or `wss://` remote) to an external **OBS Studio 28+** instance for Studio Mode transitions, scenes, sources, **source filter CRUD**, **full audio mixer with live `InputVolumeMeters`**, Stream/Record/Pause/Virtual Cam/Replay Buffer, Profiles, Scene Collections, live FPS/CPU/memory stats, and one-click StageDesk Browser Source creation.

### 6. Multi-Screen Outputs & Mobile Remote
- Real-time synced windows powered by `BroadcastChannel`, `localStorage`, Electron IPC, and optional local Node **SSE relay** (`server/web-server.mjs`):
  - `?stage=audience` — Fullscreen audience display
  - `?stage=monitor` — Customizable Stage / Confidence Monitor (theme, font scale, 24h clock, widget toggles)
  - `?stage=obs` — Transparent overlay feed for OBS Browser Source
  - `?stage=program` — Clean program mirror
  - `?stage=remote` — Touch-friendly operator remote control

## Running as a Web Application

Requirements: Node.js 20+ and npm.

```sh
npm install

# Development server (hot reload)
npm run web

# Production build + standalone web server with LAN SSE relay
npm start
```

Open `http://127.0.0.1:5173/` (dev) or `http://127.0.0.1:4173/` (`npm start`).

## Running Tests & Desktop Mode

```sh
npm test            # Unit & stage-server tests
npm run build       # Type-check and build dist/
npm run desktop:dev # Optional Electron desktop shell
```

## Browser Platform Boundaries

- Direct raw **RTMP** TCP streaming requires an external relay or OBS Studio; in-browser live streaming uses **WebRTC WHIP** (compatible with MediaMTX, Cloudflare Stream, LiveKit, etc.) alongside the **OBS Bridge** tab.
- Vendor-specific serial **VISCA/NDI** PTZ protocols require a local bridge; the browser natively controls standard UVC camera `pan`/`tilt`/`zoom`/`brightness` exposed by your OS/driver.
- PowerPoint `.pptx` import extracts text, notes, solid backgrounds, and embedded images into editable cues; complex vector layouts, SmartArt, and animations are not reproduced verbatim.
- Built-in scripture includes public-domain KJV sample chapters only; import full licensed/public-domain Bible files in JSON, XML, or CSV format.
