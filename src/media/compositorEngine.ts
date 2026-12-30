import type {
  OutputProfile,
  StageState,
  StudioScene,
  StudioSource,
  StudioTransitionKind,
} from "../types";
import { cameraHub } from "./cameraHub";

function needsCors(url: string): boolean {
  return /^https?:\/\//i.test(url) && !url.startsWith(window.location.origin);
}

export interface CompositorFrameContext {
  programScene: StudioScene | null;
  previewScene: StudioScene | null;
  stageState: StageState;
  profile: OutputProfile;
  transitionKind: StudioTransitionKind;
  transitionDurationMs: number;
  tBarProgress: number; // 0 = show current program, 1 = full preview
  freeze: boolean;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return [0, 255, 0];
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const lines: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    if (!para.trim()) {
      lines.push("");
      continue;
    }
    const words = para.split(" ");
    let current = "";
    for (const word of words) {
      const test = current ? `${current} ${word}` : word;
      if (ctx.measureText(test).width > maxWidth && current) {
        lines.push(current);
        current = word;
      } else {
        current = test;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

export class StudioCompositor {
  private programCanvas: HTMLCanvasElement;
  private previewCanvas: HTMLCanvasElement;
  private mirrorCanvas: HTMLCanvasElement | null = null;
  private offscreenA: HTMLCanvasElement;
  private offscreenB: HTMLCanvasElement;
  private chromaCanvas: HTMLCanvasElement;
  private imageCache = new Map<string, HTMLImageElement>();
  private mjpegCache = new Map<string, { img: HTMLImageElement; failedAt: number }>();
  private videoCache = new Map<string, HTMLVideoElement>();
  private streamCache = new Map<string, { stream: MediaStream; video: HTMLVideoElement }>();
  private rafId: number | null = null;
  private transition: {
    fromScene: StudioScene;
    toScene: StudioScene;
    kind: StudioTransitionKind;
    startedAt: number;
    durationMs: number;
  } | null = null;
  private ctxData: CompositorFrameContext;
  private onStats?: (fps: number, dropped: number) => void;
  private lastFrameTime = 0;
  private frameCount = 0;
  private fpsWindowStart = performance.now();
  private droppedFrames = 0;
  private tickerOffset = 0;

  // Recording / Replay buffer
  private recorder: MediaRecorder | null = null;
  private recordChunks: Blob[] = [];
  private recordStartedAt = 0;
  private recordBytes = 0;
  private recordPaused = false;
  private replayRecorder: MediaRecorder | null = null;
  private replayHeaderChunk: Blob | null = null;
  private replayChunks: Array<{ blob: Blob; ts: number }> = [];
  private replayWindowSec = 30;
  private whipPc: RTCPeerConnection | null = null;

  constructor(
    programCanvas: HTMLCanvasElement,
    previewCanvas: HTMLCanvasElement,
    initialCtx: CompositorFrameContext,
    onStats?: (fps: number, dropped: number) => void,
  ) {
    this.programCanvas = programCanvas;
    this.previewCanvas = previewCanvas;
    this.offscreenA = document.createElement("canvas");
    this.offscreenB = document.createElement("canvas");
    this.chromaCanvas = document.createElement("canvas");
    this.ctxData = initialCtx;
    this.onStats = onStats;
    this.syncDimensions();
  }

  updateContext(next: CompositorFrameContext): void {
    const dimChanged =
      next.profile.width !== this.ctxData.profile.width ||
      next.profile.height !== this.ctxData.profile.height;
    this.ctxData = next;
    if (dimChanged) this.syncDimensions();
  }

  setMirrorCanvas(canvas: HTMLCanvasElement | null): void {
    this.mirrorCanvas = canvas;
    if (canvas) {
      canvas.width = this.programCanvas.width;
      canvas.height = this.programCanvas.height;
    }
  }

  private copyToMirror(): void {
    const mirror = this.mirrorCanvas;
    if (!mirror) return;
    if (mirror.width !== this.programCanvas.width || mirror.height !== this.programCanvas.height) {
      mirror.width = this.programCanvas.width;
      mirror.height = this.programCanvas.height;
    }
    const mctx = mirror.getContext("2d");
    if (!mctx) return;
    mctx.clearRect(0, 0, mirror.width, mirror.height);
    mctx.drawImage(this.programCanvas, 0, 0, mirror.width, mirror.height);
  }

  private syncDimensions(): void {
    const { width, height } = this.ctxData.profile;
    for (const c of [this.programCanvas, this.previewCanvas, this.offscreenA, this.offscreenB]) {
      if (c.width !== width || c.height !== height) {
        c.width = width;
        c.height = height;
      }
    }
  }

  triggerTransition(
    fromScene: StudioScene,
    toScene: StudioScene,
    kind: StudioTransitionKind,
    durationMs: number,
  ): void {
    if (kind === "cut" || durationMs <= 0) {
      this.transition = null;
      return;
    }
    this.transition = {
      fromScene,
      toScene,
      kind,
      startedAt: performance.now(),
      durationMs,
    };
  }

  attachStream(sourceId: string, stream: MediaStream): void {
    this.detachStream(sourceId);
    const video = document.createElement("video");
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    void video.play().catch(() => undefined);
    this.streamCache.set(sourceId, { stream, video });
  }

  hasStream(sourceId: string): boolean {
    const entry = this.streamCache.get(sourceId);
    return !!entry && entry.stream.getVideoTracks().some((t) => t.readyState === "live");
  }

  getStream(sourceId: string): MediaStream | null {
    return this.streamCache.get(sourceId)?.stream ?? null;
  }

  detachStream(sourceId: string): void {
    const existing = this.streamCache.get(sourceId);
    if (!existing) return;
    existing.stream.getTracks().forEach((t) => t.stop());
    existing.video.srcObject = null;
    this.streamCache.delete(sourceId);
  }

  start(): void {
    if (this.rafId !== null) return;
    const loop = (now: number) => {
      const targetInterval = 1000 / Math.max(15, this.ctxData.profile.fps);
      if (now - this.lastFrameTime >= targetInterval * 0.85) {
        if (this.lastFrameTime > 0 && now - this.lastFrameTime > targetInterval * 2.2) {
          this.droppedFrames += 1;
        }
        this.lastFrameTime = now;
        this.tickerOffset = (now / 1000) * 110;
        this.renderFrame(now);
        this.frameCount += 1;
      }
      if (now - this.fpsWindowStart >= 1000) {
        this.onStats?.(this.frameCount, this.droppedFrames);
        this.frameCount = 0;
        this.fpsWindowStart = now;
      }
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  stop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private getImage(url: string): HTMLImageElement | null {
    let img = this.imageCache.get(url);
    if (!img) {
      img = new Image();
      if (needsCors(url)) img.crossOrigin = "anonymous";
      img.src = url;
      this.imageCache.set(url, img);
    }
    return img.complete && img.naturalWidth > 0 ? img : null;
  }

  /**
   * Infinite MJPEG streams (like DroidCam) keep img.complete === false forever,
   * so check naturalWidth > 0 instead. Uses the same-origin CORS proxy URL
   * first so Canvas2D stays untainted for recording, replay buffer, and WHIP.
   */
  private getMjpegImage(proxyUrl: string | undefined, rawUrl: string): HTMLImageElement | null {
    const key = proxyUrl || rawUrl;
    let entry = this.mjpegCache.get(key);
    const now = Date.now();
    if (!entry || (entry.failedAt > 0 && now - entry.failedAt > 3000)) {
      const img = new Image();
      const record = { img, failedAt: 0 };
      img.onerror = () => {
        record.failedAt = Date.now();
      };
      if (proxyUrl) img.crossOrigin = "anonymous";
      img.src = key;
      entry = record;
      this.mjpegCache.set(key, record);
    }
    if (entry.failedAt > 0) return null;
    return entry.img.naturalWidth > 0 ? entry.img : null;
  }

  private getVideo(url: string): HTMLVideoElement | null {
    let vid = this.videoCache.get(url);
    if (!vid) {
      vid = document.createElement("video");
      if (needsCors(url)) vid.crossOrigin = "anonymous";
      vid.src = url;
      vid.loop = true;
      vid.muted = true;
      vid.playsInline = true;
      void vid.play().catch(() => undefined);
      this.videoCache.set(url, vid);
    }
    return vid.readyState >= 2 ? vid : null;
  }

  private renderSceneToCanvas(target: HTMLCanvasElement, scene: StudioScene | null): void {
    const ctx = target.getContext("2d");
    if (!ctx) return;
    const w = target.width;
    const h = target.height;
    ctx.save();
    ctx.fillStyle = this.ctxData.profile.canvasBg || "#0a0d12";
    ctx.fillRect(0, 0, w, h);
    if (scene) {
      for (const source of scene.sources) {
        if (!source.visible) continue;
        this.drawSource(ctx, source, w, h);
      }
    }
    ctx.restore();
  }

  private drawMediaFit(
    ctx: CanvasRenderingContext2D,
    media: CanvasImageSource,
    mw: number,
    mh: number,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
    fit: StudioSource["fit"],
    source: StudioSource,
  ): void {
    let drawSource: CanvasImageSource = media;
    // Apply chroma key via compact offscreen canvas if enabled
    if (source.filters.chromaKeyEnabled && mw > 0 && mh > 0) {
      const cw = Math.min(480, Math.round(dw));
      const ch = Math.max(1, Math.round((cw * mh) / mw));
      if (this.chromaCanvas.width !== cw || this.chromaCanvas.height !== ch) {
        this.chromaCanvas.width = cw;
        this.chromaCanvas.height = ch;
      }
      const cctx = this.chromaCanvas.getContext("2d", { willReadFrequently: true });
      if (cctx) {
        cctx.clearRect(0, 0, cw, ch);
        cctx.drawImage(media, 0, 0, cw, ch);
        const frame = cctx.getImageData(0, 0, cw, ch);
        const data = frame.data;
        const [kr, kg, kb] = hexToRgb(source.filters.chromaKeyColor);
        const sim = (source.filters.chromaKeySimilarity / 100) * 255;
        const smooth = Math.max(1, (source.filters.chromaKeySmoothness / 100) * 140);
        for (let i = 0; i < data.length; i += 4) {
          const dist = Math.hypot(data[i] - kr, data[i + 1] - kg, data[i + 2] - kb);
          if (dist < sim) {
            data[i + 3] = 0;
          } else if (dist < sim + smooth) {
            data[i + 3] = Math.round(((dist - sim) / smooth) * data[i + 3]);
          }
        }
        cctx.putImageData(frame, 0, 0);
        drawSource = this.chromaCanvas;
      }
    }

    if (fit === "stretch") {
      ctx.drawImage(drawSource, dx, dy, dw, dh);
      return;
    }
    const srcAspect = mw / mh;
    const dstAspect = dw / dh;
    if (fit === "contain") {
      let rw = dw;
      let rh = dh;
      if (srcAspect > dstAspect) rh = dw / srcAspect;
      else rw = dh * srcAspect;
      ctx.drawImage(drawSource, dx + (dw - rw) / 2, dy + (dh - rh) / 2, rw, rh);
    } else {
      // cover
      let rw = dw;
      let rh = dh;
      if (srcAspect > dstAspect) rw = dh * srcAspect;
      else rh = dw / srcAspect;
      ctx.save();
      ctx.beginPath();
      ctx.rect(dx, dy, dw, dh);
      ctx.clip();
      ctx.drawImage(drawSource, dx + (dw - rw) / 2, dy + (dh - rh) / 2, rw, rh);
      ctx.restore();
    }
  }

  private drawSource(ctx: CanvasRenderingContext2D, source: StudioSource, cw: number, ch: number): void {
    const x = source.x * cw;
    const y = source.y * ch;
    const w = source.width * cw;
    const h = source.height * ch;
    if (w <= 1 || h <= 1) return;

    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, source.opacity));
    const f = source.filters;
    ctx.filter = `brightness(${f.brightness}%) contrast(${f.contrast}%) saturate(${f.saturation}%) blur(${f.blur}px) grayscale(${f.grayscale}%) sepia(${f.sepia}%) hue-rotate(${f.hueRotate}deg)`;

    const cx = x + w / 2;
    const cy = y + h / 2;
    ctx.translate(cx, cy);
    if (source.rotation) ctx.rotate((source.rotation * Math.PI) / 180);
    if (source.flipX || source.flipY) ctx.scale(source.flipX ? -1 : 1, source.flipY ? -1 : 1);
    ctx.translate(-cx, -cy);

    switch (source.kind) {
      case "layout": {
        const layout =
          (source.layoutId
            ? this.ctxData.stageState.customLayouts?.find((l) => l.id === source.layoutId)
            : null) ?? this.ctxData.stageState.activeLayout;
        if (!layout) {
          ctx.fillStyle = "#121722";
          ctx.fillRect(x, y, w, h);
          ctx.fillStyle = "#7e8a9a";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.font = `600 ${Math.max(14, Math.round(h * 0.045))}px Inter, system-ui, sans-serif`;
          ctx.fillText("Layout not found — choose one in Inspector", x + w / 2, y + h / 2);
          break;
        }
        if (layout.background && layout.background !== "transparent") {
          ctx.fillStyle = layout.background;
          ctx.fillRect(x, y, w, h);
        }
        const sorted = [...layout.regions].filter((r) => r.visible).sort((a, b) => a.zIndex - b.zIndex);
        for (const r of sorted) {
          const rx = x + (r.x / 100) * w;
          const ry = y + (r.y / 100) * h;
          const rw = (r.width / 100) * w;
          const rh = (r.height / 100) * h;
          ctx.save();
          ctx.globalAlpha *= r.opacity;
          if (r.borderRadius && r.borderRadius > 0) {
            const rad = Math.min(r.borderRadius * (w / 1280), rw / 2, rh / 2);
            ctx.beginPath();
            ctx.roundRect(rx, ry, rw, rh, rad);
            ctx.clip();
          }
          if (r.background && r.background !== "transparent" && r.kind !== "presentation") {
            ctx.fillStyle = r.background;
            ctx.fillRect(rx, ry, rw, rh);
          }
          if (r.kind === "presentation" || r.kind === "text" || r.kind === "presentation-title" || r.kind === "presentation-body") {
            this.drawSlideLayer(ctx, rx, ry, rw, rh, {
              showTitle: r.kind === "presentation-title" || ((r.kind === "presentation" || r.kind === "text") && r.showTitle !== false),
              showBody: r.kind === "presentation-body" || ((r.kind === "presentation" || r.kind === "text") && r.showBody !== false),
              showBg: r.kind === "presentation" && r.showBackground !== false,
              textColor: r.textColor,
              textAlign: r.textAlign,
            });
          } else if (r.kind === "camera" || r.kind === "screen-share") {
            const slotKey = r.slotName || r.label || "Camera A";
            const camId = this.ctxData.stageState.cameraBindings?.[slotKey] || r.cameraId;
            const hubFeed = camId ? cameraHub.getDrawSource(camId) : null;
            if (hubFeed) {
              this.drawMediaFit(ctx, hubFeed.source, hubFeed.width, hubFeed.height, rx, ry, rw, rh, r.fit === "fill" ? "stretch" : (r.fit ?? "cover"), source);
            } else {
              const entry = camId ? cameraHub.getEntry(camId) : undefined;
              if (entry?.mjpegUrl) {
                const mjpegImg = this.getMjpegImage(entry.proxyUrl, entry.mjpegUrl);
                if (mjpegImg) {
                  this.drawMediaFit(ctx, mjpegImg, mjpegImg.naturalWidth, mjpegImg.naturalHeight, rx, ry, rw, rh, r.fit === "fill" ? "stretch" : (r.fit ?? "cover"), source);
                } else {
                  ctx.fillStyle = "#121822";
                  ctx.fillRect(rx, ry, rw, rh);
                  ctx.fillStyle = "#8aa0b2";
                  ctx.textAlign = "center";
                  ctx.textBaseline = "middle";
                  ctx.font = `600 ${Math.max(12, Math.round(rh * 0.08))}px Inter, system-ui, sans-serif`;
                  ctx.fillText(`DroidCam · Connecting…`, rx + rw / 2, ry + rh / 2);
                }
              } else {
                ctx.fillStyle = "#121822";
                ctx.fillRect(rx, ry, rw, rh);
                ctx.fillStyle = "#7b8a9b";
                ctx.textAlign = "center";
                ctx.textBaseline = "middle";
                ctx.font = `600 ${Math.max(12, Math.round(rh * 0.08))}px Inter, system-ui, sans-serif`;
                ctx.fillText(camId ? `${slotKey} · Start in Cameras` : `${slotKey} · Unassigned`, rx + rw / 2, ry + rh / 2);
              }
            }
          } else if (r.kind === "logo") {
            const srcUrl = r.removeBg && r.processedMediaUrl ? r.processedMediaUrl : r.mediaUrl;
            if (srcUrl) {
              const img = this.getImage(srcUrl);
              if (img) this.drawMediaFit(ctx, img, img.naturalWidth, img.naturalHeight, rx, ry, rw, rh, "contain", source);
            }
          } else if (r.kind === "media" && r.mediaUrl) {
            if (r.mediaType === "video") {
              const vid = this.getVideo(r.mediaUrl);
              if (vid) this.drawMediaFit(ctx, vid, vid.videoWidth, vid.videoHeight, rx, ry, rw, rh, r.fit === "fill" ? "stretch" : (r.fit ?? "cover"), source);
            } else {
              const img = this.getImage(r.mediaUrl);
              if (img) this.drawMediaFit(ctx, img, img.naturalWidth, img.naturalHeight, rx, ry, rw, rh, r.fit === "fill" ? "stretch" : (r.fit ?? "cover"), source);
            }
          } else if (r.kind === "clock") {
            const str = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: r.clock24h === false });
            ctx.fillStyle = r.textColor || "#e6f5ee";
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.font = `700 ${Math.max(12, Math.round(rh * 0.42))}px ui-monospace, Menlo, monospace`;
            ctx.fillText(str, rx + rw / 2, ry + rh / 2);
          } else if (r.kind === "timer") {
            const timers = this.ctxData.stageState.timers ?? [];
            const picked = (r.timerId ? timers.find((t) => t.id === r.timerId) : undefined) ?? timers.find((t) => t.running) ?? timers[0];
            if (picked) {
              const nowMs = Date.now();
              const elapsed = picked.running && picked.startedAt ? (nowMs - picked.startedAt) / 1000 : 0;
              const tot = (picked.accumulatedSec ?? 0) + elapsed;
              const sec = picked.kind === "stopwatch" ? tot : Math.max(0, picked.durationSec - tot);
              const mm = Math.floor(sec / 60);
              const ss = Math.floor(sec % 60);
              ctx.fillStyle = r.textColor || "#e6f5ee";
              ctx.textAlign = "center";
              ctx.textBaseline = "middle";
              ctx.font = `700 ${Math.max(12, Math.round(rh * 0.42))}px ui-monospace, Menlo, monospace`;
              ctx.fillText(`${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`, rx + rw / 2, ry + rh / 2);
            }
          } else if (r.kind === "next-slide") {
            const next = this.ctxData.stageState.nextSlide;
            ctx.fillStyle = r.textColor || "#dce4ee";
            ctx.textAlign = "left";
            ctx.textBaseline = "top";
            ctx.font = `700 ${Math.max(11, Math.round(rh * 0.14))}px Inter, system-ui, sans-serif`;
            ctx.fillText(`NEXT: ${next?.title || "End of rundown"}`, rx + rw * 0.05, ry + rh * 0.12);
          } else if (r.kind === "notes") {
            const notes = this.ctxData.stageState.slide?.notes || "No notes";
            ctx.fillStyle = r.textColor || "#f6d591";
            ctx.textAlign = "left";
            ctx.textBaseline = "top";
            const px = Math.max(11, Math.round(rh * 0.13));
            ctx.font = `500 ${px}px Inter, system-ui, sans-serif`;
            wrapText(ctx, notes, rw * 0.9).slice(0, 4).forEach((ln, idx) => ctx.fillText(ln, rx + rw * 0.05, ry + rh * 0.1 + idx * px * 1.3));
          } else if (r.kind === "stage-message") {
            const msg = this.ctxData.stageState.stageMessage;
            if (msg?.active && msg.text) {
              ctx.fillStyle = msg.urgent ? "#641b1e" : "#1a382c";
              ctx.fillRect(rx, ry, rw, rh);
              ctx.fillStyle = "#fff";
              ctx.textAlign = "center";
              ctx.textBaseline = "middle";
              ctx.font = `700 ${Math.max(13, Math.round(rh * 0.34))}px Inter, system-ui, sans-serif`;
              ctx.fillText(msg.text, rx + rw / 2, ry + rh / 2);
            }
          } else if (r.kind === "overlays") {
            this.drawOverlaysLayer(ctx, rx, ry, rw, rh);
          }
          ctx.restore();
        }
        break;
      }
      case "color": {
        if (source.colorEnd) {
          const grad = ctx.createLinearGradient(x, y, x + w, y + h);
          grad.addColorStop(0, source.color || "#182736");
          grad.addColorStop(1, source.colorEnd);
          ctx.fillStyle = grad;
        } else {
          ctx.fillStyle = source.color || "#182736";
        }
        ctx.fillRect(x, y, w, h);
        break;
      }
      case "camera":
      case "screen": {
        const hubFeed = source.cameraId ? cameraHub.getDrawSource(source.cameraId) : null;
        if (hubFeed) {
          this.drawMediaFit(
            ctx,
            hubFeed.source,
            hubFeed.width,
            hubFeed.height,
            x,
            y,
            w,
            h,
            source.fit,
            source,
          );
          break;
        }
        const hubEntry = source.cameraId ? cameraHub.getEntry(source.cameraId) : undefined;
        if (hubEntry?.mjpegUrl) {
          const mjpegImg = this.getMjpegImage(hubEntry.proxyUrl, hubEntry.mjpegUrl);
          if (mjpegImg) {
            this.drawMediaFit(ctx, mjpegImg, mjpegImg.naturalWidth, mjpegImg.naturalHeight, x, y, w, h, source.fit, source);
            break;
          }
        }
        const stream = this.streamCache.get(source.id);
        if (stream && stream.video.readyState >= 2) {
          this.drawMediaFit(
            ctx,
            stream.video,
            stream.video.videoWidth,
            stream.video.videoHeight,
            x,
            y,
            w,
            h,
            source.fit,
            source,
          );
        } else {
          // Placeholder slate so operator sees placement clearly
          ctx.fillStyle = "#161b22";
          ctx.fillRect(x, y, w, h);
          ctx.strokeStyle = "#3c4b59";
          ctx.lineWidth = Math.max(2, cw * 0.002);
          ctx.strokeRect(x + 2, y + 2, w - 4, h - 4);
          ctx.fillStyle = "#8aa0b2";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.font = `600 ${Math.max(14, Math.round(h * 0.06))}px Inter, system-ui, sans-serif`;
          ctx.fillText(
            source.kind === "camera" ? `CAMERA · ${source.name} (Start in Cameras tab)` : `SCREEN · ${source.name} (Click Share)`,
            x + w / 2,
            y + h / 2,
          );
        }
        break;
      }
      case "image": {
        if (source.mediaUrl) {
          const img = this.getImage(source.mediaUrl);
          if (img) {
            this.drawMediaFit(ctx, img, img.naturalWidth, img.naturalHeight, x, y, w, h, source.fit, source);
          }
        }
        break;
      }
      case "video": {
        if (source.mediaUrl) {
          const vid = this.getVideo(source.mediaUrl);
          if (vid) {
            this.drawMediaFit(ctx, vid, vid.videoWidth, vid.videoHeight, x, y, w, h, source.fit, source);
          }
        }
        break;
      }
      case "text": {
        ctx.fillStyle = source.textColor || "#ffffff";
        ctx.textAlign = "left";
        ctx.textBaseline = "top";
        const px = Math.round(((source.fontSize || 36) / 1080) * ch);
        ctx.font = `700 ${Math.max(12, px)}px Inter, system-ui, sans-serif`;
        ctx.shadowColor = "rgba(0,0,0,0.65)";
        ctx.shadowBlur = 14;
        const lines = wrapText(ctx, source.text || source.name, w);
        lines.forEach((line, idx) => ctx.fillText(line, x, y + idx * px * 1.25));
        break;
      }
      case "clock": {
        const nowStr = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
        ctx.fillStyle = "#0b1017cc";
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = "#82b8a688";
        ctx.lineWidth = 2;
        ctx.strokeRect(x, y, w, h);
        ctx.fillStyle = source.textColor || "#e6f5ee";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const px = Math.round(Math.min(h * 0.48, ((source.fontSize || 42) / 720) * ch));
        ctx.font = `700 ${Math.max(12, px)}px ui-monospace, Menlo, monospace`;
        ctx.fillText(nowStr, x + w / 2, y + h / 2);
        break;
      }
      case "slide": {
        this.drawSlideLayer(ctx, x, y, w, h);
        break;
      }
      case "overlays": {
        this.drawOverlaysLayer(ctx, x, y, w, h);
        break;
      }
    }
    ctx.restore();
  }

  private drawSlideLayer(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    overrides?: {
      showTitle?: boolean;
      showBody?: boolean;
      showBg?: boolean;
      textColor?: string;
      textAlign?: "left" | "center" | "right";
    },
  ): void {
    const state = this.ctxData.stageState;
    const clear = state.clearState;
    if (clear?.blackout) {
      ctx.fillStyle = "#000000";
      ctx.fillRect(x, y, w, h);
      return;
    }
    if (clear?.showLogo) {
      ctx.fillStyle = "#101720";
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = "#82b8a6";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `800 ${Math.round(h * 0.12)}px Inter, system-ui, sans-serif`;
      ctx.fillText(state.logoText || "STAGEDESK", x + w / 2, y + h / 2);
      return;
    }
    const slide = state.slide;
    if (!slide) return;
    const els = state.liveElements ?? { title: true, body: true, background: true };
    const layout = state.liveLayout ?? "center";

    // Background
    const allowBg = overrides?.showBg !== false && els.background && !clear?.clearBackground;
    if (allowBg) {
      if (slide.backgroundEnd) {
        const rad = ((slide.backgroundAngle ?? 135) * Math.PI) / 180;
        const dx = Math.cos(rad) * w * 0.5;
        const dy = Math.sin(rad) * h * 0.5;
        const grad = ctx.createLinearGradient(x + w / 2 - dx, y + h / 2 - dy, x + w / 2 + dx, y + h / 2 + dy);
        grad.addColorStop(0, slide.background);
        grad.addColorStop(1, slide.backgroundEnd);
        ctx.fillStyle = grad;
      } else {
        ctx.fillStyle = slide.background;
      }
      ctx.fillRect(x, y, w, h);
      if (slide.mediaUrl) {
        const isVideo = slide.mediaType === "video";
        const mediaEl = isVideo ? this.getVideo(slide.mediaUrl) : this.getImage(slide.mediaUrl);
        if (mediaEl) {
          const mw = isVideo ? (mediaEl as HTMLVideoElement).videoWidth : (mediaEl as HTMLImageElement).naturalWidth;
          const mh = isVideo ? (mediaEl as HTMLVideoElement).videoHeight : (mediaEl as HTMLImageElement).naturalHeight;
          if (mw > 0 && mh > 0) {
            ctx.save();
            ctx.beginPath();
            ctx.rect(x, y, w, h);
            ctx.clip();
            if (slide.mediaBlur && slide.mediaBlur > 0) {
              ctx.filter = `blur(${slide.mediaBlur}px)`;
            }
            const a = mw / mh;
            const b = w / h;
            const rw = a > b ? h * a : w;
            const rh = a > b ? h : w / a;
            ctx.drawImage(mediaEl, x + (w - rw) / 2, y + (h - rh) / 2, rw, rh);
            ctx.filter = "none";
            if (slide.mediaDim) {
              ctx.fillStyle = `rgba(0,0,0,${Math.min(0.9, slide.mediaDim)})`;
              ctx.fillRect(x, y, w, h);
            }
            ctx.restore();
          }
        }
      }
    }

    if (clear?.clearText) return;

    const showTitle = (overrides?.showTitle ?? true) && els.title && layout !== "lyrics" && Boolean(slide.title);
    const showBody = (overrides?.showBody ?? true) && els.body && layout !== "title-only" && Boolean(slide.body);
    const padX = w * 0.08;
    const textW = w - padX * 2;
    const align = overrides?.textAlign || slide.textAlign || "center";
    const textX = align === "left" ? x + padX : align === "right" ? x + w - padX : x + w / 2;

    // Scale font proportionally to region height (prevents huge text inside small regions)
    const scale = Math.max(0.25, h / 1080);
    const titlePx = Math.round(((slide.fontSize || 64) * 1.15) * scale);
    const bodyPx = Math.round(((slide.fontSize || 52) * (layout === "lyrics" ? 1.12 : 0.72)) * scale);

    ctx.save();
    ctx.textAlign = align;
    ctx.textBaseline = "top";
    if (slide.textShadow !== false) {
      ctx.shadowColor = "rgba(0,0,0,0.65)";
      ctx.shadowBlur = Math.max(8, 22 * scale);
      ctx.shadowOffsetY = 3 * scale;
    }

    const titleLines = showTitle ? (ctx.font = `${slide.fontWeight || 700} ${titlePx}px ${slide.fontFamily || "Inter, system-ui, sans-serif"}`, wrapText(ctx, slide.title, textW)) : [];
    const bodyLines = showBody ? (ctx.font = `${layout === "lyrics" ? 700 : 500} ${bodyPx}px ${slide.fontFamily || "Inter, system-ui, sans-serif"}`, wrapText(ctx, slide.body, textW)) : [];
    const totalH = titleLines.length * titlePx * 1.15 + (titleLines.length && bodyLines.length ? 22 * scale : 0) + bodyLines.length * bodyPx * 1.38;

    let startY = layout === "lower-third" ? y + h - totalH - h * 0.06 : y + (h - totalH) / 2;
    if (layout === "lower-third" || slide.textBoxBg) {
      ctx.save();
      ctx.shadowColor = "transparent";
      ctx.fillStyle = slide.textBoxBg || "rgba(0,0,0,0.58)";
      ctx.fillRect(x, startY - h * 0.03, w, totalH + h * 0.06);
      ctx.restore();
    }

    ctx.fillStyle = overrides?.textColor || slide.textColor || "#ffffff";
    if (showTitle) {
      ctx.font = `${slide.fontWeight || 700} ${titlePx}px ${slide.fontFamily || "Inter, system-ui, sans-serif"}`;
      for (const line of titleLines) {
        ctx.fillText(line, textX, startY);
        startY += titlePx * 1.15;
      }
      startY += 22 * scale;
    }
    if (showBody) {
      ctx.font = `${layout === "lyrics" ? 700 : 500} ${bodyPx}px ${slide.fontFamily || "Inter, system-ui, sans-serif"}`;
      for (const line of bodyLines) {
        ctx.fillText(line, textX, startY);
        startY += bodyPx * 1.38;
      }
    }
    ctx.restore();
  }

  private drawOverlaysLayer(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
    const state = this.ctxData.stageState;
    if (state.clearState?.clearOverlays || state.liveElements?.overlays === false) return;
    const active = (state.overlays ?? []).filter((o) => o.active);
    const scale = h / 1080;
    for (const ov of active) {
      ctx.save();
      if (ov.kind === "lower-third") {
        const bw = w * 0.42;
        const bh = h * 0.12;
        const bx = x + w * 0.04;
        const by = y + h - bh - h * 0.08;
        ctx.fillStyle = ov.bgColor;
        ctx.fillRect(bx, by, bw, bh);
        ctx.fillStyle = ov.accentColor;
        ctx.fillRect(bx, by, Math.max(4, 8 * scale), bh);
        ctx.fillStyle = ov.textColor;
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.font = `700 ${Math.round(34 * scale)}px Inter, system-ui, sans-serif`;
        ctx.fillText(ov.title, bx + 26 * scale, by + bh * (ov.subtitle ? 0.36 : 0.5));
        if (ov.subtitle) {
          ctx.fillStyle = ov.accentColor;
          ctx.font = `500 ${Math.round(22 * scale)}px Inter, system-ui, sans-serif`;
          ctx.fillText(ov.subtitle, bx + 26 * scale, by + bh * 0.72);
        }
      } else if (ov.kind === "ticker") {
        const bh = h * 0.065;
        const by = y + h - bh;
        ctx.fillStyle = ov.bgColor;
        ctx.fillRect(x, by, w, bh);
        ctx.fillStyle = ov.accentColor;
        ctx.fillRect(x, by, w, Math.max(2, 3 * scale));
        ctx.fillStyle = ov.textColor;
        ctx.font = `600 ${Math.round(26 * scale)}px Inter, system-ui, sans-serif`;
        ctx.textBaseline = "middle";
        const tw = ctx.measureText(ov.title + "     •     ").width;
        const scroll = this.tickerOffset % Math.max(1, tw);
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, by, w, bh);
        ctx.clip();
        let px = x - scroll;
        while (px < x + w) {
          ctx.fillText(ov.title + "     •     ", px, by + bh / 2);
          px += tw;
        }
        ctx.restore();
      } else if (ov.kind === "badge") {
        ctx.font = `800 ${Math.round(24 * scale)}px Inter, system-ui, sans-serif`;
        const tw = ctx.measureText(ov.title).width + 44 * scale;
        const bh = 48 * scale;
        const bx = ov.position.includes("right") ? x + w - tw - 32 * scale : x + 32 * scale;
        const by = ov.position.includes("bottom") ? y + h - bh - 32 * scale : y + 32 * scale;
        ctx.fillStyle = ov.bgColor;
        ctx.fillRect(bx, by, tw, bh);
        ctx.fillStyle = ov.textColor;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(ov.title, bx + tw / 2, by + bh / 2);
      } else if (ov.kind === "logo") {
        ctx.font = `800 ${Math.round(24 * scale)}px Inter, system-ui, sans-serif`;
        const tw = ctx.measureText(ov.title).width + 40 * scale;
        const bh = 48 * scale;
        const bx = ov.position.includes("left") ? x + 32 * scale : x + w - tw - 32 * scale;
        const by = ov.position.includes("bottom") ? y + h - bh - 32 * scale : y + 32 * scale;
        ctx.fillStyle = ov.bgColor;
        ctx.fillRect(bx, by, tw, bh);
        ctx.fillStyle = ov.textColor;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(ov.title, bx + tw / 2, by + bh / 2);
      }
      ctx.restore();
    }
  }

