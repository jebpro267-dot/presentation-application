import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CamerasWorkspace } from "../components/CamerasWorkspace";
import { LayoutsWorkspace } from "../components/LayoutsWorkspace";
import { LiveWorkspace } from "../components/LiveWorkspace";
import { MediaBinWorkspace } from "../components/MediaBinWorkspace";
import { Modal } from "../components/Modal";
import { ObsBridgeWorkspace } from "../components/ObsBridgeWorkspace";
import { OutputsControlWorkspace } from "../components/OutputsControlWorkspace";
import { OutputsWorkspace } from "../components/OutputsWorkspace";
import { PresentationWorkspace } from "../components/PresentationWorkspace";
import { Sidebar, type WorkspacePage } from "../components/Sidebar";
import { StageWindow, type StageMode } from "../components/StageWindows";
import { StudioWorkspace } from "../components/StudioWorkspace";
import { Topbar } from "../components/Topbar";
import {
  exportCsvRundown,
  exportHtmlDeck,
  exportTextCueSheet,
  openProjectFile,
  saveProjectFile,
} from "../content/exportProject";
import { BroadcastAudioEngine } from "../media/audioEngine";
import { cameraHub } from "../media/cameraHub";
import type { StudioCompositor } from "../media/compositorEngine";
import { createBlankProject, createSampleProject, createStudioSource } from "../state/defaultData";
import { hydrateProject } from "../state/projectValidation";
import { getActiveCollection, syncScenesMirror } from "../state/sceneHelpers";
import {
  openStageWindow,
  publishStageState,
  subscribeRemoteCommands,
} from "../state/stageSync";
import {
  deleteMediaAsset,
  deleteProjectFromDb,
  getMediaObjectUrl,
  listMediaAssets,
  listProjectsFromDb,
  loadActiveProjectFromDb,
  saveMediaAsset,
  saveProjectToDb,
} from "../state/storage";
import { useUndoHistory } from "../state/useUndoHistory";
import type {
  BroadcastStatus,
  CustomScreenLayout,
  MediaAssetMeta,
  Project,
  StageState,
} from "../types";

const EMPTY_BROADCAST: BroadcastStatus = {
  recording: false,
  recordingPaused: false,
  recordingSec: 0,
  recordingBytes: 0,
  replayActive: false,
  replayBufferedSec: 0,
  streaming: false,
  streamStatus: "Idle",
  fpsActual: 0,
  droppedFrames: 0,
};

async function rehydrateSlideMediaUrls(project: Project): Promise<Project> {
  const updatedSlides = await Promise.all(
    project.slides.map(async (slide) => {
      if (!slide.mediaAssetId) return slide;
      const freshUrl = await getMediaObjectUrl(slide.mediaAssetId);
      return freshUrl ? { ...slide, mediaUrl: freshUrl } : slide;
    }),
  );
  return { ...project, slides: updatedSlides };
}

