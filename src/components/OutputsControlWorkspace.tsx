import { useState } from "react";
import { moveItemById } from "../state/reorder";
import { getActiveCollection } from "../state/sceneHelpers";
import type {
  OutputScreen,
  OutputSlideMode,
  OutputSourceType,
  Project,
} from "../types";

type OutputsControlWorkspaceProps = {
  project: Project;
  onUpdateProject: (updater: (p: Project) => Project, coalesceMs?: number) => void;
  onOpenLayoutsPage: () => void;
  onOpenCamerasPage: () => void;
  onNotify: (msg: string) => void;
};

type RolePreset = {
  role: NonNullable<OutputScreen["role"]>;
  name: string;
  desc: string;
  transparent?: boolean;
};

const QUICK_ADD_ROLES: RolePreset[] = [
  { role: "audience", name: "Audience Presenter", desc: "Main front audience projector / LED wall" },
  { role: "live", name: "Live / Stream Output", desc: "Broadcast feed for streaming or recording" },
  { role: "stage", name: "Stage Monitor", desc: "Confidence screen for speakers / band" },
  { role: "back-audience", name: "Back Audience Presenter", desc: "Rear wall / overflow room screen" },
  { role: "lobby", name: "Lobby TV", desc: "Welcome / announcements display" },
  { role: "custom", name: "Custom Output", desc: "Independent screen with custom routing" },
];

export function getOutputScreenUrl(screenId: string): string {
  const url = new URL(window.location.href);
  url.searchParams.set("stage", "output");
  url.searchParams.set("screen", screenId);
  return url.toString();
}