  private renderComposite(
    target: HTMLCanvasElement,
    fromCanvas: HTMLCanvasElement,
    toCanvas: HTMLCanvasElement,
    kind: StudioTransitionKind,
    t: number,
  ): void {
    const ctx = target.getContext("2d");
    if (!ctx) return;
    const w = target.width;
    const h = target.height;
    ctx.clearRect(0, 0, w, h);
    if (kind === "cut" || t >= 1) {
      ctx.drawImage(toCanvas, 0, 0);
      return;
    }
    if (t <= 0) {
      ctx.drawImage(fromCanvas, 0, 0);
      return;
    }
    if (kind === "fade") {
      ctx.drawImage(fromCanvas, 0, 0);
      ctx.save();
      ctx.globalAlpha = t;
      ctx.drawImage(toCanvas, 0, 0);
      ctx.restore();
    } else if (kind === "wipe-left") {
      ctx.drawImage(fromCanvas, 0, 0);
      const cutX = w * (1 - t);
      ctx.drawImage(toCanvas, cutX, 0, w - cutX, h, cutX, 0, w - cutX, h);
    } else if (kind === "wipe-right") {
      ctx.drawImage(fromCanvas, 0, 0);
      const cutX = w * t;
      ctx.drawImage(toCanvas, 0, 0, cutX, h, 0, 0, cutX, h);
    } else if (kind === "wipe-up") {
      ctx.drawImage(fromCanvas, 0, 0);
      const cutY = h * (1 - t);
      ctx.drawImage(toCanvas, 0, cutY, w, h - cutY, 0, cutY, w, h - cutY);
    } else if (kind === "zoom") {
      ctx.drawImage(fromCanvas, 0, 0);
      ctx.save();
      ctx.globalAlpha = t;
      const scale = 0.65 + 0.35 * t;
      const dw = w * scale;
      const dh = h * scale;
      ctx.drawImage(toCanvas, (w - dw) / 2, (h - dh) / 2, dw, dh);
      ctx.restore();
    }
  }

