import type { Project } from "../types";
import { defaultOutputProfiles } from "./defaultData";
import { syncScenesMirror } from "./sceneHelpers";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isValidProject(value: unknown): value is Project {
  if (!isRecord(value)) return false;
  if (value.version !== 1 || typeof value.name !== "string") return false;
  if (!Array.isArray(value.scenes) || !Array.isArray(value.slides)) return false;

  const validScenes = value.scenes.every(
    (s) =>
      isRecord(s) &&
      typeof s.id === "string" &&
      typeof s.name === "string" &&
      typeof s.color === "string" &&
      typeof s.description === "string",
  );
  if (!validScenes) return false;

  const validSlides = value.slides.every(
    (s) =>
      isRecord(s) &&
      typeof s.id === "string" &&
      typeof s.title === "string" &&
      typeof s.body === "string" &&
      typeof s.background === "string",
  );
  if (!validSlides) return false;

  if (typeof value.currentSceneId !== "string") return false;
  if (
    value.scenes.length > 0 &&
    value.currentSceneId !== "" &&
    !value.scenes.some((s) => (s as { id: string }).id === value.currentSceneId)
  ) {
    return false;
  }

  if (
    value.liveSlideId !== null &&
    (typeof value.liveSlideId !== "string" ||
      !value.slides.some((s) => (s as { id: string }).id === value.liveSlideId))
  ) {
    return false;
  }

  return true;
}

export function hydrateProject(input: Project): Project {
  const collections = input.studioCollections ?? [];
  const profiles =
    input.outputProfiles && input.outputProfiles.length > 0
      ? input.outputProfiles
      : [...defaultOutputProfiles];
  const cameraSlots = input.cameraSlots ?? [];
  const customLayouts = input.customLayouts ?? [];
  const outputScreens = input.outputScreens ?? [];

  const hydrated: Project = {
    ...input,
    id: input.id || crypto.randomUUID(),
    updatedAt: input.updatedAt || Date.now(),
    liveElements: {
      title: input.liveElements?.title ?? true,
      body: input.liveElements?.body ?? true,
      background: input.liveElements?.background ?? true,
      overlays: input.liveElements?.overlays ?? true,
      timer: input.liveElements?.timer ?? true,
      logo: input.liveElements?.logo ?? false,
    },
    shows: input.shows ?? [],
    activeShowId: input.activeShowId ?? null,
    songMeta: input.songMeta ?? [],
    scriptures: input.scriptures ?? [],
    themes: input.themes ?? [],
    overlays: input.overlays ?? [],
    timers: input.timers ?? [],
    stageMessage: input.stageMessage ?? {
      text: "",
      urgent: false,
      active: false,
      sentAt: 0,
    },
    stageMonitor: input.stageMonitor ?? {
      theme: "dark",
      fontScale: 1,
      showClock24h: true,
      widgets: ["current", "next", "notes", "clock", "timers", "message", "status"],
      customLabel: "STAGE MONITOR",
    },
    clearState: input.clearState ?? {
      blackout: false,
      clearText: false,
      clearBackground: false,
      clearOverlays: false,
      freeze: false,
      showLogo: false,
    },
    logoText: input.logoText ?? input.name ?? "STAGEDESK",
    ptzPresets: input.ptzPresets ?? [],
    cameraSlots,
    programCameraId: input.programCameraId ?? null,
    previewCameraId: input.previewCameraId ?? null,
    cameraBindings: input.cameraBindings ?? {},
    customLayouts,
    activeLayoutId:
      input.activeLayoutId && customLayouts.some((l) => l.id === input.activeLayoutId)
        ? input.activeLayoutId
        : null,
    outputScreens,
    studioCollections: collections,
    activeStudioCollectionId:
      input.activeStudioCollectionId &&
      collections.some((c) => c.id === input.activeStudioCollectionId)
        ? input.activeStudioCollectionId
        : (collections[0]?.id ?? ""),
    studioTransition: input.studioTransition ?? {
      kind: "fade",
      durationMs: 400,
      studioMode: true,
    },
    outputProfiles: profiles,
    activeOutputProfileId:
      input.activeOutputProfileId &&
      profiles.some((p) => p.id === input.activeOutputProfileId)
        ? input.activeOutputProfileId
        : profiles[0].id,
  };
  return syncScenesMirror(hydrated);
}

