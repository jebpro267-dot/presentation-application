import { useEffect, useMemo, useState } from "react";
import { cameraHub } from "../media/cameraHub";
import { openStageWindow } from "../state/stageSync";
import type { LiveElements, LiveLayout, Project } from "../types";
import { CameraFeed } from "./CameraFeed";
import { SlideRenderer } from "./SlideRenderer";

type LiveWorkspaceProps = {
  project: Project;
  onUpdateProject: (updater: (p: Project) => Project, coalesceMs?: number) => void;
  onOpenCamerasPage: () => void;
  onNotify: (msg: string) => void;
};

export function LiveWorkspace({
  project,
  onUpdateProject,
  onOpenCamerasPage,
  onNotify,
}: LiveWorkspaceProps) {
  const [, setCamTick] = useState(0);
  const [autoAdvance, setAutoAdvance] = useState(false);
  const [autoSec, setAutoSec] = useState(5);
  const [quickSearch, setQuickSearch] = useState("");
  const [quickMsg, setQuickMsg] = useState(project.stageMessage?.text ?? "");

  useEffect(() => cameraHub.subscribe(() => setCamTick((t) => t + 1)), []);
  useEffect(() => {
    setQuickMsg(project.stageMessage?.text ?? "");
  }, [project.stageMessage?.text]);

  const liveIndex = project.slides.findIndex((s) => s.id === project.liveSlideId);
  const liveSlide = liveIndex >= 0 ? project.slides[liveIndex] : null;
  const nextSlide =
    liveIndex >= 0 && liveIndex < project.slides.length - 1
      ? project.slides[liveIndex + 1]
      : null;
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
  const cameraSlots = project.cameraSlots ?? [];
  const programCamera =
    cameraSlots.find((s) => s.id === project.programCameraId) ?? cameraSlots[0] ?? null;

  // Auto-advance slideshow timer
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

  const cutToCamera = async (slotId: string) => {
    const slot = cameraSlots.find((s) => s.id === slotId);
    if (!slot) return;
    onUpdateProject((c) => ({ ...c, programCameraId: slotId }));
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
    <div className="live-grid">
      {/* Left: Monitors + Action Bar + Multi-Cam Switcher + Quick Controls */}
      <section className="live-left">
        <div className="live-monitors-row">
          <div className="monitor-box">
            <div className="monitor-heading">
              <span>
                <i className="monitor-dot red" /> ON AIR SLIDES
                {clear.blackout && <span className="tally-chip rec">BLACKOUT</span>}
              </span>
              <span>{liveIndex >= 0 ? `${liveIndex + 1} / ${project.slides.length}` : "IDLE"}</span>
            </div>
            <div className="monitor-frame big">
              <SlideRenderer
                projectName={project.name}
                slide={liveSlide}
                sceneColor={currentScene?.color}
                liveLayout={project.liveLayout}
                liveElements={liveElements}
                overlays={project.overlays}
                timers={project.timers}
                clearState={clear}
                logoText={project.logoText}
                compact
              />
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
                liveLayout={project.liveLayout}
                compact
                emptyLabel="End of rundown"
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
              <input
                type="checkbox"
                checked={autoAdvance}
                onChange={(e) => setAutoAdvance(e.target.checked)}
              />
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

        {/* Dedicated Live Multi-Camera Switcher */}
        <section className="panel-card live-multicam-panel">
          <div className="strip-header">
            <strong>LIVE CAMERA SWITCHER · PRESS KEYS 1–9 TO CUT</strong>
            <button className="link-btn" onClick={onOpenCamerasPage}>Manage / Add Cameras →</button>
          </div>
          <div className="live-multicam-grid">
            {programCamera && (
              <div className="live-cam-pgm">
                <div className="live-cam-pgm-label">
                  <i className="tally-pgm">PGM</i>
                  <span>{programCamera.name}</span>
                </div>
                <CameraFeed slot={programCamera} fallbackLabel="Click a camera tile or Start in Cameras tab" />
              </div>
            )}
            <div className="live-cam-tiles">
              {cameraSlots.map((slot, idx) => {
                const entry = cameraHub.getEntry(slot.id);
                const isLive = entry?.status === "live";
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

        {/* Layout, Overlays & Quick Stage Message */}
        <div className="live-sub-grid">
          <div className="panel-card">
            <div className="strip-header">
              <strong>OUTPUT DESIGN</strong>
              <button className="link-btn" onClick={() => openStageWindow("audience")}>Launch Audience ↗</button>
            </div>
            <label className="live-layout-select">
              <span>LAYOUT</span>
              <select
                value={project.liveLayout ?? "center"}
                onChange={(e) => onUpdateProject((c) => ({ ...c, liveLayout: e.target.value as LiveLayout }))}
              >
                <option value="center">Centered</option>
                <option value="lower-third">Lower Third</option>
                <option value="title-only">Title Only</option>
                <option value="lyrics">Lyrics Focus</option>
                <option value="minimal">Minimal</option>
              </select>
            </label>
            <div className="live-visibility-controls">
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
              <button className="link-btn" onClick={() => openStageWindow("monitor")}>Launch Stage ↗</button>
            </div>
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
      </section>

      {/* Right: Rundown Cue List */}
      <aside className="panel-card live-rundown-card">
        <div className="panel-title">
          <div>
            <p className="eyebrow">SHOW RUNDOWN</p>
            <h2>Live Cues ({project.slides.length})</h2>
          </div>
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
                className={`live-slide-cue ${active ? "on-air" : ""}`}
                onClick={() =>
                  onUpdateProject((c) => ({
                    ...c,
                    liveSlideId: slide.id,
                    clearState: { ...clear, blackout: false, showLogo: false },
                  }))
                }
              >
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
        </div>
        <div className="source-strip">
          <div className="strip-header"><strong>QUICK SCENES</strong></div>
          <div className="scene-list">
            {project.scenes.map((sc) => (
              <button
                key={sc.id}
                className={`scene-tile ${sc.id === project.currentSceneId ? "active" : ""}`}
                onClick={() => onUpdateProject((c) => ({ ...c, currentSceneId: sc.id }))}
              >
                <span className="scene-thumb" style={{ background: sc.color }}>▧</span>
                <span>{sc.name}</span>
              </button>
            ))}
          </div>
        </div>
      </aside>
    </div>
  );
}