  private renderFrame(now: number): void {
    // Always update Preview canvas
    this.renderSceneToCanvas(this.previewCanvas, this.ctxData.previewScene);

    // Respect freeze on Program output
    if (this.ctxData.freeze) {
      this.copyToMirror();
      return;
    }

    if (this.transition) {
      const t = Math.min(1, (now - this.transition.startedAt) / Math.max(1, this.transition.durationMs));
      this.renderSceneToCanvas(this.offscreenA, this.transition.fromScene);
      this.renderSceneToCanvas(this.offscreenB, this.transition.toScene);
      this.renderComposite(this.programCanvas, this.offscreenA, this.offscreenB, this.transition.kind, t);
      this.copyToMirror();
      if (t >= 1) this.transition = null;
      return;
    }

    if (this.ctxData.tBarProgress > 0 && this.ctxData.tBarProgress < 1 && this.ctxData.previewScene) {
      this.renderSceneToCanvas(this.offscreenA, this.ctxData.programScene);
      this.renderSceneToCanvas(this.offscreenB, this.ctxData.previewScene);
      this.renderComposite(
        this.programCanvas,
        this.offscreenA,
        this.offscreenB,
        this.ctxData.transitionKind,
        this.ctxData.tBarProgress,
      );
      this.copyToMirror();
      return;
    }

    this.renderSceneToCanvas(this.programCanvas, this.ctxData.programScene);

    // Ensure global Blackout / Logo screen override Program even on camera-only scenes
    const clear = this.ctxData.stageState.clearState;
    if (clear?.blackout) {
      const pctx = this.programCanvas.getContext("2d");
      if (pctx) {
        pctx.fillStyle = "#000000";
        pctx.fillRect(0, 0, this.programCanvas.width, this.programCanvas.height);
      }
    } else if (clear?.showLogo) {
      const pctx = this.programCanvas.getContext("2d");
      if (pctx) {
        const w = this.programCanvas.width;
        const h = this.programCanvas.height;
        pctx.fillStyle = "#0b1118";
        pctx.fillRect(0, 0, w, h);
        pctx.fillStyle = "#7ec4aa";
        pctx.textAlign = "center";
        pctx.textBaseline = "middle";
        pctx.font = `800 ${Math.round(h * 0.11)}px Inter, system-ui, sans-serif`;
        pctx.fillText(this.ctxData.stageState.logoText || "STAGEDESK", w / 2, h / 2);
      }
    }

    this.copyToMirror();
  }

