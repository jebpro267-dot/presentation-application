import type { Project } from "../types";
import {
  createDefaultStudioCollections,
  defaultCameraSlots,
  defaultOutputProfiles,
  defaultOverlays,
  defaultScriptures,
  defaultThemes,
  defaultTimers,
} from "./defaultData";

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

  if (
    typeof value.currentSceneId !== "string" ||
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
  const collections =
    input.studioCollections && input.studioCollections.length > 0
      ? input.studioCollections
      : createDefaultStudioCollections();
  const profiles =
    input.outputProfiles && input.outputProfiles.length > 0
      ? input.outputProfiles
      : defaultOutputProfiles;

  return {
    ...input,
    id: input.id || crypto.randomUUID(),
    updatedAt: input.updatedAt || Date.now(),
    liveLayout: input.liveLayout ?? "center",
    liveElements: {
      title: input.liveElements?.title ?? true,
      body: input.liveElements?.body ?? true,
      background: input.liveElements?.background ?? true,
      overlays: input.liveElements?.overlays ?? true,
      timer: input.liveElements?.timer ?? true,
      logo: input.liveElements?.logo ?? false,
    },
    shows:
      input.shows && input.shows.length > 0
        ? input.shows
        : [
            {
              id: "show-main",
              name: input.name || "Main Show",
              date: new Date().toISOString().slice(0, 10),
              slideIds: input.slides.map((s) => s.id),
            },
          ],
    activeShowId: input.activeShowId ?? (input.shows?.[0]?.id ?? "show-main"),
    songMeta: input.songMeta ?? [],
    scriptures:
      input.scriptures && input.scriptures.length > 0
        ? input.scriptures
        : defaultScriptures,
    themes:
      input.themes && input.themes.length > 0 ? input.themes : defaultThemes,
    overlays: input.overlays ?? defaultOverlays,
    timers: input.timers ?? defaultTimers,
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
    logoText: input.logoText ?? "STAGEDESK",
    ptzPresets: input.ptzPresets ?? [],
    cameraSlots:
      input.cameraSlots && input.cameraSlots.length > 0
        ? input.cameraSlots
        : defaultCameraSlots,
    programCameraId:
      input.programCameraId !== undefined
        ? input.programCameraId
        : (input.cameraSlots?.[0]?.id ?? defaultCameraSlots[0].id),
    previewCameraId:
      input.previewCameraId !== undefined
        ? input.previewCameraId
        : (input.cameraSlots?.[1]?.id ?? input.cameraSlots?.[0]?.id ?? defaultCameraSlots[1].id),
    studioCollections: collections,
    activeStudioCollectionId:
      input.activeStudioCollectionId &&
      collections.some((c) => c.id === input.activeStudioCollectionId)
        ? input.activeStudioCollectionId
        : collections[0].id,
    studioTransition: input.studioTransition ?? {
      kind: "fade",
      durationMs: 450,
      studioMode: true,
    },
    outputProfiles: profiles,
    activeOutputProfileId:
      input.activeOutputProfileId &&
      profiles.some((p) => p.id === input.activeOutputProfileId)
        ? input.activeOutputProfileId
        : profiles[0].id,
  };
}

