import type { CSSProperties } from "react";
import type { LiveElements, LiveLayout, OutputClearState, OverlayItem, Slide, TimerItem } from "../types";

export function formatTimerSeconds(sec: number): string {
  const clamped = Math.max(0, Math.round(sec));
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const s = clamped % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function getLiveTimerValue(timer: TimerItem, now = Date.now()): number {
  if (timer.kind === "event-time" && timer.targetTime) {
    const [hh, mm] = timer.targetTime.split(":").map(Number);
    const target = new Date(now);
    target.setHours(hh || 0, mm || 0, 0, 0);
    return Math.max(0, Math.floor((target.getTime() - now) / 1000));
  }
  const elapsed = timer.running && timer.startedAt ? (now - timer.startedAt) / 1000 : 0;
  const totalElapsed = (timer.accumulatedSec ?? 0) + elapsed;
  if (timer.kind === "stopwatch") return totalElapsed;
  if (timer.kind === "countdown") return Math.max(0, timer.durationSec - totalElapsed);
  return 0;
}

export function getSlideBgStyle(
  slide: Slide | null,
  fallback = "#0c1016",
  showBackground = true,
  transparent = false,
): CSSProperties {
  if (transparent) return { background: "transparent" };
  if (!showBackground || !slide) return { backgroundColor: fallback };
  const angle = slide.backgroundAngle ?? 135;
  return {
    backgroundColor: slide.background,
    backgroundImage:
      !slide.mediaUrl && slide.backgroundEnd
        ? `linear-gradient(${angle}deg, ${slide.background}, ${slide.backgroundEnd})`
        : undefined,
  };
}

type SlideRendererProps = {
  projectName?: string;
  slide: Slide | null;
  sceneColor?: string;
  liveLayout?: LiveLayout;
  liveElements?: LiveElements;
  overlays?: OverlayItem[];
  timers?: TimerItem[];
  clearState?: OutputClearState;
  logoText?: string;
  logoMediaUrl?: string;
  transparent?: boolean;
  compact?: boolean;
  showCounter?: string;
  emptyLabel?: string;
  now?: number;
};

export function SlideRenderer({
  projectName = "",
  slide,
  sceneColor = "#0a0e13",
  liveLayout = "center",
  liveElements = { title: true, body: true, background: true, overlays: true, timer: true, logo: false },
  overlays = [],
  timers = [],
  clearState,
  logoText = "STAGEDESK",
  logoMediaUrl,
  transparent = false,
  compact = false,
  showCounter,
  emptyLabel = "BLACK · no slide on air",
  now = Date.now(),
}: SlideRendererProps) {
  const isBlackout = Boolean(clearState?.blackout);
  const isLogo = Boolean(clearState?.showLogo || liveElements.logo);
  const showBg = !transparent && !clearState?.clearBackground && liveElements.background;
  const showText = !clearState?.clearText;
  const showOverlays = !clearState?.clearOverlays && liveElements.overlays !== false;
  const activeOverlays = showOverlays ? overlays.filter((o) => o.active) : [];
  const audienceTimers =
    !compact && liveElements.timer !== false
      ? timers.filter((t) => t.showOnAudience)
      : [];

  if (isBlackout && !transparent) {
    return (
      <div className={`stage-render ${compact ? "is-compact" : ""}`} style={{ background: "#000" }}>
        {showCounter && <div className="stage-counter">{showCounter}</div>}
      </div>
    );
  }

  if (isLogo && !transparent) {
    return (
      <div
        className={`stage-render stage-logo-view ${compact ? "is-compact" : ""}`}
        style={{ background: "radial-gradient(circle at center, #1b2832 0%, #0b0f14 75%)" }}
      >
        {logoMediaUrl ? (
          <img className="stage-logo-img" src={logoMediaUrl} alt={logoText} />
        ) : (
          <div className="stage-logo-text">{logoText || "STAGEDESK"}</div>
        )}
        {showCounter && <div className="stage-counter">{showCounter}</div>}
      </div>
    );
  }

  const transitionClass = slide?.transition ? `tr-${slide.transition}` : "tr-fade";
  const mediaFilter =
    slide?.mediaBlur && slide.mediaBlur > 0 ? `blur(${slide.mediaBlur}px)` : undefined;

  return (
    <div
      className={`stage-render stage-layout-${liveLayout} ${compact ? "is-compact" : ""} ${transparent ? "is-transparent" : ""}`}
      style={getSlideBgStyle(slide, sceneColor, showBg, transparent)}
    >
      {/* Background media */}
      {showBg && slide?.mediaUrl && (
        slide.mediaType === "video" ? (
          <video
            className="stage-bg-media"
            src={slide.mediaUrl}
            autoPlay
            muted
            loop
            playsInline
            style={{ objectFit: slide.mediaFit ?? "cover", filter: mediaFilter }}
          />
        ) : (
          <img
            className="stage-bg-media"
            src={slide.mediaUrl}
            alt=""
            style={{ objectFit: slide.mediaFit ?? "cover", filter: mediaFilter }}
          />
        )
      )}
      {showBg && slide?.mediaUrl && (slide.mediaDim ?? 0) > 0 && (
        <div className="stage-bg-dim" style={{ opacity: slide.mediaDim }} />
      )}

      {/* Slide Content */}
      {slide && showText ? (
        <div
          key={slide.id}
          className={`stage-content ${transitionClass}`}
          style={{
            color: slide.textColor ?? "#ffffff",
            fontFamily: slide.fontFamily,
            textAlign: slide.textAlign ?? "center",
            textShadow: slide.textShadow === false ? "none" : "0 3px 26px rgba(0,0,0,0.7)",
            backgroundColor: slide.textBoxBg || undefined,
            borderRadius: slide.textBoxBg && !compact ? "10px" : undefined,
            padding: slide.textBoxBg ? (compact ? "10px 14px" : "3vh 4vw") : undefined,
          }}
        >
          {liveElements.title && liveLayout !== "lyrics" && liveLayout !== "minimal" && projectName && !compact && (
            <p className="stage-kicker">{slide.section || projectName}</p>
          )}
          {liveElements.title && liveLayout !== "lyrics" && (
            <h1
              className="stage-title"
              style={{
                fontWeight: slide.fontWeight ?? 600,
                fontSize: compact
                  ? slide.fontSize
                    ? `${Math.max(12, Math.round(slide.fontSize * 0.4))}px`
                    : undefined
                  : slide.fontSize
                    ? `clamp(22px, ${slide.fontSize / 12.5}vw, ${slide.fontSize * 1.35}px)`
                    : undefined,
              }}
            >
              {slide.title || " "}
            </h1>
          )}
          {liveElements.body && liveLayout !== "title-only" && (
            <p
              className="stage-body"
              style={{
                fontWeight: liveLayout === "lyrics" ? 700 : 400,
                fontSize: compact
                  ? slide.fontSize
                    ? `${Math.max(9, Math.round(slide.fontSize * (liveLayout === "lyrics" ? 0.34 : 0.24)))}px`
                    : undefined
                  : slide.fontSize
                    ? `clamp(15px, ${slide.fontSize / (liveLayout === "lyrics" ? 9.5 : 17)}vw, ${slide.fontSize * (liveLayout === "lyrics" ? 1.1 : 0.72)}px)`
                    : undefined,
              }}
            >
              {slide.body || " "}
            </p>
          )}
          {slide.translation && slide.kind === "scripture" && liveElements.body && (
            <div className="stage-translation">{slide.translation}</div>
          )}
        </div>
      ) : !transparent && !slide ? (
        <div className="stage-empty">{emptyLabel}</div>
      ) : null}

      {/* Audience Timers */}
      {audienceTimers.length > 0 && (
        <div className="stage-timers">
          {audienceTimers.map((t) => {
            const val = t.kind === "clock" ? null : getLiveTimerValue(t, now);
            const urgent = t.kind === "countdown" && t.alertThresholdSec != null && val != null && val <= t.alertThresholdSec;
            return (
              <div className={`stage-timer-pill ${urgent ? "urgent" : ""}`} key={t.id}>
                <span>{t.name}</span>
                <strong>
                  {t.kind === "clock"
                    ? new Date(now).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
                    : formatTimerSeconds(val ?? 0)}
                </strong>
              </div>
            );
          })}
        </div>
      )}

      {/* Broadcast Overlays */}
      {activeOverlays.map((ov) => (
        <div
          key={ov.id}
          className={`ov-layer ov-${ov.kind} ov-pos-${ov.position}`}
          style={{
            backgroundColor: ov.bgColor,
            color: ov.textColor,
            borderColor: ov.accentColor,
          }}
        >
          {ov.kind === "lower-third" && (
            <div className="ov-lt-inner">
              <div className="ov-lt-bar" style={{ backgroundColor: ov.accentColor }} />
              <div>
                <strong>{ov.title}</strong>
                {ov.subtitle && <small style={{ color: ov.accentColor }}>{ov.subtitle}</small>}
              </div>
            </div>
          )}
          {ov.kind === "badge" && (
            <span className="ov-badge-inner">
              <i style={{ backgroundColor: ov.accentColor }} />
              {ov.title}
            </span>
          )}
          {ov.kind === "logo" && (
            ov.mediaUrl ? (
              <img src={ov.mediaUrl} alt={ov.title} className="ov-logo-img" />
            ) : (
              <span className="ov-logo-text">{ov.title}</span>
            )
          )}
          {ov.kind === "banner" && (
            <div className="ov-banner-inner">
              <strong>{ov.title}</strong>
              {ov.subtitle && <span>{ov.subtitle}</span>}
            </div>
          )}
          {ov.kind === "ticker" && (
            <div className="ov-ticker-track">
              <span style={{ animationDuration: `${ov.speedSec ?? 24}s` }}>
                {ov.title} &nbsp;&nbsp;•&nbsp;&nbsp; {ov.title} &nbsp;&nbsp;•&nbsp;&nbsp; {ov.title}
              </span>
            </div>
          )}
        </div>
      ))}

      {showCounter && <div className="stage-counter">{showCounter}</div>}
    </div>
  );
}

