import { useEffect, useMemo, useRef, useState } from "react";
import { removeLogoBackground } from "../media/removeBackground";
import { createLayoutRegion } from "../state/defaultData";
import { moveItemById } from "../state/reorder";
import type {
  CustomScreenLayout,
  LayoutRegion,
  LayoutRegionKind,
  OverlayItem,
  Project,
  StageState,
  TimerItem,
} from "../types";
import { CustomLayoutRenderer } from "./CustomLayoutRenderer";
import { Modal } from "./Modal";
import { formatTimerSeconds, getLiveTimerValue } from "./SlideRenderer";

type LayoutsWorkspaceProps = {
  project: Project;
  stageState: StageState;
  onUpdateProject: (updater: (p: Project) => Project, coalesceMs?: number) => void;
  onSendLayoutToScenes: (layout: CustomScreenLayout) => void;
  onNotify: (msg: string) => void;
};

type DragMode = "move" | "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

const REGION_PALETTE: Array<{ kind: LayoutRegionKind; label: string; icon: string }> = [
  { kind: "presentation", label: "Presentation", icon: "▤" },
  { kind: "text", label: "Slide Text", icon: "¶" },
  { kind: "presentation-title", label: "Title Only", icon: "T" },
  { kind: "presentation-body", label: "Body Only", icon: "≡" },
  { kind: "camera", label: "Camera Slot", icon: "🎥" },
  { kind: "screen-share", label: "Screen Share", icon: "🖥" },
  { kind: "logo", label: "Logo", icon: "◈" },
  { kind: "overlays", label: "Overlays", icon: "◫" },
  { kind: "timer", label: "Timer", icon: "⏱" },
  { kind: "clock", label: "Clock", icon: "◷" },
  { kind: "media", label: "Image / Video", icon: "▧" },
  { kind: "next-slide", label: "Next Slide", icon: "↦" },
  { kind: "notes", label: "Stage Notes", icon: "✎" },
  { kind: "stage-message", label: "Stage Alert", icon: "!" },
  { kind: "color", label: "Color Box", icon: "■" },
];

