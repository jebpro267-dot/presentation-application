import type { BroadcastStatus } from "../types";

type TopbarProps = {
  projectName: string;
  onRenameProject: (name: string) => void;
  saveLabel: string;
  isDirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onOpenProjectManager: () => void;
  onOpenExportModal: () => void;
  onOpenShortcuts: () => void;
  onSaveProjectFile: () => void;
  onOpenAudience: () => void;
  onOpenMonitor: () => void;
  broadcast: BroadcastStatus;
  obsConnected: boolean;
};

export function Topbar({
  projectName,
  onRenameProject,
  saveLabel,
  isDirty,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onOpenProjectManager,
  onOpenExportModal,
  onOpenShortcuts,
  onSaveProjectFile,
  onOpenAudience,
  onOpenMonitor,
  broadcast,
  obsConnected,
}: TopbarProps) {
  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark">S</span>
        <div className="brand-copy">
          <strong>STAGEDESK</strong>
          <small>WEB STUDIO</small>
        </div>
      </div>

      <div className="project-title">
        <input
          aria-label="Project name"
          value={projectName}
          onChange={(e) => onRenameProject(e.target.value)}
        />
        <div className="save-meta">
          <span className={`save-state ${isDirty ? "unsaved" : "saved"}`}>
            {saveLabel}
          </span>
          {broadcast.recording && <span className="tally-chip rec">● REC</span>}
          {broadcast.streaming && <span className="tally-chip live">● STREAM</span>}
          {obsConnected && <span className="tally-chip obs">OBS</span>}
        </div>
      </div>

      <div className="top-actions">
        <div className="btn-group">
          <button className="button icon-only quiet" title="Undo (Ctrl+Z)" disabled={!canUndo} onClick={onUndo}>
            ↶
          </button>
          <button className="button icon-only quiet" title="Redo (Ctrl+Y)" disabled={!canRedo} onClick={onRedo}>
            ↷
          </button>
        </div>
        <button className="button quiet" onClick={onOpenProjectManager}>
          Projects
        </button>
        <button className="button quiet" onClick={onOpenExportModal}>
          Export
        </button>
        <button className="button quiet" onClick={onOpenMonitor} title="Open Stage / Confidence Monitor">
          Stage
        </button>
        <button className="button quiet" onClick={onOpenAudience} title="Open Audience Display">
          Audience
        </button>
        <button className="button primary" onClick={onSaveProjectFile}>
          Save file
        </button>
        <button className="button icon-only quiet" title="Keyboard shortcuts (?)" onClick={onOpenShortcuts}>
          ?
        </button>
      </div>
    </header>
  );
}

