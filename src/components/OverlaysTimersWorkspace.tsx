import { useEffect, useState } from "react";
import type { OverlayItem, Project, TimerItem } from "../types";
import { formatTimerSeconds, getLiveTimerValue } from "./SlideRenderer";

type OverlaysTimersWorkspaceProps = {
  project: Project;
  onUpdateProject: (updater: (p: Project) => Project, coalesceMs?: number) => void;
  onNotify: (msg: string) => void;
};

export function OverlaysTimersWorkspace({
  project,
  onUpdateProject,
  onNotify,
}: OverlaysTimersWorkspaceProps) {
  const [now, setNow] = useState(() => Date.now());
  const [msgText, setMsgText] = useState(project.stageMessage?.text ?? "");
  const [msgUrgent, setMsgUrgent] = useState(project.stageMessage?.urgent ?? false);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    setMsgText(project.stageMessage?.text ?? "");
    setMsgUrgent(project.stageMessage?.urgent ?? false);
  }, [project.stageMessage?.text, project.stageMessage?.urgent]);

  const timers = project.timers ?? [];
  const overlays = project.overlays ?? [];

  // Auto-stop countdowns that hit 00:00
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

  const updateTimer = (id: string, fn: (t: TimerItem) => TimerItem) => {
    onUpdateProject((curr) => ({
      ...curr,
      timers: (curr.timers ?? []).map((t) => (t.id === id ? fn(t) : t)),
    }));
  };

  const toggleTimer = (t: TimerItem) => {
    const ts = Date.now();
    if (t.running) {
      const elapsed = t.startedAt ? (ts - t.startedAt) / 1000 : 0;
      updateTimer(t.id, (c) => ({
        ...c,
        running: false,
        startedAt: null,
        accumulatedSec: (c.accumulatedSec ?? 0) + elapsed,
      }));
    } else {
      const val = getLiveTimerValue(t, ts);
      updateTimer(t.id, (c) => ({
        ...c,
        running: true,
        startedAt: ts,
        accumulatedSec: t.kind === "countdown" && val <= 0 ? 0 : c.accumulatedSec,
      }));
    }
  };

  const resetTimer = (t: TimerItem) => {
    updateTimer(t.id, (c) => ({
      ...c,
      running: false,
      startedAt: null,
      accumulatedSec: 0,
      remainingSec: c.durationSec,
    }));
  };

  const addTimer = (kind: TimerItem["kind"]) => {
    const item: TimerItem = {
      id: crypto.randomUUID(),
      name:
        kind === "countdown"
          ? "New Countdown"
          : kind === "stopwatch"
            ? "Stopwatch"
            : kind === "event-time"
              ? "Count to Time"
              : "Wall Clock",
      kind,
      durationSec: kind === "countdown" ? 600 : 0,
      targetTime: kind === "event-time" ? "12:00" : undefined,
      remainingSec: kind === "countdown" ? 600 : 0,
      running: false,
      startedAt: null,
      accumulatedSec: 0,
      showOnAudience: false,
      showOnStage: true,
      alertThresholdSec: 60,
    };
    onUpdateProject((curr) => ({ ...curr, timers: [...(curr.timers ?? []), item] }));
  };

  const updateOverlay = (id: string, patch: Partial<OverlayItem>) => {
    onUpdateProject(
      (curr) => ({
        ...curr,
        overlays: (curr.overlays ?? []).map((o) => (o.id === id ? { ...o, ...patch } : o)),
      }),
      300,
    );
  };

  const addOverlay = (kind: OverlayItem["kind"]) => {
    const ov: OverlayItem = {
      id: crypto.randomUUID(),
      name:
        kind === "lower-third"
          ? "Lower Third"
          : kind === "ticker"
            ? "Scrolling Ticker"
            : kind === "badge"
              ? "Status Badge"
              : kind === "banner"
                ? "Banner"
                : "Corner Logo",
      kind,
      title: kind === "ticker" ? "Announcement text scrolling along the bottom…" : "Overlay Headline",
      subtitle: kind === "lower-third" || kind === "banner" ? "Optional subtitle" : undefined,
      bgColor: "#141d26e6",
      textColor: "#f3f8f6",
      accentColor: "#82b8a6",
      position: kind === "ticker" ? "bottom" : kind === "lower-third" ? "bottom-left" : "top-right",
      active: false,
      speedSec: 24,
    };
    onUpdateProject((curr) => ({ ...curr, overlays: [...(curr.overlays ?? []), ov] }));
    onNotify(`Created ${ov.name}.`);
  };

  const sendStageMessage = () => {
    onUpdateProject((curr) => ({
      ...curr,
      stageMessage: {
        text: msgText.trim(),
        urgent: msgUrgent,
        active: Boolean(msgText.trim()),
        sentAt: Date.now(),
      },
    }));
    onNotify(msgText.trim() ? "Sent message to Stage Monitor." : "Cleared stage message.");
  };

  return (
    <div className="media-grid">
      {/* Timers */}
      <section className="panel-card timers-card">
        <div className="panel-title">
          <div>
            <p className="eyebrow">COUNTDOWNS &amp; CLOCKS</p>
            <h2>Timers</h2>
          </div>
          <div className="btn-row wrap-row">
            <button className="button small" onClick={() => addTimer("countdown")}>＋ Countdown</button>
            <button className="button small quiet" onClick={() => addTimer("stopwatch")}>＋ Stopwatch</button>
            <button className="button small quiet" onClick={() => addTimer("event-time")}>＋ Target</button>
          </div>
        </div>

        <div className="timers-list">
          {timers.map((t) => {
            const val = getLiveTimerValue(t, now);
            const isClock = t.kind === "clock";
            const done = t.kind === "countdown" && val <= 0;
            const urgent = t.kind === "countdown" && t.alertThresholdSec != null && val <= t.alertThresholdSec;
            return (
              <div key={t.id} className={`timer-row ${urgent ? "urgent" : ""}`}>
                <div className="timer-head">
                  <input
                    className="timer-name-input"
                    value={t.name}
                    onChange={(e) => updateTimer(t.id, (c) => ({ ...c, name: e.target.value }))}
                  />
                  <strong className="timer-readout">
                    {isClock
                      ? new Date(now).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
                      : done
                        ? "DONE 00:00"
                        : formatTimerSeconds(val)}
                  </strong>
                </div>
                <div className="timer-controls">
                  {t.kind === "event-time" && (
                    <input
                      type="time"
                      value={t.targetTime ?? "12:00"}
                      onChange={(e) => updateTimer(t.id, (c) => ({ ...c, targetTime: e.target.value }))}
                    />
                  )}
                  {(t.kind === "countdown" || t.kind === "stopwatch") && (
                    <>
                      <button className={`button small ${t.running ? "danger" : "primary"}`} onClick={() => toggleTimer(t)}>
                        {t.running ? "Pause" : "Start"}
                      </button>
                      <button className="button small quiet" onClick={() => resetTimer(t)}>Reset</button>
                    </>
                  )}
                  {t.kind === "countdown" && (
                    <>
                      <button className="button small quiet" onClick={() => updateTimer(t.id, (c) => ({ ...c, durationSec: Math.max(0, c.durationSec - 60) }))}>-1m</button>
                      <button className="button small quiet" onClick={() => updateTimer(t.id, (c) => ({ ...c, durationSec: c.durationSec + 60 }))}>+1m</button>
                    </>
                  )}
                  <label className="checkbox-inline">
                    <input type="checkbox" checked={t.showOnStage} onChange={(e) => updateTimer(t.id, (c) => ({ ...c, showOnStage: e.target.checked }))} />
                    <span>Stage</span>
                  </label>
                  <label className="checkbox-inline">
                    <input type="checkbox" checked={t.showOnAudience} onChange={(e) => updateTimer(t.id, (c) => ({ ...c, showOnAudience: e.target.checked }))} />
                    <span>Audience</span>
                  </label>
                  <button
                    className="button small quiet danger-text"
                    onClick={() => onUpdateProject((curr) => ({ ...curr, timers: (curr.timers ?? []).filter((x) => x.id !== t.id) }))}
                  >
                    ×
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Private Stage Alerts */}
      <section className="panel-card">
        <div className="panel-title">
          <div>
            <p className="eyebrow">CONFIDENCE MONITOR FLASH</p>
            <h2>Private Stage Alerts</h2>
          </div>
          {project.stageMessage?.active && <span className="tally-chip live">ACTIVE</span>}
        </div>
        <p className="hint-note">
          Messages here appear ONLY on the Stage / Confidence Monitor (<code>?stage=monitor</code>) — never on Audience Display or OBS stream output.
        </p>
        <div className="stage-msg-col">
          <textarea
            rows={3}
            value={msgText}
            onChange={(e) => setMsgText(e.target.value)}
            placeholder="e.g. Wrap up in 2 minutes · Camera 2 is live · Mic 3 muted"
          />
          <div className="btn-row wrap-row">
            <label className="checkbox-inline">
              <input type="checkbox" checked={msgUrgent} onChange={(e) => setMsgUrgent(e.target.checked)} />
              <span>Urgent Red Flash</span>
            </label>
            <button className="button small primary" onClick={sendStageMessage}>Send Alert</button>
            <button
              className="button small quiet"
              onClick={() => {
                setMsgText("");
                onUpdateProject((curr) => ({
                  ...curr,
                  stageMessage: { text: "", urgent: false, active: false, sentAt: Date.now() },
                }));
              }}
            >
              Clear
            </button>
          </div>
        </div>
        <div className="preset-bar">
          {["5 min left", "2 min left", "Wrap up now", "Look at Cam 1", "Stand by"].map((q) => (
            <button
              key={q}
              className="button small quiet"
              onClick={() => {
                setMsgText(q);
                onUpdateProject((curr) => ({
                  ...curr,
                  stageMessage: { text: q, urgent: q === "Wrap up now", active: true, sentAt: Date.now() },
                }));
              }}
            >
              {q}
            </button>
          ))}
        </div>
      </section>

      {/* Overlays Designer */}
      <section className="panel-card overlays-card">
        <div className="panel-title">
          <div>
            <p className="eyebrow">PERSISTENT GRAPHICS &amp; LOWER THIRDS</p>
            <h2>Broadcast Overlays</h2>
          </div>
          <div className="btn-row wrap-row">
            <button className="button small" onClick={() => addOverlay("lower-third")}>＋ Lower Third</button>
            <button className="button small quiet" onClick={() => addOverlay("ticker")}>＋ Ticker</button>
            <button className="button small quiet" onClick={() => addOverlay("badge")}>＋ Badge</button>
            <button className="button small quiet" onClick={() => addOverlay("banner")}>＋ Banner</button>
            <button className="button small quiet" onClick={() => addOverlay("logo")}>＋ Logo</button>
          </div>
        </div>

        <div className="overlays-list">
          {overlays.map((ov) => (
            <div key={ov.id} className={`overlay-card ${ov.active ? "active" : ""}`}>
              <div className="overlay-card-head">
                <div>
                  <span className="kind-tag">{ov.kind}</span>
                  <strong>{ov.name}</strong>
                </div>
                <div className="btn-row">
                  <button
                    className={`button small ${ov.active ? "danger" : "primary"}`}
                    onClick={() => updateOverlay(ov.id, { active: !ov.active })}
                  >
                    {ov.active ? "Hide" : "Show Live"}
                  </button>
                  <button
                    className="button small quiet danger-text"
                    onClick={() => onUpdateProject((curr) => ({ ...curr, overlays: (curr.overlays ?? []).filter((x) => x.id !== ov.id) }))}
                  >
                    ×
                  </button>
                </div>
              </div>
              <div className="overlay-fields">
                <label><span>NAME</span><input value={ov.name} onChange={(e) => updateOverlay(ov.id, { name: e.target.value })} /></label>
                <label><span>TEXT / HEADLINE</span><input value={ov.title} onChange={(e) => updateOverlay(ov.id, { title: e.target.value })} /></label>
                {(ov.kind === "lower-third" || ov.kind === "banner") && (
                  <label><span>SUBTITLE</span><input value={ov.subtitle ?? ""} onChange={(e) => updateOverlay(ov.id, { subtitle: e.target.value })} /></label>
                )}
                <label>
                  <span>POSITION</span>
                  <select value={ov.position} onChange={(e) => updateOverlay(ov.id, { position: e.target.value as OverlayItem["position"] })}>
                    <option value="bottom-left">Bottom Left</option>
                    <option value="bottom-right">Bottom Right</option>
                    <option value="bottom">Full Bottom</option>
                    <option value="top-left">Top Left</option>
                    <option value="top-right">Top Right</option>
                    <option value="top">Full Top</option>
                  </select>
                </label>
                <label className="color-cell"><span>BG</span><input type="color" value={ov.bgColor.slice(0, 7)} onChange={(e) => updateOverlay(ov.id, { bgColor: e.target.value + "e6" })} /></label>
                <label className="color-cell"><span>ACCENT</span><input type="color" value={ov.accentColor.slice(0, 7)} onChange={(e) => updateOverlay(ov.id, { accentColor: e.target.value })} /></label>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

