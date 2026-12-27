import type { RemoteCommand, StageState } from "../types";

const CHANNEL_NAME = "stagedesk-live-sync-v1";
const STORAGE_KEY = "stagedesk.liveState.v1";
const CMD_KEY = "stagedesk.remoteCmd.v1";

type StageListener = (state: StageState) => void;
type CommandListener = (cmd: RemoteCommand) => void;

const stageChannel =
  typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(CHANNEL_NAME) : null;

export function publishStageState(state: StageState): void {
  const stamped: StageState = { ...state, updatedAt: Date.now() };
  // 1. BroadcastChannel for instant multi-tab/multi-window web sync
  try {
    stageChannel?.postMessage({ kind: "stage", payload: stamped });
  } catch {
    // Ignore serialization limits for very large inline videos
  }
  // 2. localStorage persistence so newly opened windows hydrate immediately
  try {
    const compact = JSON.stringify(stamped);
    if (compact.length < 4_000_000) {
      localStorage.setItem(STORAGE_KEY, compact);
    }
  } catch {
    // Quota reached with embedded media; BroadcastChannel / IPC still delivers
  }
  // 3. Electron IPC (if running inside Electron desktop shell)
  if (window.stageDesk?.publishStage) {
    void window.stageDesk.publishStage(stamped).catch(() => undefined);
  }
  // 4. Optional local Node web server relay (/api/stage) for LAN phones & OBS Browser Source
  if (window.location.protocol.startsWith("http")) {
    void fetch("/api/stage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(stamped),
    }).catch(() => undefined);
  }
}

export function subscribeStageState(listener: StageListener): () => void {
  const cleanups: Array<() => void> = [];

  // Hydrate from localStorage first for instant frame on newly opened stage window
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      listener(JSON.parse(raw) as StageState);
    }
  } catch {
    // Ignore invalid cached payload
  }

  // BroadcastChannel listener
  if (stageChannel) {
    const onMessage = (event: MessageEvent) => {
      if (event.data?.kind === "stage" && event.data.payload) {
        listener(event.data.payload as StageState);
      }
    };
    stageChannel.addEventListener("message", onMessage);
    cleanups.push(() => stageChannel.removeEventListener("message", onMessage));
  }

  // Storage event fallback
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY && event.newValue) {
      try {
        listener(JSON.parse(event.newValue) as StageState);
      } catch {
        // Ignore
      }
    }
  };
  window.addEventListener("storage", onStorage);
  cleanups.push(() => window.removeEventListener("storage", onStorage));

  // Electron IPC listener
  if (window.stageDesk?.onStageUpdate) {
    cleanups.push(window.stageDesk.onStageUpdate(listener));
  }

  // Optional SSE stream from local Node web server (/api/stage/stream)
  let eventSource: EventSource | null = null;
  if (window.location.protocol.startsWith("http") && typeof EventSource !== "undefined") {
    try {
      eventSource = new EventSource("/api/stage/stream");
      eventSource.onmessage = (event) => {
        try {
          const parsed = JSON.parse(event.data) as StageState | null;
          if (parsed) listener(parsed);
        } catch {
          // Ignore malformed SSE frame
        }
      };
      eventSource.onerror = () => {
        // Static dev server without relay endpoint — close cleanly without noisy retries
        eventSource?.close();
      };
    } catch {
      eventSource?.close();
    }
  }
  if (eventSource) {
    cleanups.push(() => eventSource?.close());
  }

  return () => {
    for (const fn of cleanups) fn();
  };
}

export function sendRemoteCommand(cmd: RemoteCommand): void {
  try {
    stageChannel?.postMessage({ kind: "cmd", payload: cmd, nonce: Math.random() });
  } catch {
    // Ignore
  }
  try {
    localStorage.setItem(CMD_KEY, JSON.stringify({ cmd, ts: Date.now(), n: Math.random() }));
  } catch {
    // Ignore
  }
  if (window.location.protocol.startsWith("http")) {
    void fetch("/api/command", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(cmd),
    }).catch(() => undefined);
  }
}

export function subscribeRemoteCommands(listener: CommandListener): () => void {
  const cleanups: Array<() => void> = [];
  if (stageChannel) {
    const onMessage = (event: MessageEvent) => {
      if (event.data?.kind === "cmd" && event.data.payload) {
        listener(event.data.payload as RemoteCommand);
      }
    };
    stageChannel.addEventListener("message", onMessage);
    cleanups.push(() => stageChannel.removeEventListener("message", onMessage));
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key === CMD_KEY && event.newValue) {
      try {
        const data = JSON.parse(event.newValue) as { cmd?: RemoteCommand };
        if (data.cmd) listener(data.cmd);
      } catch {
        // Ignore
      }
    }
  };
  window.addEventListener("storage", onStorage);
  cleanups.push(() => window.removeEventListener("storage", onStorage));

  let eventSource: EventSource | null = null;
  if (window.location.protocol.startsWith("http") && typeof EventSource !== "undefined") {
    try {
      eventSource = new EventSource("/api/command/stream");
      eventSource.onmessage = (event) => {
        try {
          const parsed = JSON.parse(event.data) as RemoteCommand | null;
          if (parsed) listener(parsed);
        } catch {
          // Ignore
        }
      };
      eventSource.onerror = () => eventSource?.close();
    } catch {
      eventSource?.close();
    }
  }
  if (eventSource) {
    cleanups.push(() => eventSource?.close());
  }

  return () => {
    for (const fn of cleanups) fn();
  };
}

export function openStageWindow(mode: "audience" | "monitor" | "obs" | "program" | "remote"): Window | null {
  const url = new URL(window.location.href);
  url.searchParams.set("stage", mode);
  const features =
    mode === "audience" || mode === "program"
      ? "popup=yes,width=1280,height=720"
      : mode === "remote"
        ? "popup=yes,width=430,height=840"
        : "popup=yes,width=1180,height=680";
  return window.open(url.toString(), `stagedesk-${mode}`, features);
}

export function getStageUrl(mode: "audience" | "monitor" | "obs" | "program" | "remote"): string {
  const url = new URL(window.location.href);
  url.searchParams.set("stage", mode);
  return url.toString();
}

