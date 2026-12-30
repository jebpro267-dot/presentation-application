import { useEffect, useState } from "react";
import { cameraHub, type CameraHub } from "../media/cameraHub";
import { sendRemoteCommand, subscribeStageState } from "../state/stageSync";
import { getMediaObjectUrl } from "../state/storage";
import type { CameraSlot, CustomScreenLayout, Slide, StageState } from "../types";
import { CustomLayoutRenderer } from "./CustomLayoutRenderer";
import { formatTimerSeconds, getLiveTimerValue, SlideRenderer } from "./SlideRenderer";

export type StageMode = "audience" | "monitor" | "obs" | "program" | "remote" | "output";

function useNowTick(ms = 250): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(id);
  }, [ms]);
  return now;
}

function getSharedCameraHub(): CameraHub {
  try {
    if (window.opener && (window.opener as Window).__stageDeskCameraHub) {
      return (window.opener as Window).__stageDeskCameraHub!;
    }
  } catch {
    // Ignore cross-origin opener
  }
  return cameraHub;
}

function DirectCameraOutput({ slot }: { slot: CameraSlot | undefined }) {
  const hub = getSharedCameraHub();
  const [, setTick] = useState(0);
  useEffect(() => hub.subscribe(() => setTick((t) => t + 1)), [hub]);

  if (!slot) {
    return (
      <div className="cl-empty-cam">
        <strong>No camera assigned</strong>
        <span>Pick a camera for this output in the Outputs page.</span>
      </div>
    );
  }
  const entry = hub.getEntry(slot.id);
  const isLive = entry?.status === "live";
  const transform =
    slot.flipX || slot.flipY
      ? `scale(${slot.flipX ? -1 : 1}, ${slot.flipY ? -1 : 1})`
      : undefined;

  if (isLive && entry?.mjpegUrl) {
    return <img src={entry.mjpegUrl} alt={slot.name} className="cl-media" style={{ objectFit: "cover", transform }} />;
  }
  if (isLive && entry?.canvas) {
    return <DirectCanvasMirror source={entry.canvas} transform={transform} />;
  }
  if (isLive && entry?.stream) {
    return <DirectStreamMirror stream={entry.stream} transform={transform} />;
  }
  return (
    <div className="cl-empty-cam">
      <strong>{slot.name}</strong>
      <span>{entry?.status === "error" ? entry.error : "Camera is off — start it on the Cameras page."}</span>
    </div>
  );
}

function DirectStreamMirror({ stream, transform }: { stream: MediaStream; transform?: string }) {
  const [el, setEl] = useState<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (el && el.srcObject !== stream) {
      el.srcObject = stream;
      void el.play().catch(() => undefined);
    }
  }, [el, stream]);
  return <video ref={setEl} className="cl-media" autoPlay muted playsInline style={{ objectFit: "cover", transform }} />;
}

