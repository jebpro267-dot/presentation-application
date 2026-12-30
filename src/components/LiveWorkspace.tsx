import { useEffect, useMemo, useRef, useState } from "react";
import { cameraHub } from "../media/cameraHub";
import type { StudioCompositor } from "../media/compositorEngine";
import { moveItemById } from "../state/reorder";
import type { LiveElements, Project } from "../types";
import { CameraFeed } from "./CameraFeed";
import { SlideRenderer } from "./SlideRenderer";

type LiveWorkspaceProps = {
  project: Project;
  compositor: StudioCompositor | null;
  onUpdateProject: (updater: (p: Project) => Project, coalesceMs?: number) => void;
  onOpenCamerasPage: () => void;
  onOpenLayoutsPage: () => void;
  onOpenPresentationPage: () => void;
  onLoadSampleShow: () => void;
  onNotify: (msg: string) => void;
};

export function LiveWorkspace({
  project,
  compositor,
  onUpdateProject,
  onOpenCamerasPage,
  onOpenLayoutsPage,
  onOpenPresentationPage,
  onLoadSampleShow,
  onNotify,
}: LiveWorkspaceProps) {
  const mirrorCanvasRef = useRef<HTMLCanvasElement>(null);
  const [, setCamTick] = useState(0);
  const [autoAdvance, setAutoAdvance] = useState(false);
  const [autoSec, setAutoSec] = useState(5);
  const [quickSearch, setQuickSearch] = useState("");
  const [quickMsg, setQuickMsg] = useState(project.stageMessage?.text ?? "");
  const [dragCueId, setDragCueId] = useState<string | null>(null);
  const [dragOverCueId, setDragOverCueId] = useState<string | null>(null);
  const [dragSceneId, setDragSceneId] = useState<string | null>(null);
  const [dragOverSceneId, setDragOverSceneId] = useState<string | null>(null);

  useEffect(() => cameraHub.subscribe(() => setCamTick((t) => t + 1)), []);
  useEffect(() => {
    setQuickMsg(project.stageMessage?.text ?? "");
  }, [project.stageMessage?.text]);

  const layouts = project.customLayouts ?? [];
  const activeLayout = layouts.find((l) => l.id === project.activeLayoutId) ?? null;
  const cameraSlots = project.cameraSlots ?? [];
  const bindings = project.cameraBindings ?? {};

  // Collect unique generic camera / screen-share slot names referenced by the active layout
  const layoutCamSlotNames = useMemo(() => {
    if (!activeLayout) return [];
    const names = activeLayout.regions
      .filter((r) => r.kind === "camera" || r.kind === "screen-share")
      .map((r) => r.slotName || r.label || "Camera A");
    return [...new Set(names)];
  }, [activeLayout]);

  const liveIndex = project.slides.findIndex((s) => s.id === project.liveSlideId);
  const liveSlide = liveIndex >= 0 ? project.slides[liveIndex] : null;
  const nextSlide =
    liveIndex >= 0 && liveIndex < project.slides.length - 1
      ? project.slides[liveIndex + 1]
      : null;
  const hasStudioScenes = project.scenes.length > 0;
  useEffect(() => {
    if (!compositor || !hasStudioScenes) return;
    compositor.setMirrorCanvas(mirrorCanvasRef.current);
    return () => compositor.setMirrorCanvas(null);
  }, [compositor, hasStudioScenes]);

  const currentScene = useMemo(
    () => project.scenes.find((s) => s.id === project.currentSceneId) ?? project.scenes[0],
    [project.scenes, project.currentSceneId],
  );
  const clear = project.clearState ?? {
    blackout: false,
    clearText: false,
    clearBackground: false,
    clearOverlays: false,
    freeze: false,
    showLogo: false,
  };
  const liveElements = project.liveElements ?? {
    title: true,
    body: true,
    background: true,
    overlays: true,
    timer: true,
    logo: false,
  };
  const programCamera =
    cameraSlots.find((s) => s.id === project.programCameraId) ?? cameraSlots[0] ?? null;

  const isBlank =
    project.slides.length === 0 && layouts.length === 0 && cameraSlots.length === 0;

  useEffect(() => {
    if (!autoAdvance || project.slides.length === 0) return;
    const delay =
      (liveSlide?.autoAdvanceSec && liveSlide.autoAdvanceSec > 0
        ? liveSlide.autoAdvanceSec
        : autoSec) * 1000;
    const id = window.setTimeout(() => {
      const nextIdx = (liveIndex + 1) % project.slides.length;
      onUpdateProject((c) => ({ ...c, liveSlideId: c.slides[nextIdx].id }));
    }, Math.max(1000, delay));
    return () => window.clearTimeout(id);
  }, [autoAdvance, autoSec, liveIndex, liveSlide?.autoAdvanceSec, project.slides.length, onUpdateProject]);

  const toggleClear = (key: keyof typeof clear) => {
    onUpdateProject((c) => ({
      ...c,
      clearState: { ...clear, [key]: !clear[key] },
    }));
  };

  const clearAll = () => {
    onUpdateProject((c) => ({
      ...c,
      clearState: {
        blackout: true,
        clearText: true,
        clearBackground: true,
        clearOverlays: true,
        freeze: false,
        showLogo: false,
      },
    }));
  };

  const resetClear = () => {
    onUpdateProject((c) => ({
      ...c,
      clearState: {
        blackout: false,
        clearText: false,
        clearBackground: false,
        clearOverlays: false,
        freeze: false,
        showLogo: false,
      },
    }));
  };

  const bindSlotToCamera = async (slotName: string, cameraId: string) => {
    onUpdateProject((c) => ({
      ...c,
      cameraBindings: { ...(c.cameraBindings ?? {}), [slotName]: cameraId },
    }));
    const slot = cameraSlots.find((s) => s.id === cameraId);
    if (slot && cameraHub.getEntry(slot.id)?.status !== "live" && slot.kind !== "screen") {
      try {
        await cameraHub.startSlot(slot);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : `Could not start ${slot.name}.`);
      }
    }
  };

  const cutToCamera = async (slotId: string) => {
    const slot = cameraSlots.find((s) => s.id === slotId);
    if (!slot) return;
    // Also assign first layout camera slot when operator clicks a camera tile or hits 1–9
    const firstLayoutSlot = layoutCamSlotNames[0];
    onUpdateProject((c) => ({
      ...c,
      programCameraId: slotId,
      cameraBindings: firstLayoutSlot
        ? { ...(c.cameraBindings ?? {}), [firstLayoutSlot]: slotId }
        : c.cameraBindings,
    }));
    if (cameraHub.getEntry(slotId)?.status !== "live" && slot.kind !== "screen") {
      try {
        await cameraHub.startSlot(slot);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : `Could not start ${slot.name}.`);
      }
    }
  };

  const filteredCues = project.slides.filter((s) => {
    const q = quickSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      s.title.toLowerCase().includes(q) ||
      s.body.toLowerCase().includes(q) ||
      (s.section ?? "").toLowerCase().includes(q)
    );
  });

  const hasAnyClear =
    clear.blackout ||
    clear.clearText ||
    clear.clearBackground ||
    clear.clearOverlays ||
    clear.freeze ||
    clear.showLogo;

  return (
    <div className="live-page-wrap">
      {isBlank && (
        <section className="panel-card blank-hero">
          <div>
            <p className="eyebrow">BLANK PROJECT — FULL OPERATOR CONTROL</p>
            <h2>Nothing is built-in. Build your show your way.</h2>
            <p>
              Add your own cameras, design unlimited custom screen layouts with drag-and-resize boxes, create slides/songs/scriptures, and assign a different layout to every output screen.
            </p>
          </div>
          <div className="btn-row wrap-row">
            <button className="button primary" onClick={onOpenLayoutsPage}>＋ Create First Layout</button>
            <button className="button" onClick={onOpenCamerasPage}>＋ Add Cameras</button>
            <button className="button" onClick={onOpenPresentationPage}>＋ Add Slides</button>
            <button className="button quiet" onClick={onLoadSampleShow}>Load Sample Show</button>
          </div>
        </section>
      )}

      <div className="live-grid">
        <section className="live-left">
          <div className="live-monitors-row">
            <div className="monitor-box">
              <div className="monitor-heading">
                <span>
                  <i className="monitor-dot red" /> ON AIR OUTPUT
                  {currentScene && <span className="tally-chip live">{currentScene.name}</span>}
                  {clear.blackout && <span className="tally-chip rec">BLACKOUT</span>}
                </span>
                <span>{liveIndex >= 0 ? `${liveIndex + 1} / ${project.slides.length}` : "IDLE"}</span>
              </div>
              <div className="monitor-frame big">
                {hasStudioScenes ? (
                  <canvas ref={mirrorCanvasRef} className="live-mirror-canvas" />
                ) : (
                  <SlideRenderer
                    projectName={project.name}
                    slide={liveSlide}
                    sceneColor={currentScene?.color}
                    liveElements={liveElements}
                    overlays={project.overlays}
                    timers={project.timers}
                    clearState={clear}
                    logoText={project.logoText}
                    compact
                    emptyLabel="No scene or slide active"
                  />
                )}
              </div>
            </div>

            <div className="monitor-box next-box">
              <div className="monitor-heading">
                <span><i className="monitor-dot amber" /> UP NEXT</span>
                <span>{nextSlide?.section || "—"}</span>
              </div>
              <div className="monitor-frame">
                <SlideRenderer
                  slide={nextSlide}
                  compact
                  emptyLabel="No next slide"
                />
              </div>
              <div className="next-notes">
                <small>STAGE NOTES</small>
                <p>{liveSlide?.notes || "No notes for current cue."}</p>
              </div>
            </div>
          </div>

          {/* Transport & Quick Clear Buttons */}
          <div className="panel-card live-action-bar">
            <div className="btn-row">
              <button
                className="button"
                disabled={liveIndex <= 0}
                onClick={() =>
                  onUpdateProject((c) => ({
                    ...c,
                    liveSlideId: c.slides[Math.max(0, liveIndex - 1)].id,
                    clearState: { ...clear, blackout: false, showLogo: false },
                  }))
                }
              >
                ← Prev
              </button>
              <button
                className="button primary"
                disabled={project.slides.length === 0 || liveIndex >= project.slides.length - 1}
                onClick={() =>
                  onUpdateProject((c) => ({
                    ...c,
                    liveSlideId: c.slides[liveIndex < 0 ? 0 : liveIndex + 1].id,
                    clearState: { ...clear, blackout: false, showLogo: false },
                  }))
                }
              >
                Next Cue →
              </button>
              <label className="checkbox-inline">
                <input type="checkbox" checked={autoAdvance} onChange={(e) => setAutoAdvance(e.target.checked)} />
                <span>Auto</span>
              </label>
              <input
                type="number"
                className="mini-num"
                min={1}
                max={300}
                value={autoSec}
                onChange={(e) => setAutoSec(Math.max(1, Number(e.target.value) || 5))}
                title="Auto-advance interval (seconds)"
              />
            </div>

            <div className="btn-row wrap-row">
              <button className={`button small ${clear.blackout ? "danger" : "quiet"}`} onClick={() => toggleClear("blackout")}>Blackout</button>
              <button className={`button small ${clear.clearText ? "danger" : "quiet"}`} onClick={() => toggleClear("clearText")}>Clear Text</button>
              <button className={`button small ${clear.clearBackground ? "danger" : "quiet"}`} onClick={() => toggleClear("clearBackground")}>Clear BG</button>
              <button className={`button small ${clear.clearOverlays ? "danger" : "quiet"}`} onClick={() => toggleClear("clearOverlays")}>Clear Ov</button>
              <button className={`button small ${clear.freeze ? "danger" : "quiet"}`} onClick={() => toggleClear("freeze")}>Freeze</button>
              <button className={`button small ${clear.showLogo ? "primary" : "quiet"}`} onClick={() => toggleClear("showLogo")}>Logo</button>
              <button className="button small quiet" onClick={clearAll}>Clear All</button>
              {hasAnyClear && (
                <button className="button small primary" onClick={resetClear}>Restore</button>
              )}
            </div>
          </div>

          {/* Unified Scenes Switcher (100% synced with Studio Mixer!) */}
          <div className="live-sub-grid">
            <div className="panel-card">
              <div className="strip-header">
                <strong>SCENES (SYNCED WITH STUDIO MIXER)</strong>
                <button className="link-btn" onClick={onOpenLayoutsPage}>Build Layout →</button>
              </div>
              {project.scenes.length > 0 ? (
                <div className="overlay-toggle-chips">
                  {project.scenes.map((sc) => (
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
                          onUpdateProject((curr) => ({
                            ...curr,
                            studioCollections: (curr.studioCollections ?? []).map((col) =>
                              col.id === (curr.activeStudioCollectionId || curr.studioCollections?.[0]?.id)
                                ? { ...col, scenes: moveItemById(col.scenes, dragSceneId, sc.id) }
                                : col,
                            ),
                          }));
                        }
                        setDragSceneId(null);
                        setDragOverSceneId(null);
                      }}
                      onDragEnd={() => {
                        setDragSceneId(null);
                        setDragOverSceneId(null);
                      }}
                      className={`live-scene-pill draggable-item ${project.currentSceneId === sc.id ? "active" : ""} ${dragOverSceneId === sc.id ? "is-drag-over" : ""}`}
                    >
                      <button
                        className="live-scene-pill-btn"
                        onClick={() =>
                          onUpdateProject((c) => ({
                            ...c,
                            studioCollections: (c.studioCollections ?? []).map((col) =>
                              col.id === (c.activeStudioCollectionId || c.studioCollections?.[0]?.id)
                                ? { ...col, programSceneId: sc.id }
                                : col,
                            ),
                          }))
                        }
                      >
                        {sc.name}
                      </button>
                      <button
                        className="icon-mini danger-text"
                        title={`Delete scene "${sc.name}"`}
                        onClick={() =>
                          onUpdateProject((c) => ({
                            ...c,
                            studioCollections: (c.studioCollections ?? []).map((col) => {
                              if (col.id !== (c.activeStudioCollectionId || c.studioCollections?.[0]?.id)) return col;
                              const rem = col.scenes.filter((x) => x.id !== sc.id);
                              return {
                                ...col,
                                scenes: rem,
                                programSceneId: col.programSceneId === sc.id ? (rem[0]?.id ?? "") : col.programSceneId,
                                previewSceneId: col.previewSceneId === sc.id ? (rem[0]?.id ?? "") : col.previewSceneId,
                              };
                            }),
                          }))
                        }
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="hint-note">
                  No scenes yet. Design a layout in <button className="link-btn" onClick={onOpenLayoutsPage}>Layouts</button> and click <strong>Send to Scenes</strong>.
                </p>
              )}

              {layoutCamSlotNames.length > 0 && (
                <div className="slot-bindings-box">
                  <div className="editor-section-label">ASSIGN CAMERAS TO LAYOUT SLOTS</div>
                  {layoutCamSlotNames.map((slotName) => (
                    <label className="slot-binding-row" key={slotName}>
                      <span>{slotName}</span>
                      <select
                        value={bindings[slotName] ?? ""}
                        onChange={(e) => void bindSlotToCamera(slotName, e.target.value)}
                      >
                        <option value="">Unassigned</option>
                        {cameraSlots.map((cam) => (
                          <option key={cam.id} value={cam.id}>
                            {cam.name} ({cameraHub.getEntry(cam.id)?.status === "live" ? "LIVE" : "OFF"})
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              )}

              <div className="live-visibility-controls" style={{ marginTop: 8 }}>
                {(["title", "body", "background", "overlays", "timer"] as Array<keyof LiveElements>).map((key) => (
                  <label className="checkbox-inline" key={key}>
                    <input
                      type="checkbox"
                      checked={liveElements[key] !== false}
                      onChange={() =>
                        onUpdateProject((c) => ({
                          ...c,
                          liveElements: { ...liveElements, [key]: !(liveElements[key] !== false) },
                        }))
                      }
                    />
                    <span>{key}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="panel-card">
              <div className="strip-header">
                <strong>OVERLAYS &amp; STAGE FLASH</strong>
              </div>
              {(project.overlays ?? []).length > 0 ? (
                <div className="overlay-toggle-chips">
                  {(project.overlays ?? []).map((ov) => (
                    <button
                      key={ov.id}
                      className={`button small ${ov.active ? "primary" : "quiet"}`}
                      onClick={() =>
                        onUpdateProject((c) => ({
                          ...c,
                          overlays: (c.overlays ?? []).map((x) => (x.id === ov.id ? { ...x, active: !x.active } : x)),
                        }))
                      }
                    >
                      {ov.name}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="hint-note">No overlays yet. Add an Overlays block in Layouts to create lower thirds, tickers, or badges.</p>
              )}
              <div className="stage-msg-row">
                <input
                  placeholder="Quick alert to Stage Monitor…"
                  value={quickMsg}
                  onChange={(e) => setQuickMsg(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      onUpdateProject((c) => ({
                        ...c,
                        stageMessage: { text: quickMsg.trim(), urgent: false, active: Boolean(quickMsg.trim()), sentAt: Date.now() },
                      }));
                    }
                  }}
                />
                <button
                  className="button small"
                  onClick={() =>
                    onUpdateProject((c) => ({
                      ...c,
                      stageMessage: { text: quickMsg.trim(), urgent: false, active: Boolean(quickMsg.trim()), sentAt: Date.now() },
                    }))
                  }
                >
                  Send
                </button>
              </div>
            </div>
          </div>

          {/* Live Multi-Camera Switcher */}
          <section className="panel-card live-multicam-panel">
            <div className="strip-header">
              <strong>
                LIVE CAMERA SWITCHER · KEYS 1–9
                {layoutCamSlotNames[0] ? ` (FEEDS "${layoutCamSlotNames[0]}")` : ""}
              </strong>
              <button className="link-btn" onClick={onOpenCamerasPage}>Manage Cameras →</button>
            </div>
            <div className="live-multicam-grid">
              {programCamera && (
                <div className="live-cam-pgm">
                  <div className="live-cam-pgm-label">
                    <i className="tally-pgm">PGM</i>
                    <span>{programCamera.name}</span>
                  </div>
                  <CameraFeed slot={programCamera} fallbackLabel="Start camera in Cameras tab" />
                </div>
              )}
              <div className="live-cam-tiles">
                {cameraSlots.map((slot, idx) => {
                  const isLive = cameraHub.getEntry(slot.id)?.status === "live";
                  const isPgm = programCamera?.id === slot.id;
                  return (
                    <button
                      key={slot.id}
                      className={`live-cam-tile ${isPgm ? "is-pgm" : ""}`}
                      onClick={() => void cutToCamera(slot.id)}
                    >
                      <div className="live-cam-thumb">
                        <CameraFeed slot={slot} fallbackLabel={slot.kind === "screen" ? "Screen" : "OFF"} />
                        <span className="live-cam-key">{idx + 1}</span>
                        {isLive && <span className="live-cam-dot" />}
                      </div>
                      <strong>{slot.name}</strong>
                    </button>
                  );
                })}
                <button className="live-cam-tile add-tile" onClick={onOpenCamerasPage}>
                  <span>＋</span>
                  <strong>Add Cam</strong>
                </button>
              </div>
            </div>
          </section>
        </section>

        {/* Right: Rundown Cue List */}
        <aside className="panel-card live-rundown-card">
          <div className="panel-title">
            <div>
              <p className="eyebrow">SHOW RUNDOWN</p>
              <h2>Live Cues ({project.slides.length})</h2>
            </div>
            <button className="link-btn" onClick={onOpenPresentationPage}>Edit →</button>
          </div>
          <input
            type="search"
            className="rundown-search"
            placeholder="Filter cues…"
            value={quickSearch}
            onChange={(e) => setQuickSearch(e.target.value)}
          />
          <div className="live-slide-list">
            {filteredCues.map((slide) => {
              const idx = project.slides.findIndex((s) => s.id === slide.id);
              const active = slide.id === project.liveSlideId;
              return (
                <button
                  key={slide.id}
                  draggable
                  onDragStart={() => setDragCueId(slide.id)}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOverCueId(slide.id);
                  }}
                  onDragLeave={() => setDragOverCueId((c) => (c === slide.id ? null : c))}
                  onDrop={() => {
                    if (dragCueId) {
                      onUpdateProject((c) => ({ ...c, slides: moveItemById(c.slides, dragCueId, slide.id) }));
                    }
                    setDragCueId(null);
                    setDragOverCueId(null);
                  }}
                  onDragEnd={() => {
                    setDragCueId(null);
                    setDragOverCueId(null);
                  }}
                  className={`live-slide-cue draggable-item ${active ? "on-air" : ""} ${dragOverCueId === slide.id ? "is-drag-over" : ""}`}
                  onClick={() =>
                    onUpdateProject((c) => ({
                      ...c,
                      liveSlideId: slide.id,
                      clearState: { ...clear, blackout: false, showLogo: false },
                    }))
                  }
                >
                  <span className="drag-grip" aria-hidden="true">⋮⋮</span>
                  <b>{String(idx + 1).padStart(2, "0")}</b>
                  <div className="rundown-mini-thumb">
                    <SlideRenderer slide={slide} compact />
                  </div>
                  <span className="rundown-copy">
                    <strong>{slide.title || "Untitled"}</strong>
                    <small>{slide.section || slide.kind || "Slide"}</small>
                  </span>
                  {active && <i>LIVE</i>}
                </button>
              );
            })}
            {filteredCues.length === 0 && (
              <p className="empty-state">No cues yet. Create slides in Presentations.</p>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