function OperatorApp() {
  const initialProject = useMemo(() => createBlankProject(), []);
  const {
    value: project,
    set: setProjectState,
    replaceWithoutHistory,
    undo,
    redo,
    canUndo,
    canRedo,
  } = useUndoHistory<Project>(initialProject, 40);

  const [hydrated, setHydrated] = useState(false);
  const [page, setPage] = useState<WorkspacePage>("live");
  const [notice, setNotice] = useState("");
  const [isDirty, setIsDirty] = useState(false);
  const [saveLabel, setSaveLabel] = useState("Auto-saving locally");
  const [savedProjects, setSavedProjects] = useState<Project[]>([]);
  const [mediaAssets, setMediaAssets] = useState<MediaAssetMeta[]>([]);
  const [playingAudioIds, setPlayingAudioIds] = useState<string[]>([]);
  const [obsConnected, setObsConnected] = useState(false);
  const [broadcast, setBroadcast] = useState<BroadcastStatus>(EMPTY_BROADCAST);
  const [compositor, setCompositor] = useState<StudioCompositor | null>(null);
  const [activeCamCount, setActiveCamCount] = useState(0);

  const [showProjectModal, setShowProjectModal] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");

  const audioEngine = useMemo(() => new BroadcastAudioEngine(), []);
  const activeAudioEls = useRef<Map<string, HTMLAudioElement>>(new Map());
  const noticeTimerRef = useRef<number | null>(null);

  const notify = useCallback((msg: string) => {
    setNotice(msg);
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setNotice(""), 4500);
  }, []);

  // Wire CameraHub screen audio directly into the Web Audio broadcast mixer
  // and expose CameraHub on window so same-origin popup output windows share live streams
  useEffect(() => {
    window.__stageDeskCameraHub = cameraHub;
    cameraHub.setAudioHooks(
      (slotId, name, stream) => {
        audioEngine.addStreamAudio(`cam-audio-${slotId}`, name, "screen", stream);
      },
      (slotId) => {
        audioEngine.removeChannel(`cam-audio-${slotId}`);
      },
    );
    const unsub = cameraHub.subscribe(() => {
      setActiveCamCount(cameraHub.getActiveCount());
    });
    return () => {
      unsub();
      cameraHub.dispose();
    };
  }, [audioEngine]);

  // Load persisted project + media library from IndexedDB on boot
  useEffect(() => {
    let mounted = true;
    (async () => {
      const [loaded, allProjects, assets] = await Promise.all([
        loadActiveProjectFromDb(),
        listProjectsFromDb(),
        listMediaAssets(),
      ]);
      if (!mounted) return;
      if (loaded) {
        const rehydrated = await rehydrateSlideMediaUrls(hydrateProject(loaded));
        if (!mounted) return;
        replaceWithoutHistory(rehydrated);
        setSaveLabel("Saved in browser");
      }
      setSavedProjects(allProjects);
      setMediaAssets(assets);
      setHydrated(true);
    })();
    return () => {
      mounted = false;
      audioEngine.dispose();
      for (const el of activeAudioEls.current.values()) {
        el.pause();
        el.src = "";
      }
      activeAudioEls.current.clear();
    };
  }, [audioEngine, replaceWithoutHistory]);

  const updateProject = useCallback(
    (updater: (current: Project) => Project, coalesceMs = 0) => {
      setProjectState(
        (curr) => {
          const next = updater(curr);
          if (
            next.studioCollections !== curr.studioCollections ||
            next.activeStudioCollectionId !== curr.activeStudioCollectionId
          ) {
            return syncScenesMirror(next);
          }
          return next;
        },
        { coalesceMs },
      );
      setIsDirty(true);
      setSaveLabel("Saving…");
    },
    [setProjectState],
  );

  // Debounced autosave to IndexedDB
  useEffect(() => {
    if (!hydrated) return;
    const id = window.setTimeout(() => {
      saveProjectToDb(project)
        .then(() => {
          setIsDirty(false);
          setSaveLabel(`Saved ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`);
        })
        .catch(() => setSaveLabel("Save warning"));
    }, 650);
    return () => window.clearTimeout(id);
  }, [project, hydrated]);

  const currentScene = useMemo(
    () => project.scenes.find((s) => s.id === project.currentSceneId) ?? project.scenes[0],
    [project.scenes, project.currentSceneId],
  );
  const liveIndex = useMemo(
    () => project.slides.findIndex((s) => s.id === project.liveSlideId),
    [project.slides, project.liveSlideId],
  );
  const liveSlide = liveIndex >= 0 ? project.slides[liveIndex] : null;
  const nextSlide =
    liveIndex >= 0 && liveIndex < project.slides.length - 1
      ? project.slides[liveIndex + 1]
      : null;

  const activeCollection = useMemo(() => getActiveCollection(project), [project]);
  const lightweightSlides = useMemo(
    () =>
      project.slides.map((s) =>
        s.mediaUrl && s.mediaUrl.length > 200_000
          ? { ...s, mediaUrl: undefined }
          : s,
      ),
    [project.slides],
  );

  const stageState: StageState = useMemo(
    () => ({
      projectName: project.name,
      sceneName: currentScene?.name ?? "No scene",
      sceneColor: currentScene?.color ?? "#080b0f",
      slide: liveSlide,
      nextSlide,
      slides: lightweightSlides,
      slideNumber: liveIndex < 0 ? 0 : liveIndex + 1,
      slideCount: project.slides.length,
      liveLayout: project.liveLayout,
      liveElements: project.liveElements ?? {
        title: true,
        body: true,
        background: true,
        overlays: true,
        timer: true,
      },
      activeLayout:
        (project.customLayouts ?? []).find((l) => l.id === project.activeLayoutId) ?? null,
      customLayouts: project.customLayouts ?? [],
      studioScenes: activeCollection?.scenes ?? [],
      programSceneId: activeCollection?.programSceneId ?? "",
      cameraBindings: project.cameraBindings ?? {},
      cameraSlots: project.cameraSlots ?? [],
      outputScreens: project.outputScreens ?? [],
      overlays: project.overlays ?? [],
      timers: project.timers ?? [],
      stageMessage: project.stageMessage,
      stageMonitor: project.stageMonitor,
      clearState: project.clearState,
      logoText: project.logoText,
      logoMediaUrl: project.logoMediaUrl,
      isRecording: broadcast.recording,
      isStreaming: broadcast.streaming,
    }),
    [
      activeCollection,
      broadcast.recording,
      broadcast.streaming,
      currentScene,
      lightweightSlides,
      liveIndex,
      liveSlide,
      nextSlide,
      project.activeLayoutId,
      project.cameraBindings,
      project.cameraSlots,
      project.clearState,
      project.customLayouts,
      project.liveElements,
      project.liveLayout,
      project.logoMediaUrl,
      project.logoText,
      project.name,
      project.outputScreens,
      project.overlays,
      project.slides.length,
      project.stageMessage,
      project.stageMonitor,
      project.timers,
    ],
  );

  // Sync live stage state to all open displays ONLY after IndexedDB hydration
  useEffect(() => {
    if (!hydrated) return;
    publishStageState(stageState);
  }, [stageState, hydrated]);

  // Listen to Remote Control commands (?stage=remote)
  useEffect(() => {
    return subscribeRemoteCommands((cmd) => {
      if (cmd.type === "request-sync") {
        if (hydrated) publishStageState(stageState);
        return;
      }
      if (cmd.type === "next") {
        updateProject((c) => {
          const i = c.slides.findIndex((s) => s.id === c.liveSlideId);
          const next = Math.min(c.slides.length - 1, i < 0 ? 0 : i + 1);
          return c.slides[next] ? { ...c, liveSlideId: c.slides[next].id } : c;
        });
      } else if (cmd.type === "prev") {
        updateProject((c) => {
          const i = c.slides.findIndex((s) => s.id === c.liveSlideId);
          const prev = Math.max(0, i - 1);
          return c.slides[prev] ? { ...c, liveSlideId: c.slides[prev].id } : c;
        });
      } else if (cmd.type === "go-slide") {
        updateProject((c) => ({ ...c, liveSlideId: cmd.slideId }));
      } else if (cmd.type === "toggle-blackout") {
        updateProject((c) => ({
          ...c,
          clearState: {
            blackout: !c.clearState?.blackout,
            clearText: c.clearState?.clearText ?? false,
            clearBackground: c.clearState?.clearBackground ?? false,
            clearOverlays: c.clearState?.clearOverlays ?? false,
            freeze: c.clearState?.freeze ?? false,
            showLogo: false,
          },
        }));
      } else if (cmd.type === "toggle-clear-text") {
        updateProject((c) => ({
          ...c,
          clearState: {
            blackout: c.clearState?.blackout ?? false,
            clearText: !c.clearState?.clearText,
            clearBackground: c.clearState?.clearBackground ?? false,
            clearOverlays: c.clearState?.clearOverlays ?? false,
            freeze: c.clearState?.freeze ?? false,
            showLogo: c.clearState?.showLogo ?? false,
          },
        }));
      } else if (cmd.type === "toggle-logo") {
        updateProject((c) => ({
          ...c,
          clearState: {
            blackout: false,
            clearText: c.clearState?.clearText ?? false,
            clearBackground: c.clearState?.clearBackground ?? false,
            clearOverlays: c.clearState?.clearOverlays ?? false,
            freeze: c.clearState?.freeze ?? false,
            showLogo: !c.clearState?.showLogo,
          },
        }));
      } else if (cmd.type === "toggle-overlay") {
        updateProject((c) => ({
          ...c,
          overlays: (c.overlays ?? []).map((o) =>
            o.id === cmd.overlayId ? { ...o, active: !o.active } : o,
          ),
        }));
      } else if (cmd.type === "set-scene") {
        updateProject((c) => ({ ...c, currentSceneId: cmd.sceneId }));
      }
    });
  }, [stageState, hydrated, updateProject]);

  // Global keyboard shortcuts (fixes Space double-trigger on buttons + adds 1-9 camera cut!)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inField =
        target &&
        (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
      const onInteractive =
        target && ["BUTTON", "A"].includes(target.tagName);

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSaveFile();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !inField) {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y" && !inField) {
        e.preventDefault();
        redo();
        return;
      }
      if (inField) return;

      // Keys 1-9 cut directly to Camera Slot 1-9
      if (!e.ctrlKey && !e.metaKey && !e.altKey && /^[1-9]$/.test(e.key)) {
        const idx = Number(e.key) - 1;
        const slot = project.cameraSlots?.[idx];
        if (slot) {
          updateProject((c) => ({ ...c, programCameraId: slot.id }));
          if (cameraHub.getEntry(slot.id)?.status !== "live" && slot.kind !== "screen") {
            void cameraHub.startSlot(slot).catch(() => undefined);
          }
          notify(`Cut to ${slot.name}`);
        }
        return;
      }

      if (e.key === "ArrowRight" || e.key === "PageDown" || (e.key === " " && !onInteractive)) {
        e.preventDefault();
        updateProject((c) => {
          const i = c.slides.findIndex((s) => s.id === c.liveSlideId);
          const next = Math.min(c.slides.length - 1, i < 0 ? 0 : i + 1);
          return c.slides[next] ? { ...c, liveSlideId: c.slides[next].id } : c;
        });
      } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
        e.preventDefault();
        updateProject((c) => {
          const i = c.slides.findIndex((s) => s.id === c.liveSlideId);
          const prev = Math.max(0, i - 1);
          return c.slides[prev] ? { ...c, liveSlideId: c.slides[prev].id } : c;
        });
      } else if (e.key.toLowerCase() === "b") {
        updateProject((c) => ({
          ...c,
          clearState: {
            blackout: !c.clearState?.blackout,
            clearText: c.clearState?.clearText ?? false,
            clearBackground: c.clearState?.clearBackground ?? false,
            clearOverlays: c.clearState?.clearOverlays ?? false,
            freeze: c.clearState?.freeze ?? false,
            showLogo: false,
          },
        }));
      } else if (e.key.toLowerCase() === "c") {
        updateProject((c) => ({
          ...c,
          clearState: {
            blackout: c.clearState?.blackout ?? false,
            clearText: !c.clearState?.clearText,
            clearBackground: c.clearState?.clearBackground ?? false,
            clearOverlays: c.clearState?.clearOverlays ?? false,
            freeze: c.clearState?.freeze ?? false,
            showLogo: false,
          },
        }));
      } else if (e.key.toLowerCase() === "l") {
        updateProject((c) => ({
          ...c,
          clearState: {
            blackout: false,
            clearText: c.clearState?.clearText ?? false,
            clearBackground: c.clearState?.clearBackground ?? false,
            clearOverlays: c.clearState?.clearOverlays ?? false,
            freeze: c.clearState?.freeze ?? false,
            showLogo: !c.clearState?.showLogo,
          },
        }));
      } else if (e.key === "?") {
        setShowShortcutsModal((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const handleSaveFile = async () => {
    try {
      const res = await saveProjectFile(project);
      if (!res.canceled) notify(`Saved project to ${res.label}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not save project file.");
    }
  };

  const handleOpenFile = async () => {
    try {
      const res = await openProjectFile();
      if (!res.canceled && res.project) {
        const rehydrated = await rehydrateSlideMediaUrls(res.project);
        replaceWithoutHistory(rehydrated);
        await saveProjectToDb(rehydrated);
        setSavedProjects(await listProjectsFromDb());
        setShowProjectModal(false);
        notify(`Opened "${rehydrated.name}".`);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not open project file.");
    }
  };

  const openProjectManager = async () => {
    setSavedProjects(await listProjectsFromDb());
    setShowProjectModal(true);
  };

  const createNewProject = async () => {
    const name = newProjectName.trim() || `Show ${new Date().toLocaleDateString()}`;
    const fresh = createBlankProject(name);
    await saveProjectToDb(fresh);
    replaceWithoutHistory(fresh);
    setSavedProjects(await listProjectsFromDb());
    setNewProjectName("");
    setShowProjectModal(false);
    notify(`Created blank project "${name}".`);
  };

  const loadSampleShow = async () => {
    const sample = createSampleProject("Sample Live Show");
    await saveProjectToDb(sample);
    replaceWithoutHistory(sample);
    setSavedProjects(await listProjectsFromDb());
    setShowProjectModal(false);
    notify("Loaded Sample Live Show — edit or delete anything freely.");
  };

  const switchProject = async (p: Project) => {
    const rehydrated = await rehydrateSlideMediaUrls(hydrateProject(p));
    replaceWithoutHistory(rehydrated);
    await saveProjectToDb(rehydrated);
    setShowProjectModal(false);
    notify(`Switched to "${rehydrated.name}".`);
  };

  const handleDeleteProject = async (id: string) => {
    await deleteProjectFromDb(id);
    const remaining = await listProjectsFromDb();
    setSavedProjects(remaining);
    if (project.id === id) {
      const fallback = remaining[0] ?? createBlankProject();
      replaceWithoutHistory(await rehydrateSlideMediaUrls(hydrateProject(fallback)));
    }
    notify("Deleted project from browser storage.");
  };

  const handleUploadMedia = async (files: FileList) => {
    try {
      for (const file of Array.from(files)) {
        await saveMediaAsset(file);
      }
      setMediaAssets(await listMediaAssets());
      notify(`Uploaded ${files.length} media file${files.length === 1 ? "" : "s"} to IndexedDB.`);
    } catch (err) {
      notify(`Upload failed: ${err instanceof Error ? err.message : "Storage error"}`);
    }
  };

  const handleDeleteMedia = async (id: string) => {
    const el = activeAudioEls.current.get(id);
    if (el) {
      el.pause();
      el.src = "";
      activeAudioEls.current.delete(id);
      audioEngine.removeChannel(`media-${id}`);
      setPlayingAudioIds((curr) => curr.filter((x) => x !== id));
    }
    await deleteMediaAsset(id);
    setMediaAssets(await listMediaAssets());
    notify("Deleted media asset.");
  };

  const syncPlayingAudioIds = () => {
    const active: string[] = [];
    for (const [id, el] of activeAudioEls.current.entries()) {
      if (!el.paused && !el.ended) active.push(id);
    }
    setPlayingAudioIds(active);
  };

  const handleToggleAudioAsset = async (asset: MediaAssetMeta) => {
    const url = await getMediaObjectUrl(asset.id);
    if (!url) return;
    let el = activeAudioEls.current.get(asset.id);
    if (!el) {
      el = new Audio(url);
      el.addEventListener("ended", syncPlayingAudioIds);
      el.addEventListener("pause", syncPlayingAudioIds);
      el.addEventListener("play", syncPlayingAudioIds);
      audioEngine.addMediaElement(`media-${asset.id}`, asset.name, el);
      activeAudioEls.current.set(asset.id, el);
    }
    if (el.paused) {
      audioEngine.ensureContext();
      await el.play().catch(() => undefined);
      notify(`Playing "${asset.name}" into broadcast mixer.`);
    } else {
      el.pause();
      notify(`Paused "${asset.name}".`);
    }
    syncPlayingAudioIds();
  };

  const handleStopAudioAsset = (id: string) => {
    const el = activeAudioEls.current.get(id);
    if (!el) return;
    el.pause();
    el.currentTime = 0;
    syncPlayingAudioIds();
  };

  const handleApplyMediaToLiveSlide = async (asset: MediaAssetMeta) => {
    if (!liveSlide || asset.kind === "audio") {
      notify("Select an active slide and an image or video asset.");
      return;
    }
    const mediaType: "image" | "video" = asset.kind;
    const url = await getMediaObjectUrl(asset.id);
    if (!url) return;
    updateProject((c) => ({
      ...c,
      slides: c.slides.map((s) =>
        s.id === liveSlide.id
          ? { ...s, mediaUrl: url, mediaAssetId: asset.id, mediaType, mediaDim: s.mediaDim ?? 0.35 }
          : s,
      ),
    }));
    notify(`Applied "${asset.name}" to live slide background.`);
  };

  const sendLayoutToScenes = useCallback(
    (layout: CustomScreenLayout) => {
      const studioSceneId = crypto.randomUUID();
      updateProject((curr) => {
        const cols = curr.studioCollections ?? [];
        const targetColId = curr.activeStudioCollectionId || cols[0]?.id;
        const layoutSource = createStudioSource({
          kind: "layout",
          name: layout.name,
          layoutId: layout.id,
        });
        const newStudioScene = {
          id: studioSceneId,
          name: layout.name,
          color: "#1e3a32",
          sources: [layoutSource],
        };
        const nextCollections =
          cols.length > 0 && targetColId
            ? cols.map((col) =>
                col.id === targetColId
                  ? { ...col, scenes: [...col.scenes, newStudioScene], previewSceneId: studioSceneId }
                  : col,
              )
            : [
                {
                  id: "col-default",
                  name: "Scenes",
                  scenes: [newStudioScene],
                  programSceneId: "",
                  previewSceneId: studioSceneId,
                },
              ];
        return {
          ...curr,
          studioCollections: nextCollections,
          activeStudioCollectionId: targetColId || nextCollections[0].id,
        };
      });
      notify(`Sent "${layout.name}" to Preview in Scenes (Studio Mixer & Live Desk synced).`);
    },
    [notify, updateProject],
  );

  const pageMeta: Record<WorkspacePage, { eyebrow: string; title: string }> = {
    live: { eyebrow: "UNIFIED OPERATOR DESK", title: "Live Desk" },
    cameras: { eyebrow: "MULTI-CAMERA · DROIDCAM · PTZ", title: "Cameras" },
    layouts: { eyebrow: "LAYOUTS → SCENES (DRAG & RESIZE)", title: "Layouts" },
    studio: { eyebrow: "IN-BROWSER COMPOSITOR · MIXER · RECORDER", title: "Studio Mixer" },
    presentation: { eyebrow: "SLIDES · SONGS · SCRIPTURE · THEMES", title: "Presentations" },
    media: { eyebrow: "INDEXEDDB ASSET STORAGE", title: "Media Bin" },
    "outputs-control": { eyebrow: "INDEPENDENT PER-SCREEN ROUTING", title: "Outputs" },
    outputs: { eyebrow: "MOBILE REMOTE · QUICK LINKS · DISPLAYS", title: "Screens & Remote" },
    obs: { eyebrow: "EXTERNAL WEBSOCKET BRIDGE", title: "OBS Bridge" },
  };

  return (
    <div className="app-shell">
      <Topbar
        projectName={project.name}
        onRenameProject={(name) => updateProject((c) => ({ ...c, name }), 400)}
        saveLabel={saveLabel}
        isDirty={isDirty}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={undo}
        onRedo={redo}
        onOpenProjectManager={() => void openProjectManager()}
        onOpenExportModal={() => setShowExportModal(true)}
        onOpenShortcuts={() => setShowShortcutsModal(true)}
        onSaveProjectFile={() => void handleSaveFile()}
        onOpenAudience={() => openStageWindow("audience")}
        onOpenMonitor={() => openStageWindow("monitor")}
        broadcast={broadcast}
        obsConnected={obsConnected}
      />

      <div className="workspace">
        <Sidebar
          page={page}
          onSelectPage={setPage}
          slideCount={project.slides.length}
          layoutCount={(project.customLayouts ?? []).length}
          outputCount={(project.outputScreens ?? []).length}
          cameraActiveCount={activeCamCount}
          cameraTotalCount={(project.cameraSlots ?? []).length}
          mediaCount={mediaAssets.length}
          obsConnected={obsConnected}
          broadcast={broadcast}
          liveSlideTitle={liveSlide?.title ?? ""}
          isBlackout={Boolean(project.clearState?.blackout)}
          sceneName={currentScene?.name ?? "None"}
        />

        <main className="main-area">
          <div className="main-heading">
            <div>
              <p className="eyebrow">{pageMeta[page].eyebrow}</p>
              <h1>{pageMeta[page].title}</h1>
            </div>
            <div className="btn-row">
              <button className="button quiet small" onClick={() => openStageWindow("remote")}>Remote ↗</button>
              <button className="button quiet small" onClick={() => openStageWindow("obs")}>OBS Overlay ↗</button>
              <button className="button primary small" onClick={() => openStageWindow("audience")}>Audience ↗</button>
            </div>
          </div>

          {page === "live" && (
            <LiveWorkspace
              project={project}
              compositor={compositor}
              onUpdateProject={updateProject}
              onOpenCamerasPage={() => setPage("cameras")}
              onOpenLayoutsPage={() => setPage("layouts")}
              onOpenPresentationPage={() => setPage("presentation")}
              onLoadSampleShow={() => void loadSampleShow()}
              onNotify={notify}
            />
          )}

          {page === "layouts" && (
            <LayoutsWorkspace
              project={project}
              stageState={stageState}
              onUpdateProject={updateProject}
              onSendLayoutToScenes={sendLayoutToScenes}
              onNotify={notify}
            />
          )}

          {page === "cameras" && (
            <CamerasWorkspace
              project={project}
              onUpdateProject={updateProject}
              onNotify={notify}
              onJumpToStudio={() => setPage("studio")}
            />
          )}

          {page === "presentation" && (
            <PresentationWorkspace
              project={project}
              mediaAssets={mediaAssets}
              getMediaUrl={getMediaObjectUrl}
              onUpdateProject={updateProject}
              onNotify={notify}
            />
          )}

          {page === "media" && (
            <MediaBinWorkspace
              mediaAssets={mediaAssets}
              playingAudioIds={playingAudioIds}
              onUploadMedia={handleUploadMedia}
              onDeleteMedia={handleDeleteMedia}
              getMediaUrl={getMediaObjectUrl}
              onToggleAudioAsset={handleToggleAudioAsset}
              onStopAudioAsset={handleStopAudioAsset}
              onApplyMediaToLiveSlide={handleApplyMediaToLiveSlide}
            />
          )}

          {page === "outputs-control" && (
            <OutputsControlWorkspace
              project={project}
              onUpdateProject={updateProject}
              onOpenLayoutsPage={() => setPage("layouts")}
              onOpenCamerasPage={() => setPage("cameras")}
              onNotify={notify}
            />
          )}

          {page === "outputs" && (
            <OutputsWorkspace
              project={project}
              onOpenOutputsPage={() => setPage("outputs-control")}
              onNotify={notify}
            />
          )}

          {/* Persistent Studio Compositor */}
          <StudioWorkspace
            visible={page === "studio"}
            project={project}
            stageState={stageState}
            audioEngine={audioEngine}
            onUpdateProject={updateProject}
            onBroadcastStatus={setBroadcast}
            onCompositorReady={setCompositor}
            onNotify={notify}
          />

          {/* Persistent OBS WebSocket Bridge */}
          <ObsBridgeWorkspace
            visible={page === "obs"}
            onConnectionChange={setObsConnected}
            onNotify={notify}
          />

          {notice && (
            <div role="status" className="notice">
              <span>{notice}</span>
              <button onClick={() => setNotice("")} aria-label="Dismiss notice">×</button>
            </div>
          )}
        </main>
      </div>

      <footer className="statusbar">
        <span><i className={`status-dot ${project.clearState?.blackout ? "red" : "green"}`} /> {project.clearState?.blackout ? "BLACKOUT" : "ON AIR READY"}</span>
        <span>Cue {liveIndex >= 0 ? `${liveIndex + 1}/${project.slides.length}` : "—"}</span>
        <span>Cams {activeCamCount}/{(project.cameraSlots ?? []).length}</span>
        <span>{broadcast.fpsActual} fps</span>
        <span>{broadcast.recording ? "REC ACTIVE" : "Rec idle"}</span>
        <span>{obsConnected ? "OBS connected" : "Standalone web mode"}</span>
        <span className="statusbar-right">StageDesk Web Studio · Multi-Cam + IndexedDB</span>
      </footer>

      {showProjectModal && (
        <Modal
          title="Projects & Shows"
          subtitle="Manage shows stored locally in your browser's IndexedDB, or open/save .stagedesk.json files."
          onClose={() => setShowProjectModal(false)}
          wide
        >
          <div className="modal-toolbar">
            <input placeholder="New blank project name…" value={newProjectName} onChange={(e) => setNewProjectName(e.target.value)} />
            <button className="button primary" onClick={() => void createNewProject()}>＋ Blank Project</button>
            <button className="button" onClick={() => void loadSampleShow()}>Load Sample Show</button>
            <button className="button quiet" onClick={() => void handleOpenFile()}>Open JSON…</button>
          </div>
          <div className="project-list">
            {savedProjects.map((p) => (
              <div key={p.id || p.name} className={`project-row ${p.id === project.id ? "active" : ""}`}>
                <div>
                  <strong>{p.name}</strong>
                  <small>{p.slides.length} cues · {p.cameraSlots?.length ?? 0} cameras · Updated {p.updatedAt ? new Date(p.updatedAt).toLocaleString() : "—"}</small>
                </div>
                <div className="btn-row">
                  <button className="button small primary" onClick={() => void switchProject(p)}>
                    {p.id === project.id ? "Active" : "Open"}
                  </button>
                  {p.id && (
                    <button className="button small quiet danger-text" onClick={() => void handleDeleteProject(p.id!)}>
                      Delete
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Modal>
      )}

      {showExportModal && (
        <Modal
          title="Export Show & Deliverables"
          subtitle="Download your project, standalone offline HTML presentation, cue sheet, or CSV rundown."
          onClose={() => setShowExportModal(false)}
        >
          <div className="export-grid">
            <button className="export-card" onClick={() => { void handleSaveFile(); setShowExportModal(false); }}>
              <strong>StageDesk Project (.json)</strong>
              <small>Full show, slides, songs, scriptures, cameras, themes, overlays, timers, and studio scenes.</small>
            </button>
            <button className="export-card" onClick={() => { notify(`Exported ${exportHtmlDeck(project)}`); setShowExportModal(false); }}>
              <strong>Standalone HTML Deck (.html)</strong>
              <small>Self-contained offline slideshow playable in any browser with arrow keys.</small>
            </button>
            <button className="export-card" onClick={() => { notify(`Exported ${exportTextCueSheet(project)}`); setShowExportModal(false); }}>
              <strong>Lyrics &amp; Cue Sheet (.txt)</strong>
              <small>Printable text document with titles, lyrics, and private speaker notes.</small>
            </button>
            <button className="export-card" onClick={() => { notify(`Exported ${exportCsvRundown(project)}`); setShowExportModal(false); }}>
              <strong>Rundown Spreadsheet (.csv)</strong>
              <small>Import into Excel, Google Sheets, or production planning tools.</small>
            </button>
          </div>
        </Modal>
      )}

      {showShortcutsModal && (
        <Modal title="Keyboard Shortcuts" subtitle="Operate live shows and multi-camera switches rapidly." onClose={() => setShowShortcutsModal(false)}>
          <div className="shortcuts-grid">
            <div><kbd>→</kbd> / <kbd>PgDn</kbd> / <kbd>Space</kbd></div><span>Next cue live</span>
            <div><kbd>←</kbd> / <kbd>PgUp</kbd></div><span>Previous cue live</span>
            <div><kbd>1</kbd> – <kbd>9</kbd></div><span>Cut live to camera slot 1–9</span>
            <div><kbd>B</kbd></div><span>Toggle Blackout</span>
            <div><kbd>C</kbd></div><span>Toggle Clear Text</span>
            <div><kbd>L</kbd></div><span>Toggle Logo Screen</span>
            <div><kbd>Ctrl</kbd>+<kbd>Z</kbd> / <kbd>Ctrl</kbd>+<kbd>Y</kbd></div><span>Undo / Redo</span>
            <div><kbd>Ctrl</kbd>+<kbd>S</kbd></div><span>Save project JSON file</span>
            <div><kbd>?</kbd></div><span>Toggle this shortcut guide</span>
          </div>
        </Modal>
      )}
    </div>
  );
}

export default function App() {
  const stageParam = new URLSearchParams(window.location.search).get("stage");
  if (stageParam !== null) {
    const mode: StageMode =
      stageParam === "output"
        ? "output"
        : stageParam === "monitor"
          ? "monitor"
          : stageParam === "obs"
            ? "obs"
            : stageParam === "program"
              ? "program"
              : stageParam === "remote"
                ? "remote"
                : "audience";
    return <StageWindow mode={mode} />;
  }
  return <OperatorApp />;
}
