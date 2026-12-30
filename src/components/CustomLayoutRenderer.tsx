import { useEffect, useRef, useState } from "react";
import { cameraHub, type CameraHub } from "../media/cameraHub";
import type {
  CameraSlot,
  CustomScreenLayout,
  LayoutRegion,
  StageState,
} from "../types";
import { formatTimerSeconds, getLiveTimerValue } from "./SlideRenderer";

declare global {
  interface Window {
    __stageDeskCameraHub?: CameraHub;
  }
}

function getActiveCameraHub(): CameraHub {
  try {
    if (window.opener && (window.opener as Window).__stageDeskCameraHub) {
      return (window.opener as Window).__stageDeskCameraHub!;
    }
  } catch {
    // Cross-origin opener ignored
  }
  return cameraHub;
}

function RegionCameraView({
  slot,
  hub,
  fit = "cover",
  slotLabel,
}: {
  slot: CameraSlot | undefined;
  hub: CameraHub;
  fit: "cover" | "contain" | "fill";
  slotLabel: string;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [, setTick] = useState(0);

  useEffect(() => hub.subscribe(() => setTick((t) => t + 1)), [hub]);

  const entry = slot ? hub.getEntry(slot.id) : undefined;
  const isLive = entry?.status === "live";
  const usesMjpeg = isLive && Boolean(entry?.mjpegUrl);
  const usesCanvas = isLive && !usesMjpeg && Boolean(entry?.canvas);
  const usesStream = isLive && !usesMjpeg && !entry?.canvas && Boolean(entry?.stream);
  const usesUrl = isLive && !usesMjpeg && !entry?.canvas && !entry?.stream && Boolean(slot?.mediaUrl);

  useEffect(() => {
    if (!usesStream || !videoRef.current || !entry?.stream) return;
    if (videoRef.current.srcObject !== entry.stream) {
      videoRef.current.srcObject = entry.stream;
      void videoRef.current.play().catch(() => undefined);
    }
  }, [usesStream, entry?.stream]);

  useEffect(() => {
    if (!usesCanvas || !canvasRef.current || !entry?.canvas) return;
    const dst = canvasRef.current;
    const src = entry.canvas;
    dst.width = 640;
    dst.height = 360;
    const ctx = dst.getContext("2d");
    const draw = () => {
      if (ctx) ctx.drawImage(src, 0, 0, dst.width, dst.height);
    };
    draw();
    const id = window.setInterval(draw, 125);
    return () => window.clearInterval(id);
  }, [usesCanvas, entry?.canvas]);

  const transform =
    slot && (slot.flipX || slot.flipY)
      ? `scale(${slot.flipX ? -1 : 1}, ${slot.flipY ? -1 : 1})`
      : undefined;

  if (usesMjpeg && entry?.mjpegUrl) {
    return (
      <img
        src={entry.mjpegUrl}
        alt={slot?.name || slotLabel}
        className="cl-media"
        style={{ objectFit: fit, transform }}
      />
    );
  }
  if (usesCanvas) {
    return (
      <canvas
        ref={canvasRef}
        className="cl-media"
        style={{ objectFit: fit, transform }}
      />
    );
  }
  if (usesStream) {
    return (
      <video
        ref={videoRef}
        className="cl-media"
        autoPlay
        muted
        playsInline
        style={{ objectFit: fit, transform }}
      />
    );
  }
  if (usesUrl && slot?.mediaUrl) {
    return (
      <video
        className="cl-media"
        src={slot.mediaUrl}
        autoPlay
        muted
        loop
        playsInline
        style={{ objectFit: fit, transform }}
      />
    );
  }
  return (
    <div className="cl-empty-cam">
      <strong>{slotLabel}</strong>
      <span>
        {slot
          ? entry?.status === "error"
            ? entry.error || "Camera error"
            : `${slot.name} (Off — start in Cameras)`
          : "Unassigned — pick a camera"}
      </span>
    </div>
  );
}

type CustomLayoutRendererProps = {
  layout: CustomScreenLayout;
  stage: StageState;
  cameraSlots?: CameraSlot[];
  cameraBindings?: Record<string, string>;
  transparentOverride?: boolean;
  compact?: boolean;
  now?: number;
};

export function CustomLayoutRenderer({
  layout,
  stage,
  cameraSlots,
  cameraBindings,
  transparentOverride,
  compact = false,
  now = Date.now(),
}: CustomLayoutRendererProps) {
  const hub = getActiveCameraHub();
  const clear = stage.clearState;
  const slots = cameraSlots ?? stage.cameraSlots ?? [];
  const bindings = cameraBindings ?? stage.cameraBindings ?? {};
  const isTransparent = transparentOverride || layout.background === "transparent";

  if (clear?.blackout && !isTransparent) {
    return <div className="cl-canvas" style={{ background: "#000000" }} />;
  }

  if (clear?.showLogo && !isTransparent) {
    return (
      <div
        className="cl-canvas cl-logo-screen"
        style={{ background: "radial-gradient(circle at center, #18232d 0%, #080b10 78%)" }}
      >
        {stage.logoMediaUrl ? (
          <img src={stage.logoMediaUrl} alt={stage.logoText || "Logo"} className="stage-logo-img" />
        ) : (
          <div className="stage-logo-text">{stage.logoText || stage.projectName || "STAGEDESK"}</div>
        )}
      </div>
    );
  }

  const ordered = [...layout.regions]
    .filter((r) => r.visible)
    .sort((a, b) => a.zIndex - b.zIndex);

  const renderRegionContent = (r: LayoutRegion) => {
    const slide = stage.slide;
    const hideText = Boolean(clear?.clearText);
    const hideBg = isTransparent || Boolean(clear?.clearBackground);
    const alignItems =
      r.verticalAlign === "start" ? "flex-start" : r.verticalAlign === "end" ? "flex-end" : "center";
    const textAlign = r.textAlign ?? "center";
    // cqw scales automatically to the container width — no compact downscaling multiplier needed
    const fontScale = r.fontSize ?? 3;
    const pad = `${r.padding ?? 2}%`;

    switch (r.kind) {
      case "color":
        return null;

      case "camera":
      case "screen-share": {
        const slotKey = r.slotName || r.label || "Camera A";
        // Direct camera assignment overrides generic slot unless overridden in bindings
        const boundId = bindings[slotKey] || r.cameraId;
        const slot = slots.find((s) => s.id === boundId);
        return (
          <RegionCameraView
            slot={slot}
            hub={hub}
            fit={r.fit ?? "cover"}
            slotLabel={slot ? `${slotKey} · ${slot.name}` : slotKey}
          />
        );
      }

      case "logo": {
        const src = r.removeBg && r.processedMediaUrl ? r.processedMediaUrl : r.mediaUrl;
        if (!src) {
          return (
            <div className="cl-empty-cam">
              <strong>LOGO</strong>
              <span>Import PNG / JPG / WebP / SVG</span>
            </div>
          );
        }
        return (
          <div className="cl-logo-box" style={{ padding: pad }}>
            <img
              src={src}
              alt={r.label}
              className="cl-media"
              style={{ objectFit: r.fit ?? "contain" }}
            />
          </div>
        );
      }

      case "media": {
        if (!r.mediaUrl) {
          return <div className="cl-empty-cam"><span>No media assigned</span></div>;
        }
        return r.mediaType === "video" ? (
          <video
            className="cl-media"
            src={r.mediaUrl}
            autoPlay
            muted
            loop
            playsInline
            style={{ objectFit: r.fit ?? "cover" }}
          />
        ) : (
          <img
            className="cl-media"
            src={r.mediaUrl}
            alt={r.label}
            style={{ objectFit: r.fit ?? "cover" }}
          />
        );
      }

      // "text" now always displays live Presentation content from Presentations section!
      case "text":
      case "presentation":
      case "presentation-title":
      case "presentation-body": {
        const showBg = !hideBg && r.showBackground !== false && r.kind === "presentation";
        const showTitle =
          !hideText &&
          (r.kind === "presentation-title" ||
            ((r.kind === "presentation" || r.kind === "text") && r.showTitle !== false));
        const showBody =
          !hideText &&
          (r.kind === "presentation-body" ||
            ((r.kind === "presentation" || r.kind === "text") && r.showBody !== false));
        const showSection =
          !hideText && Boolean(r.showSection) && (r.kind === "presentation" || r.kind === "text");
        return (
          <div
            className="cl-slide-box"
            style={{
              justifyContent: alignItems,
              textAlign,
              padding: pad,
              backgroundColor: showBg && slide ? slide.background : undefined,
              backgroundImage:
                showBg && slide && !slide.mediaUrl && slide.backgroundEnd
                  ? `linear-gradient(${slide.backgroundAngle ?? 135}deg, ${slide.background}, ${slide.backgroundEnd})`
                  : undefined,
              color: r.textColor || slide?.textColor || "#ffffff",
              fontFamily: r.fontFamily || slide?.fontFamily,
            }}
          >
            {showBg && slide?.mediaUrl && (
              slide.mediaType === "video" ? (
                <video
                  className="cl-bg-media"
                  src={slide.mediaUrl}
                  autoPlay
                  muted
                  loop
                  playsInline
                  style={{
                    objectFit: slide.mediaFit ?? "cover",
                    filter: slide.mediaBlur ? `blur(${slide.mediaBlur}px)` : undefined,
                  }}
                />
              ) : (
                <img
                  className="cl-bg-media"
                  src={slide.mediaUrl}
                  alt=""
                  style={{
                    objectFit: slide.mediaFit ?? "cover",
                    filter: slide.mediaBlur ? `blur(${slide.mediaBlur}px)` : undefined,
                  }}
                />
              )
            )}
            {showBg && slide?.mediaUrl && (slide.mediaDim ?? 0) > 0 && (
              <div className="cl-bg-dim" style={{ opacity: slide.mediaDim }} />
            )}
            {slide ? (
              <div className="cl-slide-text" style={{ textShadow: slide.textShadow === false ? "none" : "0 2px 20px #0009" }}>
                {showSection && slide.section && (
                  <div className="cl-kicker" style={{ fontSize: `${Math.max(0.55, fontScale * 0.36)}cqw` }}>
                    {slide.section}
                  </div>
                )}
                {showTitle && slide.title && (
                  <div
                    className="cl-title"
                    style={{
                      fontWeight: r.fontWeight ?? slide.fontWeight ?? 700,
                      fontSize: `${fontScale * 1.15}cqw`,
                    }}
                  >
                    {slide.title}
                  </div>
                )}
                {showBody && slide.body && (
                  <div
                    className="cl-body"
                    style={{
                      fontWeight: r.kind === "presentation-body" ? (r.fontWeight ?? 600) : 400,
                      fontSize: `${fontScale * (r.kind === "presentation-body" ? 1 : 0.72)}cqw`,
                    }}
                  >
                    {slide.body}
                  </div>
                )}
              </div>
            ) : !isTransparent ? (
              <span className="cl-muted-empty">{compact ? "Waiting for Presentation cue" : ""}</span>
            ) : null}
          </div>
        );
      }

      case "next-slide": {
        const next = stage.nextSlide;
        return (
          <div className="cl-info-box" style={{ justifyContent: alignItems, textAlign, padding: pad, color: r.textColor || "#dce4ee" }}>
            <span className="cl-tag">NEXT</span>
            <strong style={{ fontSize: `${fontScale * 0.9}cqw` }}>{next?.title || "End of rundown"}</strong>
            {next?.body && <p style={{ fontSize: `${fontScale * 0.62}cqw` }}>{next.body}</p>}
          </div>
        );
      }

      case "notes":
        return (
          <div className="cl-info-box" style={{ justifyContent: alignItems, textAlign, padding: pad, color: r.textColor || "#f6d591" }}>
            <span className="cl-tag">NOTES</span>
            <p style={{ fontSize: `${fontScale * 0.85}cqw` }}>
              {stage.slide?.notes || "No notes for this cue."}
            </p>
          </div>
        );

      case "stage-message": {
        if (!stage.stageMessage?.active || !stage.stageMessage.text) return null;
        return (
          <div
            className={`cl-msg-box ${stage.stageMessage.urgent ? "urgent" : ""}`}
            style={{ fontSize: `${fontScale * 0.95}cqw`, padding: pad }}
          >
            {stage.stageMessage.text}
          </div>
        );
      }

      case "clock": {
        const str = new Date(now).toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: r.clock24h === false,
        });
        return (
          <div
            className="cl-slide-box cl-mono"
            style={{
              justifyContent: alignItems,
              textAlign,
              padding: pad,
              color: r.textColor || "#e6f5ee",
              fontSize: `${fontScale}cqw`,
              fontWeight: r.fontWeight ?? 700,
            }}
          >
            {str}
          </div>
        );
      }

      case "timer": {
        const timers = stage.timers ?? [];
        const picked =
          (r.timerId ? timers.find((t) => t.id === r.timerId) : undefined) ??
          timers.find((t) => t.running) ??
          timers[0];
        if (!picked) {
          return <div className="cl-empty-cam"><span>Create a timer in Inspector</span></div>;
        }
        const val = getLiveTimerValue(picked, now);
        const done = picked.kind === "countdown" && val <= 0;
        const urgent =
          picked.kind === "countdown" &&
          picked.alertThresholdSec != null &&
          val <= picked.alertThresholdSec;
        return (
          <div
            className={`cl-slide-box cl-mono ${urgent ? "cl-urgent" : ""}`}
            style={{
              justifyContent: alignItems,
              textAlign,
              padding: pad,
              color: urgent ? "#ff9c97" : r.textColor || "#e6f5ee",
            }}
          >
            <div style={{ fontSize: `${Math.max(0.55, fontScale * 0.35)}cqw`, opacity: 0.72 }}>
              {picked.name}
            </div>
            <div style={{ fontSize: `${fontScale}cqw`, fontWeight: 700 }}>
              {done ? "DONE 00:00" : formatTimerSeconds(val)}
            </div>
          </div>
        );
      }

      case "overlays": {
        if (clear?.clearOverlays || stage.liveElements?.overlays === false) return null;
        const active = (stage.overlays ?? []).filter((o) => o.active);
        return (
          <div className="cl-overlays-wrap">
            {active.map((ov) => (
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
          </div>
        );
      }

      default:
        return null;
    }
  };

  return (
    <div
      className={`cl-canvas ${isTransparent ? "is-transparent" : ""}`}
      style={{ background: isTransparent ? "transparent" : layout.background || "#06090e" }}
    >
      {ordered.map((r) => {
        const isGrad = Boolean(r.backgroundEnd && r.background && r.background !== "transparent");
        return (
          <div
            key={r.id}
            className="cl-region"
            style={{
              left: `${r.x}%`,
              top: `${r.y}%`,
              width: `${r.width}%`,
              height: `${r.height}%`,
              zIndex: r.zIndex,
              opacity: r.opacity,
              transform: r.rotation ? `rotate(${r.rotation}deg)` : undefined,
              borderRadius: r.borderRadius ? `${r.borderRadius}px` : undefined,
              border: r.borderWidth ? `${r.borderWidth}px solid ${r.borderColor || "#334155"}` : undefined,
              backgroundColor: !isGrad && r.kind !== "presentation" && r.background ? r.background : undefined,
              backgroundImage: isGrad && r.kind !== "presentation"
                ? `linear-gradient(135deg, ${r.background}, ${r.backgroundEnd})`
                : undefined,
            }}
          >
            {renderRegionContent(r)}
          </div>
        );
      })}
    </div>
  );
}
