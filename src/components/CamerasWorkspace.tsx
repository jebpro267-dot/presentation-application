import { useEffect, useRef, useState } from "react";
import { buildDroidCamUrl, cameraHub, type PtzValues } from "../media/cameraHub";
import { createStudioSource } from "../state/defaultData";
import { moveItemById } from "../state/reorder";
import type { CameraSlot, CameraSlotKind, Project, PtzPreset, StudioScene } from "../types";
import { CameraFeed } from "./CameraFeed";

type CamerasWorkspaceProps = {
  project: Project;
  onUpdateProject: (updater: (p: Project) => Project, coalesceMs?: number) => void;
  onNotify: (msg: string) => void;
  onJumpToStudio: () => void;
};

export function CamerasWorkspace({
  project,
  onUpdateProject,
  onNotify,
  onJumpToStudio,
}: CamerasWorkspaceProps) {
  const [, setTick] = useState(0);
  const slots = project.cameraSlots ?? [];
  const [selectedId, setSelectedId] = useState(slots[0]?.id ?? "");
  const [urlDraft, setUrlDraft] = useState("");
  const [dragCamId, setDragCamId] = useState<string | null>(null);
  const [dragOverCamId, setDragOverCamId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => cameraHub.subscribe(() => setTick((t) => t + 1)), []);
  useEffect(() => {
    void cameraHub.refreshDevices(false);
  }, []);

  const selectedSlot = slots.find((s) => s.id === selectedId) ?? slots[0] ?? null;
  const selectedEntry = selectedSlot ? cameraHub.getEntry(selectedSlot.id) : undefined;
  const devices = cameraHub.getDevices();

  useEffect(() => {
    setUrlDraft(selectedSlot?.mediaUrl ?? "");
  }, [selectedSlot?.id, selectedSlot?.mediaUrl]);

  const updateSlot = (id: string, patch: Partial<CameraSlot>) => {
    onUpdateProject(
      (curr) => ({
        ...curr,
        cameraSlots: (curr.cameraSlots ?? []).map((s) => (s.id === id ? { ...s, ...patch } : s)),
      }),
      200,
    );
  };

  const addSlot = (kind: CameraSlotKind, deviceId?: string, customName?: string) => {
    const nextNum = slots.length + 1;
    const labelMap: Record<CameraSlotKind, string> = {
      webcam: `Cam ${nextNum} · Webcam`,
      droidcam: `Cam ${nextNum} · DroidCam`,
      screen: `Cam ${nextNum} · Screen Share`,
      "video-url": `Cam ${nextNum} · Video Loop`,
      "test-bars": `Cam ${nextNum} · Test Bars`,
    };
    const slot: CameraSlot = {
      id: `cam-${crypto.randomUUID().slice(0, 8)}`,
      name: customName || labelMap[kind],
      kind,
      deviceId,
      resolution: "1280x720",
      fps: 30,
      droidcamHost: kind === "droidcam" ? "" : undefined,
      droidcamPort: kind === "droidcam" ? 4747 : undefined,
      droidcamPath: kind === "droidcam" ? "/video" : undefined,
      includeAudio: kind === "screen",
      ptzPresets: [],
    };
    onUpdateProject((curr) => ({
      ...curr,
      cameraSlots: [...(curr.cameraSlots ?? []), slot],
      programCameraId: curr.programCameraId ?? slot.id,
      previewCameraId: curr.previewCameraId ?? slot.id,
    }));
    setSelectedId(slot.id);
    if (kind === "test-bars") {
      void cameraHub.startSlot(slot);
    }
    onNotify(`Added "${slot.name}". Click Start to activate it.`);
  };

  const discoverAllCameras = async () => {
    const found = await cameraHub.refreshDevices(true);
    if (found.length === 0) {
      onNotify("No cameras detected. Connect a USB camera or capture card and try again.");
      return;
    }
    const existingIds = new Set(slots.map((s) => s.deviceId).filter(Boolean));
    const added: CameraSlot[] = [];
    found.forEach((dev, i) => {
      if (existingIds.has(dev.deviceId)) return;
      added.push({
        id: `cam-${crypto.randomUUID().slice(0, 8)}`,
        name: dev.label || `Camera ${slots.length + added.length + 1}`,
        kind: "webcam",
        deviceId: dev.deviceId,
        resolution: "1280x720",
        fps: 30,
        ptzPresets: [],
      });
      if (i === 0 && !selectedId) setSelectedId(added[0].id);
    });
    if (added.length > 0) {
      onUpdateProject((curr) => ({
        ...curr,
        cameraSlots: [...(curr.cameraSlots ?? []), ...added],
      }));
      onNotify(`Discovered and added ${added.length} camera device${added.length === 1 ? "" : "s"}!`);
    } else {
      onNotify(`Found ${found.length} connected camera${found.length === 1 ? "" : "s"} (all already added).`);
    }
  };

  const removeSlot = (id: string) => {
    cameraHub.stopSlot(id);
    onUpdateProject((curr) => {
      const remaining = (curr.cameraSlots ?? []).filter((s) => s.id !== id);
      return {
        ...curr,
        cameraSlots: remaining,
        programCameraId: curr.programCameraId === id ? remaining[0]?.id ?? null : curr.programCameraId,
        previewCameraId: curr.previewCameraId === id ? remaining[0]?.id ?? null : curr.previewCameraId,
      };
    });
    if (selectedId === id) {
      setSelectedId(slots.find((s) => s.id !== id)?.id ?? "");
    }
  };

  const toggleSlotPower = async (slot: CameraSlot) => {
    const entry = cameraHub.getEntry(slot.id);
    if (entry?.status === "live") {
      cameraHub.stopSlot(slot.id);
      return;
    }
    try {
      await cameraHub.startSlot(slot);
      onNotify(`Started "${slot.name}".`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : `Could not start "${slot.name}".`);
    }
  };

  const startAll = async () => {
    for (const slot of slots) {
      if (slot.kind === "screen") continue; // Requires explicit user gesture picker
      if (slot.kind === "video-url" && !slot.mediaUrl) continue;
      if (slot.kind === "droidcam" && !buildDroidCamUrl(slot)) continue;
      if (cameraHub.getEntry(slot.id)?.status !== "live") {
        await cameraHub.startSlot(slot).catch(() => undefined);
      }
    }
    onNotify("Attempted to start all configured cameras.");
  };

  const stopAll = () => {
    for (const slot of slots) cameraHub.stopSlot(slot.id);
    onNotify("Stopped all camera feeds.");
  };

  const createSceneFromCamera = (slot: CameraSlot) => {
    const sc: StudioScene = {
      id: crypto.randomUUID(),
      name: slot.name,
      color: "#1e3a32",
      sources: [
        createStudioSource({ kind: "color", name: "Backdrop", color: "#0b1016" }),
        createStudioSource({
          kind: slot.kind === "screen" ? "screen" : "camera",
          name: slot.name,
          cameraId: slot.id,
          flipX: slot.flipX,
          flipY: slot.flipY,
        }),
        createStudioSource({ kind: "overlays", name: "Broadcast Overlays" }),
      ],
    };
    onUpdateProject((curr) => {
      const list = curr.studioCollections ?? [];
      const activeId = curr.activeStudioCollectionId ?? list[0]?.id;
      return {
        ...curr,
        studioCollections: list.map((c) =>
          c.id === activeId ? { ...c, scenes: [...c.scenes, sc], previewSceneId: sc.id } : c,
        ),
      };
    });
    onNotify(`Created Studio scene "${slot.name}" bound to this live feed.`);
  };

  const uploadLocalVideoForSlot = (slot: CameraSlot, file?: File) => {
    if (!file) return;
    const objUrl = URL.createObjectURL(file);
    updateSlot(slot.id, { kind: "video-url", mediaUrl: objUrl });
    setUrlDraft(objUrl);
    onNotify(`Loaded "${file.name}" into ${slot.name}. Click Start to loop it.`);
  };

  const savePreset = (slot: CameraSlot) => {
    const e = cameraHub.getEntry(slot.id);
    if (!e || e.status !== "live") return;
    const preset: PtzPreset = {
      id: crypto.randomUUID(),
      name: `Preset ${(slot.ptzPresets?.length ?? 0) + 1}`,
      pan: e.ptzValues.pan,
      tilt: e.ptzValues.tilt,
      zoom: e.ptzValues.zoom,
    };
    updateSlot(slot.id, { ptzPresets: [...(slot.ptzPresets ?? []), preset] });
    onNotify(`Saved PTZ preset "${preset.name}" for ${slot.name}.`);
  };

  const recallPreset = async (slot: CameraSlot, preset: PtzPreset) => {
    const e = cameraHub.getEntry(slot.id);
    if (!e || e.status !== "live") return;
    if (e.ptzCaps.pan) await cameraHub.applyControl(slot.id, "pan", preset.pan).catch(() => undefined);
    if (e.ptzCaps.tilt) await cameraHub.applyControl(slot.id, "tilt", preset.tilt).catch(() => undefined);
    if (e.ptzCaps.zoom) await cameraHub.applyControl(slot.id, "zoom", preset.zoom).catch(() => undefined);
  };

  return (
    <div className="cameras-page">
      {/* Action Toolbar */}
      <div className="panel-card cameras-toolbar">
        <div className="btn-row wrap-row">
          <button className="button primary small" onClick={() => void discoverAllCameras()}>
            ⟳ Auto-Detect Webcams
          </button>
          <button className="button small" onClick={() => addSlot("webcam")}>＋ Webcam / Capture</button>
          <button className="button small" onClick={() => addSlot("droidcam")}>＋ DroidCam</button>
          <button className="button small" onClick={() => addSlot("screen")}>＋ Screen Share</button>
          <button className="button small" onClick={() => addSlot("video-url")}>＋ Video Loop</button>
          <button className="button small quiet" onClick={() => addSlot("test-bars")}>＋ Test Bars</button>
        </div>
        <div className="btn-row wrap-row">
          <button className="button small" onClick={() => void startAll()}>Start All</button>
          <button className="button small quiet" onClick={stopAll}>Stop All</button>
          {slots.length > 0 && (
            <button
              className="button small quiet danger-text"
              onClick={() => {
                stopAll();
                onUpdateProject((c) => ({ ...c, cameraSlots: [], programCameraId: null, previewCameraId: null, cameraBindings: {} }));
                setSelectedId("");
                onNotify("Removed all camera slots.");
              }}
            >
              Remove All
            </button>
          )}
          <button className="button small quiet" onClick={onJumpToStudio}>Open Studio Mixer →</button>
        </div>
      </div>

      <div className="cameras-layout">
        {/* Multi-Cam Tally Grid */}
        <div className="cameras-grid">
          {slots.map((slot, idx) => {
            const entry = cameraHub.getEntry(slot.id);
            const isLive = entry?.status === "live";
            const isPgm = project.programCameraId === slot.id;
            const isPvw = project.previewCameraId === slot.id;
            return (
              <article
                key={slot.id}
                draggable
                onDragStart={() => setDragCamId(slot.id)}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverCamId(slot.id);
                }}
                onDragLeave={() => setDragOverCamId((c) => (c === slot.id ? null : c))}
                onDrop={() => {
                  if (dragCamId) {
                    onUpdateProject((curr) => ({
                      ...curr,
                      cameraSlots: moveItemById(curr.cameraSlots ?? [], dragCamId, slot.id),
                    }));
                  }
                  setDragCamId(null);
                  setDragOverCamId(null);
                }}
                onDragEnd={() => {
                  setDragCamId(null);
                  setDragOverCamId(null);
                }}
                className={`panel-card cam-card draggable-item ${isPgm ? "is-pgm" : isPvw ? "is-pvw" : ""} ${selectedSlot?.id === slot.id ? "is-selected" : ""} ${dragOverCamId === slot.id ? "is-drag-over" : ""}`}
                onClick={() => setSelectedId(slot.id)}
              >
                <div className="cam-card-head">
                  <div className="btn-row">
                    <kbd>{idx + 1 <= 9 ? idx + 1 : "•"}</kbd>
                    <strong>{slot.name}</strong>
                  </div>
                  <div className="btn-row">
                    {isPgm && <i className="tally-pgm">PGM</i>}
                    {isPvw && !isPgm && <i className="tally-pvw">PVW</i>}
                    <span className={`cam-status-pill ${isLive ? "on" : entry?.status === "error" ? "err" : ""}`}>
                      {isLive ? "LIVE" : entry?.status === "error" ? "ERR" : "OFF"}
                    </span>
                  </div>
                </div>

                <div className="cam-card-viewport">
                  <CameraFeed slot={slot} />
                </div>

                <div className="cam-card-actions" onClick={(e) => e.stopPropagation()}>
                  <button
                    className={`button small ${isLive ? "danger" : "primary"}`}
                    onClick={() => void toggleSlotPower(slot)}
                  >
                    {isLive ? "Stop" : "Start"}
                  </button>
                  <button
                    className={`button small ${isPgm ? "danger" : ""}`}
                    onClick={() => onUpdateProject((c) => ({ ...c, programCameraId: slot.id }))}
                  >
                    Cut Live
                  </button>
                  <button
                    className="button small quiet"
                    onClick={() => onUpdateProject((c) => ({ ...c, previewCameraId: slot.id }))}
                  >
                    PVW
                  </button>
                  <button
                    className="button small quiet"
                    title="Create a full-screen scene using this camera inside Studio Mixer"
                    onClick={() => createSceneFromCamera(slot)}
                  >
                    ＋ Scene
                  </button>
                  <button
                    className="icon-mini danger-text"
                    title="Remove this camera slot"
                    onClick={() => removeSlot(slot.id)}
                  >
                    ×
                  </button>
                </div>
              </article>
            );
          })}
          {slots.length === 0 && (
            <div className="panel-card empty-state">
              No camera slots yet. Click <strong>Auto-Detect Webcams</strong> or add a Test Bars / Screen Share source above.
            </div>
          )}
        </div>

        {/* Selected Camera Inspector & PTZ */}
        <aside className="panel-card cam-inspector">
          <div className="panel-title">
            <div>
              <p className="eyebrow">CAMERA INSPECTOR &amp; PTZ</p>
              <h2>{selectedSlot?.name || "Select a camera"}</h2>
            </div>
            {selectedSlot && (
              <button className="button small quiet danger-text" onClick={() => removeSlot(selectedSlot.id)}>
                Remove
              </button>
            )}
          </div>

          {selectedSlot ? (
            <div className="inspector-body">
              <label>
                <span>CAMERA LABEL</span>
                <input
                  value={selectedSlot.name}
                  onChange={(e) => updateSlot(selectedSlot.id, { name: e.target.value })}
                />
              </label>
              <label>
                <span>INPUT TYPE</span>
                <select
                  value={selectedSlot.kind}
                  onChange={(e) => updateSlot(selectedSlot.id, { kind: e.target.value as CameraSlotKind })}
                >
                  <option value="webcam">Webcam / USB Capture Card</option>
                  <option value="droidcam">DroidCam (Phone Wi-Fi / IP)</option>
                  <option value="screen">Screen / Window / Tab Share</option>
                  <option value="video-url">Video File / Direct Stream URL</option>
                  <option value="test-bars">Color Bars Test Generator</option>
                </select>
              </label>

              {selectedSlot.kind === "droidcam" && (
                <>
                  <label>
                    <span>PHONE IP ADDRESS (FROM DROIDCAM APP)</span>
                    <input
                      value={selectedSlot.droidcamHost ?? ""}
                      onChange={(e) => updateSlot(selectedSlot.id, { droidcamHost: e.target.value })}
                      placeholder="e.g. 192.168.0.105"
                    />
                  </label>
                  <div className="mini-grid-2">
                    <label>
                      <span>PORT</span>
                      <input
                        type="number"
                        value={selectedSlot.droidcamPort ?? 4747}
                        onChange={(e) => updateSlot(selectedSlot.id, { droidcamPort: Number(e.target.value) || 4747 })}
                      />
                    </label>
                    <label>
                      <span>STREAM PATH</span>
                      <select
                        value={selectedSlot.droidcamPath ?? "/video"}
                        onChange={(e) => updateSlot(selectedSlot.id, { droidcamPath: e.target.value })}
                      >
                        <option value="/video">/video (MJPEG)</option>
                        <option value="/mjpegfeed">/mjpegfeed</option>
                        <option value="/mjpegfeed?1280x720">/mjpegfeed?1280x720</option>
                      </select>
                    </label>
                  </div>
                  <code className="url-preview">{buildDroidCamUrl(selectedSlot) || "http://<phone-ip>:4747/video"}</code>
                  <p className="hint-note">
                    Works directly on same Wi-Fi via DroidCam&apos;s MJPEG feed. If using the DroidCam PC Client over USB/Wi-Fi, you can also select it as a regular <strong>Webcam / USB Capture Card</strong>.
                  </p>
                </>
              )}

              {selectedSlot.kind === "webcam" && (
                <>
                  <label>
                    <span>HARDWARE DEVICE</span>
                    <select
                      value={selectedSlot.deviceId ?? ""}
                      onFocus={() => void cameraHub.refreshDevices(false)}
                      onChange={(e) => updateSlot(selectedSlot.id, { deviceId: e.target.value || undefined })}
                    >
                      <option value="">Auto / Default camera</option>
                      {devices.map((d, i) => (
                        <option key={d.deviceId} value={d.deviceId}>
                          {d.label || `Video Device ${i + 1}`}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="mini-grid-2">
                    <label>
                      <span>RESOLUTION</span>
                      <select
                        value={selectedSlot.resolution ?? "1280x720"}
                        onChange={(e) => updateSlot(selectedSlot.id, { resolution: e.target.value as CameraSlot["resolution"] })}
                      >
                        <option value="640x480">480p</option>
                        <option value="1280x720">720p HD</option>
                        <option value="1920x1080">1080p Full HD</option>
                      </select>
                    </label>
                    <label>
                      <span>FPS</span>
                      <select
                        value={selectedSlot.fps ?? 30}
                        onChange={(e) => updateSlot(selectedSlot.id, { fps: Number(e.target.value) as 30 | 60 })}
                      >
                        <option value={30}>30 fps</option>
                        <option value={60}>60 fps</option>
                      </select>
                    </label>
                  </div>
                </>
              )}

              {selectedSlot.kind === "screen" && (
                <label className="checkbox-inline">
                  <input
                    type="checkbox"
                    checked={selectedSlot.includeAudio !== false}
                    onChange={(e) => updateSlot(selectedSlot.id, { includeAudio: e.target.checked })}
                  />
                  <span>Route tab/system audio into Studio Mixer</span>
                </label>
              )}

              {selectedSlot.kind === "video-url" && (
                <>
                  <label>
                    <span>DIRECT MP4 / WEBM URL</span>
                    <div className="btn-row">
                      <input
                        style={{ flex: 1 }}
                        value={urlDraft}
                        onChange={(e) => setUrlDraft(e.target.value)}
                        placeholder="https://…/loop.mp4"
                      />
                      <button
                        className="button small"
                        onClick={() => updateSlot(selectedSlot.id, { mediaUrl: urlDraft.trim() })}
                      >
                        Set
                      </button>
                    </div>
                  </label>
                  <input
                    ref={fileRef}
                    className="visually-hidden"
                    type="file"
                    accept="video/*"
                    onChange={(e) => uploadLocalVideoForSlot(selectedSlot, e.target.files?.[0])}
                  />
                  <button className="button small quiet" onClick={() => fileRef.current?.click()}>
                    Load Local Video File…
                  </button>
                </>
              )}

              <div className="btn-row">
                <button
                  className={`button small ${selectedSlot.flipX ? "primary" : "quiet"}`}
                  onClick={() => updateSlot(selectedSlot.id, { flipX: !selectedSlot.flipX })}
                >
                  Mirror H
                </button>
                <button
                  className={`button small ${selectedSlot.flipY ? "primary" : "quiet"}`}
                  onClick={() => updateSlot(selectedSlot.id, { flipY: !selectedSlot.flipY })}
                >
                  Flip V
                </button>
                <button
                  className="button small primary"
                  onClick={() => void toggleSlotPower(selectedSlot)}
                >
                  {selectedEntry?.status === "live" ? "Stop Feed" : "Start Feed"}
                </button>
              </div>

              {selectedEntry?.error && (
                <p className="camera-error" role="alert">{selectedEntry.error}</p>
              )}

              <div className="editor-section-label">PTZ &amp; IMAGE CONTROLS</div>
              <div className="ptz-controls">
                {(["pan", "tilt", "zoom", "brightness", "contrast", "saturation"] as Array<keyof PtzValues>).map((key) => {
                  const range = selectedEntry?.ptzCaps[key];
                  return (
                    <label key={key} className={range ? "" : "ptz-unavailable"}>
                      <span>
                        {key.toUpperCase()} {range ? Math.round(selectedEntry?.ptzValues[key] ?? 0) : "N/A"}
                      </span>
                      <input
                        type="range"
                        min={range?.min ?? 0}
                        max={range?.max ?? 1}
                        step={range?.step || 1}
                        disabled={!range || selectedEntry?.status !== "live"}
                        value={range ? (selectedEntry?.ptzValues[key] ?? 0) : 0}
                        onChange={(e) =>
                          void cameraHub.applyControl(selectedSlot.id, key, Number(e.target.value)).catch(() => undefined)
                        }
                      />
                    </label>
                  );
                })}
              </div>

              <div className="preset-bar">
                <button
                  className="button small quiet"
                  disabled={selectedEntry?.status !== "live"}
                  onClick={() => savePreset(selectedSlot)}
                >
                  ＋ Save Angle Preset
                </button>
                {(selectedSlot.ptzPresets ?? []).map((p) => (
                  <div className="btn-row" key={p.id}>
                    <button className="button small" onClick={() => void recallPreset(selectedSlot, p)}>
                      {p.name}
                    </button>
                    <button
                      className="icon-mini danger-text"
                      onClick={() =>
                        updateSlot(selectedSlot.id, {
                          ptzPresets: (selectedSlot.ptzPresets ?? []).filter((x) => x.id !== p.id),
                        })
                      }
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>

              <p className="hint-note">
                Tip: Every camera slot here stays shared across <strong>Cameras</strong>, <strong>Live Desk</strong> (press keys <code>1</code>–<code>9</code>), and <strong>Studio Mixer</strong> scenes — zero duplicate webcam locks.
              </p>
            </div>
          ) : (
            <p className="empty-state">Select a camera slot to configure its device and PTZ controls.</p>
          )}
        </aside>
      </div>
    </div>
  );
}

