import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { exportBlobDownload } from "../content/exportProject";
import { BroadcastAudioEngine, linearToDb } from "../media/audioEngine";
import { cameraHub } from "../media/cameraHub";
import { StudioCompositor } from "../media/compositorEngine";
import { createStudioSource } from "../state/defaultData";
import { moveItemById } from "../state/reorder";
import { formatBytes } from "../state/storage";
import type {
  AudioChannelState,
  BroadcastStatus,
  OutputProfile,
  Project,
  StageState,
  StudioScene,
  StudioSource,
  StudioSourceKind,
  StudioTransitionKind,
} from "../types";

type StudioWorkspaceProps = {
  visible: boolean;
  project: Project;
  stageState: StageState;
  audioEngine: BroadcastAudioEngine;
  onUpdateProject: (updater: (p: Project) => Project, coalesceMs?: number) => void;
  onBroadcastStatus: (status: BroadcastStatus) => void;
  onCompositorReady?: (compositor: StudioCompositor | null) => void;
  onNotify: (msg: string) => void;
};

function formatDuration(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function StudioWorkspace({
  visible,
  project,
  stageState,
  audioEngine,
  onUpdateProject,
  onBroadcastStatus,
  onCompositorReady,
  onNotify,
}: StudioWorkspaceProps) {
  const programCanvasRef = useRef<HTMLCanvasElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const compositorRef = useRef<StudioCompositor | null>(null);
  const mediaFileRef = useRef<HTMLInputElement>(null);
  const pendingMediaKind = useRef<"image" | "video">("image");

  const collections = project.studioCollections ?? [];
  const activeCollection = useMemo(
    () => collections.find((c) => c.id === project.activeStudioCollectionId) ?? collections[0],
    [collections, project.activeStudioCollectionId],
  );
  const profiles = project.outputProfiles ?? [];
  const activeProfile: OutputProfile = useMemo(
    () => profiles.find((p) => p.id === project.activeOutputProfileId) ?? profiles[0],
    [profiles, project.activeOutputProfileId],
  );
  const transition = project.studioTransition ?? { kind: "fade" as StudioTransitionKind, durationMs: 450, studioMode: true };

  const programScene = activeCollection?.scenes.find((s) => s.id === activeCollection.programSceneId) ?? activeCollection?.scenes[0] ?? null;
  const previewScene = activeCollection?.scenes.find((s) => s.id === activeCollection.previewSceneId) ?? programScene;

  const [selectedSourceId, setSelectedSourceId] = useState<string>("");
  const [dragSceneId, setDragSceneId] = useState<string | null>(null);
  const [dragOverSceneId, setDragOverSceneId] = useState<string | null>(null);
  const [dragSourceId, setDragSourceId] = useState<string | null>(null);
  const [dragOverSourceId, setDragOverSourceId] = useState<string | null>(null);
  const [, setCamTick] = useState(0);
  const cameraSlots = project.cameraSlots ?? [];
  useEffect(() => cameraHub.subscribe(() => setCamTick((t) => t + 1)), []);
  const [tBar, setTBar] = useState(0);
  const [fpsStats, setFpsStats] = useState({ fps: 0, dropped: 0 });
  const [audioChannels, setAudioChannels] = useState<AudioChannelState[]>([]);
  const [masterMeter, setMasterMeter] = useState({ level: 0, peak: 0 });
  const [masterGain, setMasterGain] = useState(1);
  const [masterMuted, setMasterMuted] = useState(false);
  const [monitorAudio, setMonitorAudio] = useState(false);
  const [testToneOn, setTestToneOn] = useState(false);
  const [recState, setRecState] = useState({ recording: false, recordingPaused: false, recordingSec: 0, recordingBytes: 0 });
  const [replayState, setReplayState] = useState({ replayActive: false, replayBufferedSec: 0 });
  const [whipUrl, setWhipUrl] = useState(() => localStorage.getItem("stagedesk.whip.url") ?? "");
  const [whipToken, setWhipToken] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [streamMsg, setStreamMsg] = useState("Idle");
  const [newSourceKind, setNewSourceKind] = useState<StudioSourceKind>("text");
  const [newSourceName, setNewSourceName] = useState("");
  const [inspectorTab, setInspectorTab] = useState<"transform" | "filters" | "profile">("transform");

  const activeEditScene = transition.studioMode ? previewScene : programScene;
  const selectedSource = useMemo(
    () => activeEditScene?.sources.find((s) => s.id === selectedSourceId) ?? activeEditScene?.sources[activeEditScene.sources.length - 1] ?? null,
    [activeEditScene, selectedSourceId],
  );

  // Initialize Compositor Engine once and keep alive across tab switches
  useEffect(() => {
    if (!programCanvasRef.current || !previewCanvasRef.current || !activeProfile) return;
    const comp = new StudioCompositor(
      programCanvasRef.current,
      previewCanvasRef.current,
      {
        programScene,
        previewScene,
        stageState,
        profile: activeProfile,
        transitionKind: transition.kind,
        transitionDurationMs: transition.durationMs,
        tBarProgress: tBar,
        freeze: Boolean(project.clearState?.freeze),
      },
      (fps, dropped) => setFpsStats({ fps, dropped }),
    );
    compositorRef.current = comp;
    onCompositorReady?.(comp);
    comp.start();
    return () => {
      onCompositorReady?.(null);
      comp.dispose();
      compositorRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Push fresh context to compositor on state change
  useEffect(() => {
    if (!activeProfile) return;
    compositorRef.current?.updateContext({
      programScene,
      previewScene,
      stageState,
      profile: activeProfile,
      transitionKind: transition.kind,
      transitionDurationMs: transition.durationMs,
      tBarProgress: tBar,
      freeze: Boolean(project.clearState?.freeze),
    });
  }, [programScene, previewScene, stageState, activeProfile, transition, tBar, project.clearState?.freeze]);

  // Sample audio VU meters & recording/replay stats
  const lastBroadcastKeyRef = useRef("");
  useEffect(() => {
    const id = window.setInterval(() => {
      const sample = audioEngine.sample();
      setAudioChannels(sample.channels);
      setMasterMeter({ level: sample.masterLevel, peak: sample.masterPeak });
      const rec = compositorRef.current?.getRecordingStats() ?? { recording: false, recordingPaused: false, recordingSec: 0, recordingBytes: 0 };
      const rep = compositorRef.current?.getReplayStats() ?? { replayActive: false, replayBufferedSec: 0 };
      const isStr = compositorRef.current?.isStreaming() ?? false;
      setRecState(rec);
      setReplayState(rep);
      setStreaming(isStr);
      const key = `${rec.recording}|${rec.recordingPaused}|${rec.recordingSec}|${rep.replayActive}|${rep.replayBufferedSec}|${isStr}|${streamMsg}|${fpsStats.fps}|${fpsStats.dropped}`;
      if (key !== lastBroadcastKeyRef.current) {
        lastBroadcastKeyRef.current = key;
        onBroadcastStatus({
          ...rec,
          ...rep,
          streaming: isStr,
          streamStatus: isStr ? "Live (WHIP)" : streamMsg,
          fpsActual: fpsStats.fps,
          droppedFrames: fpsStats.dropped,
        });
      }
    }, 100);
    return () => window.clearInterval(id);
  }, [audioEngine, fpsStats, onBroadcastStatus, streamMsg]);

  const mutateCollection = useCallback(
    (fn: (scenes: StudioScene[], programId: string, previewId: string) => { scenes: StudioScene[]; programSceneId: string; previewSceneId: string }) => {
      onUpdateProject((curr) => {
        const list = curr.studioCollections ?? [];
        const targetId = curr.activeStudioCollectionId ?? list[0]?.id;
        return {
          ...curr,
          studioCollections: list.map((c) => {
            if (c.id !== targetId) return c;
            const next = fn(c.scenes, c.programSceneId, c.previewSceneId);
            return { ...c, ...next };
          }),
        };
      }, 250);
    },
    [onUpdateProject],
  );

  const selectScene = (sceneId: string) => {
    if (!activeCollection) return;
    if (transition.studioMode) {
      mutateCollection((scenes, programId) => ({ scenes, programSceneId: programId, previewSceneId: sceneId }));
    } else {
      const to = activeCollection.scenes.find((s) => s.id === sceneId);
      if (programScene && to && programScene.id !== to.id) {
        compositorRef.current?.triggerTransition(programScene, to, transition.kind, transition.durationMs);
      }
      mutateCollection((scenes) => ({ scenes, programSceneId: sceneId, previewSceneId: sceneId }));
    }
  };

  const triggerAutoTransition = () => {
    if (!programScene || !previewScene) return;
    if (programScene.id === previewScene.id) {
      onNotify("Select a different scene in Preview to transition.");
      return;
    }
    compositorRef.current?.triggerTransition(programScene, previewScene, transition.kind, transition.durationMs);
    mutateCollection((scenes) => ({
      scenes,
      programSceneId: previewScene.id,
      previewSceneId: programScene.id,
    }));
    setTBar(0);
  };

  const triggerCut = () => {
    if (!programScene || !previewScene) return;
    compositorRef.current?.triggerTransition(programScene, previewScene, "cut", 0);
    mutateCollection((scenes) => ({
      scenes,
      programSceneId: previewScene.id,
      previewSceneId: programScene.id,
    }));
    setTBar(0);
  };

  const addScene = () => {
    const sc: StudioScene = {
      id: crypto.randomUUID(),
      name: `Scene ${(activeCollection?.scenes.length ?? 0) + 1}`,
      color: "#22384c",
      sources: [],
    };
    if (!activeCollection) {
      const colId = crypto.randomUUID();
      onUpdateProject((curr) => ({
        ...curr,
        studioCollections: [
          ...(curr.studioCollections ?? []),
          { id: colId, name: "Collection 1", scenes: [sc], programSceneId: sc.id, previewSceneId: sc.id },
        ],
        activeStudioCollectionId: colId,
      }));
      onNotify(`Created collection and blank scene "${sc.name}".`);
      return;
    }
    mutateCollection((scenes, programId) => ({
      scenes: [...scenes, sc],
      programSceneId: programId,
      previewSceneId: sc.id,
    }));
    onNotify(`Created blank studio scene "${sc.name}".`);
  };

  const addSource = (kind = newSourceKind, customName = newSourceName) => {
    if (!activeEditScene) return;
    if (kind === "image" || kind === "video") {
      pendingMediaKind.current = kind;
      mediaFileRef.current?.click();
      return;
    }
    const name = customName.trim() || `${kind.charAt(0).toUpperCase() + kind.slice(1)} Source`;
    const defaults: Partial<StudioSource> =
      kind === "color"
        ? { color: "#1d3345", colorEnd: "#0e1720" }
        : kind === "text"
          ? { text: "Live Lower Banner", x: 0.05, y: 0.06, width: 0.5, height: 0.1, fontSize: 38 }
          : kind === "clock"
            ? { x: 0.72, y: 0.05, width: 0.24, height: 0.1, textColor: "#a8d6c2", fontSize: 32 }
            : kind === "camera"
              ? { cameraId: cameraSlots[0]?.id, x: 0.68, y: 0.2, width: 0.28, height: 0.45 }
              : kind === "screen"
                ? { cameraId: cameraSlots.find((c) => c.kind === "screen")?.id, x: 0.04, y: 0.08, width: 0.64, height: 0.84 }
                : {};
    const src = createStudioSource({ kind, name, ...defaults });
    mutateCollection((scenes, programId, previewId) => ({
      scenes: scenes.map((s) => (s.id === activeEditScene.id ? { ...s, sources: [...s.sources, src] } : s)),
      programSceneId: programId,
      previewSceneId: previewId,
    }));
    setSelectedSourceId(src.id);
    setNewSourceName("");
    if (kind === "camera" && src.cameraId) {
      const slot = cameraSlots.find((c) => c.id === src.cameraId);
      if (slot && cameraHub.getEntry(slot.id)?.status !== "live") {
        void cameraHub.startSlot(slot).catch((err) =>
          onNotify(err instanceof Error ? err.message : "Could not start camera."),
        );
      }
    } else if (kind === "camera") {
      void attachCameraToSource(src);
    }
    if (kind === "screen" && !src.cameraId) void attachScreenToSource(src);
  };

  const handleMediaSourceUpload = (file?: File) => {
    if (!file || !activeEditScene) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") return;
      const src = createStudioSource({
        kind: pendingMediaKind.current,
        name: file.name.slice(0, 26),
        mediaUrl: reader.result,
      });
      mutateCollection((scenes, programId, previewId) => ({
        scenes: scenes.map((s) => (s.id === activeEditScene.id ? { ...s, sources: [...s.sources, src] } : s)),
        programSceneId: programId,
        previewSceneId: previewId,
      }));
      setSelectedSourceId(src.id);
      onNotify(`Added ${pendingMediaKind.current} source "${src.name}".`);
    };
    reader.readAsDataURL(file);
    if (mediaFileRef.current) mediaFileRef.current.value = "";
  };

  const updateSource = (sourceId: string, patch: Partial<StudioSource>) => {
    if (!activeEditScene) return;
    mutateCollection((scenes, programId, previewId) => ({
      scenes: scenes.map((sc) =>
        sc.id === activeEditScene.id
          ? { ...sc, sources: sc.sources.map((src) => (src.id === sourceId ? { ...src, ...patch } : src)) }
          : sc,
      ),
      programSceneId: programId,
      previewSceneId: previewId,
    }));
  };

  const moveSourceOrder = (sourceId: string, delta: -1 | 1) => {
    if (!activeEditScene) return;
    mutateCollection((scenes, programId, previewId) => ({
      scenes: scenes.map((sc) => {
        if (sc.id !== activeEditScene.id) return sc;
        const list = [...sc.sources];
        const i = list.findIndex((x) => x.id === sourceId);
        const dest = i + delta;
        if (i < 0 || dest < 0 || dest >= list.length) return sc;
        [list[i], list[dest]] = [list[dest], list[i]];
        return { ...sc, sources: list };
      }),
      programSceneId: programId,
      previewSceneId: previewId,
    }));
  };

  const removeSource = (sourceId: string) => {
    if (!activeEditScene) return;
    compositorRef.current?.detachStream(sourceId);
    audioEngine.removeChannel(`src-audio-${sourceId}`);
    mutateCollection((scenes, programId, previewId) => ({
      scenes: scenes.map((sc) =>
        sc.id === activeEditScene.id
          ? { ...sc, sources: sc.sources.filter((x) => x.id !== sourceId) }
          : sc,
      ),
      programSceneId: programId,
      previewSceneId: previewId,
    }));
  };

  const attachCameraToSource = async (src: StudioSource) => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      compositorRef.current?.attachStream(src.id, stream);
      onNotify(`Camera active on "${src.name}".`);
    } catch (err) {
      onNotify(`Camera capture failed: ${err instanceof Error ? err.message : "Permission denied"}`);
    }
  };

  const attachScreenToSource = async (src: StudioSource) => {
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 30 } },
        audio: true,
      });
      compositorRef.current?.attachStream(src.id, stream);
      if (stream.getAudioTracks().length > 0) {
        audioEngine.addStreamAudio(`src-audio-${src.id}`, `${src.name} (Audio)`, "screen", stream);
      }
      stream.getVideoTracks()[0]?.addEventListener("ended", () => {
        compositorRef.current?.detachStream(src.id);
        audioEngine.removeChannel(`src-audio-${src.id}`);
      });
      onNotify(`Screen capture active on "${src.name}".`);
    } catch (err) {
      onNotify(`Screen share cancelled: ${err instanceof Error ? err.message : "Unavailable"}`);
    }
  };

  const addMicChannel = async () => {
    try {
      await audioEngine.addMicrophone();
      onNotify("Added microphone to broadcast mixer.");
    } catch (err) {
      onNotify(`Microphone unavailable: ${err instanceof Error ? err.message : "Permission denied"}`);
    }
  };

  const handleRecordToggle = async () => {
    const comp = compositorRef.current;
    if (!comp) return;
    if (recState.recording) {
      const blob = await comp.stopRecording();
      if (blob) {
        const ext = blob.type.includes("mp4") ? "mp4" : "webm";
        const name = `stagedesk-rec-${new Date().toISOString().replace(/[:.]/g, "-")}.${ext}`;
        exportBlobDownload(blob, name);
        onNotify(`Saved recording (${formatBytes(blob.size)}) as ${name}.`);
      }
    } else {
      audioEngine.ensureContext();
      comp.startRecording(audioEngine.getMixedStream());
      onNotify("Recording started.");
    }
  };

  const handleReplayToggle = () => {
    const comp = compositorRef.current;
    if (!comp || !activeProfile) return;
    if (replayState.replayActive) {
      comp.stopReplayBuffer();
      onNotify("Replay buffer stopped.");
    } else {
      audioEngine.ensureContext();
      comp.startReplayBuffer(audioEngine.getMixedStream(), activeProfile.replayBufferSec);
      onNotify(`Replay buffer started (${activeProfile.replayBufferSec}s window).`);
    }
  };

  const handleSaveReplay = () => {
    const blob = compositorRef.current?.saveReplay();
    if (!blob) {
      onNotify("Replay buffer is still filling. Wait a couple seconds and try again.");
      return;
    }
    const name = `stagedesk-replay-${new Date().toISOString().replace(/[:.]/g, "-")}.webm`;
    exportBlobDownload(blob, name);
    onNotify(`Saved replay clip (${formatBytes(blob.size)}).`);
  };

  const handleSnapshot = async () => {
    const blob = await compositorRef.current?.captureSnapshot();
    if (!blob) return;
    const name = `stagedesk-shot-${Date.now()}.png`;
    exportBlobDownload(blob, name);
    onNotify(`Saved PNG snapshot as ${name}.`);
  };

  const handleWhipToggle = async () => {
    const comp = compositorRef.current;
    if (!comp) return;
    if (streaming) {
      comp.stopWhipStream();
      setStreaming(false);
      setStreamMsg("Stopped");
      onNotify("WHIP stream stopped.");
      return;
    }
    if (!whipUrl.trim()) {
      onNotify("Enter a WHIP ingest URL (e.g. from MediaMTX, Cloudflare Stream, or LiveKit).");
      return;
    }
    try {
      setStreamMsg("Connecting…");
      audioEngine.ensureContext();
      await comp.startWhipStream(whipUrl.trim(), audioEngine.getMixedStream(), whipToken);
      localStorage.setItem("stagedesk.whip.url", whipUrl.trim());
      setStreamMsg("Live");
      onNotify("WHIP live stream connected.");
    } catch (err) {
      setStreamMsg("Error");
      onNotify(`WHIP failed: ${err instanceof Error ? err.message : "Connection error"}`);
    }
  };

  const addCollection = () => {
    const newColId = crypto.randomUUID();
    const sId = crypto.randomUUID();
    onUpdateProject((curr) => ({
      ...curr,
      studioCollections: [
        ...(curr.studioCollections ?? []),
        {
          id: newColId,
          name: `Collection ${(curr.studioCollections?.length ?? 0) + 1}`,
          programSceneId: sId,
          previewSceneId: sId,
          scenes: [{ id: sId, name: "Scene 1", color: "#22384c", sources: [] }],
        },
      ],
      activeStudioCollectionId: newColId,
    }));
  };

  const deleteScene = (sceneId: string) => {
    if (!activeCollection) return;
    const sc = activeCollection.scenes.find((s) => s.id === sceneId);
    if (sc) {
      sc.sources.forEach((src) => {
        compositorRef.current?.detachStream(src.id);
        audioEngine.removeChannel(`src-audio-${src.id}`);
      });
    }
    mutateCollection((scenes, programId, previewId) => {
      const remaining = scenes.filter((s) => s.id !== sceneId);
      return {
        scenes: remaining,
        programSceneId: programId === sceneId ? (remaining[0]?.id ?? "") : programId,
        previewSceneId: previewId === sceneId ? (remaining[0]?.id ?? "") : previewId,
      };
    });
    onNotify("Removed scene.");
  };

  const deleteCollection = (colId: string) => {
    onUpdateProject((curr) => {
      const remaining = (curr.studioCollections ?? []).filter((c) => c.id !== colId);
      return {
        ...curr,
        studioCollections: remaining,
        activeStudioCollectionId: curr.activeStudioCollectionId === colId ? (remaining[0]?.id ?? "") : curr.activeStudioCollectionId,
      };
    });
    onNotify("Removed scene collection.");
  };

  const addOutputProfile = () => {
    const p: OutputProfile = {
      id: crypto.randomUUID(),
      name: `Profile ${profiles.length + 1}`,
      width: 1920,
      height: 1080,
      fps: 30,
      videoBitrateKbps: 6000,
      audioBitrateKbps: 160,
      format: "video/webm;codecs=vp9,opus",
      replayBufferSec: 30,
      canvasBg: "#000000",
    };
    onUpdateProject((c) => ({
      ...c,
      outputProfiles: [...(c.outputProfiles ?? []), p],
      activeOutputProfileId: p.id,
    }));
  };

  const deleteOutputProfile = (id: string) => {
    if (profiles.length <= 1) {
      onNotify("At least one output profile is required for the canvas resolution.");
      return;
    }
    onUpdateProject((c) => {
      const remaining = (c.outputProfiles ?? []).filter((p) => p.id !== id);
      return {
        ...c,
        outputProfiles: remaining,
        activeOutputProfileId: c.activeOutputProfileId === id ? remaining[0].id : c.activeOutputProfileId,
      };
    });
  };

  return (
    <div className={`studio-shell ${visible ? "" : "workspace-hidden"}`}>
      {/* Dual Preview / Program Monitors */}
      <div className="studio-monitors">
        <div className="studio-monitor-card">
          <div className="monitor-heading">
            <span><i className="monitor-dot emerald" /> PREVIEW · {previewScene?.name || "None"}</span>
            <span>{transition.studioMode ? "STUDIO MODE" : "MIRROR"}</span>
          </div>
          <div className="studio-canvas-wrap preview">
            <canvas ref={previewCanvasRef} />
          </div>
        </div>

        <div className="studio-transition-bar">
          <button className="button small primary" onClick={triggerAutoTransition}>
            Transition →
          </button>
          <button className="button small" onClick={triggerCut}>
            Cut
          </button>
          <select
            aria-label="Transition type"
            value={transition.kind}
            onChange={(e) =>
              onUpdateProject((c) => ({
                ...c,
                studioTransition: { ...transition, kind: e.target.value as StudioTransitionKind },
              }))
            }
          >
            <option value="fade">Fade</option>
            <option value="cut">Cut</option>
            <option value="wipe-left">Wipe Left</option>
            <option value="wipe-right">Wipe Right</option>
            <option value="wipe-up">Wipe Up</option>
            <option value="zoom">Zoom</option>
          </select>
          <input
            type="number"
            min={50}
            max={5000}
            step={50}
            title="Transition duration (ms)"
            value={transition.durationMs}
            onChange={(e) =>
              onUpdateProject((c) => ({
                ...c,
                studioTransition: { ...transition, durationMs: Math.max(50, Number(e.target.value) || 400) },
              }))
            }
          />
          <label className="tbar-wrap" title="Manual T-Bar transition fader">
            <span>T-BAR</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              disabled={!transition.studioMode}
              value={transition.studioMode ? tBar : 0}
              onChange={(e) => {
                const v = Number(e.target.value);
                setTBar(v);
                if (v >= 0.99) triggerCut();
              }}
            />
          </label>
          <button
            className={`button small ${transition.studioMode ? "primary" : "quiet"}`}
            onClick={() =>
              onUpdateProject((c) => ({
                ...c,
                studioTransition: { ...transition, studioMode: !transition.studioMode },
              }))
            }
          >
            {transition.studioMode ? "Studio On" : "Studio Off"}
          </button>
        </div>

        <div className="studio-monitor-card">
          <div className="monitor-heading">
            <span><i className="monitor-dot red" /> PROGRAM (ON AIR) · {programScene?.name || "None"}</span>
            <span>{activeProfile?.width}×{activeProfile?.height} · {fpsStats.fps} fps{fpsStats.dropped > 0 ? ` · ${fpsStats.dropped} drop` : ""}</span>
          </div>
          <div className="studio-canvas-wrap program">
            <canvas ref={programCanvasRef} />
          </div>
        </div>
      </div>

      {/* Broadcast Dock: Recording, Replay Buffer, WHIP Stream */}
      <div className="studio-transport panel-card">
        <div className="transport-group">
          <button className={`button ${recState.recording ? "danger" : "primary"}`} onClick={() => void handleRecordToggle()}>
            {recState.recording ? `■ Stop Rec (${formatDuration(recState.recordingSec)})` : "● Record"}
          </button>
          {recState.recording && (
            <button className="button quiet" onClick={() => compositorRef.current?.togglePauseRecording()}>
              {recState.recordingPaused ? "Resume" : "Pause"}
            </button>
          )}
          <span className="transport-stat">{recState.recording ? formatBytes(recState.recordingBytes) : "Ready"}</span>
        </div>

        <div className="transport-group">
          <button className={`button ${replayState.replayActive ? "danger" : "quiet"}`} onClick={handleReplayToggle}>
            {replayState.replayActive ? `■ Replay (${replayState.replayBufferedSec}s)` : "↺ Replay Buffer"}
          </button>
          <button className="button small" disabled={!replayState.replayActive} onClick={handleSaveReplay}>
            Save Clip
          </button>
          <button className="button small quiet" onClick={() => void handleSnapshot()}>
            Snapshot PNG
          </button>
        </div>

        <div className="transport-group whip-group">
          <input
            placeholder="WHIP ingest URL (https://…/whip)"
            value={whipUrl}
            onChange={(e) => setWhipUrl(e.target.value)}
          />
          <input
            type="password"
            placeholder="Bearer token"
            value={whipToken}
            onChange={(e) => setWhipToken(e.target.value)}
          />
          <button className={`button ${streaming ? "danger" : "quiet"}`} onClick={() => void handleWhipToggle()}>
            {streaming ? "■ End Stream" : "Go Live (WHIP)"}
          </button>
        </div>
      </div>

      {/* 4-Column Studio Dock (Scenes / Sources / Audio Mixer / Inspector) */}
      <div className="studio-docks">
        {/* Scenes & Collections */}
        <section className="panel-card dock-card">
          <div className="strip-header">
            <strong>SCENES</strong>
            <button className="link-btn" onClick={addScene}>＋ Scene</button>
          </div>
          <div className="collection-row">
            <select
              value={activeCollection?.id ?? ""}
              onChange={(e) => onUpdateProject((c) => ({ ...c, activeStudioCollectionId: e.target.value }))}
            >
              {collections.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
              {collections.length === 0 && <option value="">No collections</option>}
            </select>
            <button className="button small quiet" onClick={addCollection} title="New Scene Collection">＋</button>
            {activeCollection && (
              <button className="button small quiet danger-text" onClick={() => deleteCollection(activeCollection.id)} title="Delete Scene Collection">×</button>
            )}
          </div>
          <div className="dock-list">
            {(activeCollection?.scenes ?? []).map((sc) => {
              const isPgm = sc.id === programScene?.id;
              const isPvw = sc.id === previewScene?.id;
              return (
                <div
                  key={sc.id}
                  draggable
                  onDragStart={() => setDragSceneId(sc.id)}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOverSceneId(sc.id);
                  }}
                  onDragLeave={() => setDragOverSceneId((c) => (c === sc.id ? null : c))}
                  onDrop={() => {
                    if (dragSceneId) {
                      mutateCollection((scenes, pgm, pvw) => ({
                        scenes: moveItemById(scenes, dragSceneId, sc.id),
                        programSceneId: pgm,
                        previewSceneId: pvw,
                      }));
                    }
                    setDragSceneId(null);
                    setDragOverSceneId(null);
                  }}
                  onDragEnd={() => {
                    setDragSceneId(null);
                    setDragOverSceneId(null);
                  }}
                  className={`dock-item draggable-item ${isPgm ? "pgm" : isPvw ? "pvw" : ""} ${dragOverSceneId === sc.id ? "is-drag-over" : ""}`}
                  onClick={() => selectScene(sc.id)}
                >
                  <span className="drag-grip" aria-hidden="true">⋮⋮</span>
                  <span className="dock-swatch" style={{ background: sc.color }} />
                  <strong>{sc.name}</strong>
                  <span className="dock-tags">
                    {isPgm && <i className="tally-pgm">PGM</i>}
                    {isPvw && transition.studioMode && !isPgm && <i className="tally-pvw">PVW</i>}
                  </span>
                  <button
                    className="icon-mini danger-text"
                    title="Delete scene"
                    onClick={(e) => {
                      e.stopPropagation();
                      deleteScene(sc.id);
                    }}
                  >
                    ×
                  </button>
                </div>
              );
            })}
            {(activeCollection?.scenes ?? []).length === 0 && (
              <p className="empty-state">No scenes yet. Add one here or send a layout from Layouts.</p>
            )}
          </div>
        </section>

        {/* Source Stack */}
        <section className="panel-card dock-card">
          <div className="strip-header">
            <strong>SOURCES · {activeEditScene?.name || "—"}</strong>
            <span>{activeEditScene?.sources.length ?? 0}</span>
          </div>
          <div className="add-source-row">
            <select value={newSourceKind} onChange={(e) => setNewSourceKind(e.target.value as StudioSourceKind)}>
              <option value="layout">Custom Layout</option>
              <option value="camera">Webcam / Capture</option>
              <option value="screen">Screen / Window</option>
              <option value="slide">StageDesk Slides</option>
              <option value="overlays">Overlays Layer</option>
              <option value="image">Image File</option>
              <option value="video">Video File</option>
              <option value="color">Color / Gradient</option>
              <option value="text">Text Label</option>
              <option value="clock">Digital Clock</option>
            </select>
            <input
              placeholder="Name"
              value={newSourceName}
              onChange={(e) => setNewSourceName(e.target.value)}
            />
            <button className="button small primary" onClick={() => addSource()}>＋</button>
            <input
              ref={mediaFileRef}
              className="visually-hidden"
              type="file"
              accept="image/*,video/*"
              onChange={(e) => handleMediaSourceUpload(e.target.files?.[0])}
            />
          </div>
          <div className="dock-list">
            {[...(activeEditScene?.sources ?? [])].reverse().map((src) => {
              const realIdx = activeEditScene!.sources.findIndex((x) => x.id === src.id);
              const boundSlot = src.cameraId ? cameraSlots.find((c) => c.id === src.cameraId) : undefined;
              const activeStream = boundSlot
                ? cameraHub.getEntry(boundSlot.id)?.status === "live"
                : compositorRef.current?.hasStream(src.id);
              return (
                <div
                  key={src.id}
                  draggable
                  onDragStart={() => setDragSourceId(src.id)}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOverSourceId(src.id);
                  }}
                  onDragLeave={() => setDragOverSourceId((c) => (c === src.id ? null : c))}
                  onDrop={() => {
                    if (dragSourceId && activeEditScene) {
                      mutateCollection((scenes, pgm, pvw) => ({
                        scenes: scenes.map((sc) =>
                          sc.id === activeEditScene.id
                            ? { ...sc, sources: moveItemById(sc.sources, dragSourceId, src.id) }
                            : sc,
                        ),
                        programSceneId: pgm,
                        previewSceneId: pvw,
                      }));
                    }
                    setDragSourceId(null);
                    setDragOverSourceId(null);
                  }}
                  onDragEnd={() => {
                    setDragSourceId(null);
                    setDragOverSourceId(null);
                  }}
                  className={`source-row draggable-item ${selectedSource?.id === src.id ? "selected" : ""} ${dragOverSourceId === src.id ? "is-drag-over" : ""}`}
                  onClick={() => setSelectedSourceId(src.id)}
                >
                  <span className="drag-grip" aria-hidden="true">⋮⋮</span>
                  <button
                    className={`icon-mini ${src.visible ? "on" : ""}`}
                    title="Toggle visibility"
                    onClick={(e) => {
                      e.stopPropagation();
                      updateSource(src.id, { visible: !src.visible });
                    }}
                  >
                    {src.visible ? "👁" : "◌"}
                  </button>
                  <span className="source-row-label">
                    <strong>{src.name}</strong>
                    <small>{boundSlot ? boundSlot.name : src.kind}{activeStream ? " · LIVE" : ""}</small>
                  </span>
                  <div className="source-row-btns" onClick={(e) => e.stopPropagation()}>
                    {src.kind === "camera" && (
                      <button
                        className="icon-mini"
                        title="Start Camera"
                        onClick={() => {
                          if (boundSlot) {
                            void cameraHub.startSlot(boundSlot).catch((err) => onNotify(err instanceof Error ? err.message : "Camera error"));
                          } else {
                            void attachCameraToSource(src);
                          }
                        }}
                      >
                        🎥
                      </button>
                    )}
                    {src.kind === "screen" && (
                      <button className="icon-mini" title="Share Screen" onClick={() => void attachScreenToSource(src)}>🖥</button>
                    )}
                    <button className="icon-mini" title="Move Forward" disabled={realIdx >= activeEditScene!.sources.length - 1} onClick={() => moveSourceOrder(src.id, 1)}>↑</button>
                    <button className="icon-mini" title="Move Backward" disabled={realIdx <= 0} onClick={() => moveSourceOrder(src.id, -1)}>↓</button>
                    <button className="icon-mini" title="Lock" onClick={() => updateSource(src.id, { locked: !src.locked })}>{src.locked ? "🔒" : "○"}</button>
                    <button className="icon-mini danger-text" title="Remove" onClick={() => removeSource(src.id)}>×</button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Live Web Audio Mixer */}
        <section className="panel-card dock-card mixer-card">
          <div className="strip-header">
            <strong>AUDIO MIXER</strong>
            <div className="btn-row">
              <button className="link-btn" onClick={() => void addMicChannel()}>＋ Mic</button>
              <button
                className="link-btn"
                onClick={() => {
                  const on = audioEngine.toggleTestTone();
                  setTestToneOn(on);
                }}
              >
                {testToneOn ? "Stop Tone" : "Tone"}
              </button>
            </div>
          </div>

          <div className="mixer-channel master">
            <div className="mixer-head">
              <strong>MASTER BUS</strong>
              <span className="db-readout">{linearToDb(masterMuted ? 0 : masterGain)}</span>
            </div>
            <div className="vu-meter">
              <div className="vu-fill" style={{ width: `${Math.min(100, masterMeter.level * 100)}%` }} />
              <div className="vu-peak" style={{ left: `${Math.min(99, masterMeter.peak * 100)}%` }} />
            </div>
            <div className="mixer-controls">
              <button
                className={`button small ${masterMuted ? "danger" : "quiet"}`}
                onClick={() => {
                  const next = !masterMuted;
                  setMasterMuted(next);
                  audioEngine.setMasterVolume(masterGain, next);
                }}
              >
                {masterMuted ? "Muted" : "Mute"}
              </button>
              <input
                type="range"
                min={0}
                max={2}
                step={0.01}
                value={masterGain}
                onChange={(e) => {
                  const g = Number(e.target.value);
                  setMasterGain(g);
                  audioEngine.setMasterVolume(g, masterMuted);
                }}
              />
              <button
                className={`button small ${monitorAudio ? "primary" : "quiet"}`}
                onClick={() => {
                  const next = !monitorAudio;
                  setMonitorAudio(next);
                  audioEngine.setMonitorEnabled(next);
                }}
                title="Monitor master output through speakers"
              >
                Mon
              </button>
            </div>
          </div>

          <div className="mixer-channels-scroll">
            {audioChannels.map((ch) => (
              <div key={ch.id} className="mixer-channel">
                <div className="mixer-head">
                  <strong title={ch.name}>{ch.name}</strong>
                  <span className="db-readout">{linearToDb(ch.muted ? 0 : ch.gain)}</span>
                </div>
                <div className="vu-meter">
                  <div className="vu-fill" style={{ width: `${Math.min(100, ch.level * 100)}%` }} />
                  <div className="vu-peak" style={{ left: `${Math.min(99, ch.peak * 100)}%` }} />
                </div>
                <div className="mixer-controls">
                  <button className={`icon-mini ${ch.muted ? "danger-bg" : ""}`} onClick={() => audioEngine.updateChannel(ch.id, { muted: !ch.muted })}>M</button>
                  <button className={`icon-mini ${ch.solo ? "solo-bg" : ""}`} onClick={() => audioEngine.updateChannel(ch.id, { solo: !ch.solo })}>S</button>
                  <input type="range" min={0} max={2} step={0.01} value={ch.gain} onChange={(e) => audioEngine.updateChannel(ch.id, { gain: Number(e.target.value) })} />
                  <button className={`icon-mini ${ch.highpass ? "on-bg" : ""}`} title="High-pass 90Hz" onClick={() => audioEngine.updateChannel(ch.id, { highpass: !ch.highpass })}>HP</button>
                  <button className={`icon-mini ${ch.compressor ? "on-bg" : ""}`} title="Dynamics Compressor" onClick={() => audioEngine.updateChannel(ch.id, { compressor: !ch.compressor })}>CMP</button>
                  <button className="icon-mini danger-text" onClick={() => audioEngine.removeChannel(ch.id)}>×</button>
                </div>
              </div>
            ))}
            {audioChannels.length === 0 && (
              <p className="empty-state">Add a Mic, Screen Share with audio, Audio cue from Media Bin, or Test Tone.</p>
            )}
          </div>
        </section>

        {/* Source Inspector: Transform / Filters / Chroma Key / Output Profile */}
        <section className="panel-card dock-card inspector-card">
          <div className="segmented-tabs compact-tabs">
            <button className={inspectorTab === "transform" ? "active" : ""} onClick={() => setInspectorTab("transform")}>Transform</button>
            <button className={inspectorTab === "filters" ? "active" : ""} onClick={() => setInspectorTab("filters")}>Filters &amp; Key</button>
            <button className={inspectorTab === "profile" ? "active" : ""} onClick={() => setInspectorTab("profile")}>Profile</button>
          </div>

          {inspectorTab === "profile" && activeProfile && (
            <div className="inspector-body">
              <label>
                <span>OUTPUT PROFILE</span>
                <div className="btn-row">
                  <select
                    style={{ flex: 1 }}
                    value={activeProfile.id}
                    onChange={(e) => onUpdateProject((c) => ({ ...c, activeOutputProfileId: e.target.value }))}
                  >
                    {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                  <button className="button small quiet" title="New profile" onClick={addOutputProfile}>＋</button>
                  <button className="button small quiet danger-text" title="Delete profile" onClick={() => deleteOutputProfile(activeProfile.id)}>×</button>
                </div>
              </label>
              <div className="mini-grid-2">
                <label><span>WIDTH</span><input type="number" value={activeProfile.width} onChange={(e) => onUpdateProject((c) => ({ ...c, outputProfiles: profiles.map((p) => p.id === activeProfile.id ? { ...p, width: Math.max(320, Number(e.target.value) || 1280) } : p) }))} /></label>
                <label><span>HEIGHT</span><input type="number" value={activeProfile.height} onChange={(e) => onUpdateProject((c) => ({ ...c, outputProfiles: profiles.map((p) => p.id === activeProfile.id ? { ...p, height: Math.max(240, Number(e.target.value) || 720) } : p) }))} /></label>
                <label><span>FPS</span><select value={activeProfile.fps} onChange={(e) => onUpdateProject((c) => ({ ...c, outputProfiles: profiles.map((p) => p.id === activeProfile.id ? { ...p, fps: Number(e.target.value) as 24 | 30 | 60 } : p) }))}><option value={24}>24</option><option value={30}>30</option><option value={60}>60</option></select></label>
                <label><span>BITRATE (kbps)</span><input type="number" value={activeProfile.videoBitrateKbps} onChange={(e) => onUpdateProject((c) => ({ ...c, outputProfiles: profiles.map((p) => p.id === activeProfile.id ? { ...p, videoBitrateKbps: Math.max(500, Number(e.target.value) || 4000) } : p) }))} /></label>
                <label><span>REPLAY (sec)</span><input type="number" min={5} max={180} value={activeProfile.replayBufferSec} onChange={(e) => onUpdateProject((c) => ({ ...c, outputProfiles: profiles.map((p) => p.id === activeProfile.id ? { ...p, replayBufferSec: Math.max(5, Math.min(180, Number(e.target.value) || 30)) } : p) }))} /></label>
                <label className="color-cell"><span>CANVAS BG</span><input type="color" value={activeProfile.canvasBg} onChange={(e) => onUpdateProject((c) => ({ ...c, outputProfiles: profiles.map((p) => p.id === activeProfile.id ? { ...p, canvasBg: e.target.value } : p) }))} /></label>
              </div>
              <p className="hint-note">
                For RTMP streaming (YouTube / Twitch), connect an external OBS Studio instance via the OBS Bridge tab or point WHIP to a WebRTC-to-RTMP relay.
              </p>
            </div>
          )}

          {inspectorTab === "transform" && (selectedSource ? (
            <div className="inspector-body">
              <div className="inspector-title">{selectedSource.name}</div>
              <div className="mini-grid-2">
                <label><span>X ({Math.round(selectedSource.x * 100)}%)</span><input type="range" min={-0.5} max={1} step={0.01} disabled={selectedSource.locked} value={selectedSource.x} onChange={(e) => updateSource(selectedSource.id, { x: Number(e.target.value) })} /></label>
                <label><span>Y ({Math.round(selectedSource.y * 100)}%)</span><input type="range" min={-0.5} max={1} step={0.01} disabled={selectedSource.locked} value={selectedSource.y} onChange={(e) => updateSource(selectedSource.id, { y: Number(e.target.value) })} /></label>
                <label><span>W ({Math.round(selectedSource.width * 100)}%)</span><input type="range" min={0.05} max={1.5} step={0.01} disabled={selectedSource.locked} value={selectedSource.width} onChange={(e) => updateSource(selectedSource.id, { width: Number(e.target.value) })} /></label>
                <label><span>H ({Math.round(selectedSource.height * 100)}%)</span><input type="range" min={0.05} max={1.5} step={0.01} disabled={selectedSource.locked} value={selectedSource.height} onChange={(e) => updateSource(selectedSource.id, { height: Number(e.target.value) })} /></label>
                <label><span>OPACITY</span><input type="range" min={0} max={1} step={0.02} value={selectedSource.opacity} onChange={(e) => updateSource(selectedSource.id, { opacity: Number(e.target.value) })} /></label>
                <label><span>ROTATE ({selectedSource.rotation}°)</span><input type="range" min={-180} max={180} step={1} value={selectedSource.rotation} onChange={(e) => updateSource(selectedSource.id, { rotation: Number(e.target.value) })} /></label>
              </div>
              <div className="btn-row">
                <button className="button small quiet" onClick={() => updateSource(selectedSource.id, { x: 0, y: 0, width: 1, height: 1, rotation: 0 })}>Full Canvas</button>
                <button className="button small quiet" onClick={() => updateSource(selectedSource.id, { flipX: !selectedSource.flipX })}>Flip H</button>
                <button className="button small quiet" onClick={() => updateSource(selectedSource.id, { flipY: !selectedSource.flipY })}>Flip V</button>
              </div>
              {selectedSource.kind === "layout" && (
                <label>
                  <span>LINKED CUSTOM LAYOUT</span>
                  <select
                    value={selectedSource.layoutId ?? ""}
                    onChange={(e) => updateSource(selectedSource.id, { layoutId: e.target.value || undefined })}
                  >
                    <option value="">Choose layout…</option>
                    {(project.customLayouts ?? []).map((l) => (
                      <option key={l.id} value={l.id}>{l.name}</option>
                    ))}
                  </select>
                </label>
              )}
              {(selectedSource.kind === "camera" || selectedSource.kind === "screen") && (
                <label>
                  <span>BOUND CAMERA SLOT (SHARED)</span>
                  <select
                    value={selectedSource.cameraId ?? ""}
                    onChange={(e) => updateSource(selectedSource.id, { cameraId: e.target.value || undefined })}
                  >
                    <option value="">Standalone direct capture</option>
                    {cameraSlots.map((slot) => (
                      <option key={slot.id} value={slot.id}>
                        {slot.name} ({cameraHub.getEntry(slot.id)?.status === "live" ? "LIVE" : "OFF"})
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {selectedSource.kind === "text" && (
                <label><span>TEXT</span><input value={selectedSource.text ?? ""} onChange={(e) => updateSource(selectedSource.id, { text: e.target.value })} /></label>
              )}
              {selectedSource.kind === "color" && (
                <div className="mini-grid-2">
                  <label className="color-cell"><span>COLOR 1</span><input type="color" value={selectedSource.color ?? "#182736"} onChange={(e) => updateSource(selectedSource.id, { color: e.target.value })} /></label>
                  <label className="color-cell"><span>COLOR 2</span><input type="color" value={selectedSource.colorEnd ?? selectedSource.color ?? "#0a0f15"} onChange={(e) => updateSource(selectedSource.id, { colorEnd: e.target.value })} /></label>
                </div>
              )}
            </div>
          ) : <p className="empty-state">Select a source to transform.</p>)}

          {inspectorTab === "filters" && (selectedSource ? (
            <div className="inspector-body">
              <div className="mini-grid-2">
                <label><span>BRIGHT ({selectedSource.filters.brightness}%)</span><input type="range" min={0} max={200} value={selectedSource.filters.brightness} onChange={(e) => updateSource(selectedSource.id, { filters: { ...selectedSource.filters, brightness: Number(e.target.value) } })} /></label>
                <label><span>CONTRAST ({selectedSource.filters.contrast}%)</span><input type="range" min={0} max={200} value={selectedSource.filters.contrast} onChange={(e) => updateSource(selectedSource.id, { filters: { ...selectedSource.filters, contrast: Number(e.target.value) } })} /></label>
                <label><span>SAT ({selectedSource.filters.saturation}%)</span><input type="range" min={0} max={200} value={selectedSource.filters.saturation} onChange={(e) => updateSource(selectedSource.id, { filters: { ...selectedSource.filters, saturation: Number(e.target.value) } })} /></label>
                <label><span>BLUR ({selectedSource.filters.blur}px)</span><input type="range" min={0} max={20} value={selectedSource.filters.blur} onChange={(e) => updateSource(selectedSource.id, { filters: { ...selectedSource.filters, blur: Number(e.target.value) } })} /></label>
                <label><span>GRAY ({selectedSource.filters.grayscale}%)</span><input type="range" min={0} max={100} value={selectedSource.filters.grayscale} onChange={(e) => updateSource(selectedSource.id, { filters: { ...selectedSource.filters, grayscale: Number(e.target.value) } })} /></label>
                <label><span>HUE ({selectedSource.filters.hueRotate}°)</span><input type="range" min={0} max={360} value={selectedSource.filters.hueRotate} onChange={(e) => updateSource(selectedSource.id, { filters: { ...selectedSource.filters, hueRotate: Number(e.target.value) } })} /></label>
              </div>
              <div className="chroma-box">
                <label className="checkbox-inline">
                  <input
                    type="checkbox"
                    checked={selectedSource.filters.chromaKeyEnabled}
                    onChange={(e) => updateSource(selectedSource.id, { filters: { ...selectedSource.filters, chromaKeyEnabled: e.target.checked } })}
                  />
                  <span>Chroma Key (Green/Blue Screen)</span>
                </label>
                {selectedSource.filters.chromaKeyEnabled && (
                  <div className="mini-grid-3">
                    <label className="color-cell"><span>KEY</span><input type="color" value={selectedSource.filters.chromaKeyColor} onChange={(e) => updateSource(selectedSource.id, { filters: { ...selectedSource.filters, chromaKeyColor: e.target.value } })} /></label>
                    <label><span>SIM</span><input type="range" min={5} max={80} value={selectedSource.filters.chromaKeySimilarity} onChange={(e) => updateSource(selectedSource.id, { filters: { ...selectedSource.filters, chromaKeySimilarity: Number(e.target.value) } })} /></label>
                    <label><span>SOFT</span><input type="range" min={1} max={60} value={selectedSource.filters.chromaKeySmoothness} onChange={(e) => updateSource(selectedSource.id, { filters: { ...selectedSource.filters, chromaKeySmoothness: Number(e.target.value) } })} /></label>
                  </div>
                )}
              </div>
            </div>
          ) : <p className="empty-state">Select a source to adjust filters.</p>)}
        </section>
      </div>
    </div>
  );
}

