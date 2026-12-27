import { useEffect, useState } from "react";
import { getStageUrl, openStageWindow } from "../state/stageSync";
import type { StageMode } from "./StageWindows";
import type { Project, ProjectionDisplay, StageMonitorWidget } from "../types";

type OutputsWorkspaceProps = {
  project: Project;
  onUpdateProject: (updater: (p: Project) => Project, coalesceMs?: number) => void;
  onNotify: (msg: string) => void;
};

const outputDefs: Array<{ mode: StageMode; title: string; desc: string; tag: string }> = [
  { mode: "audience", title: "Audience Display", desc: "Full presentation output with backgrounds, transitions, overlays, and audience timers.", tag: "PROJECTOR / TV" },
  { mode: "monitor", title: "Stage / Confidence Monitor", desc: "Current cue, next cue, speaker notes, wall clock, countdowns, and private stage alerts.", tag: "STAGE / BAND" },
  { mode: "obs", title: "OBS Transparent Overlay", desc: "Alpha-transparent slide & lower-third feed for OBS Browser Source or chroma keying.", tag: "BROWSER SOURCE" },
  { mode: "program", title: "Clean Program Mirror", desc: "Secondary full-screen mirror window synced instantly via BroadcastChannel / SSE.", tag: "SECOND SCREEN" },
  { mode: "remote", title: "Mobile Remote Control", desc: "Touch-friendly cue switcher, blackout, logo, and overlay toggles for phone/tablet.", tag: "OPERATOR REMOTE" },
];

const ALL_WIDGETS: Array<{ id: StageMonitorWidget; label: string }> = [
  { id: "current", label: "Current Slide" },
  { id: "next", label: "Next Slide" },
  { id: "notes", label: "Speaker Notes" },
  { id: "clock", label: "Wall Clock" },
  { id: "timers", label: "Timers" },
  { id: "message", label: "Stage Alert" },
  { id: "status", label: "REC / Live Pills" },
];

export function OutputsWorkspace({ project, onUpdateProject, onNotify }: OutputsWorkspaceProps) {
  const [displays, setDisplays] = useState<ProjectionDisplay[]>([]);
  const cfg = project.stageMonitor ?? {
    theme: "dark",
    fontScale: 1,
    showClock24h: true,
    widgets: ["current", "next", "notes", "clock", "timers", "message", "status"],
    customLabel: "STAGE MONITOR",
  };

  useEffect(() => {
    window.stageDesk?.listDisplays().then(setDisplays).catch(() => undefined);
  }, []);

  const copyUrl = async (mode: StageMode) => {
    const url = getStageUrl(mode);
    try {
      await navigator.clipboard.writeText(url);
      onNotify(`Copied URL: ${url}`);
    } catch {
      onNotify(url);
    }
  };

  const toggleWidget = (w: StageMonitorWidget) => {
    const next = cfg.widgets.includes(w)
      ? cfg.widgets.filter((x) => x !== w)
      : [...cfg.widgets, w];
    onUpdateProject((c) => ({ ...c, stageMonitor: { ...cfg, widgets: next } }));
  };

  return (
    <div className="outputs-grid">
      <section className="outputs-cards">
        {outputDefs.map((o) => (
          <article className="panel-card output-tile" key={o.mode}>
            <div className="output-tile-top">
              <span className="kind-tag">{o.tag}</span>
              <h3>{o.title}</h3>
              <p>{o.desc}</p>
              <code className="url-preview">{getStageUrl(o.mode)}</code>
            </div>
            <div className="btn-row">
              <button className="button primary small" onClick={() => openStageWindow(o.mode)}>
                Launch Window ↗
              </button>
              <button className="button quiet small" onClick={() => void copyUrl(o.mode)}>
                Copy URL
              </button>
            </div>
          </article>
        ))}

        {displays.length > 0 && (
          <article className="panel-card output-tile">
            <span className="kind-tag">DESKTOP DISPLAYS</span>
            <h3>Connected Monitors</h3>
            <p>Detected via Electron shell. Open full-screen audience display on a specific screen.</p>
            <div className="btn-row wrap-row">
              {displays.map((d) => (
                <button
                  key={d.id}
                  className="button small"
                  onClick={() => void window.stageDesk?.openAudienceDisplayOn(d.id)}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </article>
        )}
      </section>

      <section className="panel-card stage-designer">
        <div className="panel-title">
          <div>
            <p className="eyebrow">CONFIDENCE SCREEN DESIGNER</p>
            <h2>Stage Monitor Layout</h2>
          </div>
          <button className="button small primary" onClick={() => openStageWindow("monitor")}>
            Preview Stage ↗
          </button>
        </div>

        <div className="editor-grid-2">
          <label>
            <span>HEADER LABEL</span>
            <input
              value={cfg.customLabel}
              onChange={(e) => onUpdateProject((c) => ({ ...c, stageMonitor: { ...cfg, customLabel: e.target.value } }), 300)}
            />
          </label>
          <label>
            <span>COLOR THEME</span>
            <select
              value={cfg.theme}
              onChange={(e) =>
                onUpdateProject((c) => ({ ...c, stageMonitor: { ...cfg, theme: e.target.value as typeof cfg.theme } }))
              }
            >
              <option value="dark">Studio Dark</option>
              <option value="high-contrast">High Contrast</option>
              <option value="amber">Warm Amber</option>
            </select>
          </label>
          <label>
            <span>FONT SCALE ({cfg.fontScale.toFixed(1)}×)</span>
            <input
              type="range"
              min={0.7}
              max={1.5}
              step={0.1}
              value={cfg.fontScale}
              onChange={(e) =>
                onUpdateProject((c) => ({ ...c, stageMonitor: { ...cfg, fontScale: Number(e.target.value) } }))
              }
            />
          </label>
          <label className="checkbox-inline">
            <input
              type="checkbox"
              checked={cfg.showClock24h}
              onChange={(e) =>
                onUpdateProject((c) => ({ ...c, stageMonitor: { ...cfg, showClock24h: e.target.checked } }))
              }
            />
            <span>24-Hour Clock</span>
          </label>
        </div>

        <div className="editor-section-label">VISIBLE WIDGETS</div>
        <div className="widget-toggles">
          {ALL_WIDGETS.map((w) => (
            <button
              key={w.id}
              className={`button small ${cfg.widgets.includes(w.id) ? "primary" : "quiet"}`}
              onClick={() => toggleWidget(w.id)}
            >
              {cfg.widgets.includes(w.id) ? "✓ " : ""}{w.label}
            </button>
          ))}
        </div>

        <div className="editor-section-label">BRAND LOGO SCREEN</div>
        <label className="full-width-label">
          <span>LOGO SCREEN TEXT (SHOWN ON &quot;LOGO&quot; / KEY &apos;L&apos;)</span>
          <input
            value={project.logoText ?? "STAGEDESK"}
            onChange={(e) => onUpdateProject((c) => ({ ...c, logoText: e.target.value }), 300)}
          />
        </label>

        <p className="hint-note">
          Tip: Run <code>npm run web:server</code> to serve the built app with live cross-device SSE relay so phones, tablets, and OBS on your local network stay synchronized in real time.
        </p>
      </section>
    </div>
  );
}
