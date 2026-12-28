# StageDesk — Developer Architecture & Technical Reference

This document is the internal developer handbook for **StageDesk**. It catalogs every **protocol, WebSocket, REST/HTTP endpoint, Server-Sent Events (SSE) stream, Electron IPC channel, browser Web API, Node.js API, file/data format, local storage key, third-party library, and security boundary** actually implemented in this codebase — along with **how each one works**, **where it is implemented**, and **why it was chosen** over alternatives.

---

## 1. High-Level Architecture & Data Flow

```mermaid
flowchart LR
  subgraph Op["Operator Browser / Electron Window (OperatorApp)"]
    UI["8 Workspaces + Modals"]
    Hist["useUndoHistory (React State)"]
    IDB["IndexedDB (stagedesk-db)"]
    Cam["CameraHub (Singleton)"]
    Comp["StudioCompositor (Canvas2D)"]
    Aud["BroadcastAudioEngine (Web Audio)"]
    Sync["stageSync.ts"]
    ObsClient["OBSWebSocket Client (v5)"]
  end

  subgraph Outputs["Standalone Output / Remote Views (?stage=...)"]
    Audience["?stage=audience"]
    Monitor["?stage=monitor"]
    ObsOv["?stage=obs"]
    Prog["?stage=program"]
    Remote["?stage=remote"]
  end

  subgraph NodeSrv["Standalone Web Server (server/web-server.mjs)"]
    HttpApi["HTTP REST + SSE Relay (:4173)"]
  end

  subgraph ElectronShell["Optional Electron Shell"]
    Main["electron/main.cjs (IPC)"]
    StageSrv["electron/stage-server.cjs (127.0.0.1:0)"]
  end

  subgraph External["External Targets"]
    OBS["OBS Studio 28+ (:4455)"]
    WHIP["WHIP Server (WebRTC SDP)"]
  end

  UI --> Hist
  Hist <--> IDB
  Hist --> Sync
  Cam --> Comp
  Aud --> Comp
  Sync -->|"BroadcastChannel + localStorage"| Outputs
  Sync -->|"POST /api/stage"| HttpApi
  HttpApi -->|"SSE /api/stage/stream"| Outputs
  Remote -->|"BroadcastChannel / POST /api/command"| HttpApi
  HttpApi -->|"SSE /api/command/stream"| Sync
  Sync -->|"IPC stage:update"| Main
  Main --> StageSrv
  Main --> Outputs
  ObsClient <-->|"ws:// / wss:// (v5 JSON RPC)"| OBS
  Comp -->|"RTCPeerConnection + HTTP POST SDP"| WHIP
```

**Core design rule:** State lives in the operator's browser/Electron window (`OperatorApp` in `src/ui/App.tsx`). All other screens (`?stage=...`) are stateless display/remote subscribers fed by a single memoized `StageState` snapshot. Both `StudioWorkspace` and `ObsBridgeWorkspace` stay mounted permanently (toggled with `.workspace-hidden`) so recordings, active cameras, Web Audio mixing, and OBS WebSocket sessions never drop when switching tabs.

---

## 2. Program & Process Flow (End-to-End)

1. **Boot & Routing** (`index.html` → `src/main.tsx` → `src/ui/App.tsx`):
   - `main.tsx` mounts `<App />` inside `<ErrorBoundary>`.
   - `App()` reads `new URLSearchParams(window.location.search).get("stage")`.
   - If present (`audience`, `monitor`, `obs`, `program`, `remote`, or legacy `1` → defaults to `audience`), only `<StageWindow mode={...} />` renders.
   - Otherwise, `OperatorApp` mounts with a default project from `createInitialProject()`.
2. **Hydration & Persistence**:
   - `OperatorApp` calls `loadActiveProjectFromDb()`, `listProjectsFromDb()`, and `listMediaAssets()` in `src/state/storage.ts`.
   - Loaded projects pass through `hydrateProject()` (`src/state/projectValidation.ts`) to fill optional fields while keeping `version: 1` compatible with older files and Electron.
   - `rehydrateSlideMediaUrls()` resolves every slide's `mediaAssetId` back into a fresh `blob:` object URL from `IndexedDB` so Media Bin backgrounds survive reloads.
   - `hydrated` flips to `true` — only **after** this point do debounced autosave (650 ms) and `publishStageState()` run, avoiding overwriting live displays with placeholder state.
