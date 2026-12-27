import { useEffect, useState } from "react";
import type { StageState } from "../types";
import { sendRemoteCommand, subscribeStageState } from "../state/stageSync";
import { getMediaObjectUrl } from "../state/storage";
import { formatTimerSeconds, getLiveTimerValue, SlideRenderer } from "./SlideRenderer";

export type StageMode = "audience" | "monitor" | "obs" | "program" | "remote";

function useNowTick(ms = 250): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(id);
  }, [ms]);
  return now;
}

export function StageWindow({ mode }: { mode: StageMode }) {
  const [stage, setStage] = useState<StageState | null>(null);
  const [resolvedSlideUrl, setResolvedSlideUrl] = useState<string | null>(null);
  const now = useNowTick(250);

  useEffect(() => {
    const unsub = subscribeStageState(setStage);
    sendRemoteCommand({ type: "request-sync" });
    return unsub;
  }, []);

  // Re-resolve IndexedDB mediaAssetId in this window so Media Bin backgrounds work after reload
  useEffect(() => {
    let cancelled = false;
    const assetId = stage?.slide?.mediaAssetId;
    if (!assetId) {
      setResolvedSlideUrl(null);
      return;
    }
    void getMediaObjectUrl(assetId).then((url) => {
      if (!cancelled) setResolvedSlideUrl(url);
    });
    return () => { cancelled = true; };
  }, [stage?.slide?.mediaAssetId]);

  const effectiveSlide = stage?.slide
    ? resolvedSlideUrl
      ? { ...stage.slide, mediaUrl: resolvedSlideUrl }
      : stage.slide
    : null;

  if (mode === "obs") {
    return (
      <main className="stage-window stage-obs-transparent">
        <SlideRenderer
          projectName={stage?.projectName}
          slide={effectiveSlide}
          liveLayout={stage?.liveLayout ?? "center"}
          liveElements={{
            title: stage?.liveElements?.title ?? true,
            body: stage?.liveElements?.body ?? true,
            background: false,
            overlays: stage?.liveElements?.overlays ?? true,
            timer: stage?.liveElements?.timer ?? true,
          }}
          overlays={stage?.overlays ?? []}
          timers={stage?.timers ?? []}
          clearState={stage?.clearState}
          transparent
          now={now}
        />
      </main>
    );
  }

  if (mode === "audience" || mode === "program") {
    return (
      <main className="stage-window">
        <SlideRenderer
          projectName={stage?.projectName}
          slide={effectiveSlide}
          sceneColor={stage?.sceneColor ?? "#06090e"}
          liveLayout={stage?.liveLayout ?? "center"}
          liveElements={stage?.liveElements}
          overlays={stage?.overlays ?? []}
          timers={stage?.timers ?? []}
          clearState={stage?.clearState}
          logoText={stage?.logoText}
          logoMediaUrl={stage?.logoMediaUrl}
          emptyLabel="StageDesk Audience Display · Put a slide live to begin"
          now={now}
        />
      </main>
    );
  }

  if (mode === "monitor") {
    const cfg = stage?.stageMonitor ?? {
      theme: "dark",
      fontScale: 1,
      showClock24h: true,
      widgets: ["current", "next", "notes", "clock", "timers", "message", "status"],
      customLabel: "STAGE MONITOR",
    };
    const show = (w: typeof cfg.widgets[number]) => cfg.widgets.includes(w);
    const stageTimers = (stage?.timers ?? []).filter((t) => t.showOnStage);
    const clockStr = new Date(now).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: !cfg.showClock24h,
    });

    return (
      <main className={`confidence-monitor theme-${cfg.theme}`}>
        <header className="cm-topbar">
          <div className="cm-title">
            <strong>{cfg.customLabel || "STAGE MONITOR"}</strong>
            <span>{stage?.projectName || "StageDesk"} · {stage?.slideNumber ?? 0} / {stage?.slideCount ?? 0}</span>
          </div>
          {show("status") && (
            <div className="cm-pills">
              {stage?.clearState?.blackout && <span className="cm-pill alert">BLACKOUT</span>}
              {stage?.isRecording && <span className="cm-pill alert">● REC</span>}
              {stage?.isStreaming && <span className="cm-pill live">● ON AIR</span>}
            </div>
          )}
          {show("clock") && <div className="cm-clock">{clockStr}</div>}
        </header>

        {show("message") && stage?.stageMessage?.active && stage.stageMessage.text && (
          <div className={`cm-message ${stage.stageMessage.urgent ? "urgent" : ""}`}>
            {stage.stageMessage.text}
          </div>
        )}

        <div className="cm-grid">
          {show("current") && (
            <section className="cm-card cm-current">
              <span className="cm-label">CURRENT SLIDE</span>
              <h1 style={{ fontSize: `${3.6 * cfg.fontScale}vw` }}>
                {stage?.slide?.title || "—"}
              </h1>
              <p style={{ fontSize: `${2.2 * cfg.fontScale}vw` }}>
                {stage?.slide?.body || ""}
              </p>
            </section>
          )}

          <div className="cm-side">
            {show("next") && (
              <section className="cm-card cm-next">
                <span className="cm-label">NEXT SLIDE</span>
                <h2>{stage?.nextSlide?.title || "End of rundown"}</h2>
                <p>{stage?.nextSlide?.body || ""}</p>
              </section>
            )}

            {show("notes") && (
              <section className="cm-card cm-notes">
                <span className="cm-label">SPEAKER / STAGE NOTES</span>
                <p>{stage?.slide?.notes || "No notes for this cue."}</p>
              </section>
            )}

            {show("timers") && stageTimers.length > 0 && (
              <section className="cm-card cm-timers">
                <span className="cm-label">TIMERS</span>
                <div className="cm-timer-grid">
                  {stageTimers.map((t) => {
                    const val = getLiveTimerValue(t, now);
                    const urgent = t.kind === "countdown" && t.alertThresholdSec != null && val <= t.alertThresholdSec;
                    return (
                      <div key={t.id} className={`cm-timer-box ${urgent ? "urgent" : ""}`}>
                        <small>{t.name}</small>
                        <strong>{t.kind === "countdown" && val <= 0 ? "DONE 00:00" : formatTimerSeconds(val)}</strong>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </div>
        </div>
      </main>
    );
  }

  // Mobile / Tablet Remote Control view
  return (
    <main className="remote-control">
      <header className="remote-header">
        <div>
          <p className="eyebrow">STAGEDESK REMOTE</p>
          <h1>{stage?.projectName || "Waiting for host…"}</h1>
        </div>
        <span className="remote-counter">{stage ? `${stage.slideNumber} / ${stage.slideCount}` : "—"}</span>
      </header>

      <div className="remote-preview">
        <SlideRenderer
          slide={stage?.slide ?? null}
          liveLayout={stage?.liveLayout}
          clearState={stage?.clearState}
          logoText={stage?.logoText}
          compact
          emptyLabel="No live cue"
        />
      </div>

      <div className="remote-cue-info">
        <strong>{stage?.slide?.title || "Blackout / Idle"}</strong>
        <small>Next: {stage?.nextSlide?.title || "End"}</small>
      </div>

      <div className="remote-nav-buttons">
        <button className="button remote-big" onClick={() => sendRemoteCommand({ type: "prev" })}>
          ← Previous
        </button>
        <button className="button primary remote-big" onClick={() => sendRemoteCommand({ type: "next" })}>
          Next →
        </button>
      </div>

      <div className="remote-quick-grid">
        <button
          className={`button ${stage?.clearState?.blackout ? "danger" : "quiet"}`}
          onClick={() => sendRemoteCommand({ type: "toggle-blackout" })}
        >
          Blackout
        </button>
        <button
          className={`button ${stage?.clearState?.clearText ? "danger" : "quiet"}`}
          onClick={() => sendRemoteCommand({ type: "toggle-clear-text" })}
        >
          Clear Text
        </button>
        <button
          className={`button ${stage?.clearState?.showLogo ? "primary" : "quiet"}`}
          onClick={() => sendRemoteCommand({ type: "toggle-logo" })}
        >
          Logo
        </button>
      </div>

      {stage?.overlays && stage.overlays.length > 0 && (
        <section className="remote-section">
          <span className="eyebrow">OVERLAYS</span>
          <div className="remote-chip-list">
            {stage.overlays.map((ov) => (
              <button
                key={ov.id}
                className={`button small ${ov.active ? "primary" : "quiet"}`}
                onClick={() => sendRemoteCommand({ type: "toggle-overlay", overlayId: ov.id })}
              >
                {ov.name}
              </button>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}

