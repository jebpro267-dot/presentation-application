import type {
  CameraSlot,
  CustomScreenLayout,
  LayoutRegion,
  LayoutRegionKind,
  OutputProfile,
  OutputScreen,
  OverlayItem,
  Project,
  ScripturePassage,
  Slide,
  SlideTheme,
  StudioScene,
  StudioSceneCollection,
  StudioSource,
  StudioSourceFilters,
  TimerItem,
} from "../types";

export const DEFAULT_FILTERS: StudioSourceFilters = {
  brightness: 100,
  contrast: 100,
  saturation: 100,
  blur: 0,
  grayscale: 0,
  sepia: 0,
  hueRotate: 0,
  chromaKeyEnabled: false,
  chromaKeyColor: "#00ff00",
  chromaKeySimilarity: 28,
  chromaKeySmoothness: 12,
};

export function createStudioSource(
  partial: Partial<StudioSource> & Pick<StudioSource, "kind" | "name">,
): StudioSource {
  return {
    id: crypto.randomUUID(),
    visible: true,
    locked: false,
    muted: false,
    opacity: 1,
    x: 0,
    y: 0,
    width: 1,
    height: 1,
    rotation: 0,
    fit: "cover",
    ...partial,
    filters: { ...DEFAULT_FILTERS, ...(partial.filters ?? {}) },
  };
}

export function createLayoutRegion(
  kind: LayoutRegionKind,
  overrides: Partial<LayoutRegion> = {},
): LayoutRegion {
  const baseLabel: Record<LayoutRegionKind, string> = {
    presentation: "Presentation",
    "presentation-title": "Slide Title",
    "presentation-body": "Slide Body",
    camera: "Camera Slot",
    "screen-share": "Screen Share",
    logo: "Logo",
    media: "Image / Video",
    text: "Presentation Text",
    clock: "Wall Clock",
    timer: "Timer",
    overlays: "Overlays",
    notes: "Stage Notes",
    "next-slide": "Next Slide",
    "stage-message": "Stage Alert",
    color: "Color Box",
  };
  return {
    id: crypto.randomUUID(),
    label: overrides.label ?? baseLabel[kind],
    kind,
    x: 10,
    y: 10,
    width: 45,
    height: 45,
    zIndex: 1,
    visible: true,
    locked: false,
    opacity: 1,
    rotation: 0,
    borderRadius: 0,
    padding: kind === "logo" ? 1 : 3,
    fit: kind === "logo" ? "contain" : "cover",
    textColor: "#f4f7f9",
    fontSize: 3.2,
    fontWeight: 600,
    textAlign: "center",
    verticalAlign: "center",
    showTitle: true,
    showBody: true,
    showBackground: kind === "presentation",
    showSection: false,
    clock24h: true,
    removeBg: false,
    removeBgColor: "auto",
    removeBgTolerance: 22,
    removeBgSoftness: 12,
    background:
      kind === "color"
        ? "#1e2e3d"
        : kind === "camera" || kind === "screen-share"
          ? "#0b0f16"
          : kind === "notes" || kind === "next-slide" || kind === "stage-message"
            ? "#131922e6"
            : "transparent",
    slotName: kind === "camera" ? "Camera A" : kind === "screen-share" ? "Screen A" : undefined,
    ...overrides,
  };
}

export const defaultOutputProfiles: OutputProfile[] = [
  {
    id: "profile-1080p30",
    name: "1080p 30fps · Standard",
    width: 1920,
    height: 1080,
    fps: 30,
    videoBitrateKbps: 6000,
    audioBitrateKbps: 160,
    format: "video/webm;codecs=vp9,opus",
    replayBufferSec: 30,
    canvasBg: "#000000",
  },
];

/**
 * Default blank project — zero inbuilt slides, cameras, layouts, scenes,
 * overlays, timers, themes, or scriptures. Operator builds everything cleanly.
 */
