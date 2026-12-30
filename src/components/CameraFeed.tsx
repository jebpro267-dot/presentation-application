import { useEffect, useRef, useState } from "react";
import { cameraHub } from "../media/cameraHub";
import type { CameraSlot } from "../types";

type CameraFeedProps = {
  slot: CameraSlot;
  fallbackLabel?: string;
};

/** Renders a live preview bound to a shared CameraHub slot without opening duplicate streams. */
export function CameraFeed({ slot, fallbackLabel }: CameraFeedProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [, setTick] = useState(0);

  useEffect(() => cameraHub.subscribe(() => setTick((t) => t + 1)), []);

  const entry = cameraHub.getEntry(slot.id);
  const isLive = entry?.status === "live";
  const usesMjpeg = isLive && Boolean(entry?.mjpegUrl);
  const usesCanvas = isLive && !usesMjpeg && Boolean(entry?.canvas);
  const usesStream = isLive && !usesMjpeg && !entry?.canvas && Boolean(entry?.stream);
  const usesDirectVideo = isLive && !usesMjpeg && !entry?.canvas && !entry?.stream && Boolean(slot.mediaUrl);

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
    slot.flipX || slot.flipY
      ? `scale(${slot.flipX ? -1 : 1}, ${slot.flipY ? -1 : 1})`
      : undefined;

  if (usesMjpeg && entry?.mjpegUrl) {
    return (
      <img
        src={entry.mjpegUrl}
        alt={slot.name}
        className="cam-feed-media"
        style={{ transform }}
      />
    );
  }
  if (usesCanvas) {
    return <canvas ref={canvasRef} className="cam-feed-media" style={{ transform }} />;
  }
  if (usesStream) {
    return <video ref={videoRef} className="cam-feed-media" autoPlay muted playsInline style={{ transform }} />;
  }
  if (usesDirectVideo) {
    return (
      <video
        className="cam-feed-media"
        src={slot.mediaUrl}
        autoPlay
        muted
        loop
        playsInline
        style={{ transform }}
      />
    );
  }
  return (
    <div className="cam-feed-empty">
      <span>
        {entry?.status === "starting"
          ? "Starting…"
          : entry?.status === "error"
            ? entry.error || "Error"
            : fallbackLabel || `${slot.kind.toUpperCase()} · OFF`}
      </span>
    </div>
  );
}