export function OutputsControlWorkspace({
  project,
  onUpdateProject,
  onOpenLayoutsPage,
  onOpenCamerasPage,
  onNotify,
}: OutputsControlWorkspaceProps) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  const screens = project.outputScreens ?? [];
  const layouts = project.customLayouts ?? [];
  const cameraSlots = project.cameraSlots ?? [];
  const slides = project.slides;
  const activeCollection = getActiveCollection(project);
  const studioScenes = activeCollection?.scenes ?? [];

  const addOutput = (preset: RolePreset) => {
    const sameRoleCount = screens.filter((s) => s.role === preset.role).length;
    const id = `out-${crypto.randomUUID().slice(0, 8)}`;
    const screen: OutputScreen = {
      id,
      name: sameRoleCount > 0 ? `${preset.name} ${sameRoleCount + 1}` : preset.name,
      description: preset.desc,
      role: preset.role,
      sourceType: "program",
      sceneId: null,
      layoutId: null,
      cameraId: null,
      cameraBindings: {},
      slideMode: "live",
      slideOffset: preset.role === "stage" || preset.role === "back-audience" ? 0 : 0,
      lockedSlideId: null,
      transparent: Boolean(preset.transparent),
    };
    onUpdateProject((c) => ({ ...c, outputScreens: [...(c.outputScreens ?? []), screen] }));
    onNotify(`Added output "${screen.name}". Pick its source and click Launch.`);
  };

  const updateScreen = (id: string, patch: Partial<OutputScreen>) => {
    onUpdateProject(
      (c) => ({
        ...c,
        outputScreens: (c.outputScreens ?? []).map((s) => (s.id === id ? { ...s, ...patch } : s)),
      }),
      180,
    );
  };

  const duplicateScreen = (screen: OutputScreen) => {
    const copy: OutputScreen = {
      ...screen,
      id: `out-${crypto.randomUUID().slice(0, 8)}`,
      name: `${screen.name} Copy`,
      cameraBindings: { ...(screen.cameraBindings ?? {}) },
    };
    onUpdateProject((c) => ({ ...c, outputScreens: [...(c.outputScreens ?? []), copy] }));
  };

  const removeScreen = (id: string) => {
    onUpdateProject((c) => ({
      ...c,
      outputScreens: (c.outputScreens ?? []).filter((s) => s.id !== id),
    }));
    onNotify("Removed output screen.");
  };

  const launchOutput = (screen: OutputScreen) => {
    window.open(getOutputScreenUrl(screen.id), `stagedesk-out-${screen.id}`, "popup=yes,width=1280,height=720");
  };

  const copyUrl = async (screen: OutputScreen) => {
    const url = getOutputScreenUrl(screen.id);
    try {
      await navigator.clipboard.writeText(url);
      onNotify(`Copied URL for ${screen.name}`);
    } catch {
      onNotify(url);
    }
  };

  // Resolve camera slot names belonging to a given output's assigned layout or scene
  const getCameraSlotNames = (screen: OutputScreen): string[] => {
    let layout = null;
    const srcType: OutputSourceType = screen.sourceType ?? (screen.layoutId ? "layout" : "program");
    if (srcType === "layout" && screen.layoutId) {
      layout = layouts.find((l) => l.id === screen.layoutId) ?? null;
    } else if (srcType === "scene" && screen.sceneId) {
      const sc = studioScenes.find((s) => s.id === screen.sceneId);
      const layoutSrc = sc?.sources.find((x) => x.kind === "layout" && x.layoutId);
      layout = layoutSrc?.layoutId ? layouts.find((l) => l.id === layoutSrc.layoutId) ?? null : null;
    } else if (srcType === "program") {
      layout = layouts.find((l) => l.id === project.activeLayoutId) ?? null;
    }
    if (!layout) return [];
    return [
      ...new Set(
        layout.regions
          .filter((r) => r.kind === "camera" || r.kind === "screen-share")
          .map((r) => r.slotName || r.label || "Camera A"),
      ),
    ];
  };

  return (
    <div className="outputs-control-page">
      {/* Quick-Add Output Role Chips (Blank by default — nothing inbuilt!) */}
      <div className="panel-card outputs-add-bar">
        <div>
          <p className="eyebrow">ADD INDEPENDENT OUTPUT SCREENS</p>
          <p className="hint-note" style={{ margin: "3px 0 0" }}>
            Each screen has its own independent source (Program, Studio Scene, Custom Layout, or Direct Camera), camera slot overrides, and presentation slide mode (Live, Offset, or Locked).
          </p>
        </div>
        <div className="btn-row wrap-row">
          {QUICK_ADD_ROLES.map((preset) => (
            <button
              key={preset.role}
              className={`button small ${preset.role === "audience" ? "primary" : ""}`}
              onClick={() => addOutput(preset)}
            >
              ＋ {preset.name}
            </button>
          ))}
        </div>
      </div>

      {/* Individual Output Cards */}
      <div className="outputs-control-grid">
        {screens.map((screen) => {
          const sourceType: OutputSourceType =
            screen.sourceType ?? (screen.layoutId ? "layout" : "program");
          const slideMode: OutputSlideMode = screen.slideMode ?? "live";
          const slotNames = getCameraSlotNames(screen);
          const url = getOutputScreenUrl(screen.id);

          return (
            <article
              key={screen.id}
              draggable
              onDragStart={() => setDragId(screen.id)}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOverId(screen.id);
              }}
              onDragLeave={() => setDragOverId((c) => (c === screen.id ? null : c))}
              onDrop={() => {
                if (dragId) {
                  onUpdateProject((c) => ({
                    ...c,
                    outputScreens: moveItemById(c.outputScreens ?? [], dragId, screen.id),
                  }));
                }
                setDragId(null);
                setDragOverId(null);
              }}
              onDragEnd={() => {
                setDragId(null);
                setDragOverId(null);
              }}
              className={`panel-card output-ctrl-card draggable-item ${dragOverId === screen.id ? "is-drag-over" : ""}`}
            >
              <div className="output-ctrl-head">
                <span className="drag-grip" aria-hidden="true">⋮⋮</span>
                <span className="kind-tag">{(screen.role || "custom").replace("-", " ")}</span>
                <input
                  className="output-ctrl-name"
                  value={screen.name}
                  onChange={(e) => updateScreen(screen.id, { name: e.target.value })}
                />
                <button className="icon-mini" title="Duplicate output" onClick={() => duplicateScreen(screen)}>⧉</button>
                <button className="icon-mini danger-text" title="Delete output" onClick={() => removeScreen(screen.id)}>×</button>
              </div>

              {/* Independent Source Selector */}
              <div className="output-ctrl-section">
                <span className="output-ctrl-label">OUTPUT SOURCE</span>
                <div className="mini-grid-2">
                  <select
                    value={sourceType}
                    onChange={(e) => updateScreen(screen.id, { sourceType: e.target.value as OutputSourceType })}
                  >
                    <option value="program">Follow Live Program</option>
                    <option value="scene">Studio Scene</option>
                    <option value="layout">Custom Layout</option>
                    <option value="camera">Direct Camera</option>
                  </select>

                  {sourceType === "scene" && (
                    <select
                      value={screen.sceneId ?? ""}
                      onChange={(e) => updateScreen(screen.id, { sceneId: e.target.value || null })}
                    >
                      <option value="">Select scene…</option>
                      {studioScenes.map((sc) => (
                        <option key={sc.id} value={sc.id}>{sc.name}</option>
                      ))}
                    </select>
                  )}

                  {sourceType === "layout" && (
                    <select
                      value={screen.layoutId ?? ""}
                      onChange={(e) => updateScreen(screen.id, { layoutId: e.target.value || null })}
                    >
                      <option value="">Select layout…</option>
                      {layouts.map((l) => (
                        <option key={l.id} value={l.id}>{l.name}</option>
                      ))}
                    </select>
                  )}

                  {sourceType === "camera" && (
                    <select
                      value={screen.cameraId ?? ""}
                      onChange={(e) => updateScreen(screen.id, { cameraId: e.target.value || null })}
                    >
                      <option value="">Select camera…</option>
                      {cameraSlots.map((c) => (
                        <option key={c.id} value={c.id}>{c.name} ({c.kind})</option>
                      ))}
                    </select>
                  )}

                  {sourceType === "program" && (
                    <span className="output-inline-note">Follows active scene</span>
                  )}
                </div>
              </div>

              {/* Independent Camera Slot Overrides */}
              {slotNames.length > 0 && (
                <div className="output-ctrl-section">
                  <span className="output-ctrl-label">CAMERA SLOT OVERRIDES</span>
                  {slotNames.map((slotName) => (
                    <label className="slot-binding-row" key={slotName}>
                      <span>{slotName}</span>
                      <select
                        value={screen.cameraBindings?.[slotName] ?? ""}
                        onChange={(e) => {
                          const next = { ...(screen.cameraBindings ?? {}) };
                          if (e.target.value) next[slotName] = e.target.value;
                          else delete next[slotName];
                          updateScreen(screen.id, { cameraBindings: next });
                        }}
                      >
                        <option value="">
                          Follow Live ({cameraSlots.find((c) => c.id === project.cameraBindings?.[slotName])?.name ?? "Default"})
                        </option>
                        {cameraSlots.map((cam) => (
                          <option key={cam.id} value={cam.id}>Always: {cam.name}</option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              )}

              {/* Independent Presentation Slide Mode */}
              <div className="output-ctrl-section">
                <span className="output-ctrl-label">PRESENTATION SLIDE MODE</span>
                <div className="mini-grid-2">
                  <select
                    value={slideMode}
                    onChange={(e) => updateScreen(screen.id, { slideMode: e.target.value as OutputSlideMode })}
                  >
                    <option value="live">Follow Live Cue</option>
                    <option value="offset">Offset Cue (±)</option>
                    <option value="locked">Lock to Slide</option>
                  </select>

                  {slideMode === "offset" && (
                    <input
                      type="number"
                      min={-10}
                      max={10}
                      value={screen.slideOffset ?? 1}
                      onChange={(e) => updateScreen(screen.id, { slideOffset: Number(e.target.value) || 0 })}
                      title="e.g. +1 shows Next slide, -1 shows Previous slide"
                    />
                  )}

                  {slideMode === "locked" && (
                    <select
                      value={screen.lockedSlideId ?? ""}
                      onChange={(e) => updateScreen(screen.id, { lockedSlideId: e.target.value || null })}
                    >
                      <option value="">Pick slide…</option>
                      {slides.map((sl, i) => (
                        <option key={sl.id} value={sl.id}>
                          {i + 1}. {sl.title || "Untitled"}
                        </option>
                      ))}
                    </select>
                  )}

                  {slideMode === "live" && (
                    <span className="output-inline-note">Synced with Live Desk</span>
                  )}
                </div>
              </div>

              <label className="checkbox-inline">
                <input
                  type="checkbox"
                  checked={Boolean(screen.transparent)}
                  onChange={(e) => updateScreen(screen.id, { transparent: e.target.checked })}
                />
                <span>Transparent background (OBS / chroma overlay)</span>
              </label>

              <code className="url-preview">{url}</code>

              <div className="btn-row">
                <button className="button primary small" onClick={() => launchOutput(screen)}>
                  Launch Output ↗
                </button>
                <button className="button quiet small" onClick={() => void copyUrl(screen)}>
                  Copy URL
                </button>
              </div>
            </article>
          );
        })}

        {screens.length === 0 && (
          <div className="panel-card empty-state big-empty">
            <h2>No Output Screens Configured</h2>
            <p>
              Click any role chip above — such as <strong>Audience Presenter</strong>, <strong>Live / Stream Output</strong>, <strong>Stage Monitor</strong>, or <strong>Back Audience Presenter</strong> — to route each screen independently.
            </p>
            <div className="btn-row">
              <button className="button small quiet" onClick={onOpenLayoutsPage}>Design Layouts →</button>
              <button className="button small quiet" onClick={onOpenCamerasPage}>Configure Cameras →</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