export function createBlankProject(name = "Untitled Show"): Project {
  return {
    version: 1,
    id: crypto.randomUUID(),
    name,
    updatedAt: Date.now(),
    scenes: [],
    slides: [],
    shows: [],
    activeShowId: null,
    songMeta: [],
    scriptures: [],
    themes: [],
    overlays: [],
    timers: [],
    stageMessage: { text: "", urgent: false, active: false, sentAt: 0 },
    stageMonitor: {
      theme: "dark",
      fontScale: 1,
      showClock24h: true,
      widgets: ["current", "next", "notes", "clock", "timers", "message", "status"],
      customLabel: "STAGE MONITOR",
    },
    clearState: {
      blackout: false,
      clearText: false,
      clearBackground: false,
      clearOverlays: false,
      freeze: false,
      showLogo: false,
    },
    logoText: name || "STAGEDESK",
    ptzPresets: [],
    cameraSlots: [],
    programCameraId: null,
    previewCameraId: null,
    cameraBindings: {},
    customLayouts: [],
    activeLayoutId: null,
    outputScreens: [],
    currentSceneId: "",
    liveSlideId: null,
    liveElements: { title: true, body: true, background: true, overlays: true, timer: true, logo: false },
    studioCollections: [],
    activeStudioCollectionId: "",
    studioTransition: { kind: "fade", durationMs: 400, studioMode: true },
    outputProfiles: [...defaultOutputProfiles],
    activeOutputProfileId: defaultOutputProfiles[0].id,
  };
}

/** Alias kept for clarity: new projects always start blank. */
export function createInitialProject(name = "Untitled Show"): Project {
  return createBlankProject(name);
}

/**
 * Opt-in sample show loaded ONLY when the operator explicitly clicks "Load Sample Show".
 */
