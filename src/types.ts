export type Scene = {
  id: string;
  name: string;
  color: string;
  description: string;
};

export type SlideTransition = "cut" | "fade" | "slide" | "zoom";

export type Slide = {
  id: string;
  title: string;
  body: string;
  background: string;
  kind?: "slide" | "song" | "scripture";
  section?: string;
  songGroup?: string;
  backgroundEnd?: string;
  backgroundAngle?: number;
  mediaUrl?: string;
  mediaType?: "image" | "video";
  mediaAssetId?: string;
  mediaFit?: "cover" | "contain";
  mediaDim?: number;
  mediaBlur?: number;
  textColor?: string;
  fontSize?: number;
  fontFamily?: string;
  fontWeight?: 400 | 500 | 600 | 700 | 800;
  textShadow?: boolean;
  textBoxBg?: string;
  textAlign?: "left" | "center" | "right";
  notes?: string;
  transition?: SlideTransition;
  transitionMs?: number;
  autoAdvanceSec?: number;
  reference?: string;
  translation?: string;
  arrangementIndex?: number;
};

export type SongArrangement = {
  id: string;
  name: string;
  order: string[]; // slide IDs in playback order
};

export type SongMeta = {
  id: string;
  groupName: string;
  author?: string;
  copyright?: string;
  ccli?: string;
  key?: string;
  bpm?: number;
  tags?: string[];
  arrangements?: SongArrangement[];
  activeArrangementId?: string;
};

export type ScripturePassage = {
  id: string;
  translation: string;
  book: string;
  chapter: number;
  verses: { verse: number; text: string }[];
};

export type SlideTheme = {
  id: string;
  name: string;
  background: string;
  backgroundEnd?: string;
  backgroundAngle?: number;
  textColor: string;
  fontFamily: string;
  fontWeight: 400 | 500 | 600 | 700 | 800;
  fontSize: number;
  textAlign: "left" | "center" | "right";
  textShadow: boolean;
  textBoxBg?: string;
  layout: LiveLayout;
};

export type ShowItem = {
  id: string;
  name: string;
  date?: string;
  slideIds: string[];
  notes?: string;
};

export type OverlayItem = {
  id: string;
  name: string;
  kind: "lower-third" | "banner" | "ticker" | "logo" | "badge";
  title: string;
  subtitle?: string;
  bgColor: string;
  textColor: string;
  accentColor: string;
  position: "top-left" | "top-right" | "bottom-left" | "bottom-right" | "bottom" | "top";
  mediaUrl?: string;
  mediaAssetId?: string;
  active: boolean;
  speedSec?: number;
};

export type TimerItem = {
  id: string;
  name: string;
  kind: "countdown" | "stopwatch" | "clock" | "event-time";
  durationSec: number;
  targetTime?: string; // HH:MM local time for event-time
  remainingSec: number;
  running: boolean;
  startedAt?: number | null;
  accumulatedSec?: number;
  showOnAudience: boolean;
  showOnStage: boolean;
  alertThresholdSec?: number;
  alertMessage?: string;
};

export type StageMessage = {
  text: string;
  urgent: boolean;
  active: boolean;
  sentAt: number;
};

export type StageMonitorWidget =
  | "current"
  | "next"
  | "notes"
  | "clock"
  | "timers"
  | "message"
  | "status";

export type StageMonitorConfig = {
  theme: "dark" | "high-contrast" | "amber";
  fontScale: number;
  showClock24h: boolean;
  widgets: StageMonitorWidget[];
  customLabel: string;
};

export type LiveLayout =
  | "center"
  | "lower-third"
  | "title-only"
  | "lyrics"
  | "split"
  | "minimal";

export type LiveElements = {
  title: boolean;
  body: boolean;
  background: boolean;
  overlays?: boolean;
  timer?: boolean;
  logo?: boolean;
};

export type OutputClearState = {
  blackout: boolean;
  clearText: boolean;
  clearBackground: boolean;
  clearOverlays: boolean;
  freeze: boolean;
  showLogo: boolean;
};

export type PtzPreset = {
  id: string;
  name: string;
  pan: number;
  tilt: number;
  zoom: number;
};

export type CameraSlotKind = "webcam" | "screen" | "video-url" | "test-bars";

export type CameraSlot = {
  id: string;
  name: string;
  kind: CameraSlotKind;
  deviceId?: string;
  resolution?: "640x480" | "1280x720" | "1920x1080";
  fps?: 30 | 60;
  flipX?: boolean;
  flipY?: boolean;
  mediaUrl?: string;
  includeAudio?: boolean;
  ptzPresets?: PtzPreset[];
};

// Built-in Web Studio / Compositor types (OBS-class in-browser engine)
export type StudioSourceKind =
  | "slide"
  | "camera"
  | "screen"
  | "image"
  | "video"
  | "color"
  | "text"
  | "clock"
  | "overlays";

export type StudioSourceFilters = {
  brightness: number; // 0..200 (%)
  contrast: number; // 0..200 (%)
  saturation: number; // 0..200 (%)
  blur: number; // 0..20 (px)
  grayscale: number; // 0..100 (%)
  sepia: number; // 0..100 (%)
  hueRotate: number; // 0..360 (deg)
  chromaKeyEnabled: boolean;
  chromaKeyColor: string;
  chromaKeySimilarity: number; // 0..100
  chromaKeySmoothness: number; // 0..100
};