3. **Editing & Undo/Redo**:
   - All mutations go through `updateProject(updater, coalesceMs)` backed by `useUndoHistory` (`maxDepth = 40`). Rapid text edits coalesce into a single undo entry.
   - `Ctrl+Z` / `Ctrl+Shift+Z` / `Ctrl+Y` step through history (ignored inside text inputs).
4. **Live Output Fan-Out**:
   - Every change to slides, scene, layout, elements, overlays, timers, stage message, monitor settings, clear/blackout/logo flags, or recording/streaming status recomputes `StageState` via `useMemo`.
   - `publishStageState()` broadcasts that snapshot simultaneously via `BroadcastChannel`, `localStorage`, Electron IPC (if present), and `POST /api/stage` (when served over HTTP/HTTPS).
5. **Reverse Remote Commands**:
   - `?stage=remote` sends `RemoteCommand` payloads over `BroadcastChannel`, `localStorage`, and `POST /api/command`.
   - `OperatorApp` subscribes via `subscribeRemoteCommands()` and applies actions (`next`, `prev`, `go-slide`, `toggle-blackout`, `toggle-clear-text`, `toggle-logo`, `toggle-overlay`, `set-scene`, `request-sync`).
6. **Multi-Camera Sharing & Compositing**:
   - `CameraHub` (`src/media/cameraHub.ts`) holds **one** active stream/video/canvas per `CameraSlot` ID so `Cameras`, `Live Desk`, and `Studio Mixer` share feeds without Windows `"device in use"` errors.
   - `StudioCompositor` (`src/media/compositorEngine.ts`) composites active scene layers onto Preview and Program `<canvas>` elements on a `requestAnimationFrame` loop paced to the active `OutputProfile` FPS.
   - `BroadcastAudioEngine` (`src/media/audioEngine.ts`) sums all audio channels into a Web Audio master bus + `MediaStreamAudioDestinationNode`, which joins `programCanvas.captureStream(fps)` to feed `MediaRecorder` (recording + replay buffer) and WebRTC WHIP streaming.

---

## 3. Protocols Used (and Why)