const HANDLES: DragMode[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const GENERIC_SLOTS = ["Camera A", "Camera B", "Camera C", "Camera D", "Camera E", "Camera F"];

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function snap(v: number, step: number): number {
  return step <= 0 ? Math.round(v * 10) / 10 : Math.round(v / step) * step;
}

export function LayoutsWorkspace({
  project,
  stageState,
  onUpdateProject,
  onSendLayoutToScenes,
  onNotify,
}: LayoutsWorkspaceProps) {
  const layouts = project.customLayouts ?? [];
  const cameraSlots = project.cameraSlots ?? [];
  const timers = project.timers ?? [];
  const overlays = project.overlays ?? [];

  const [selectedLayoutId, setSelectedLayoutId] = useState(
    project.activeLayoutId ?? layouts[0]?.id ?? "",
  );
  const [selectedRegionId, setSelectedRegionId] = useState("");
  const [snapStep, setSnapStep] = useState<number>(2);
  const [showLivePreview, setShowLivePreview] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [now, setNow] = useState(() => Date.now());
  const [logoProcessing, setLogoProcessing] = useState(false);

  // Camera Picker modal when clicking "Camera Slot" or "Screen Share"
  const [cameraPickerKind, setCameraPickerKind] = useState<"camera" | "screen-share" | null>(null);
  const [dragLayoutId, setDragLayoutId] = useState<string | null>(null);
  const [dragOverLayoutId, setDragOverLayoutId] = useState<string | null>(null);
  const [dragLayerId, setDragLayerId] = useState<string | null>(null);
  const [dragOverLayerId, setDragOverLayerId] = useState<string | null>(null);
  const [stageMsgDraft, setStageMsgDraft] = useState(project.stageMessage?.text ?? "");
  const [stageMsgUrgent, setStageMsgUrgent] = useState(project.stageMessage?.urgent ?? false);

  const canvasRef = useRef<HTMLDivElement>(null);
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const dragRef = useRef<{
    regionId: string;
    mode: DragMode;
    startX: number;
    startY: number;
    orig: LayoutRegion;
    rect: DOMRect;
  } | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    setStageMsgDraft(project.stageMessage?.text ?? "");
    setStageMsgUrgent(project.stageMessage?.urgent ?? false);
  }, [project.stageMessage?.text, project.stageMessage?.urgent]);

  const activeLayout: CustomScreenLayout | null = useMemo(
    () => layouts.find((l) => l.id === selectedLayoutId) ?? layouts[0] ?? null,
    [layouts, selectedLayoutId],
  );
  const selectedRegion: LayoutRegion | null = useMemo(
    () => activeLayout?.regions.find((r) => r.id === selectedRegionId) ?? null,
    [activeLayout, selectedRegionId],
  );

  useEffect(() => {
    if (!activeLayout && layouts[0]) setSelectedLayoutId(layouts[0].id);
  }, [activeLayout, layouts]);

  // Auto-stop finished countdowns right inside Layouts
  useEffect(() => {
    const expired = timers.filter(
      (t) => t.kind === "countdown" && t.running && getLiveTimerValue(t, now) <= 0,
    );
    if (expired.length === 0) return;
    onUpdateProject((curr) => ({
      ...curr,
      timers: (curr.timers ?? []).map((t) =>
        expired.some((e) => e.id === t.id)
          ? { ...t, running: false, startedAt: null, accumulatedSec: t.durationSec, remainingSec: 0 }
          : t,
      ),
    }));
    onNotify(`Timer "${expired[0].name}" finished!`);
  }, [now, timers, onUpdateProject, onNotify]);

  const updateLayout = (layoutId: string, fn: (l: CustomScreenLayout) => CustomScreenLayout, coalesce = 0) => {
    onUpdateProject(
      (curr) => ({
        ...curr,
        customLayouts: (curr.customLayouts ?? []).map((l) => (l.id === layoutId ? fn(l) : l)),
      }),
      coalesce,
    );
  };

  const updateRegion = (regionId: string, patch: Partial<LayoutRegion>, coalesce = 150) => {
    if (!activeLayout) return;
    updateLayout(
      activeLayout.id,
      (l) => ({
        ...l,
        regions: l.regions.map((r) => (r.id === regionId ? { ...r, ...patch } : r)),
      }),
      coalesce,
    );
  };

  // Drag + 8-handle resize logic
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || !activeLayout) return;
      const dxPct = ((e.clientX - drag.startX) / drag.rect.width) * 100;
      const dyPct = ((e.clientY - drag.startY) / drag.rect.height) * 100;
      const o = drag.orig;
      let { x, y, width, height } = o;

      if (drag.mode === "move") {
        x = snap(clamp(o.x + dxPct, 0, 100 - o.width), snapStep);
        y = snap(clamp(o.y + dyPct, 0, 100 - o.height), snapStep);
      } else {
        if (drag.mode.includes("e")) width = snap(clamp(o.width + dxPct, 4, 100 - o.x), snapStep);
        if (drag.mode.includes("s")) height = snap(clamp(o.height + dyPct, 4, 100 - o.y), snapStep);
        if (drag.mode.includes("w")) {
          const newX = snap(clamp(o.x + dxPct, 0, o.x + o.width - 4), snapStep);
          width = o.x + o.width - newX;
          x = newX;
        }
        if (drag.mode.includes("n")) {
          const newY = snap(clamp(o.y + dyPct, 0, o.y + o.height - 4), snapStep);
          height = o.y + o.height - newY;
          y = newY;
        }
      }
      updateRegion(drag.regionId, { x, y, width, height }, 80);
    };
    const onUp = () => {
      dragRef.current = null;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  });

  const startDrag = (e: React.PointerEvent, region: LayoutRegion, mode: DragMode) => {
    e.stopPropagation();
    setSelectedRegionId(region.id);
    if (region.locked || !canvasRef.current) return;
    dragRef.current = {
      regionId: region.id,
      mode,
      startX: e.clientX,
      startY: e.clientY,
      orig: { ...region },
      rect: canvasRef.current.getBoundingClientRect(),
    };
  };

  const createNewLayout = () => {
    const id = `layout-${crypto.randomUUID().slice(0, 8)}`;
    const next: CustomScreenLayout = {
      id,
      name: `Layout ${layouts.length + 1}`,
      background: "#070a0f",
      aspectRatio: "16:9",
      regions: [],
    };
    onUpdateProject((curr) => ({
      ...curr,
      customLayouts: [...(curr.customLayouts ?? []), next],
    }));
    setSelectedLayoutId(id);
    setSelectedRegionId("");
    onNotify(`Created blank layout "${next.name}". When ready, send it to Scenes.`);
  };

  const duplicateLayout = (layout: CustomScreenLayout) => {
    const copy: CustomScreenLayout = {
      ...layout,
      id: `layout-${crypto.randomUUID().slice(0, 8)}`,
      name: `${layout.name} Copy`,
      regions: layout.regions.map((r) => ({ ...r, id: crypto.randomUUID() })),
    };
    onUpdateProject((curr) => ({
      ...curr,
      customLayouts: [...(curr.customLayouts ?? []), copy],
    }));
    setSelectedLayoutId(copy.id);
  };

  const deleteLayout = (id: string) => {
    onUpdateProject((curr) => {
      const remaining = (curr.customLayouts ?? []).filter((l) => l.id !== id);
      return {
        ...curr,
        customLayouts: remaining,
        activeLayoutId: curr.activeLayoutId === id ? null : curr.activeLayoutId,
        outputScreens: (curr.outputScreens ?? []).map((s) =>
          s.layoutId === id ? { ...s, layoutId: null } : s,
        ),
      };
    });
    if (selectedLayoutId === id) {
      setSelectedLayoutId(layouts.find((l) => l.id !== id)?.id ?? "");
      setSelectedRegionId("");
    }
    onNotify("Deleted layout.");
  };

  const commitAddRegion = (kind: LayoutRegionKind, extra: Partial<LayoutRegion> = {}) => {
    if (!activeLayout) return;
    const countOfKind = activeLayout.regions.filter((r) => r.kind === kind).length;
    const maxZ = activeLayout.regions.reduce((m, r) => Math.max(m, r.zIndex), 0);
    const letter = String.fromCharCode(65 + (countOfKind % 26));
    const offset = (activeLayout.regions.length % 5) * 4;
    const reg = createLayoutRegion(kind, {
      label:
        extra.label ||
        extra.slotName ||
        `${REGION_PALETTE.find((p) => p.kind === kind)?.label ?? kind}${countOfKind > 0 ? ` ${countOfKind + 1}` : ""}`,
      slotName:
        extra.slotName ??
        (kind === "camera" ? `Camera ${letter}` : kind === "screen-share" ? `Screen ${letter}` : undefined),
      x: kind === "overlays" ? 0 : kind === "logo" ? 80 : clamp(6 + offset, 0, 60),
      y: kind === "overlays" ? 0 : kind === "logo" ? 4 : clamp(6 + offset, 0, 60),
      width: kind === "overlays" ? 100 : kind === "logo" ? 16 : kind === "clock" || kind === "timer" ? 26 : 44,
      height: kind === "overlays" ? 100 : kind === "logo" ? 16 : kind === "clock" || kind === "timer" ? 16 : 48,
      zIndex: maxZ + 1,
      ...extra,
    });
    updateLayout(activeLayout.id, (l) => ({ ...l, regions: [...l.regions, reg] }));
    setSelectedRegionId(reg.id);
  };

  const handlePaletteClick = (kind: LayoutRegionKind) => {
    if (!activeLayout) return;
    // Requirement 2: always prompt which camera / slot should be used when adding a camera block!
    if (kind === "camera" || kind === "screen-share") {
      setCameraPickerKind(kind);
      return;
    }
    commitAddRegion(kind);
  };

  // Logo import + non-destructive background removal
  const handleLogoUpload = (file?: File) => {
    if (!file || !selectedRegion) return;
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result !== "string") return;
      const original = reader.result;
      let processed: string | undefined;
      if (selectedRegion.removeBg) {
        setLogoProcessing(true);
        try {
          processed = await removeLogoBackground(original, {
            color: selectedRegion.removeBgColor ?? "auto",
            tolerance: selectedRegion.removeBgTolerance ?? 22,
            softness: selectedRegion.removeBgSoftness ?? 12,
          });
        } finally {
          setLogoProcessing(false);
        }
      }
      updateRegion(selectedRegion.id, { mediaUrl: original, mediaType: "image", processedMediaUrl: processed }, 0);
      onNotify(`Imported logo "${file.name}".`);
    };
    reader.readAsDataURL(file);
    if (logoInputRef.current) logoInputRef.current.value = "";
  };

  const recomputeLogoBg = async (
    region: LayoutRegion,
    changes: Partial<Pick<LayoutRegion, "removeBg" | "removeBgColor" | "removeBgTolerance" | "removeBgSoftness">>,
  ) => {
    const next = { ...region, ...changes };
    if (!next.mediaUrl || !next.removeBg) {
      updateRegion(region.id, changes, 0);
      return;
    }
    setLogoProcessing(true);
    try {
      const processed = await removeLogoBackground(next.mediaUrl, {
        color: next.removeBgColor ?? "auto",
        tolerance: next.removeBgTolerance ?? 22,
        softness: next.removeBgSoftness ?? 12,
      });
      updateRegion(region.id, { ...changes, processedMediaUrl: processed }, 0);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not process logo background.");
    } finally {
      setLogoProcessing(false);
    }
  };

  const duplicateRegion = (r: LayoutRegion) => {
    if (!activeLayout) return;
    const copy: LayoutRegion = {
      ...r,
      id: crypto.randomUUID(),
      label: `${r.label} Copy`,
      x: clamp(r.x + 3, 0, 100 - r.width),
      y: clamp(r.y + 3, 0, 100 - r.height),
      zIndex: r.zIndex + 1,
    };
    updateLayout(activeLayout.id, (l) => ({ ...l, regions: [...l.regions, copy] }));
    setSelectedRegionId(copy.id);
  };

  const removeRegion = (regionId: string) => {
    if (!activeLayout) return;
    updateLayout(activeLayout.id, (l) => ({
      ...l,
      regions: l.regions.filter((r) => r.id !== regionId),
    }));
    if (selectedRegionId === regionId) setSelectedRegionId("");
  };

  const bumpZ = (regionId: string, delta: 1 | -1) => {
    if (!activeLayout) return;
    updateLayout(activeLayout.id, (l) => ({
      ...l,
      regions: l.regions.map((r) => (r.id === regionId ? { ...r, zIndex: Math.max(0, r.zIndex + delta) } : r)),
    }));
  };

  const handleMediaFile = (file?: File) => {
    if (!file || !selectedRegion) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        updateRegion(selectedRegion.id, {
          mediaUrl: reader.result,
          mediaType: file.type.startsWith("video/") ? "video" : "image",
        });
      }
    };
    reader.readAsDataURL(file);
    if (mediaInputRef.current) mediaInputRef.current.value = "";
  };

  // Inline Timer CRUD (moved from deleted Timers & Overlays page)
  const addTimer = (kind: TimerItem["kind"]) => {
    const item: TimerItem = {
      id: crypto.randomUUID(),
      name: kind === "countdown" ? "Countdown" : kind === "stopwatch" ? "Stopwatch" : "Target Time",
      kind,
      durationSec: kind === "countdown" ? 300 : 0,
      targetTime: kind === "event-time" ? "12:00" : undefined,
      remainingSec: kind === "countdown" ? 300 : 0,
      running: false,
      startedAt: null,
      accumulatedSec: 0,
      showOnAudience: true,
      showOnStage: true,
      alertThresholdSec: 30,
    };
    onUpdateProject((c) => ({ ...c, timers: [...(c.timers ?? []), item] }));
    if (selectedRegion?.kind === "timer") updateRegion(selectedRegion.id, { timerId: item.id }, 0);
  };

  const updateTimer = (id: string, fn: (t: TimerItem) => TimerItem) => {
    onUpdateProject((c) => ({ ...c, timers: (c.timers ?? []).map((t) => (t.id === id ? fn(t) : t)) }));
  };

  const toggleTimer = (t: TimerItem) => {
    const ts = Date.now();
    if (t.running) {
      const elapsed = t.startedAt ? (ts - t.startedAt) / 1000 : 0;
      updateTimer(t.id, (c) => ({ ...c, running: false, startedAt: null, accumulatedSec: (c.accumulatedSec ?? 0) + elapsed }));
    } else {
      const val = getLiveTimerValue(t, ts);
      updateTimer(t.id, (c) => ({ ...c, running: true, startedAt: ts, accumulatedSec: t.kind === "countdown" && val <= 0 ? 0 : c.accumulatedSec }));
    }
  };

  // Inline Overlay CRUD (moved from deleted Timers & Overlays page)
  const addOverlay = (kind: OverlayItem["kind"]) => {
    const ov: OverlayItem = {
      id: crypto.randomUUID(),
      name: kind === "lower-third" ? "Lower Third" : kind === "ticker" ? "Ticker" : kind === "badge" ? "Badge" : kind === "banner" ? "Banner" : "Logo Ov",
      kind,
      title: kind === "ticker" ? "Scrolling announcement text…" : "Headline",
      subtitle: kind === "lower-third" || kind === "banner" ? "Subtitle" : undefined,
      bgColor: "#141d26e6",
      textColor: "#f3f8f6",
      accentColor: "#7ec4aa",
      position: kind === "ticker" ? "bottom" : kind === "lower-third" ? "bottom-left" : "top-right",
      active: true,
      speedSec: 24,
    };
    onUpdateProject((c) => ({ ...c, overlays: [...(c.overlays ?? []), ov] }));
  };

  const updateOverlay = (id: string, patch: Partial<OverlayItem>) => {
    onUpdateProject((c) => ({ ...c, overlays: (c.overlays ?? []).map((o) => (o.id === id ? { ...o, ...patch } : o)) }), 200);
  };

  const aspectValue =
    activeLayout?.aspectRatio === "4:3"
      ? "4 / 3"
      : activeLayout?.aspectRatio === "21:9"
        ? "21 / 9"
        : activeLayout?.aspectRatio === "9:16"
          ? "9 / 16"
          : "16 / 9";

  return (
    <div className="layouts-workspace">
      {/* Left: Saved Layouts List + Add Palette + Layers */}
      <aside className="panel-card layouts-sidebar">
        <div className="panel-title">
          <div>
            <p className="eyebrow">USER LAYOUTS → SCENES</p>
            <h2>Layouts ({layouts.length})</h2>
          </div>
          <button className="button small primary" onClick={createNewLayout}>＋ New</button>
        </div>

        <div className="layouts-list">
          {layouts.map((l) => {
            const isEditing = activeLayout?.id === l.id;
            return (
              <div
                key={l.id}
                draggable
                onDragStart={() => setDragLayoutId(l.id)}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverLayoutId(l.id);
                }}
                onDragLeave={() => setDragOverLayoutId((c) => (c === l.id ? null : c))}
                onDrop={() => {
                  if (dragLayoutId) {
                    onUpdateProject((curr) => ({
                      ...curr,
                      customLayouts: moveItemById(curr.customLayouts ?? [], dragLayoutId, l.id),
                    }));
                  }
                  setDragLayoutId(null);
                  setDragOverLayoutId(null);
                }}
                onDragEnd={() => {
                  setDragLayoutId(null);
                  setDragOverLayoutId(null);
                }}
                className={`layout-list-item draggable-item ${isEditing ? "editing" : ""} ${dragOverLayoutId === l.id ? "is-drag-over" : ""}`}
                onClick={() => {
                  setSelectedLayoutId(l.id);
                  setSelectedRegionId("");
                }}
              >
                <span className="drag-grip" aria-hidden="true">⋮⋮</span>
                <div className="layout-item-info">
                  <strong>{l.name}</strong>
                  <small>{l.regions.length} blocks · {l.aspectRatio ?? "16:9"}</small>
                </div>
                <div className="btn-row" onClick={(e) => e.stopPropagation()}>
                  <button
                    className="cue-live-btn"
                    title="Send this layout to Studio Mixer Scenes"
                    onClick={() => onSendLayoutToScenes(l)}
                  >
                    ＋ Scene
                  </button>
                  <button className="icon-mini" title="Duplicate" onClick={() => duplicateLayout(l)}>⧉</button>
                  <button className="icon-mini danger-text" title="Delete" onClick={() => deleteLayout(l.id)}>×</button>
                </div>
              </div>
            );
          })}
          {layouts.length === 0 && (
            <div className="empty-state">No layouts yet. Click <strong>＋ New</strong> to build one and send it to Scenes.</div>
          )}
        </div>

        {activeLayout && (
          <>
            <div className="sidebar-divider" />
            <div className="strip-header"><strong>ADD REGION BLOCK</strong></div>
            <div className="region-palette">
              {REGION_PALETTE.map((item) => (
                <button key={item.kind} className="region-add-btn" onClick={() => handlePaletteClick(item.kind)}>
                  <span>{item.icon}</span>
                  <small>{item.label}</small>
                </button>
              ))}
            </div>

            <div className="sidebar-divider" />
            <div className="strip-header"><strong>LAYERS ({activeLayout.regions.length})</strong></div>
            <div className="layer-stack-list">
              {[...activeLayout.regions]
                .sort((a, b) => b.zIndex - a.zIndex)
                .map((r, _i, sortedArr) => (
                  <div
                    key={r.id}
                    draggable
                    onDragStart={() => setDragLayerId(r.id)}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOverLayerId(r.id);
                    }}
                    onDragLeave={() => setDragOverLayerId((c) => (c === r.id ? null : c))}
                    onDrop={() => {
                      if (dragLayerId) {
                        const reordered = moveItemById(sortedArr, dragLayerId, r.id);
                        const zMap = new Map<string, number>();
                        reordered.forEach((item, idx) => zMap.set(item.id, reordered.length - idx));
                        updateLayout(activeLayout.id, (l) => ({
                          ...l,
                          regions: l.regions.map((item) => ({ ...item, zIndex: zMap.get(item.id) ?? item.zIndex })),
                        }));
                      }
                      setDragLayerId(null);
                      setDragOverLayerId(null);
                    }}
                    onDragEnd={() => {
                      setDragLayerId(null);
                      setDragOverLayerId(null);
                    }}
                    className={`source-row draggable-item ${selectedRegionId === r.id ? "selected" : ""} ${dragOverLayerId === r.id ? "is-drag-over" : ""}`}
                    onClick={() => setSelectedRegionId(r.id)}
                  >
                    <span className="drag-grip" aria-hidden="true">⋮⋮</span>
                    <button
                      className={`icon-mini ${r.visible ? "on" : ""}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        updateRegion(r.id, { visible: !r.visible });
                      }}
                    >
                      {r.visible ? "👁" : "◌"}
                    </button>
                    <span className="source-row-label">
                      <strong>{r.label}</strong>
                      <small>{r.slotName ? `${r.kind} · ${r.slotName}` : r.kind} · z{r.zIndex}</small>
                    </span>
                    <div className="source-row-btns" onClick={(e) => e.stopPropagation()}>
                      <button className="icon-mini" onClick={() => bumpZ(r.id, 1)}>↑</button>
                      <button className="icon-mini" onClick={() => bumpZ(r.id, -1)}>↓</button>
                      <button className="icon-mini" onClick={() => updateRegion(r.id, { locked: !r.locked })}>{r.locked ? "🔒" : "○"}</button>
                      <button className="icon-mini danger-text" onClick={() => removeRegion(r.id)}>×</button>
                    </div>
                  </div>
                ))}
            </div>
          </>
        )}
      </aside>

      {/* Center: Interactive Drag-and-Resize Canvas */}
      <section className="panel-card layouts-center">
        {activeLayout ? (
          <>
            <div className="layouts-canvas-bar">
              <input
                className="layout-name-input"
                value={activeLayout.name}
                onChange={(e) => updateLayout(activeLayout.id, (l) => ({ ...l, name: e.target.value }), 300)}
                placeholder="Layout name"
              />
              <div className="btn-row wrap-row">
                <select
                  aria-label="Aspect Ratio"
                  value={activeLayout.aspectRatio ?? "16:9"}
                  onChange={(e) =>
                    updateLayout(activeLayout.id, (l) => ({
                      ...l,
                      aspectRatio: e.target.value as CustomScreenLayout["aspectRatio"],
                    }))
                  }
                >
                  <option value="16:9">16:9</option>
                  <option value="4:3">4:3</option>
                  <option value="21:9">21:9</option>
                  <option value="9:16">9:16</option>
                </select>
                <label className="checkbox-inline">
                  <input
                    type="checkbox"
                    checked={activeLayout.background === "transparent"}
                    onChange={(e) =>
                      updateLayout(activeLayout.id, (l) => ({ ...l, background: e.target.checked ? "transparent" : "#070a0f" }))
                    }
                  />
                  <span>Alpha</span>
                </label>
                {activeLayout.background !== "transparent" && (
                  <input
                    type="color"
                    style={{ width: 34, height: 26 }}
                    value={activeLayout.background}
                    onChange={(e) => updateLayout(activeLayout.id, (l) => ({ ...l, background: e.target.value }))}
                  />
                )}
                <select value={snapStep} onChange={(e) => setSnapStep(Number(e.target.value))}>
                  <option value={0}>Free</option>
                  <option value={1}>Snap 1%</option>
                  <option value={2}>Snap 2%</option>
                  <option value={5}>Snap 5%</option>
                </select>
                <label className="checkbox-inline">
                  <input type="checkbox" checked={showGrid} onChange={(e) => setShowGrid(e.target.checked)} />
                  <span>Grid</span>
                </label>
                <label className="checkbox-inline">
                  <input type="checkbox" checked={showLivePreview} onChange={(e) => setShowLivePreview(e.target.checked)} />
                  <span>Preview</span>
                </label>
                <button className="button small primary" onClick={() => onSendLayoutToScenes(activeLayout)}>
                  ＋ Send to Scenes
                </button>
              </div>
            </div>

            <div className="layout-stage-shell">
              <div
                ref={canvasRef}
                className={`layout-editor-canvas ${showGrid ? "has-grid" : ""} ${activeLayout.background === "transparent" ? "is-checker" : ""}`}
                style={{ aspectRatio: aspectValue }}
                onPointerDown={() => setSelectedRegionId("")}
              >
                {showLivePreview && (
                  <div className="layout-live-underlay">
                    <CustomLayoutRenderer
                      layout={activeLayout}
                      stage={stageState}
                      cameraSlots={cameraSlots}
                      cameraBindings={project.cameraBindings}
                      compact
                      now={now}
                    />
                  </div>
                )}

                {activeLayout.regions.map((r) => {
                  if (!r.visible) return null;
                  const isSel = selectedRegionId === r.id;
                  const boundCamId = r.slotName ? (project.cameraBindings?.[r.slotName] || r.cameraId) : r.cameraId;
                  const boundCamName = boundCamId ? cameraSlots.find((c) => c.id === boundCamId)?.name : null;
                  return (
                    <div
                      key={r.id}
                      className={`editor-box ${isSel ? "selected" : ""} ${r.locked ? "locked" : ""}`}
                      style={{
                        left: `${r.x}%`,
                        top: `${r.y}%`,
                        width: `${r.width}%`,
                        height: `${r.height}%`,
                        zIndex: r.zIndex + 10,
                      }}
                      onPointerDown={(e) => startDrag(e, r, "move")}
                    >
                      <span className="editor-box-badge">
                        {r.label}
                        {(r.kind === "camera" || r.kind === "screen-share")
                          ? ` → ${boundCamName ?? "Unassigned"}`
                          : ""}
                      </span>
                      {isSel && (
                        <span className="editor-box-coords">
                          {Math.round(r.x)}%, {Math.round(r.y)}% · {Math.round(r.width)}×{Math.round(r.height)}%
                        </span>
                      )}
                      {isSel && !r.locked && HANDLES.map((h) => (
                        <span key={h} className={`resize-handle h-${h}`} onPointerDown={(e) => startDrag(e, r, h)} />
                      ))}
                    </div>
                  );
                })}
              </div>
            </div>
            <p className="hint-note">
              Layouts send directly to <strong>Studio Mixer Scenes</strong> (never straight to live). Switch and transition scenes from <strong>Studio Mixer</strong> or <strong>Live Desk</strong>.
            </p>
          </>
        ) : (
          <div className="empty-state big-empty">
            <h2>No Layouts Yet</h2>
            <p>Design custom arrangements with presentation text, cameras (including DroidCam), logos with background removal, timers, overlays, clocks, and media — then send them to Scenes.</p>
            <button className="button primary" onClick={createNewLayout}>＋ Create Blank Layout</button>
          </div>
        )}
      </section>

      {/* Right: Full Inspector incl. Logo BG Removal, Timers, Overlays & Stage Alerts */}
      <aside className="panel-card layouts-inspector">
        <div className="panel-title">
          <div>
            <p className="eyebrow">REGION INSPECTOR</p>
            <h2>{selectedRegion ? selectedRegion.label : "No box selected"}</h2>
          </div>
          {selectedRegion && (
            <div className="btn-row">
              <button className="button small quiet" onClick={() => duplicateRegion(selectedRegion)}>⧉</button>
              <button className="button small quiet danger-text" onClick={() => removeRegion(selectedRegion.id)}>×</button>
            </div>
          )}
        </div>

        {selectedRegion ? (
          <div className="inspector-body">
            <label>
              <span>BOX LABEL</span>
              <input value={selectedRegion.label} onChange={(e) => updateRegion(selectedRegion.id, { label: e.target.value })} />
            </label>

            {/* Camera / Screen Share Picker */}
            {(selectedRegion.kind === "camera" || selectedRegion.kind === "screen-share") && (
              <>
                <label>
                  <span>ASSIGNED CAMERA</span>
                  <select
                    value={selectedRegion.cameraId ?? ""}
                    onChange={(e) => {
                      const camId = e.target.value || undefined;
                      const camName = cameraSlots.find((c) => c.id === camId)?.name;
                      updateRegion(selectedRegion.id, { cameraId: camId, ...(camName ? { label: camName } : {}) }, 0);
                    }}
                  >
                    <option value="">Use generic slot binding below</option>
                    {cameraSlots.map((c) => (
                      <option key={c.id} value={c.id}>{c.name} ({c.kind})</option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>GENERIC SLOT NAME</span>
                  <input
                    value={selectedRegion.slotName ?? "Camera A"}
                    onChange={(e) => updateRegion(selectedRegion.id, { slotName: e.target.value })}
                    placeholder="Camera A, Camera B…"
                  />
                </label>
              </>
            )}

            {/* Logo Upload + Real Background Remover */}
            {selectedRegion.kind === "logo" && (
              <div className="logo-bg-panel">
                <input ref={logoInputRef} className="visually-hidden" type="file" accept="image/*" onChange={(e) => handleLogoUpload(e.target.files?.[0])} />
                <div className="btn-row wrap-row">
                  <button className="button small primary" onClick={() => logoInputRef.current?.click()}>
                    {selectedRegion.mediaUrl ? "Replace Logo" : "Import Logo (PNG/JPG/SVG…)"}
                  </button>
                  {selectedRegion.mediaUrl && (
                    <button
                      className="button small quiet danger-text"
                      onClick={() => updateRegion(selectedRegion.id, { mediaUrl: undefined, processedMediaUrl: undefined, removeBg: false }, 0)}
                    >
                      Remove Logo
                    </button>
                  )}
                </div>
                <label className="checkbox-inline" style={{ marginTop: 6 }}>
                  <input
                    type="checkbox"
                    checked={Boolean(selectedRegion.removeBg)}
                    disabled={!selectedRegion.mediaUrl || logoProcessing}
                    onChange={(e) => void recomputeLogoBg(selectedRegion, { removeBg: e.target.checked })}
                  />
                  <span>{logoProcessing ? "Processing…" : "Remove background"}</span>
                </label>
                {selectedRegion.removeBg && selectedRegion.mediaUrl && (
                  <div className="mini-grid-2">
                    <label>
                      <span>BG COLOR</span>
                      <select
                        value={selectedRegion.removeBgColor === "auto" || !selectedRegion.removeBgColor ? "auto" : "custom"}
                        onChange={(e) =>
                          void recomputeLogoBg(selectedRegion, {
                            removeBgColor: e.target.value === "auto" ? "auto" : "#ffffff",
                          })
                        }
                      >
                        <option value="auto">Auto (Corners)</option>
                        <option value="custom">Pick Color</option>
                      </select>
                    </label>
                    {selectedRegion.removeBgColor && selectedRegion.removeBgColor !== "auto" && (
                      <label className="color-cell">
                        <span>COLOR</span>
                        <input
                          type="color"
                          value={selectedRegion.removeBgColor}
                          onChange={(e) => void recomputeLogoBg(selectedRegion, { removeBgColor: e.target.value })}
                        />
                      </label>
                    )}
                    <label>
                      <span>TOLERANCE ({selectedRegion.removeBgTolerance ?? 22}%)</span>
                      <input
                        type="range"
                        min={2}
                        max={75}
                        value={selectedRegion.removeBgTolerance ?? 22}
                        onChange={(e) => void recomputeLogoBg(selectedRegion, { removeBgTolerance: Number(e.target.value) })}
                      />
                    </label>
                    <label>
                      <span>SOFTNESS ({selectedRegion.removeBgSoftness ?? 12}%)</span>
                      <input
                        type="range"
                        min={0}
                        max={60}
                        value={selectedRegion.removeBgSoftness ?? 12}
                        onChange={(e) => void recomputeLogoBg(selectedRegion, { removeBgSoftness: Number(e.target.value) })}
                      />
                    </label>
                  </div>
                )}
              </div>
            )}

            {/* Presentation / Slide Text notice (NO static custom text!) */}
            {(selectedRegion.kind === "text" || selectedRegion.kind === "presentation") && (
              <>
                <p className="hint-note">
                  Displays live content from <strong>Presentations</strong>. Edit custom text inside the Presentations tab.
                </p>
                <div className="btn-row wrap-row">
                  <label className="checkbox-inline"><input type="checkbox" checked={selectedRegion.showTitle !== false} onChange={(e) => updateRegion(selectedRegion.id, { showTitle: e.target.checked })} /><span>Title</span></label>
                  <label className="checkbox-inline"><input type="checkbox" checked={selectedRegion.showBody !== false} onChange={(e) => updateRegion(selectedRegion.id, { showBody: e.target.checked })} /><span>Body</span></label>
                  {selectedRegion.kind === "presentation" && (
                    <label className="checkbox-inline"><input type="checkbox" checked={selectedRegion.showBackground !== false} onChange={(e) => updateRegion(selectedRegion.id, { showBackground: e.target.checked })} /><span>Slide BG</span></label>
                  )}
                  <label className="checkbox-inline"><input type="checkbox" checked={Boolean(selectedRegion.showSection)} onChange={(e) => updateRegion(selectedRegion.id, { showSection: e.target.checked })} /><span>Section</span></label>
                </div>
              </>
            )}

            {/* FULL Inline Timers Manager */}
            {selectedRegion.kind === "timer" && (
              <div className="inline-mgr-box">
                <div className="strip-header">
                  <strong>TIMERS</strong>
                  <div className="btn-row">
                    <button className="link-btn" onClick={() => addTimer("countdown")}>＋ CD</button>
                    <button className="link-btn" onClick={() => addTimer("stopwatch")}>＋ SW</button>
                  </div>
                </div>
                <label>
                  <span>DISPLAYED TIMER</span>
                  <select value={selectedRegion.timerId ?? ""} onChange={(e) => updateRegion(selectedRegion.id, { timerId: e.target.value || undefined })}>
                    <option value="">First running / available</option>
                    {timers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                </label>
                {timers.map((t) => {
                  const val = getLiveTimerValue(t, now);
                  return (
                    <div className="mini-mgr-row" key={t.id}>
                      <div className="mini-mgr-head">
                        <input value={t.name} onChange={(e) => updateTimer(t.id, (c) => ({ ...c, name: e.target.value }))} />
                        <strong>{t.kind === "countdown" && val <= 0 ? "DONE" : formatTimerSeconds(val)}</strong>
                      </div>
                      <div className="btn-row wrap-row">
                        <button className={`button small ${t.running ? "danger" : "primary"}`} onClick={() => toggleTimer(t)}>
                          {t.running ? "Pause" : "Start"}
                        </button>
                        <button className="button small quiet" onClick={() => updateTimer(t.id, (c) => ({ ...c, running: false, startedAt: null, accumulatedSec: 0 }))}>Reset</button>
                        {t.kind === "countdown" && (
                          <>
                            <button className="button small quiet" onClick={() => updateTimer(t.id, (c) => ({ ...c, durationSec: Math.max(0, c.durationSec - 60) }))}>-1m</button>
                            <button className="button small quiet" onClick={() => updateTimer(t.id, (c) => ({ ...c, durationSec: c.durationSec + 60 }))}>+1m</button>
                          </>
                        )}
                        <button className="icon-mini danger-text" onClick={() => onUpdateProject((c) => ({ ...c, timers: (c.timers ?? []).filter((x) => x.id !== t.id) }))}>×</button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* FULL Inline Overlays Manager */}
            {selectedRegion.kind === "overlays" && (
              <div className="inline-mgr-box">
                <div className="strip-header">
                  <strong>OVERLAYS</strong>
                  <div className="btn-row wrap-row">
                    <button className="link-btn" onClick={() => addOverlay("lower-third")}>＋ LT</button>
                    <button className="link-btn" onClick={() => addOverlay("ticker")}>＋ Ticker</button>
                    <button className="link-btn" onClick={() => addOverlay("badge")}>＋ Badge</button>
                    <button className="link-btn" onClick={() => addOverlay("banner")}>＋ Banner</button>
                  </div>
                </div>
                {overlays.map((ov) => (
                  <div className="mini-mgr-row" key={ov.id}>
                    <div className="mini-mgr-head">
                      <input value={ov.name} onChange={(e) => updateOverlay(ov.id, { name: e.target.value })} />
                      <div className="btn-row">
                        <button className={`button small ${ov.active ? "danger" : "primary"}`} onClick={() => updateOverlay(ov.id, { active: !ov.active })}>
                          {ov.active ? "Hide" : "On"}
                        </button>
                        <button className="icon-mini danger-text" onClick={() => onUpdateProject((c) => ({ ...c, overlays: (c.overlays ?? []).filter((x) => x.id !== ov.id) }))}>×</button>
                      </div>
                    </div>
                    <input placeholder="Headline / ticker text" value={ov.title} onChange={(e) => updateOverlay(ov.id, { title: e.target.value })} />
                    {(ov.kind === "lower-third" || ov.kind === "banner") && (
                      <input placeholder="Subtitle" value={ov.subtitle ?? ""} onChange={(e) => updateOverlay(ov.id, { subtitle: e.target.value })} />
                    )}
                    <div className="mini-grid-3">
                      <select value={ov.position} onChange={(e) => updateOverlay(ov.id, { position: e.target.value as OverlayItem["position"] })}>
                        <option value="bottom-left">BL</option>
                        <option value="bottom-right">BR</option>
                        <option value="bottom">Bottom</option>
                        <option value="top-left">TL</option>
                        <option value="top-right">TR</option>
                        <option value="top">Top</option>
                      </select>
                      <input type="color" value={ov.bgColor.slice(0, 7)} onChange={(e) => updateOverlay(ov.id, { bgColor: e.target.value + "e6" })} />
                      <input type="color" value={ov.accentColor.slice(0, 7)} onChange={(e) => updateOverlay(ov.id, { accentColor: e.target.value })} />
                    </div>
                  </div>
                ))}
                {overlays.length === 0 && <p className="hint-note">Click ＋ LT, Ticker, Badge, or Banner to add an overlay.</p>}
              </div>
            )}

            {/* FULL Inline Stage Alert Editor */}
            {selectedRegion.kind === "stage-message" && (
              <div className="inline-mgr-box">
                <div className="strip-header"><strong>STAGE ALERT</strong></div>
                <textarea rows={2} value={stageMsgDraft} onChange={(e) => setStageMsgDraft(e.target.value)} placeholder="Private alert message…" />
                <div className="btn-row wrap-row">
                  <label className="checkbox-inline"><input type="checkbox" checked={stageMsgUrgent} onChange={(e) => setStageMsgUrgent(e.target.checked)} /><span>Urgent</span></label>
                  <button className="button small primary" onClick={() => onUpdateProject((c) => ({ ...c, stageMessage: { text: stageMsgDraft.trim(), urgent: stageMsgUrgent, active: Boolean(stageMsgDraft.trim()), sentAt: Date.now() } }))}>Send</button>
                  <button className="button small quiet" onClick={() => { setStageMsgDraft(""); onUpdateProject((c) => ({ ...c, stageMessage: { text: "", urgent: false, active: false, sentAt: Date.now() } })); }}>Clear</button>
                </div>
              </div>
            )}

            <div className="editor-section-label">POSITION &amp; SIZE (%)</div>
            <div className="mini-grid-2">
              {(["x", "y", "width", "height"] as const).map((prop) => (
                <label key={prop}>
                  <span>{prop.toUpperCase()} ({Math.round(selectedRegion[prop])}%)</span>
                  <div className="num-slider-pair">
                    <input type="range" min={prop === "width" || prop === "height" ? 4 : 0} max={100} step={0.5} value={selectedRegion[prop]} onChange={(e) => updateRegion(selectedRegion.id, { [prop]: Number(e.target.value) })} />
                    <input type="number" min={prop === "width" || prop === "height" ? 1 : 0} max={100} value={Math.round(selectedRegion[prop] * 10) / 10} onChange={(e) => updateRegion(selectedRegion.id, { [prop]: clamp(Number(e.target.value) || 0, prop === "width" || prop === "height" ? 4 : 0, 100) })} />
                  </div>
                </label>
              ))}
            </div>

            <div className="mini-grid-2">
              <label><span>Z-INDEX</span><input type="number" min={0} max={99} value={selectedRegion.zIndex} onChange={(e) => updateRegion(selectedRegion.id, { zIndex: Math.max(0, Number(e.target.value) || 0) })} /></label>
              <label><span>OPACITY</span><input type="range" min={0} max={1} step={0.02} value={selectedRegion.opacity} onChange={(e) => updateRegion(selectedRegion.id, { opacity: Number(e.target.value) })} /></label>
              <label><span>ROTATE (°)</span><input type="number" min={-180} max={180} value={selectedRegion.rotation ?? 0} onChange={(e) => updateRegion(selectedRegion.id, { rotation: Number(e.target.value) || 0 })} /></label>
              <label><span>RADIUS (px)</span><input type="number" min={0} max={120} value={selectedRegion.borderRadius ?? 0} onChange={(e) => updateRegion(selectedRegion.id, { borderRadius: Math.max(0, Number(e.target.value) || 0) })} /></label>
              <label><span>BORDER</span><input type="number" min={0} max={12} value={selectedRegion.borderWidth ?? 0} onChange={(e) => updateRegion(selectedRegion.id, { borderWidth: Math.max(0, Number(e.target.value) || 0) })} /></label>
              <label className="color-cell"><span>BORDER CLR</span><input type="color" value={selectedRegion.borderColor ?? "#334155"} onChange={(e) => updateRegion(selectedRegion.id, { borderColor: e.target.value })} /></label>
            </div>

            <div className="mini-grid-2">
              <label>
                <span>FILL</span>
                <select value={selectedRegion.background === "transparent" ? "transparent" : "color"} onChange={(e) => updateRegion(selectedRegion.id, { background: e.target.value === "transparent" ? "transparent" : "#151d28" })}>
                  <option value="transparent">Transparent</option>
                  <option value="color">Solid Color</option>
                </select>
              </label>
              <label className="color-cell">
                <span>BG COLOR</span>
                <input type="color" disabled={selectedRegion.background === "transparent"} value={selectedRegion.background?.startsWith("#") ? selectedRegion.background.slice(0, 7) : "#151d28"} onChange={(e) => updateRegion(selectedRegion.id, { background: e.target.value })} />
              </label>
            </div>

            {selectedRegion.kind === "clock" && (
              <label className="checkbox-inline"><input type="checkbox" checked={selectedRegion.clock24h !== false} onChange={(e) => updateRegion(selectedRegion.id, { clock24h: e.target.checked })} /><span>24-Hour Format</span></label>
            )}

            {selectedRegion.kind === "media" && (
              <>
                <label><span>MEDIA URL</span><input value={selectedRegion.mediaUrl ?? ""} onChange={(e) => updateRegion(selectedRegion.id, { mediaUrl: e.target.value, mediaType: /\.(mp4|webm|mov)$/i.test(e.target.value) ? "video" : "image" })} /></label>
                <input ref={mediaInputRef} className="visually-hidden" type="file" accept="image/*,video/*" onChange={(e) => handleMediaFile(e.target.files?.[0])} />
                <button className="button small quiet" onClick={() => mediaInputRef.current?.click()}>Upload Image / Video</button>
              </>
            )}

            {["presentation", "presentation-title", "presentation-body", "text", "clock", "timer", "notes", "next-slide", "stage-message"].includes(selectedRegion.kind) && (
              <div className="mini-grid-2">
                <label><span>FONT ({(selectedRegion.fontSize ?? 3).toFixed(1)})</span><input type="range" min={1} max={10} step={0.2} value={selectedRegion.fontSize ?? 3} onChange={(e) => updateRegion(selectedRegion.id, { fontSize: Number(e.target.value) })} /></label>
                <label className="color-cell"><span>TEXT CLR</span><input type="color" value={selectedRegion.textColor ?? "#f4f7f9"} onChange={(e) => updateRegion(selectedRegion.id, { textColor: e.target.value })} /></label>
              </div>
            )}

            <div className="btn-row wrap-row">
              <button className="button small quiet" onClick={() => updateRegion(selectedRegion.id, { x: 0, y: 0, width: 100, height: 100 })}>Full</button>
              <button className="button small quiet" onClick={() => updateRegion(selectedRegion.id, { x: 0, y: 0, width: 50, height: 100 })}>Left</button>
              <button className="button small quiet" onClick={() => updateRegion(selectedRegion.id, { x: 50, y: 0, width: 50, height: 100 })}>Right</button>
              <button className="button small quiet" onClick={() => updateRegion(selectedRegion.id, { x: 66, y: 6, width: 30, height: 34 })}>PiP</button>
            </div>
          </div>
        ) : (
          <p className="empty-state">Select a region block to edit its camera, logo background removal, timers, overlays, or exact coordinates.</p>
        )}
      </aside>

      {/* Requirement 2: Modal asking WHICH camera / generic slot to use when adding a camera block */}
      {cameraPickerKind && (
        <Modal
          title={cameraPickerKind === "camera" ? "Choose Camera for Block" : "Choose Screen Share for Block"}
          subtitle="Pick any configured camera (including DroidCam) or a generic hot-swap slot."
          onClose={() => setCameraPickerKind(null)}
        >
          {cameraSlots.length > 0 && (
            <>
              <div className="editor-section-label">YOUR CONFIGURED CAMERAS</div>
              <div className="export-grid" style={{ marginBottom: 12 }}>
                {cameraSlots.map((cam) => (
                  <button
                    key={cam.id}
                    className="export-card"
                    onClick={() => {
                      commitAddRegion(cameraPickerKind, { cameraId: cam.id, label: cam.name, slotName: cam.name });
                      setCameraPickerKind(null);
                    }}
                  >
                    <strong>{cam.name}</strong>
                    <small>{cam.kind.toUpperCase()} · direct binding</small>
                  </button>
                ))}
              </div>
            </>
          )}
          <div className="editor-section-label">GENERIC HOT-SWAP SLOTS</div>
          <div className="export-grid">
            {GENERIC_SLOTS.map((slotName) => (
              <button
                key={slotName}
                className="export-card"
                onClick={() => {
                  commitAddRegion(cameraPickerKind, { slotName, label: slotName });
                  setCameraPickerKind(null);
                }}
              >
                <strong>{slotName}</strong>
                <small>Swap any physical camera live later</small>
              </button>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}
