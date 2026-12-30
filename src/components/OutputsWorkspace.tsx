import { useEffect, useState } from "react";
import { getStageUrl, openStageWindow } from "../state/stageSync";
import type { Project, ProjectionDisplay } from "../types";

type OutputsWorkspaceProps = {
  project: Project;
  onOpenOutputsPage: () => void;
  onNotify: (msg: string) => void;
};

/** Simplified Screens & Remote page: mobile remote control, quick links & Electron displays. */
export function OutputsWorkspace({
  project,
  onOpenOutputsPage,
  onNotify,
}: OutputsWorkspaceProps) {
  const [displays, setDisplays] = useState<ProjectionDisplay[]>([]);

  useEffect(() => {
    window.stageDesk?.listDisplays().then(setDisplays).catch(() => undefined);
  }, []);

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onNotify(`Copied: ${text}`);
    } catch {
      onNotify(text);
    }
  };

  return (
    <div className="outputs-dynamic-page">
      <div className="panel-card cameras-toolbar">
        <div>
          <p className="eyebrow">MOBILE &amp; TABLET REMOTE</p>
          <p className="hint-note" style={{ margin: "3px 0 0" }}>
            Open the touch-friendly operator remote on any phone or tablet on the same Wi-Fi to advance cues, trigger blackout/clear/logo, and toggle overlays.
          </p>
        </div>
        <div className="btn-row wrap-row">
          <button className="button primary small" onClick={() => openStageWindow("remote")}>
            Launch Remote ↗
          </button>
          <button className="button quiet small" onClick={() => void copyText(getStageUrl("remote"))}>
            Copy Remote URL
          </button>
          <button className="button quiet small" onClick={onOpenOutputsPage}>
            Open Outputs Control ({project.outputScreens?.length ?? 0}) →
          </button>
        </div>
      </div>

      <div className="outputs-cards-grid">
        {([
          { mode: "remote" as const, title: "Mobile Remote Control", desc: "Touch-friendly cue switcher, blackout, clear text, logo, and overlay toggles." },
          { mode: "audience" as const, title: "Quick Audience Link", desc: "Direct link following the active global Live Desk output." },
          { mode: "monitor" as const, title: "Quick Stage Monitor", desc: "Default confidence view with current cue, next cue, notes, timers & alerts." },
          { mode: "obs" as const, title: "Quick OBS Transparent Overlay", desc: "Alpha-transparent feed ready for OBS Browser Source." },
        ]).map((item) => {
          const url = getStageUrl(item.mode);
          return (
            <article className="panel-card output-tile" key={item.mode}>
              <div>
                <h3 style={{ margin: "0 0 5px", fontSize: 13 }}>{item.title}</h3>
                <p style={{ margin: "0 0 8px", fontSize: 10, color: "var(--muted)", lineHeight: 1.45 }}>{item.desc}</p>
                <code className="url-preview">{url}</code>
              </div>
              <div className="btn-row">
                <button className="button primary small" onClick={() => openStageWindow(item.mode)}>Launch ↗</button>
                <button className="button quiet small" onClick={() => void copyText(url)}>Copy URL</button>
              </div>
            </article>
          );
        })}
      </div>

      {displays.length > 0 && (
        <div className="panel-card">
          <div className="strip-header">
            <strong>CONNECTED DESKTOP MONITORS (ELECTRON)</strong>
          </div>
          <div className="btn-row wrap-row">
            {displays.map((d) => (
              <button
                key={d.id}
                className="button small quiet"
                onClick={() => void window.stageDesk?.openAudienceDisplayOn(d.id)}
              >
                {d.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="panel-card">
        <p className="hint-note" style={{ margin: 0 }}>
          To configure individual outputs (<strong>Audience Presenter</strong>, <strong>Live / Stream</strong>, <strong>Stage Monitor</strong>, <strong>Back Audience Presenter</strong>, etc.) with their own sources, camera overrides, and slide offset/lock modes, open the dedicated <button className="link-btn" onClick={onOpenOutputsPage}>Outputs</button> page. Same-browser popup windows share live cameras via <code>window.opener</code>; LAN devices sync slides/layouts/timers over SSE via <code>npm run web:server</code>.
        </p>
      </div>
    </div>
  );
}