export function createSampleProject(name = "Sample Live Show"): Project {
  const sampleThemes: SlideTheme[] = [
    {
      id: "sample-theme-slate",
      name: "Studio Slate",
      background: "#17252f",
      backgroundEnd: "#0f1722",
      backgroundAngle: 135,
      textColor: "#f4f7f9",
      fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif",
      fontWeight: 600,
      fontSize: 56,
      textAlign: "center",
      textShadow: true,
      layout: "center",
    },
    {
      id: "sample-theme-warm",
      name: "Warm Sanctuary",
      background: "#2e241c",
      backgroundEnd: "#171311",
      backgroundAngle: 145,
      textColor: "#fff4e0",
      fontFamily: "Georgia, 'Times New Roman', serif",
      fontWeight: 600,
      fontSize: 52,
      textAlign: "center",
      textShadow: true,
      layout: "center",
    },
  ];

  const sampleScriptures: ScripturePassage[] = [
    {
      id: "sample-psalm-23",
      translation: "KJV (Sample)",
      book: "Psalms",
      chapter: 23,
      verses: [
        { verse: 1, text: "The LORD is my shepherd; I shall not want." },
        { verse: 2, text: "He maketh me to lie down in green pastures: he leadeth me beside the still waters." },
        { verse: 3, text: "He restoreth my soul: he leadeth me in the paths of righteousness for his name's sake." },
      ],
    },
    {
      id: "sample-john-3",
      translation: "KJV (Sample)",
      book: "John",
      chapter: 3,
      verses: [
        { verse: 16, text: "For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life." },
        { verse: 17, text: "For God sent not his Son into the world to condemn the world; but that the world through him might be saved." },
      ],
    },
  ];

  const sampleCameras: CameraSlot[] = [
    { id: "sample-cam-1", name: "Main Camera", kind: "webcam", resolution: "1280x720", fps: 30, ptzPresets: [] },
    { id: "sample-cam-2", name: "Test Bars B", kind: "test-bars", resolution: "1280x720", fps: 30 },
  ];

  const sampleOverlays: OverlayItem[] = [
    {
      id: "sample-ov-lt",
      name: "Speaker Lower Third",
      kind: "lower-third",
      title: "Sample Speaker",
      subtitle: "Host · Main Stage",
      bgColor: "#111820dd",
      textColor: "#f4f7f9",
      accentColor: "#7ec4aa",
      position: "bottom-left",
      active: false,
    },
  ];

  const sampleTimers: TimerItem[] = [
    {
      id: "sample-timer-1",
      name: "Countdown",
      kind: "countdown",
      durationSec: 300,
      remainingSec: 300,
      running: false,
      startedAt: null,
      accumulatedSec: 0,
      showOnAudience: false,
      showOnStage: true,
      alertThresholdSec: 30,
    },
  ];

  const welcomeSlide: Slide = {
    id: "sample-welcome",
    kind: "slide",
    section: "Opening",
    title: "Welcome",
    body: "Everything here is editable — replace or delete freely.",
    background: "#1b362e",
    backgroundEnd: "#0d1a18",
    backgroundAngle: 135,
    textColor: "#f3f8f5",
    fontSize: 58,
    fontWeight: 600,
    textAlign: "center",
    textShadow: true,
    transition: "fade",
    transitionMs: 350,
    notes: "Sample speaker note for the Stage Monitor.",
  };

  const lyricsSlide: Slide = {
    id: "sample-song-1",
    kind: "song",
    songGroup: "Morning Light",
    section: "Chorus",
    title: "Morning Light",
    body: "Lift it up, let the signal shine\nSteady hands through the turning tide",
    background: "#20334a",
    backgroundEnd: "#131c2b",
    backgroundAngle: 145,
    textColor: "#ffffff",
    fontSize: 56,
    fontWeight: 700,
    textAlign: "center",
    textShadow: true,
    transition: "fade",
    transitionMs: 350,
  };

  const scriptureSlide: Slide = {
    id: "sample-scripture-1",
    kind: "scripture",
    section: "Reading",
    title: "Psalms 23:1-2",
    reference: "Psalms 23:1-2",
    translation: "KJV (Sample)",
    body: "1  The LORD is my shepherd; I shall not want.\n2  He maketh me to lie down in green pastures.",
    background: "#2a231c",
    backgroundEnd: "#14110f",
    textColor: "#fdf4e4",
    fontFamily: "Georgia, 'Times New Roman', serif",
    fontSize: 48,
    textAlign: "center",
    textShadow: true,
  };

  const layoutFullSlide: CustomScreenLayout = {
    id: "sample-layout-full",
    name: "Full Presentation",
    description: "Edge-to-edge slide with overlays",
    background: "#06090e",
    aspectRatio: "16:9",
    regions: [
      createLayoutRegion("presentation", { label: "Slide", x: 0, y: 0, width: 100, height: 100, zIndex: 1 }),
      createLayoutRegion("overlays", { label: "Overlays", x: 0, y: 0, width: 100, height: 100, zIndex: 2 }),
    ],
  };

  const layoutSplitCam: CustomScreenLayout = {
    id: "sample-layout-split",
    name: "Slides + Camera A",
    description: "Presentation on left, hot-swappable Camera A on right",
    background: "#0b1017",
    aspectRatio: "16:9",
    regions: [
      createLayoutRegion("presentation", { label: "Slides", x: 2, y: 5, width: 64, height: 90, zIndex: 1, borderRadius: 10 }),
      createLayoutRegion("camera", { label: "Camera A", slotName: "Camera A", x: 68, y: 12, width: 30, height: 54, zIndex: 2, borderRadius: 10, borderColor: "#334155", borderWidth: 1 }),
      createLayoutRegion("clock", { label: "Clock", x: 68, y: 72, width: 30, height: 16, zIndex: 3, background: "#111822cc", borderRadius: 8, fontSize: 3.4 }),
      createLayoutRegion("overlays", { label: "Overlays", x: 0, y: 0, width: 100, height: 100, zIndex: 4 }),
    ],
  };

  const layoutStageMon: CustomScreenLayout = {
    id: "sample-layout-stage",
    name: "Stage Monitor",
    description: "Current cue, next cue, speaker notes, timer & alert",
    background: "#080b10",
    aspectRatio: "16:9",
    regions: [
      createLayoutRegion("stage-message", { label: "Alert Banner", x: 2, y: 2, width: 76, height: 11, zIndex: 5, background: "#5a1b1dcc", borderRadius: 8, fontSize: 2.2 }),
      createLayoutRegion("clock", { label: "Clock", x: 80, y: 2, width: 18, height: 11, zIndex: 4, background: "#121822", borderRadius: 8, fontSize: 2.6 }),
      createLayoutRegion("presentation", { label: "Current Slide", x: 2, y: 16, width: 60, height: 62, zIndex: 1, showBackground: false, background: "#121720", borderRadius: 10, fontSize: 3.2 }),
      createLayoutRegion("next-slide", { label: "Next Slide", x: 64, y: 16, width: 34, height: 34, zIndex: 2, borderRadius: 10, fontSize: 2.0 }),
      createLayoutRegion("notes", { label: "Speaker Notes", x: 64, y: 53, width: 34, height: 25, zIndex: 2, borderRadius: 10, textColor: "#f6d591", fontSize: 1.8 }),
      createLayoutRegion("timer", { label: "Countdown", x: 2, y: 81, width: 96, height: 16, zIndex: 3, background: "#121720", borderRadius: 10, fontSize: 4.0, timerId: sampleTimers[0].id }),
    ],
  };

  const sampleOutputs: OutputScreen[] = [
    { id: "out-audience", name: "Main Projector", description: "Follows active live layout", layoutId: null },
    { id: "out-stage", name: "Stage Monitor", description: "Always shows Stage Monitor layout", layoutId: layoutStageMon.id },
    { id: "out-obs", name: "OBS Overlay", description: "Transparent output for OBS Browser Source", layoutId: layoutFullSlide.id, transparent: true },
  ];

  const studioScene: StudioScene = {
    id: "sample-studio-scene",
    name: "Sample Studio Scene",
    color: "#22384c",
    sources: [
      createStudioSource({ kind: "color", name: "Backdrop", color: "#142230", colorEnd: "#0b1118" }),
      createStudioSource({ kind: "slide", name: "Live Slide Layer" }),
      createStudioSource({ kind: "overlays", name: "Overlays" }),
    ],
  };

  const collection: StudioSceneCollection = {
    id: "sample-collection",
    name: "Sample Collection",
    scenes: [studioScene],
    programSceneId: studioScene.id,
    previewSceneId: studioScene.id,
  };

  return {
    ...createBlankProject(name),
    scenes: [{ id: "sample-scene-1", name: "Main View", color: "#263c52", description: "Default sample view" }],
    currentSceneId: "sample-scene-1",
    slides: [welcomeSlide, lyricsSlide, scriptureSlide],
    liveSlideId: welcomeSlide.id,
    shows: [{ id: "sample-show", name, slideIds: [welcomeSlide.id, lyricsSlide.id, scriptureSlide.id] }],
    activeShowId: "sample-show",
    scriptures: sampleScriptures,
    themes: sampleThemes,
    overlays: sampleOverlays,
    timers: sampleTimers,
    cameraSlots: sampleCameras,
    programCameraId: sampleCameras[0].id,
    previewCameraId: sampleCameras[1].id,
    cameraBindings: { "Camera A": sampleCameras[0].id },
    customLayouts: [layoutSplitCam, layoutFullSlide, layoutStageMon],
    activeLayoutId: layoutSplitCam.id,
    outputScreens: sampleOutputs,
    studioCollections: [collection],
    activeStudioCollectionId: collection.id,
  };
}