export type StudioSource = {
  id: string;
  name: string;
  kind: StudioSourceKind;
  visible: boolean;
  locked: boolean;
  muted: boolean;
  opacity: number; // 0..1
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  width: number; // normalized 0..1
  height: number; // normalized 0..1
  rotation: number; // degrees
  fit: "cover" | "contain" | "stretch";
  flipX?: boolean;
  flipY?: boolean;
  color?: string;
  colorEnd?: string;
  text?: string;
  textColor?: string;
  fontSize?: number;
  deviceId?: string;
  cameraId?: string;
  mediaUrl?: string;
  mediaAssetId?: string;
  filters: StudioSourceFilters;
};

export type StudioScene = {
  id: string;
  name: string;
  color: string;
  sources: StudioSource[];
};

export type StudioSceneCollection = {
  id: string;
  name: string;
  scenes: StudioScene[];
  programSceneId: string;
  previewSceneId: string;
};

export type StudioTransitionKind =
  | "cut"
  | "fade"
  | "wipe-left"
  | "wipe-right"
  | "wipe-up"
  | "zoom";

export type OutputProfile = {
  id: string;
  name: string;
  width: number;
  height: number;
  fps: 24 | 30 | 60;
  videoBitrateKbps: number;
  audioBitrateKbps: number;
  format: "video/webm;codecs=vp9,opus" | "video/webm;codecs=vp8,opus" | "video/webm" | "video/mp4";
  replayBufferSec: number;
  canvasBg: string;
};

export type MediaAssetMeta = {
  id: string;
  name: string;
  kind: "image" | "video" | "audio";
  mimeType: string;
  size: number;
  createdAt: number;
  tags?: string[];
  durationSec?: number;
};

export type AudioChannelState = {
  id: string;
  name: string;
  kind: "mic" | "screen" | "media" | "tone";
  gain: number; // 0..2
  muted: boolean;
  solo: boolean;
  pan: number; // -1..1
  compressor: boolean;
  highpass: boolean;
  level: number; // 0..1 linear RMS
  peak: number; // 0..1
  active: boolean;
};

export type BroadcastStatus = {
  recording: boolean;
  recordingPaused: boolean;
  recordingSec: number;
  recordingBytes: number;
  replayActive: boolean;
  replayBufferedSec: number;
  streaming: boolean;
  streamStatus: string;
  fpsActual: number;
  droppedFrames: number;
};

export type Project = {
  version: 1;
  id?: string;
  name: string;
  updatedAt?: number;
  scenes: Scene[];
  slides: Slide[];
  currentSceneId: string;
  liveSlideId: string | null;
  liveLayout?: LiveLayout;
  liveElements?: LiveElements;
  // Extended unified application data (all optional for full v1 compatibility)
  shows?: ShowItem[];
  activeShowId?: string | null;
  songMeta?: SongMeta[];
  scriptures?: ScripturePassage[];
  themes?: SlideTheme[];
  overlays?: OverlayItem[];
  timers?: TimerItem[];
  stageMessage?: StageMessage;
  stageMonitor?: StageMonitorConfig;
  clearState?: OutputClearState;
  logoText?: string;
  logoMediaUrl?: string;
  ptzPresets?: PtzPreset[];
  cameraSlots?: CameraSlot[];
  programCameraId?: string | null;
  previewCameraId?: string | null;
  studioCollections?: StudioSceneCollection[];
  activeStudioCollectionId?: string;
  studioTransition?: {
    kind: StudioTransitionKind;
    durationMs: number;
    studioMode: boolean;
  };
  outputProfiles?: OutputProfile[];
  activeOutputProfileId?: string;
};

export type StageState = {
  projectName: string;
  sceneName: string;
  sceneColor: string;
  slide: Slide | null;
  nextSlide?: Slide | null;
  slideNumber: number;
  slideCount: number;
  liveLayout?: LiveLayout;
  liveElements?: LiveElements;
  overlays?: OverlayItem[];
  timers?: TimerItem[];
  stageMessage?: StageMessage;
  stageMonitor?: StageMonitorConfig;
  clearState?: OutputClearState;
  logoText?: string;
  logoMediaUrl?: string;
  isRecording?: boolean;
  isStreaming?: boolean;
  updatedAt?: number;
};

export type RemoteCommand =
  | { type: "next" }
  | { type: "prev" }
  | { type: "go-slide"; slideId: string }
  | { type: "toggle-blackout" }
  | { type: "toggle-clear-text" }
  | { type: "toggle-logo" }
  | { type: "set-scene"; sceneId: string }
  | { type: "toggle-overlay"; overlayId: string }
  | { type: "request-sync" };

export type ProjectionDisplay = {
  id: number;
  label: string;
  isPrimary: boolean;
};

declare global {
  interface Window {
    stageDesk?: {
      saveProject: (
        project: Project,
      ) => Promise<{ canceled: true } | { canceled: false; filePath: string }>;
      openProject: () => Promise<
        { canceled: true } | { canceled: false; project: Project }
      >;
      openAudienceDisplay: () => Promise<void>;
      listDisplays: () => Promise<ProjectionDisplay[]>;
      openAudienceDisplayOn: (displayId: number) => Promise<void>;
      publishStage: (state: StageState) => Promise<void>;
      getPresentationBrowserSourceUrl: () => Promise<string>;
      onStageUpdate: (callback: (state: StageState) => void) => () => void;
    };
  }
}