  captureSnapshot(): Blob | Promise<Blob | null> {
    return new Promise((resolve) => {
      this.programCanvas.toBlob((blob) => resolve(blob), "image/png");
    });
  }

  getProgramStream(audioStream: MediaStream | null): MediaStream {
    const videoStream = this.programCanvas.captureStream(this.ctxData.profile.fps);
    const tracks: MediaStreamTrack[] = [...videoStream.getVideoTracks()];
    if (audioStream) {
      tracks.push(...audioStream.getAudioTracks());
    }
    return new MediaStream(tracks);
  }

  private pickMimeType(preferred: string): string {
    const candidates = [
      preferred,
      "video/webm;codecs=vp9,opus",
      "video/webm;codecs=vp8,opus",
      "video/webm",
      "video/mp4",
    ];
    for (const c of candidates) {
      if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(c)) return c;
    }
    return "";
  }

  startRecording(audioStream: MediaStream | null): void {
    if (this.recorder && this.recorder.state !== "inactive") return;
    const stream = this.getProgramStream(audioStream);
    const mimeType = this.pickMimeType(this.ctxData.profile.format);
    const rec = new MediaRecorder(stream, {
      ...(mimeType ? { mimeType } : {}),
      videoBitsPerSecond: this.ctxData.profile.videoBitrateKbps * 1000,
      audioBitsPerSecond: this.ctxData.profile.audioBitrateKbps * 1000,
    });
    this.recordChunks = [];
    this.recordBytes = 0;
    this.recordPaused = false;
    this.recordStartedAt = Date.now();
    rec.ondataavailable = (event) => {
      if (event.data.size > 0) {
        this.recordChunks.push(event.data);
        this.recordBytes += event.data.size;
      }
    };
    rec.start(1000);
    this.recorder = rec;
  }

  togglePauseRecording(): boolean {
    if (!this.recorder) return false;
    if (this.recorder.state === "recording") {
      this.recorder.pause();
      this.recordPaused = true;
    } else if (this.recorder.state === "paused") {
      this.recorder.resume();
      this.recordPaused = false;
    }
    return this.recordPaused;
  }

  stopRecording(): Promise<Blob | null> {
    return new Promise((resolve) => {
      const rec = this.recorder;
      if (!rec || rec.state === "inactive") {
        resolve(null);
        return;
      }
      rec.onstop = () => {
        const mime = rec.mimeType || "video/webm";
        const blob = new Blob(this.recordChunks, { type: mime });
        this.recordChunks = [];
        this.recordBytes = 0;
        this.recordPaused = false;
        this.recorder = null;
        resolve(blob);
      };
      rec.stop();
    });
  }

  getRecordingStats() {
    const active = !!this.recorder && this.recorder.state !== "inactive";
    return {
      recording: active,
      recordingPaused: this.recordPaused,
      recordingSec: active ? Math.floor((Date.now() - this.recordStartedAt) / 1000) : 0,
      recordingBytes: this.recordBytes,
    };
  }

  startReplayBuffer(audioStream: MediaStream | null, windowSec: number): void {
    this.stopReplayBuffer();
    this.replayWindowSec = windowSec;
    this.replayChunks = [];
    this.replayHeaderChunk = null;
    const stream = this.getProgramStream(audioStream);
    const mimeType = this.pickMimeType(this.ctxData.profile.format);
    const rec = new MediaRecorder(stream, {
      ...(mimeType ? { mimeType } : {}),
      videoBitsPerSecond: this.ctxData.profile.videoBitrateKbps * 1000,
    });
    rec.ondataavailable = (event) => {
      if (event.data.size === 0) return;
      const now = Date.now();
      if (!this.replayHeaderChunk) {
        this.replayHeaderChunk = event.data;
        return;
      }
      this.replayChunks.push({ blob: event.data, ts: now });
      const cutoff = now - this.replayWindowSec * 1000;
      while (this.replayChunks.length > 0 && this.replayChunks[0].ts < cutoff) {
        this.replayChunks.shift();
      }
    };
    rec.start(1000);
    this.replayRecorder = rec;
  }

  saveReplay(): Blob | null {
    if (!this.replayHeaderChunk || this.replayChunks.length === 0) return null;
    const mime = this.replayRecorder?.mimeType || "video/webm";
    return new Blob([this.replayHeaderChunk, ...this.replayChunks.map((c) => c.blob)], { type: mime });
  }

  stopReplayBuffer(): void {
    if (this.replayRecorder && this.replayRecorder.state !== "inactive") {
      this.replayRecorder.stop();
    }
    this.replayRecorder = null;
    this.replayChunks = [];
    this.replayHeaderChunk = null;
  }

  getReplayStats() {
    const active = !!this.replayRecorder && this.replayRecorder.state !== "inactive";
    const spanSec =
      this.replayChunks.length > 1
        ? Math.round((Date.now() - this.replayChunks[0].ts) / 1000)
        : 0;
    return { replayActive: active, replayBufferedSec: Math.min(this.replayWindowSec, spanSec) };
  }

  async startWhipStream(endpointUrl: string, audioStream: MediaStream | null, bearerToken?: string): Promise<void> {
    this.stopWhipStream();
    const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
    const stream = this.getProgramStream(audioStream);
    for (const track of stream.getTracks()) {
      pc.addTrack(track, stream);
    }
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await new Promise<void>((resolve) => {
      if (pc.iceGatheringState === "complete") return resolve();
      const timeout = setTimeout(resolve, 2000);
      pc.onicegatheringstatechange = () => {
        if (pc.iceGatheringState === "complete") {
          clearTimeout(timeout);
          resolve();
        }
      };
    });
    const headers: Record<string, string> = { "Content-Type": "application/sdp" };
    if (bearerToken?.trim()) headers.Authorization = `Bearer ${bearerToken.trim()}`;
    const res = await fetch(endpointUrl, {
      method: "POST",
      headers,
      body: pc.localDescription?.sdp ?? "",
    });
    if (!res.ok) {
      pc.close();
      throw new Error(`WHIP server returned HTTP ${res.status}.`);
    }
    const answerSdp = await res.text();
    await pc.setRemoteDescription({ type: "answer", sdp: answerSdp });
    this.whipPc = pc;
  }

  stopWhipStream(): void {
    if (this.whipPc) {
      this.whipPc.close();
      this.whipPc = null;
    }
  }

  isStreaming(): boolean {
    return !!this.whipPc && ["connected", "connecting", "new"].includes(this.whipPc.connectionState);
  }

  dispose(): void {
    this.stop();
    this.stopReplayBuffer();
    this.stopWhipStream();
    if (this.recorder && this.recorder.state !== "inactive") this.recorder.stop();
    for (const id of Array.from(this.streamCache.keys())) this.detachStream(id);
    for (const v of this.videoCache.values()) {
      v.pause();
      v.src = "";
    }
    this.videoCache.clear();
    this.imageCache.clear();
    this.mjpegCache.clear();
  }
}

