import type { CameraSlot } from "../types";

export type PtzRange = { min: number; max: number; step?: number };
export type PtzCapabilities = {
  pan?: PtzRange;
  tilt?: PtzRange;
  zoom?: PtzRange;
  brightness?: PtzRange;
  contrast?: PtzRange;
  saturation?: PtzRange;
};
export type PtzValues = {
  pan: number;
  tilt: number;
  zoom: number;
  brightness: number;
  contrast: number;
  saturation: number;
};

export type LiveCameraEntry = {
  slotId: string;
  stream: MediaStream | null;
  video: HTMLVideoElement | null;
  canvas: HTMLCanvasElement | null;
  mjpegUrl?: string;
  proxyUrl?: string;
  status: "off" | "starting" | "live" | "error";
  error?: string;
  activeLabel?: string;
  ptzCaps: PtzCapabilities;
  ptzValues: PtzValues;
  barsTimer?: number;
};

export function toDroidCamProxyUrl(rawUrl: string): string {
  if (typeof window === "undefined" || !window.location.protocol.startsWith("http")) {
    return "";
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:") return "";
    return `/api/droidcam-proxy?url=${encodeURIComponent(rawUrl)}`;
  } catch {
    return "";
  }
}

export function buildDroidCamUrl(slot: CameraSlot): string {
  if (slot.mediaUrl?.trim()) return slot.mediaUrl.trim();
  const host = (slot.droidcamHost ?? "").trim();
  if (!host) return "";
  if (/^https?:\/\//i.test(host)) return host;
  const port = slot.droidcamPort ?? 4747;
  const rawPath = (slot.droidcamPath ?? "/video").trim() || "/video";
  const path = rawPath.startsWith("/") ? rawPath : `/${rawPath}`;
  return `http://${host}:${port}${path}`;
}

type Listener = () => void;

const DEFAULT_PTZ_VALUES: PtzValues = {
  pan: 0,
  tilt: 0,
  zoom: 1,
  brightness: 128,
  contrast: 128,
  saturation: 128,
};

function parseRes(res?: CameraSlot["resolution"]): { width: number; height: number } {
  if (res === "1920x1080") return { width: 1920, height: 1080 };
  if (res === "640x480") return { width: 640, height: 480 };
  return { width: 1280, height: 720 };
}

function drawTestBarsFrame(ctx: CanvasRenderingContext2D, w: number, h: number, label: string, t: number): void {
  const colors = ["#d8dce0", "#e6c94c", "#50c4cc", "#57c27c", "#c65dc4", "#cf4d4d", "#3d69c9"];
  const bw = w / colors.length;
  colors.forEach((c, i) => {
    ctx.fillStyle = c;
    ctx.fillRect(i * bw, 0, bw + 1, h * 0.68);
  });
  ctx.fillStyle = "#181d25";
  ctx.fillRect(0, h * 0.68, w, h * 0.32);

  // Moving timecode bar so operators can confirm live motion
  const sweep = ((t * 0.22) % 1) * (w - 40);
  ctx.fillStyle = "#7ec4aa";
  ctx.fillRect(20 + sweep, h * 0.68, 28, 6);

  ctx.fillStyle = "#edf2f7";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `700 ${Math.round(h * 0.068)}px Inter, system-ui, sans-serif`;
  ctx.fillText(label, w / 2, h * 0.8);

  const now = new Date().toLocaleTimeString([], { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
  ctx.fillStyle = "#8ecfb7";
  ctx.font = `600 ${Math.round(h * 0.045)}px ui-monospace, Menlo, monospace`;
  ctx.fillText(`TEST FEED · ${now}`, w / 2, h * 0.89);
}

/**
 * Shared multi-camera manager: keeps ONE live stream per camera slot across
 * Cameras, Live Desk, and Studio Mixer so switching scenes never locks or
 * drops physical USB cameras on Windows.
 */
export class CameraHub {
  private entries = new Map<string, LiveCameraEntry>();
  private devices: MediaDeviceInfo[] = [];
  private listeners = new Set<Listener>();
  private deviceChangeHandler: (() => void) | null = null;
  private onAudioStream?: (slotId: string, name: string, stream: MediaStream) => void;
  private onAudioRemove?: (slotId: string) => void;

  constructor() {
    if (typeof navigator !== "undefined" && navigator.mediaDevices?.addEventListener) {
      this.deviceChangeHandler = () => {
        void this.refreshDevices();
      };
      navigator.mediaDevices.addEventListener("devicechange", this.deviceChangeHandler);
    }
  }

  setAudioHooks(
    onAdd: (slotId: string, name: string, stream: MediaStream) => void,
    onRemove: (slotId: string) => void,
  ): void {
    this.onAudioStream = onAdd;
    this.onAudioRemove = onRemove;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }

  getDevices(): MediaDeviceInfo[] {
    return this.devices;
  }

  async refreshDevices(requestLabels = false): Promise<MediaDeviceInfo[]> {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) {
      return [];
    }
    try {
      if (requestLabels) {
        const perm = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        perm.getTracks().forEach((t) => t.stop());
      }
      const list = await navigator.mediaDevices.enumerateDevices();
      this.devices = list.filter((d) => d.kind === "videoinput");
      this.emit();
      return this.devices;
    } catch {
      const list = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      this.devices = list.filter((d) => d.kind === "videoinput");
      this.emit();
      return this.devices;
    }
  }

  getEntry(slotId: string): LiveCameraEntry | undefined {
    return this.entries.get(slotId);
  }

  getDrawSource(slotId: string): { source: CanvasImageSource; width: number; height: number } | null {
    const entry = this.entries.get(slotId);
    if (!entry || entry.status !== "live") return null;
    if (entry.canvas) {
      return { source: entry.canvas, width: entry.canvas.width, height: entry.canvas.height };
    }
    if (entry.video && entry.video.readyState >= 2 && entry.video.videoWidth > 0) {
      return { source: entry.video, width: entry.video.videoWidth, height: entry.video.videoHeight };
    }
    return null;
  }

  getActiveCount(): number {
    let n = 0;
    for (const e of this.entries.values()) {
      if (e.status === "live") n++;
    }
    return n;
  }

  async startSlot(slot: CameraSlot): Promise<void> {
    this.stopSlot(slot.id);
    const entry: LiveCameraEntry = {
      slotId: slot.id,
      stream: null,
      video: null,
      canvas: null,
      status: "starting",
      ptzCaps: {},
      ptzValues: { ...DEFAULT_PTZ_VALUES },
    };
    this.entries.set(slot.id, entry);
    this.emit();

    try {
      if (slot.kind === "test-bars") {
        const canvas = document.createElement("canvas");
        canvas.width = 1280;
        canvas.height = 720;
        const ctx = canvas.getContext("2d");
        const started = performance.now();
        if (ctx) {
          drawTestBarsFrame(ctx, canvas.width, canvas.height, slot.name, 0);
        }
        entry.canvas = canvas;
        entry.barsTimer = window.setInterval(() => {
          if (ctx) {
            drawTestBarsFrame(ctx, canvas.width, canvas.height, slot.name, (performance.now() - started) / 1000);
          }
        }, 125);
        // Optional captureStream so <video> elements also show it directly
        if (typeof canvas.captureStream === "function") {
          entry.stream = canvas.captureStream(15);
        }
        entry.status = "live";
        entry.activeLabel = "Color Bars Test Feed";
        this.emit();
        return;
      }

      if (slot.kind === "droidcam") {
        const url = buildDroidCamUrl(slot);
        if (!url) {
          throw new Error("Enter your phone's DroidCam IP address (e.g. 192.168.0.105) first.");
        }
        entry.mjpegUrl = url;
        entry.proxyUrl = toDroidCamProxyUrl(url) || undefined;
        entry.status = "live";
        entry.activeLabel = `DroidCam · ${url}`;
        this.emit();
        return;
      }

      if (slot.kind === "video-url") {
        if (!slot.mediaUrl?.trim()) {
          throw new Error("Paste a direct MP4 / WebM video URL or upload a video file first.");
        }
        const video = document.createElement("video");
        const url = slot.mediaUrl.trim();
        if (/^https?:\/\//i.test(url) && !url.startsWith(window.location.origin)) {
          video.crossOrigin = "anonymous";
        }
        video.src = url;
        video.loop = true;
        video.muted = !slot.includeAudio;
        video.playsInline = true;
        await video.play();
        entry.video = video;
        entry.status = "live";
        entry.activeLabel = "Video Loop / URL";
        this.emit();
        return;
      }

      if (slot.kind === "screen") {
        const stream = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: slot.fps ?? 30 } },
          audio: slot.includeAudio !== false,
        });
        const video = document.createElement("video");
        video.srcObject = stream;
        video.muted = true;
        video.playsInline = true;
        await video.play();
        entry.stream = stream;
        entry.video = video;
        entry.status = "live";
        entry.activeLabel = stream.getVideoTracks()[0]?.label || "Screen Share";
        if (stream.getAudioTracks().length > 0 && slot.includeAudio !== false) {
          this.onAudioStream?.(slot.id, `${slot.name} (Audio)`, stream);
        }
        stream.getVideoTracks()[0]?.addEventListener("ended", () => {
          this.stopSlot(slot.id);
        });
        this.emit();
        return;
      }

      // Physical Webcam / HDMI Capture Card
      const { width, height } = parseRes(slot.resolution);
      const videoConstraints: MediaTrackConstraints = {
        width: { ideal: width },
        height: { ideal: height },
        frameRate: { ideal: slot.fps ?? 30 },
        ...(slot.deviceId ? { deviceId: { exact: slot.deviceId } } : {}),
        pan: true,
        tilt: true,
        zoom: true,
      } as MediaTrackConstraints;

      const stream = await navigator.mediaDevices.getUserMedia({
        video: videoConstraints,
        audio: false,
      });
      const video = document.createElement("video");
      video.srcObject = stream;
      video.muted = true;
      video.playsInline = true;
      await video.play();

      const track = stream.getVideoTracks()[0];
      const caps = (track.getCapabilities?.() ?? {}) as MediaTrackCapabilities & PtzCapabilities;
      const sets = (track.getSettings?.() ?? {}) as MediaTrackSettings & Partial<PtzValues>;

      entry.stream = stream;
      entry.video = video;
      entry.status = "live";
      entry.activeLabel = track.label || slot.name;
      entry.ptzCaps = {
        pan: caps.pan,
        tilt: caps.tilt,
        zoom: caps.zoom,
        brightness: caps.brightness,
        contrast: caps.contrast,
        saturation: caps.saturation,
      };
      entry.ptzValues = {
        pan: sets.pan ?? 0,
        tilt: sets.tilt ?? 0,
        zoom: sets.zoom ?? caps.zoom?.min ?? 1,
        brightness: sets.brightness ?? 128,
        contrast: sets.contrast ?? 128,
        saturation: sets.saturation ?? 128,
      };
      track.addEventListener("ended", () => {
        this.stopSlot(slot.id);
      });
      // Refresh labels once camera permission is granted
      void this.refreshDevices(false);
      this.emit();
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.name === "NotReadableError"
            ? "Camera is already in use by another app or slot."
            : err.name === "NotAllowedError"
              ? "Camera permission denied by browser."
              : err.message
          : "Could not start camera.";
      entry.status = "error";
      entry.error = msg;
      this.emit();
      throw err;
    }
  }

  async applyControl(slotId: string, control: keyof PtzValues, value: number): Promise<void> {
    const entry = this.entries.get(slotId);
    const track = entry?.stream?.getVideoTracks()[0];
    if (!entry || !track) return;
    await track.applyConstraints({
      advanced: [{ [control]: value } as MediaTrackConstraintSet],
    });
    entry.ptzValues = { ...entry.ptzValues, [control]: value };
    this.emit();
  }

  stopSlot(slotId: string): void {
    const entry = this.entries.get(slotId);
    if (!entry) return;
    if (entry.barsTimer !== undefined) {
      window.clearInterval(entry.barsTimer);
    }
    entry.stream?.getTracks().forEach((t) => t.stop());
    if (entry.video) {
      entry.video.pause();
      entry.video.srcObject = null;
      entry.video.src = "";
    }
    this.onAudioRemove?.(slotId);
    this.entries.delete(slotId);
    this.emit();
  }

  dispose(): void {
    if (this.deviceChangeHandler && typeof navigator !== "undefined" && navigator.mediaDevices?.removeEventListener) {
      navigator.mediaDevices.removeEventListener("devicechange", this.deviceChangeHandler);
    }
    for (const id of Array.from(this.entries.keys())) {
      this.stopSlot(id);
    }
  }
}

export const cameraHub = new CameraHub();