| Protocol | Direction | Implementation | Why It Is Used |
| :--- | :--- | :--- | :--- |
| **HTTP / 1.1** | Client ↔ Server | `node:http` in `server/web-server.mjs` and `electron/stage-server.cjs`; browser `fetch()` | Serves the built SPA, health check, state snapshots, command ingestion, WHIP SDP POSTs, and Electron's OBS browser source page without external frameworks. |
| **Server-Sent Events (SSE)** (`text/event-stream`) | Server → Client | `server/web-server.mjs` (`/api/stage/stream`, `/api/command/stream`) + browser `EventSource` in `src/state/stageSync.ts` | Zero-dependency, native browser auto-reconnecting push channel over plain HTTP — avoids adding a WebSocket server package like `ws` while delivering sub-second LAN updates to phones, monitors, and OBS overlays. |
| **WebSocket (`ws://` / `wss://`) — OBS WebSocket v5** | Outbound Client → OBS | `obs-websocket-js` (`^5.0.8`) in `src/components/ObsBridgeWorkspace.tsx` | Official protocol built into OBS Studio 28+ for RPC commands and live event subscriptions (scenes, studio mode, filters, outputs, audio meters). Plain `ws://` is restricted to loopback; remote hosts require `wss://`. |
| **WebRTC + SDP + ICE/STUN** | Browser → Media Server | `RTCPeerConnection` in `src/media/compositorEngine.ts` (`stun:stun.l.google.com:19302`) | Standard browser transport for low-latency live audio/video egress because browsers cannot open raw TCP sockets for RTMP. |
| **WHIP (WebRTC-HTTP Ingestion Protocol)** | Browser → Ingest Endpoint | `fetch(endpointUrl, { method: "POST", headers: { "Content-Type": "application/sdp" }, body: offer.sdp })` in `src/media/compositorEngine.ts` | Standardized HTTP signaling wrapper over WebRTC supported by MediaMTX, Cloudflare Stream, LiveKit, and OBS-compatible relays. |
| **HTTP Long-Check / Polling** (Electron only) | OBS Browser Source → Embedded Server | Embedded `<script>` in `electron/stage-server.cjs` polling `GET /state?since=<version>` every 250 ms | Ultra-simple, rock-solid loopback delivery for OBS CEF browser source without SSE reconnection edge cases; returns `204` when unchanged. |
| **HTML5 BroadcastChannel** | Tab ↔ Tab (same origin) | `new BroadcastChannel("stagedesk-live-sync-v1")` in `src/state/stageSync.ts` | Instant zero-network in-memory message bus between the Operator Console and popup Audience/Stage/Remote windows, working even when served statically without `web-server.mjs`. |
| **Electron IPC** | Renderer ↔ Main Process | `contextBridge` + `ipcRenderer.invoke` / `ipcMain.handle` in `electron/preload.cjs` & `electron/main.cjs` | Secure sandboxed bridge (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`) for OS dialogs, display enumeration, fullscreen windows, and the embedded OBS server. |

---

## 4. WebSockets (Detailed)

### Built-in WebSocket Server?
**None.** StageDesk intentionally does **not** run its own WebSocket server. Cross-device web sync uses **HTTP `POST` + SSE** in `server/web-server.mjs`, which keeps dependencies at zero and works seamlessly through standard HTTP proxies.

### Outbound WebSocket Client — OBS Studio Bridge
- **File:** `src/components/ObsBridgeWorkspace.tsx`
- **Library:** `obs-websocket-js` (`^5.0.8`) implementing **OBS WebSocket Protocol v5**
- **Default Endpoint:** `ws://127.0.0.1:4455` (configurable; saved in `localStorage["stagedesk.obs.server"]`; password is **never** persisted)
- **Transport Security Check:**
  - Accepts only `ws:` or `wss:`.
  - Unencrypted `ws:` is allowed **only** on loopback hosts (`localhost`, `127.0.0.1`, `::1`, `[::1]`).
  - Remote hosts require `wss:`.
- **Event Subscription Bitmask:** `((1 << 11) - 1) | (1 << 16)`
  - Bits `0..10` (`2047`): standard OBS event categories (General, Config, Scenes, Inputs, Transitions, Filters, Outputs, SceneItems, MediaInputs, Vendors, Ui).
  - Bit `16` (`65536`): `InputVolumeMeters` (high-frequency real-time audio meter levels).
- **Events Handled:**
  - `CurrentProgramSceneChanged` → updates active program scene & reloads scene items.
  - `CurrentPreviewSceneChanged` → updates Studio Mode preview scene.
  - `InputVolumeMeters` → updates per-channel `meter` (`0..1`) levels in the OBS audio mixer.
  - `ConnectionClosed` → cleans up client ref, resets status pill, notifies operator.
- **RPC Commands Called (`client.call(...)`):**
  - *Scenes & Studio Mode:* `GetSceneList`, `SetCurrentProgramScene`, `SetCurrentPreviewScene`, `GetStudioModeEnabled`, `SetStudioModeEnabled`, `TriggerStudioModeTransition`
  - *Transitions:* `GetSceneTransitionList`, `GetCurrentSceneTransition`, `SetCurrentSceneTransition`, `SetCurrentSceneTransitionDuration`
  - *Sources / Scene Items:* `GetSceneItemList`, `SetSceneItemEnabled`, `RemoveSceneItem`, `GetInputKindList`, `GetInputList`, `CreateInput`
  - *Source Filters:* `GetSourceFilterList`, `CreateSourceFilter`, `SetSourceFilterEnabled`, `RemoveSourceFilter`
  - *Audio Mixer:* `GetInputMute`, `SetInputMute`, `GetInputVolume`, `SetInputVolume`
  - *Outputs:* `GetStreamStatus`, `StartStream`, `StopStream`, `GetRecordStatus`, `StartRecord`, `StopRecord`, `ToggleRecordPause`, `GetVirtualCamStatus`, `ToggleVirtualCam`, `GetReplayBufferStatus`, `ToggleReplayBuffer`, `SaveReplayBuffer`
  - *Profiles, Collections & Telemetry:* `GetProfileList`, `SetCurrentProfile`, `GetSceneCollectionList`, `SetCurrentSceneCollection`, `GetStats` (polled every 2000 ms for FPS, CPU %, RAM MB, skipped/total frames)
- **Browser Source Injection:**
  - Clicking **＋ StageDesk Slides** calls `CreateInput` with `inputKind: "browser_source"`, `1920x1080`, `30 fps`, pointing at Electron's loopback URL (`window.stageDesk.getPresentationBrowserSourceUrl()`) if running in desktop mode, or `getStageUrl("obs")` (`?stage=obs`) in web mode.

---

## 5. REST / HTTP Endpoints (Detailed)

### A. Standalone Web & LAN Relay Server — `server/web-server.mjs`
- **Bind Address:** `HOST` env (default `0.0.0.0`) and `PORT` env (default `4173`).
- **Why it exists:** Serves the built production SPA (`dist/`) and adds lightweight cross-device live sync + remote control across LAN devices without requiring Electron or any npm backend packages.
- **Payload limit:** `25 MB` max JSON body in `readJsonBody()`.
- **Heartbeat:** Sends SSE comment `: ping\n\n` every `20000 ms` to keep idle connections alive.

| Method & Path | Request Body / Query | Response | Behavior |
| :--- | :--- | :--- | :--- |
| `GET /health` | — | `200 application/json` | `{ ok: true, stageClients: <count>, commandClients: <count> }`. Useful for uptime checks and debugging active SSE listeners. |
| `GET /api/stage` | — | `200 application/json` | Returns the latest cached `StageState` object (`null` before first publish). |
| `POST /api/stage` | JSON `StageState` (≤ 25 MB) | `204` or `400` (`Invalid JSON`) | Replaces `latestStageState` and pushes `data: <json>\n\n` to every connected `/api/stage/stream` SSE client. |
| `GET /api/stage/stream` | — | `200 text/event-stream` | Registers an SSE listener; immediately sends current `latestStageState` if non-null, then streams updates live. |
| `POST /api/command` | JSON `RemoteCommand` | `204` or `400` (`Invalid JSON`) | Broadcasts the command to every connected `/api/command/stream` SSE client. |
| `GET /api/command/stream` | — | `200 text/event-stream` | Registers an SSE listener for remote control commands (consumed by `OperatorApp`). |
| `GET /*` | Static asset or SPA path | `200` / `403` / `503` | Serves files from `dist/` with path-traversal guard (`filePath.startsWith(DIST_DIR)`), falling back to `dist/index.html` for SPA routes/query params. Returns `503` if `dist/` has not been built yet. |

**`RemoteCommand` Union Schema (`src/types.ts`):**
- `{ type: "next" }`
- `{ type: "prev" }`
- `{ type: "go-slide", slideId: string }`
- `{ type: "toggle-blackout" }`
- `{ type: "toggle-clear-text" }`
- `{ type: "toggle-logo" }`
- `{ type: "set-scene", sceneId: string }`
- `{ type: "toggle-overlay", overlayId: string }`
- `{ type: "request-sync" }`

### B. Electron Embedded Loopback Stage Server — `electron/stage-server.cjs`
- **Bind Address:** `127.0.0.1`, port `0` (OS-assigned ephemeral port).
- **Security Headers:** `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, and strict HTML CSP:
  `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:; media-src data:;`
- **Why it exists:** Gives desktop OBS Studio a self-contained, transparent HTTP browser source URL that works offline without starting `server/web-server.mjs`.

| Method & Path | Query | Response | Behavior |
| :--- | :--- | :--- | :--- |
| `GET /` or `GET /stage` | — | `200 text/html` | Transparent HTML page rendering current slide + media, polling `/state?since=<version>` every 250 ms. |
| `GET /state` | `?since=<n>` (optional) | `200 application/json` or `204` | Returns `latestState` with header `X-Stage-Version: <stateVersion>`, or `204 No Content` if `since` matches current version. |
| Any other method | — | `405` (`Allow: GET`) | Rejects non-`GET` requests. |
| Any other path | — | `404` | Returns `Not found`. |

### C. Outbound HTTP API — WHIP Live Stream Ingest (`src/media/compositorEngine.ts`)
- **Request:** `POST <user-entered WHIP URL>`
  - Headers: `Content-Type: application/sdp` (plus `Authorization: Bearer <token>` if provided)
  - Body: local WebRTC SDP offer (`pc.localDescription.sdp`), after waiting up to `2000 ms` for ICE gathering.
- **Response:** `2xx` plain-text SDP answer passed to `pc.setRemoteDescription({ type: "answer", sdp })`; non-OK throws `WHIP server returned HTTP <status>.`.
- **Why:** Allows browser-native live broadcasting to WHIP-compatible ingest servers (MediaMTX, Cloudflare Stream, LiveKit, etc.) without a desktop app.

---

## 6. Electron IPC API (`electron/preload.cjs` & `electron/main.cjs`)

Exposed on `window.stageDesk` via `contextBridge.exposeInMainWorld` (only present inside Electron; web mode works cleanly without it):

| JS Method (`window.stageDesk.*`) | IPC Channel | Direction | Purpose |
| :--- | :--- | :--- | :--- |
| `saveProject(project)` | `project:save` | Invoke | Validates via `isProject()`, opens native OS Save dialog, writes `.stagedesk.json`. |
| `openProject()` | `project:open` | Invoke | Opens native OS Open dialog, parses JSON, validates via `isProject()`. |
| `openAudienceDisplay()` | `stage:open` | Invoke | Opens fullscreen audience window on first secondary display (falls back to primary). |
| `listDisplays()` | `stage:list-displays` | Invoke | Returns `ProjectionDisplay[]` (`id`, `label`, `isPrimary`) from Electron `screen.getAllDisplays()`. |
| `openAudienceDisplayOn(displayId)` | `stage:open-display` | Invoke | Opens or focuses a fullscreen audience window bound to a specific display ID. |
| `publishStage(state)` | `stage:update` | Invoke | Validates payload, updates `stageServer`, and pushes `stage:update` to all open audience `BrowserWindow`s. |
| `getPresentationBrowserSourceUrl()` | `stage:get-browser-source-url` | Invoke | Returns `http://127.0.0.1:<port>/stage` for OBS Browser Source creation. |
| `onStageUpdate(callback)` | `stage:update` | Event (Main → Renderer) | Subscribes to stage state updates and returns an unsubscribe cleanup function. |

**Electron Permission Handler:** `session.defaultSession.setPermissionRequestHandler` grants `media`, `camera`, and `microphone` **only** to `file:` origins or `http://127.0.0.1` / `http://localhost`.

---

## 7. Browser Web APIs Used (Everything Under the Hood)

| Web API | File(s) | How It Is Implemented & Why |
| :--- | :--- | :--- |
| **`IndexedDB`** | `src/state/storage.ts` | Database `stagedesk-db` (v1) with three object stores: `projects` (`keyPath: "id"`), `mediaMeta` (`keyPath: "id"`), and `mediaBlobs` (raw `File`/`Blob` keyed by asset UUID). Persists multiple shows and large binary images/videos/audio locally without blowing past `localStorage`'s ~5 MB limit. |
| **`localStorage`** | `storage.ts`, `stageSync.ts`, `ObsBridgeWorkspace.tsx`, `StudioWorkspace.tsx` | Stores tiny strings: active project ID (`stagedesk.activeProjectId`), JSON project fallback (`stagedesk.project.<id>`), stage hydration cache (`stagedesk.liveState.v1`), remote command trigger (`stagedesk.remoteCmd.v1` for `storage` event fallback), last OBS server URL (`stagedesk.obs.server`), and last WHIP URL (`stagedesk.whip.url`). |
| **`BroadcastChannel`** | `src/state/stageSync.ts` | Channel `stagedesk-live-sync-v1`. Delivers `{ kind: "stage", payload }` and `{ kind: "cmd", payload, nonce }` across tabs/popups on the same origin instantly. |
| **`EventSource` (SSE)** | `src/state/stageSync.ts` | Connects to `/api/stage/stream` and `/api/command/stream`. Closes cleanly on error when running under plain Vite dev server without the Node relay so it doesn't spam console retries. |
| **`navigator.mediaDevices.getUserMedia`** | `src/media/cameraHub.ts`, `src/media/audioEngine.ts` | Captures USB webcams/capture cards (with exact `deviceId`, ideal resolution/FPS, and PTZ constraints) and microphones (with `echoCancellation: false`, `noiseSuppression: false` for clean broadcast audio when `deviceId` is set). |
| **`navigator.mediaDevices.getDisplayMedia`** | `src/media/cameraHub.ts`, `src/components/StudioWorkspace.tsx` | Captures screens, app windows, or browser tabs (plus optional tab/system audio routed directly into `BroadcastAudioEngine`). Listens for track `ended` event to clean up UI state if the user stops sharing via browser chrome. |
| **`navigator.mediaDevices.enumerateDevices` & `devicechange`** | `src/media/cameraHub.ts` | Discovers all `videoinput` devices and refreshes automatically when USB cameras are plugged in or unplugged. |
| **`MediaStreamTrack.getCapabilities` / `getSettings` / `applyConstraints`** | `src/media/cameraHub.ts` | Reads and updates hardware-exposed UVC controls (`pan`, `tilt`, `zoom`, `brightness`, `contrast`, `saturation`) and enables per-camera PTZ presets. |
| **Canvas2D API (`captureStream`, `toBlob`, `filter`, `getImageData`/`putImageData`)** | `src/media/compositorEngine.ts`, `src/media/cameraHub.ts` | Powers real-time multi-layer video compositing, transitions (`fade`, `wipe-*`, `zoom`), CSS color/blur filters, pixel-level green/blue-screen chroma keying (on a compact ≤ 480 px-wide offscreen canvas for smooth FPS), SMPTE-style test bars generator, PNG snapshots, and stream export for recording/WHIP. |
| **Web Audio API (`AudioContext`, `BiquadFilterNode`, `DynamicsCompressorNode`, `GainNode`, `StereoPannerNode`, `AnalyserNode`, `MediaStreamAudioDestinationNode`)** | `src/media/audioEngine.ts` | Builds a real broadcast mixing desk per channel (`source → 90 Hz highpass → compressor → mute/solo gain → panner → analyser → master gain → limiter → master analyser → recording destination + optional speaker monitor`). Measures real-time RMS and decaying peak levels via `getByteTimeDomainData`. |
| **`MediaRecorder`** | `src/media/compositorEngine.ts` | Negotiates codecs (`vp9,opus` → `vp8,opus` → `webm` → `mp4` via `isTypeSupported`), records `1000 ms` timeslices for local pause/resume file capture and a second rolling **Replay Buffer** recorder that retains chunk 0 (container header) plus chunks within the configured `replayBufferSec` window. |
| **`RTCPeerConnection`** | `src/media/compositorEngine.ts` | Establishes WebRTC outbound media session for WHIP streaming. |
| **`FileReader` / `Blob` / `URL.createObjectURL` / `URL.revokeObjectURL`** | `storage.ts`, `exportProject.ts`, `PresentationWorkspace.tsx`, `StudioWorkspace.tsx` | Reads uploaded files as data URLs or blobs, caches object URLs per `IndexedDB` asset ID (revoking on delete), and triggers browser file downloads via ephemeral `<a download>`. |
| **`DOMParser` & `XMLSerializer`/DOM APIs** | `src/content/importSlides.ts` | Parses PowerPoint OOXML (`.pptx` slides, `.rels`, speaker notes) and Bible XML files safely with `parsererror` checks. |
| **`navigator.clipboard.writeText`** | `src/components/OutputsWorkspace.tsx` | Copies dedicated `?stage=` output URLs to the clipboard. |
| **`window.open` & `URLSearchParams`** | `src/state/stageSync.ts`, `src/ui/App.tsx` | Opens popup output windows sized per mode (`audience`/`program` `1280×720`, `monitor` `1180×680`, `remote` `430×840`) and routes standalone views via `?stage=`. |
| **`requestAnimationFrame` & CSS Keyframes** | `compositorEngine.ts`, `styles.css` | Drives frame-paced compositor rendering, slide entrance transitions (`fade`, `slide`, `zoom`), and smooth marquee announcement tickers. |
| **HTML5 Drag-and-Drop** | `src/components/PresentationWorkspace.tsx` | Drag-and-drop cue reordering in the presentation library (`draggable`, `onDragStart`, `onDragOver`, `onDrop`). |
| **`crypto.randomUUID()`** | Multiple files | Generates collision-free client-side UUIDs for slides, scenes, shows, themes, overlays, timers, camera slots, presets, and media assets. |

---

## 8. Node.js APIs Used (Server, Electron & Tests)

| Module | File(s) | Purpose |
| :--- | :--- | :--- |
| `node:http` | `server/web-server.mjs`, `electron/stage-server.cjs` | Zero-dependency HTTP/1.1 servers for static hosting, REST endpoints, SSE streams, and OBS browser source polling. |
| `node:fs` / `node:fs/promises` | `server/web-server.mjs`, `electron/main.cjs` | Streaming static files from `dist/` and reading/writing `.stagedesk.json` project files via Electron dialogs. |
| `node:path` & `node:url` | `server/web-server.mjs`, `electron/main.cjs` | Safe path resolution and ESM `__dirname` derivation (`fileURLToPath`). |
| `node:os` | `server/web-server.mjs` | Enumerates IPv4 non-internal network interfaces to print LAN URLs on startup. |
| `node:test` & `node:assert/strict` | `tests/project.test.cjs`, `tests/stage-server.test.cjs` | Built-in Node test runner (no Jest/Vitest dependency needed) invoked via `npm test`. |

---

## 9. Third-Party Libraries & Build Toolchain

| Package | Scope | Role & Why Chosen |
| :--- | :--- | :--- |
| `react` / `react-dom` (`^18.3.1`) | Runtime | Component UI architecture and memoized reactive rendering. |
| `jszip` (`^3.10.2`) | Runtime | Unpacks `.pptx` OOXML ZIP archives directly in the browser without a server-side converter. |
| `obs-websocket-js` (`^5.0.8`) | Runtime | Official MIT-licensed OBS WebSocket v5 client with typed requests and event subscriptions. |
| `typescript` (`~5.7.2`) | Dev | Strict type-checking (`strict: true`, `noFallthroughCasesInSwitch: true`) via `tsc -b`. |
| `vite` (`^6.1.0`) + `@vitejs/plugin-react` | Dev | Fast HMR dev server (`127.0.0.1:5173`) and ES module production bundler (`dist/`). |
| `electron` (`^44.7.0`) + `electron-builder` (`^26.15.3`) | Dev | Optional native desktop wrapper and Windows NSIS / macOS packager. |
| `concurrently` + `wait-on` | Dev | Orchestrates Vite + Electron startup for `npm run desktop:dev`. |

---

## 10. File & Data Formats / Schemas

- **`.stagedesk.json` (`Project` v1):** Backward-compatible JSON schema validated by `isProject()` (`electron/project.cjs`) and `isValidProject()` / `hydrateProject()` (`src/state/projectValidation.ts`). Note: `electron/project.cjs` enforces strict checks on core fields (`version === 1`, hex colors, `fontSize` `12..120`, `data:(image|video)/...;base64,` for inline `mediaUrl`, valid `currentSceneId` and `liveSlideId` references).
- **PowerPoint `.pptx` (OOXML):** Reads `ppt/slides/slideN.xml`, DrawingML namespace (`http://schemas.openxmlformats.org/drawingml/2006/main`) `<a:p>`/`<a:t>` text, `<p:bg>` `<a:srgbClr>` solid background colors, slide `.rels` (`http://schemas.openxmlformats.org/officeDocument/2006/relationships`) for `notesSlide` text, and `r:embed` images (< 5.4 MB base64).
- **ChordPro / OpenSong (`.cho`, `.chopro`, `.pro`, `.crd`, `.onsong`):** Parses `{title:}`, `{artist:}`, `{key:}`, `{tempo:}`, `{ccli:}`, `{copyright:}`, `{c:}` directives and `[Verse]`/`[Chorus]`/`[Bridge]` headers, stripping inline `[G]`/`[Am7]` chords into clean lyric slides with `SongMeta`.
- **Plain Text & Markdown (`.txt`, `.md`):** Splits on form feed (`\f`), Markdown headings (`^#{1,6}\s+`), or blank lines.
- **Bible Formats (`.json`, `.xml`, `.csv`):**
  - JSON: supports `[{ book, chapter, verse, text }]`, `[{ name, chapters: [[...]] }]`, or `{ translation, books: [...] }`.
  - XML: Zefania / simple `<BIBLEBOOK>`/`<CHAPTER>`/`<VERS>` (or lowercase `<book>`/`<chapter>`/`<verse>`).
  - CSV: `Book,Chapter,Verse,Text`.
- **Exports (`src/content/exportProject.ts`):** `.stagedesk.json`, self-contained offline `.html` deck (embedded JSON + inline keyboard viewer), `.txt` lyrics/cue sheet with private notes, `.csv` rundown spreadsheet, recorded `.webm`/`.mp4` video clips, and `.png` compositor snapshots.

---

## 11. Keyboard Shortcuts & URL Query Parameters

- **URL Query Parameters:**
  - `?stage=audience` (or legacy `?stage=1`) — Fullscreen Audience Display
  - `?stage=monitor` — Customizable Stage / Confidence Monitor
  - `?stage=obs` — Alpha-transparent OBS Browser Source overlay
  - `?stage=program` — Clean Program Mirror window
  - `?stage=remote` — Touch-friendly Mobile/Tablet Remote Control
- **Global Hotkeys (suppressed inside `<input>`, `<textarea>`, `<select>`, and `contentEditable`):**
  - `→`, `PageDown`, `Space` (also suppressed on focused `<button>` / `<a>`): Next cue live
  - `←`, `PageUp`: Previous cue live
  - `1`–`9`: Cut live to Camera Slot 1–9 (and auto-start if not a screen share)
  - `B`: Toggle Blackout
  - `C`: Toggle Clear Text
  - `L`: Toggle Logo Screen
  - `Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z` / `Ctrl/Cmd+Y`: Undo / Redo
  - `Ctrl/Cmd+S`: Save `.stagedesk.json` file
  - `?`: Toggle Keyboard Shortcuts modal

---

## 12. Security, Constraints & CORS Considerations

- **No auth/TLS on `server/web-server.mjs`:** Designed for trusted `localhost` or local event LAN networks. If exposing beyond a trusted LAN, put it behind a reverse proxy with HTTPS and authentication (note: browser `getUserMedia` / `getDisplayMedia` also require a secure context — `https://` or `localhost`/`127.0.0.1`).
- **OBS WebSocket:** Unencrypted `ws://` is blocked on non-loopback hosts; passwords are kept in React memory only and cleared after connect.
- **CORS on Canvas2D:** `StudioCompositor` and `CameraHub` set `crossOrigin = "anonymous"` **only** on cross-origin `http(s)` URLs so `blob:`/`data:` assets never fail silently, and external media servers must send CORS headers to allow canvas readback (`toBlob`, `captureStream`, chroma key `getImageData`).
- **Cross-Device `blob:` URLs:** `blob:http://127.0.0.1:4173/...` URLs created from `IndexedDB` only work on the same origin/browser. Same-origin `?stage=` popups re-resolve `mediaAssetId` via `IndexedDB`, whereas separate LAN devices (phones/tablets) can only render inline `data:` URLs or external `http(s)` URLs unless a server media upload endpoint is added later.
- **Path Traversal Protection:** `server/web-server.mjs` verifies resolved static paths start with `DIST_DIR`.
- **Electron Hardening:** `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, origin-restricted camera/mic permission handler, and strict CSP on `stage-server.cjs`.

---

## 13. Scripts & Environment Notes

- `npm run web` / `npm run dev` — Vite dev server on `http://127.0.0.1:5173` (no SSE relay endpoints; uses `BroadcastChannel` + `localStorage`).
- `npm run build` — `tsc -b && vite build` → outputs `dist/`.
- `npm run web:server` — Starts `server/web-server.mjs` serving `dist/` + HTTP/SSE relay on `0.0.0.0:4173` (override with `HOST` / `PORT` env vars).
- `npm start` — Builds `dist/` then starts `server/web-server.mjs`.
- `npm test` — Runs `node --test` against `tests/project.test.cjs` and `tests/stage-server.test.cjs`.
- `npm run desktop:dev` / `npm run desktop` — Launches optional Electron shell (note: in shells spawned by Electron-based editors, unset `ELECTRON_RUN_AS_NODE` first so Electron launches in GUI mode).
- `npm run package:win` / `npm run package:mac` — Builds installer packages via `electron-builder`.
- **Windows PowerShell tip:** If execution policy blocks `npm.ps1`, invoke `npm.cmd`.

---

## 14. Not Yet Implemented (Planned / Extension Points)

These protocols and backend capabilities are **not** present today and represent natural next milestones if needed:

- **Raw RTMP / SRT Egress:** Browsers cannot open raw TCP/UDP sockets; streaming directly to YouTube/Twitch requires either a WHIP-to-RTMP relay (e.g., MediaMTX) or controlling external OBS via the OBS Bridge.
- **Custom WebSocket Server / Multi-User Auth / Cloud DB:** `server/web-server.mjs` is currently stateless in-memory relay + static hosting with no user accounts, room IDs, or persistent server database.
- **LAN Media Streaming Endpoint:** Adding `POST /api/media` + `GET /api/media/:id` in `server/web-server.mjs` would let LAN devices display Media Bin videos/images uploaded on the operator machine.
- **Phone-as-Camera (WebRTC Ingress):** A `?stage=camera` sender streaming over WebRTC into `CameraHub` (requires HTTPS on LAN for mobile `getUserMedia`).
- **Hardware Production Protocols:** No **NDI**, **VISCA-over-IP / serial PTZ**, **OSC**, **MIDI**, **Art-Net/DMX**, **ATEM protocol**, or **Stream Deck native plugin** (though `server/web-server.mjs`'s `POST /api/command` can already be triggered by Companion/curl/webhooks!).
- **Service Worker / PWA Offline Manifest:** Adding a manifest and service worker would make StageDesk installable and fully offline-cached.
- **Full PPTX Fidelity:** Vector shapes, SmartArt, animations, embedded fonts, and slide-master layouts are not reproduced verbatim by `importSlides.ts`.

