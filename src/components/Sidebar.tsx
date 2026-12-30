import type { BroadcastStatus } from "../types";

export type WorkspacePage =
  | "live"
  | "cameras"
  | "layouts"
  | "studio"
  | "presentation"
  | "media"
  | "outputs-control"
  | "outputs"
  | "obs";

type SidebarProps = {
  page: WorkspacePage;
  onSelectPage: (page: WorkspacePage) => void;
  slideCount: number;
  layoutCount: number;
  outputCount: number;
  cameraActiveCount: number;
  cameraTotalCount: number;
  mediaCount: number;
  obsConnected: boolean;
  broadcast: BroadcastStatus;
  liveSlideTitle: string;
  isBlackout: boolean;
  sceneName: string;
};

type NavGroup = {
  label: string;
  items: Array<{ id: WorkspacePage; icon: string; label: string; sub: string }>;
};

const navGroups: NavGroup[] = [
  {
    label: "PRODUCTION",
    items: [
      { id: "live", icon: "◉", label: "Live Desk", sub: "Cues · Switcher · On-air" },
      { id: "cameras", icon: "🎥", label: "Cameras", sub: "Multi-cam · PTZ · Tally" },
      { id: "layouts", icon: "⊞", label: "Layouts", sub: "Custom screen builder" },
      { id: "studio", icon: "◧", label: "Studio Mixer", sub: "Compositor · Audio · Rec" },
    ],
  },
  {
    label: "LIBRARY",
    items: [
      { id: "presentation", icon: "▤", label: "Presentations", sub: "Slides · Songs · Bible" },
      { id: "media", icon: "◫", label: "Media Bin", sub: "Images · Video · Audio" },
    ],
  },
  {
    label: "OUTPUT & GEAR",
    items: [
      { id: "outputs-control", icon: "⊞", label: "Outputs", sub: "Audience · Stage · Back" },
      { id: "outputs", icon: "▣", label: "Screens & Remote", sub: "Mobile remote · Links" },
      { id: "obs", icon: "▦", label: "OBS Bridge", sub: "External WebSocket" },
    ],
  },
];

export function Sidebar({
  page,
  onSelectPage,
  slideCount,
  layoutCount,
  outputCount,
  cameraActiveCount,
  cameraTotalCount,
  mediaCount,
  obsConnected,
  broadcast,
  liveSlideTitle,
  isBlackout,
  sceneName,
}: SidebarProps) {
  return (
    <aside className="sidebar">
      {navGroups.map((group) => (
        <div className="sidebar-group" key={group.label}>
          <div className="sidebar-label">{group.label}</div>
          <nav className="sidebar-nav" aria-label={group.label}>
            {group.items.map((item) => {
              let badge = "";
              let tone = "";
              if (item.id === "presentation") badge = String(slideCount);
              if (item.id === "layouts") badge = String(layoutCount);
              if (item.id === "outputs-control" && outputCount > 0) badge = String(outputCount);
              if (item.id === "cameras") {
                badge = cameraActiveCount > 0 ? `${cameraActiveCount}/${cameraTotalCount}` : String(cameraTotalCount);
                if (cameraActiveCount > 0) tone = "ok-text";
              }
              if (item.id === "media" && mediaCount > 0) badge = String(mediaCount);
              if (item.id === "obs" && obsConnected) {
                badge = "ON";
                tone = "ok-text";
              }
              if (item.id === "studio" && (broadcast.recording || broadcast.streaming)) {
                badge = "●";
                tone = "rec-text";
              }
              return (
                <button
                  key={item.id}
                  className={`nav-item ${page === item.id ? "selected" : ""}`}
                  onClick={() => onSelectPage(item.id)}
                >
                  <span className="nav-icon">{item.icon}</span>
                  <span className="nav-text">
                    <strong>{item.label}</strong>
                    <small>{item.sub}</small>
                  </span>
                  {badge && <span className={`nav-count ${tone}`}>{badge}</span>}
                </button>
              );
            })}
          </nav>
        </div>
      ))}

      <div className="sidebar-divider" />
      <div className={`status-card ${isBlackout ? "danger-card" : ""}`}>
        <span className={`status-dot ${isBlackout ? "red" : "green"}`} />
        <div>
          <strong>{isBlackout ? "BLACKOUT" : "On Air"}</strong>
          <small>{isBlackout ? "Audience hidden" : liveSlideTitle || "Idle"}</small>
        </div>
      </div>
      <div className="status-card muted-card">
        <span className={`status-dot ${broadcast.recording ? "red" : "gray"}`} />
        <div>
          <strong>Studio</strong>
          <small>{broadcast.recording ? `REC · ${broadcast.fpsActual} fps` : `${sceneName} · ${broadcast.fpsActual || 0} fps`}</small>
        </div>
      </div>

      <div className="sidebar-spacer" />
      <div className="shortcut-card">
        <span>HOTKEYS</span>
        <p><kbd>←</kbd><kbd>→</kbd><em>Cue prev/next</em></p>
        <p><kbd>1</kbd>–<kbd>9</kbd><em>Cut camera</em></p>
        <p><kbd>B</kbd> <kbd>C</kbd> <kbd>L</kbd><em>Black/Clear/Logo</em></p>
      </div>
    </aside>
  );
}