function DirectCanvasMirror({ source, transform }: { source: HTMLCanvasElement; transform?: string }) {
  const [el, setEl] = useState<HTMLCanvasElement | null>(null);
  useEffect(() => {
    if (!el) return;
    el.width = source.width || 1280;
    el.height = source.height || 720;
    const ctx = el.getContext("2d");
    const draw = () => ctx?.drawImage(source, 0, 0, el.width, el.height);
    draw();
    const id = window.setInterval(draw, 125);
    return () => window.clearInterval(id);
  }, [el, source]);
  return <canvas ref={setEl} className="cl-media" style={{ objectFit: "cover", transform }} />;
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

  const screenId = new URLSearchParams(window.location.search).get("screen");
  const outputScreen = screenId
    ? stage?.outputScreens?.find((s) => s.id === screenId)
    : null;

  // Compute independent per-output slide (live / offset / locked)
  let rawSlide: Slide | null = stage?.slide ?? null;
  let slideIdx = (stage?.slideNumber ?? 0) - 1;
  const allSlides = stage?.slides ?? [];
  if (outputScreen && allSlides.length > 0) {
    if (outputScreen.slideMode === "locked" && outputScreen.lockedSlideId) {
      rawSlide = allSlides.find((s) => s.id === outputScreen.lockedSlideId) ?? null;
      slideIdx = rawSlide ? allSlides.findIndex((s) => s.id === rawSlide!.id) : -1;
    } else if (outputScreen.slideMode === "offset") {
      const targetIdx = slideIdx + (outputScreen.slideOffset ?? 0);
      rawSlide = targetIdx >= 0 && targetIdx < allSlides.length ? allSlides[targetIdx] : null;
      slideIdx = targetIdx;
    }
  }
  const nextSlideForScreen: Slide | null =
    allSlides.length > 0 && slideIdx >= 0 && slideIdx < allSlides.length - 1
      ? allSlides[slideIdx + 1]
      : (stage?.nextSlide ?? null);

  useEffect(() => {
    let cancelled = false;
    const assetId = rawSlide?.mediaAssetId;
    if (!assetId) {
      setResolvedSlideUrl(null);
      return;
    }
    void getMediaObjectUrl(assetId).then((url) => {
      if (!cancelled) setResolvedSlideUrl(url);
    });
    return () => { cancelled = true; };
  }, [rawSlide?.mediaAssetId]);

  const effectiveSlide = rawSlide
    ? resolvedSlideUrl
      ? { ...rawSlide, mediaUrl: resolvedSlideUrl }
      : rawSlide
    : null;

  if (mode === "output" || mode === "audience" || mode === "program" || mode === "obs") {
    const isTransparent = mode === "obs" || Boolean(outputScreen?.transparent);
    const sourceType = outputScreen?.sourceType ?? (outputScreen?.layoutId ? "layout" : "program");
    const mergedBindings = {
      ...(stage?.cameraBindings ?? {}),
      ...(outputScreen?.cameraBindings ?? {}),
    };
    const effectiveStage: StageState | null = stage
      ? { ...stage, slide: effectiveSlide, nextSlide: nextSlideForScreen }
      : null;

    // 1. Direct Camera output
    if (sourceType === "camera" && outputScreen) {
      const camSlot = stage?.cameraSlots?.find((c) => c.id === outputScreen.cameraId);
      return (
        <main className="stage-window">
          <DirectCameraOutput slot={camSlot} />
        </main>
      );
    }

    // 2. Resolve layout from Scene / Layout / Program
    let chosenLayout: CustomScreenLayout | null = null;
    if (sourceType === "layout" && outputScreen?.layoutId) {
      chosenLayout = stage?.customLayouts?.find((l) => l.id === outputScreen.layoutId) ?? null;
    } else if (sourceType === "scene" && outputScreen?.sceneId) {
      const sc = stage?.studioScenes?.find((s) => s.id === outputScreen.sceneId);
      const layoutSrc = sc?.sources.find((s) => s.kind === "layout" && s.layoutId);
      if (layoutSrc?.layoutId) {
        chosenLayout = stage?.customLayouts?.find((l) => l.id === layoutSrc.layoutId) ?? null;
      } else if (sc) {
        // Non-layout Studio scene: convert camera/slide/clock/overlay sources into renderable layout regions
        const firstCam = sc.sources.find((s) => s.kind === "camera" || s.kind === "screen");
        if (firstCam && !sc.sources.some((s) => s.kind === "slide")) {
          const camSlot = stage?.cameraSlots?.find((c) => c.id === firstCam.cameraId);
          return (
            <main className="stage-window">
              <DirectCameraOutput slot={camSlot} />
            </main>
          );
        }
      }
    } else {
      chosenLayout = stage?.activeLayout ?? null;
    }

    if (chosenLayout && effectiveStage) {
      return (
        <main className={`stage-window ${isTransparent ? "stage-obs-transparent" : ""}`}>
          <CustomLayoutRenderer
            layout={chosenLayout}
            stage={effectiveStage}
            cameraSlots={stage?.cameraSlots}
            cameraBindings={mergedBindings}
            transparentOverride={isTransparent}
            now={now}
          />
        </main>
      );
    }

    if (mode === "obs" || isTransparent) {
      return (
        <main className="stage-window stage-obs-transparent">
          <SlideRenderer
            projectName={stage?.projectName}
            slide={effectiveSlide}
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

    return (
      <main className="stage-window">
        <SlideRenderer
          projectName={stage?.projectName}
          slide={effectiveSlide}
          sceneColor={stage?.sceneColor ?? "#06090e"}
          liveElements={stage?.liveElements}
          overlays={stage?.overlays ?? []}
          timers={stage?.timers ?? []}
          clearState={stage?.clearState}
          logoText={stage?.logoText}
          logoMediaUrl={stage?.logoMediaUrl}
          emptyLabel={
            outputScreen
              ? `${outputScreen.name} · Choose a source on the Outputs page`
              : "StageDesk Output · Create a layout or put a slide live"
          }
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
                {effectiveSlide?.title || "—"}
              </h1>
              <p style={{ fontSize: `${2.2 * cfg.fontScale}vw` }}>
                {effectiveSlide?.body || ""}
              </p>
            </section>
          )}

          <div className="cm-side">
            {show("next") && (
              <section className="cm-card cm-next">
                <span className="cm-label">NEXT SLIDE</span>
                <h2>{nextSlideForScreen?.title || "End of rundown"}</h2>
                <p>{nextSlideForScreen?.body || ""}</p>
              </section>
            )}

            {show("notes") && (
              <section className="cm-card cm-notes">
                <span className="cm-label">SPEAKER / STAGE NOTES</span>
                <p>{effectiveSlide?.notes || "No notes for this cue."}</p>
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
          slide={effectiveSlide}
          clearState={stage?.clearState}
          logoText={stage?.logoText}
          compact
          emptyLabel="No live cue"
        />
      </div>

      <div className="remote-cue-info">
        <strong>{effectiveSlide?.title || "Blackout / Idle"}</strong>
        <small>Next: {nextSlideForScreen?.title || "End"}</small>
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
