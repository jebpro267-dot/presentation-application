import { OBSWebSocket } from "obs-websocket-js";
import { useCallback, useEffect, useRef, useState } from "react";
import { getStageUrl } from "../state/stageSync";

type ObsScene = { name: string; uuid: string };
type ObsSceneSource = { id: number; name: string; enabled: boolean; kind: string };
type ObsAudioInput = { name: string; volume: number; muted: boolean; meter: number };
type ObsFilter = { name: string; kind: string; enabled: boolean };
type ObsStats = { fps: number; cpu: number; memMb: number; skippedFrames: number; totalFrames: number };

type ObsBridgeWorkspaceProps = {
  visible: boolean;
  onConnectionChange: (connected: boolean) => void;
  onNotify: (msg: string) => void;
};

export function ObsBridgeWorkspace({
  visible,
  onConnectionChange,
  onNotify,
}: ObsBridgeWorkspaceProps) {
  const clientRef = useRef<OBSWebSocket | null>(null);
  const [server, setServer] = useState(
    () => localStorage.getItem("stagedesk.obs.server") ?? "ws://127.0.0.1:4455",
  );
  const [password, setPassword] = useState("");
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState("");

  const [scenes, setScenes] = useState<ObsScene[]>([]);
  const [currentScene, setCurrentScene] = useState("");
  const [previewScene, setPreviewScene] = useState("");
  const [studioMode, setStudioMode] = useState(false);
  const [sources, setSources] = useState<ObsSceneSource[]>([]);
  const [selectedSourceName, setSelectedSourceName] = useState("");
  const [filters, setFilters] = useState<ObsFilter[]>([]);
  const [filterKind, setFilterKind] = useState("color_filter_v2");
  const [newFilterName, setNewFilterName] = useState("");

  const [inputKinds, setInputKinds] = useState<string[]>([]);
  const [newInputKind, setNewInputKind] = useState("");
  const [newInputName, setNewInputName] = useState("");

  const [streamActive, setStreamActive] = useState(false);
  const [streamTimecode, setStreamTimecode] = useState("");
  const [recordActive, setRecordActive] = useState(false);
  const [recordPaused, setRecordPaused] = useState(false);
  const [recordTimecode, setRecordTimecode] = useState("");
  const [vcamActive, setVcamActive] = useState(false);
  const [replayActive, setReplayActive] = useState(false);

  const [audioInputs, setAudioInputs] = useState<ObsAudioInput[]>([]);
  const [transitions, setTransitions] = useState<string[]>([]);
  const [transitionName, setTransitionName] = useState("");
  const [transitionDuration, setTransitionDuration] = useState(300);
  const [profiles, setProfiles] = useState<string[]>([]);
  const [currentProfile, setCurrentProfile] = useState("");
  const [collections, setCollections] = useState<string[]>([]);
  const [currentCollection, setCurrentCollection] = useState("");
  const [stats, setStats] = useState<ObsStats | null>(null);

  const refreshFilters = useCallback(async (client: OBSWebSocket, sourceName: string) => {
    if (!sourceName) {
      setFilters([]);
      return;
    }
    try {
      const res = await client.call("GetSourceFilterList", { sourceName });
      const list = Array.isArray(res.filters) ? res.filters : [];
      setFilters(
        list.map((f) => {
          const obj = f as Record<string, unknown>;
          return {
            name: String(obj.filterName ?? ""),
            kind: String(obj.filterKind ?? ""),
            enabled: Boolean(obj.filterEnabled),
          };
        }),
      );
    } catch {
      setFilters([]);
    }
  }, []);

  const refreshSceneItems = useCallback(async (client: OBSWebSocket, sceneName: string) => {
    if (!sceneName) {
      setSources([]);
      return;
    }
    const res = await client.call("GetSceneItemList", { sceneName });
    const items = Array.isArray(res.sceneItems) ? res.sceneItems : [];
    const parsed = items.flatMap((entry) => {
      if (entry && typeof entry === "object") {
        const e = entry as Record<string, unknown>;
        if (typeof e.sceneItemId === "number" && typeof e.sourceName === "string") {
          return [{
            id: e.sceneItemId,
            name: e.sourceName,
            enabled: Boolean(e.sceneItemEnabled),
            kind: typeof e.sourceKind === "string" ? e.sourceKind : "source",
          }];
        }
      }
      return [];
    });
    setSources(parsed);
  }, []);

  const refreshAll = useCallback(async (client: OBSWebSocket) => {
    const [
      sceneRes,
      streamRes,
      recRes,
      kindRes,
      transRes,
      curTrans,
      studioRes,
      profRes,
      colRes,
      inputRes,
      statRes,
    ] = await Promise.all([
      client.call("GetSceneList"),
      client.call("GetStreamStatus"),
      client.call("GetRecordStatus"),
      client.call("GetInputKindList", { unversioned: true }),
      client.call("GetSceneTransitionList"),
      client.call("GetCurrentSceneTransition"),
      client.call("GetStudioModeEnabled"),
      client.call("GetProfileList"),
      client.call("GetSceneCollectionList"),
      client.call("GetInputList"),
      client.call("GetStats"),
    ]);

    const parsedScenes: ObsScene[] = Array.isArray(sceneRes.scenes)
      ? sceneRes.scenes.flatMap((s) => {
          const obj = s as Record<string, unknown>;
          return typeof obj.sceneName === "string" && typeof obj.sceneUuid === "string"
            ? [{ name: obj.sceneName, uuid: obj.sceneUuid }]
            : [];
        })
      : [];
    setScenes(parsedScenes);
    const pgmName = sceneRes.currentProgramSceneName ?? "";
    setCurrentScene(pgmName);
    setPreviewScene(sceneRes.currentPreviewSceneName ?? pgmName);
    setStudioMode(studioRes.studioModeEnabled);

    setStreamActive(streamRes.outputActive);
    setStreamTimecode(streamRes.outputTimecode);
    setRecordActive(recRes.outputActive);
    setRecordPaused(recRes.outputPaused);
    setRecordTimecode(recRes.outputTimecode);

    setInputKinds(kindRes.inputKinds);
    setNewInputKind((c) => (c && kindRes.inputKinds.includes(c) ? c : kindRes.inputKinds[0] ?? ""));

    setTransitions(
      Array.isArray(transRes.transitions)
        ? transRes.transitions.map((t) => String((t as Record<string, unknown>).transitionName ?? "")).filter(Boolean)
        : [],
    );
    setTransitionName(curTrans.transitionName);
    setTransitionDuration(curTrans.transitionDuration);

    setProfiles(profRes.profiles);
    setCurrentProfile(profRes.currentProfileName);
    setCollections(colRes.sceneCollections);
    setCurrentCollection(colRes.currentSceneCollectionName);

    setStats({
      fps: Number(statRes.activeFps?.toFixed(1) ?? 0),
      cpu: Number(statRes.cpuUsage?.toFixed(1) ?? 0),
      memMb: Math.round(statRes.memoryUsage ?? 0),
      skippedFrames: statRes.renderSkippedFrames ?? 0,
      totalFrames: statRes.renderTotalFrames ?? 0,
    });

    // Optional Virtual Cam / Replay status
    client.call("GetVirtualCamStatus").then((r) => setVcamActive(r.outputActive)).catch(() => undefined);
    client.call("GetReplayBufferStatus").then((r) => setReplayActive(r.outputActive)).catch(() => undefined);

    // Fetch all audio-capable inputs
    const allInputs = Array.isArray(inputRes.inputs) ? inputRes.inputs : [];
    const audioRows: ObsAudioInput[] = [];
    await Promise.all(
      allInputs.map(async (inp) => {
        const obj = inp as Record<string, unknown>;
        const name = String(obj.inputName ?? "");
        if (!name) return;
        try {
          const [mute, vol] = await Promise.all([
            client.call("GetInputMute", { inputName: name }),
            client.call("GetInputVolume", { inputName: name }),
          ]);
          audioRows.push({
            name,
            muted: mute.inputMuted,
            volume: Math.max(0, Math.min(2, vol.inputVolumeMul)),
            meter: 0,
          });
        } catch {
          // Non-audio input
        }
      }),
    );
    setAudioInputs(audioRows);
    await refreshSceneItems(client, pgmName);
  }, [refreshSceneItems]);

  useEffect(() => {
    if (!connected || !clientRef.current) return;
    const id = window.setInterval(() => {
      clientRef.current?.call("GetStats").then((statRes) => {
        setStats({
          fps: Number(statRes.activeFps?.toFixed(1) ?? 0),
          cpu: Number(statRes.cpuUsage?.toFixed(1) ?? 0),
          memMb: Math.round(statRes.memoryUsage ?? 0),
          skippedFrames: statRes.renderSkippedFrames ?? 0,
          totalFrames: statRes.renderTotalFrames ?? 0,
        });
      }).catch(() => undefined);
    }, 2000);
    return () => window.clearInterval(id);
  }, [connected]);

  useEffect(() => {
    if (connected && clientRef.current && selectedSourceName) {
      void refreshFilters(clientRef.current, selectedSourceName);
    }
  }, [connected, selectedSourceName, refreshFilters]);

  useEffect(
    () => () => {
      const c = clientRef.current;
      clientRef.current = null;
      if (c?.identified) void c.disconnect();
    },
    [],
  );

  const connect = async () => {
    let url: URL;
    try {
      url = new URL(server);
    } catch {
      setError("Enter a valid OBS WebSocket URL (e.g. ws://127.0.0.1:4455).");
      return;
    }
    const isLoopback = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname.toLowerCase());
    if (url.protocol === "ws:" && !isLoopback) {
      setError("Use wss:// for remote OBS hosts. Plain ws:// is only allowed on localhost.");
      return;
    }

    setConnecting(true);
    setError("");
    const client = new OBSWebSocket();
    try {
      // Subscribe to all standard events + InputVolumeMeters (bit 16)
      await client.connect(url.toString(), password || undefined, {
        eventSubscriptions: ((1 << 11) - 1) | (1 << 16),
      });
      clientRef.current = client;
      setConnected(true);
      onConnectionChange(true);
      setPassword("");
      localStorage.setItem("stagedesk.obs.server", url.toString());
      await refreshAll(client);
      onNotify("Connected to OBS Studio WebSocket.");

      client.on("CurrentProgramSceneChanged", (ev) => {
        setCurrentScene(ev.sceneName);
        void refreshSceneItems(client, ev.sceneName).catch(() => undefined);
      });
      client.on("CurrentPreviewSceneChanged", (ev) => setPreviewScene(ev.sceneName));
      client.on("InputVolumeMeters", (ev) => {
        if (!Array.isArray(ev.inputs)) return;
        const map = new Map<string, number>();
        for (const row of ev.inputs) {
          const obj = row as Record<string, unknown>;
          const name = String(obj.inputName ?? "");
          const levels = obj.inputLevelsMul;
          if (name && Array.isArray(levels) && levels.length > 0) {
            const first = levels[0];
            const peak = Array.isArray(first) ? Number(first[1] ?? first[0] ?? 0) : 0;
            map.set(name, Math.min(1, peak));
          }
        }
        if (map.size > 0) {
          setAudioInputs((curr) =>
            curr.map((ch) => (map.has(ch.name) ? { ...ch, meter: map.get(ch.name)! } : ch)),
          );
        }
      });
      client.on("ConnectionClosed", () => {
        if (clientRef.current === client) {
          clientRef.current = null;
          setConnected(false);
          onConnectionChange(false);
          onNotify("OBS Studio disconnected.");
        }
      });
    } catch (err) {
      await client.disconnect().catch(() => undefined);
      setError(`Could not connect to OBS: ${err instanceof Error ? err.message : "Failed"}`);
    } finally {
      setConnecting(false);
    }
  };

  const disconnect = async () => {
    const c = clientRef.current;
    clientRef.current = null;
    setConnected(false);
    onConnectionChange(false);
    if (c) await c.disconnect().catch(() => undefined);
  };

  const run = async (fn: (client: OBSWebSocket) => Promise<unknown>, okMsg?: string) => {
    const c = clientRef.current;
    if (!c) return;
    setError("");
    try {
      await fn(c);
      await refreshAll(c);
      if (okMsg) onNotify(okMsg);
    } catch (err) {
      setError(`OBS command failed: ${err instanceof Error ? err.message : "Error"}`);
    }
  };

  const addStageDeskBrowserSource = async () => {
    const electronUrl = await window.stageDesk?.getPresentationBrowserSourceUrl().catch(() => "");
    const targetUrl = electronUrl || getStageUrl("obs");
    await run(
      (c) =>
        c.call("CreateInput", {
          sceneName: currentScene,
          inputName: "StageDesk Slide Output",
          inputKind: "browser_source",
          inputSettings: { url: targetUrl, width: 1920, height: 1080, fps: 30 },
        }),
      `Added StageDesk Browser Source pointing to ${targetUrl}`,
    );
  };

  return (
    <div className={`obs-shell ${visible ? "" : "workspace-hidden"}`}>
      <div className="panel-card obs-connect-card">
        <div className="obs-intro">
          <div>
            <p className="eyebrow">EXTERNAL OBS STUDIO 28+ WEBSOCKET BRIDGE</p>
            <h2>Full OBS Remote Control</h2>
            <p>
              Control scenes, Studio Mode transitions, filters, profiles, scene collections, virtual camera, replay buffer, live volume meters, and streaming/recording on a running OBS Studio instance.
            </p>
          </div>
          <span className={`connection-pill ${connected ? "connected" : ""}`}>
            <i /> {connected ? "CONNECTED" : "DISCONNECTED"}
          </span>
        </div>

        {!connected ? (
          <div className="connection-form">
            <label>
              <span>OBS WEBSOCKET ADDRESS</span>
              <input value={server} onChange={(e) => setServer(e.target.value)} placeholder="ws://127.0.0.1:4455" />
            </label>
            <label>
              <span>PASSWORD (NOT STORED)</span>
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Optional on localhost" />
            </label>
            <button className="button primary" disabled={connecting} onClick={() => void connect()}>
              {connecting ? "Connecting…" : "Connect OBS"}
            </button>
          </div>
        ) : (
          <div className="obs-connected-bar">
            <div className="btn-row">
              <span className="status-dot green" />
              <code>{server}</code>
              {stats && (
                <span className="obs-stats-chip">
                  {stats.fps} fps · CPU {stats.cpu}% · {stats.memMb} MB · Skip {stats.skippedFrames}/{stats.totalFrames}
                </span>
              )}
            </div>
            <div className="btn-row">
              <select
                aria-label="OBS Profile"
                value={currentProfile}
                onChange={(e) => void run((c) => c.call("SetCurrentProfile", { profileName: e.target.value }))}
              >
                {profiles.map((p) => <option key={p} value={p}>Profile: {p}</option>)}
              </select>
              <select
                aria-label="OBS Scene Collection"
                value={currentCollection}
                onChange={(e) => void run((c) => c.call("SetCurrentSceneCollection", { sceneCollectionName: e.target.value }))}
              >
                {collections.map((col) => <option key={col} value={col}>Collection: {col}</option>)}
              </select>
              <button className="button small quiet" onClick={() => void disconnect()}>Disconnect</button>
            </div>
          </div>
        )}
        {error && <p className="camera-error" role="alert">{error}</p>}
      </div>

      {connected && (
        <>
          <div className="obs-outputs-row">
            <div className="panel-card obs-out-card">
              <div><small className="eyebrow">STREAM</small><strong>{streamActive ? `Live ${streamTimecode}` : "Offline"}</strong></div>
              <button className={`button small ${streamActive ? "danger" : "primary"}`} onClick={() => void run((c) => c.call(streamActive ? "StopStream" : "StartStream"))}>
                {streamActive ? "Stop" : "Start"}
              </button>
            </div>
            <div className="panel-card obs-out-card">
              <div><small className="eyebrow">RECORDING</small><strong>{recordActive ? `${recordPaused ? "Paused" : "Rec"} ${recordTimecode}` : "Stopped"}</strong></div>
              <div className="btn-row">
                {recordActive && (
                  <button className="button small quiet" onClick={() => void run((c) => c.call("ToggleRecordPause"))}>
                    {recordPaused ? "Resume" : "Pause"}
                  </button>
                )}
                <button className={`button small ${recordActive ? "danger" : "primary"}`} onClick={() => void run((c) => c.call(recordActive ? "StopRecord" : "StartRecord"))}>
                  {recordActive ? "Stop" : "Start"}
                </button>
              </div>
            </div>
            <div className="panel-card obs-out-card">
              <div><small className="eyebrow">VIRTUAL CAM</small><strong>{vcamActive ? "Active" : "Off"}</strong></div>
              <button className={`button small ${vcamActive ? "danger" : "quiet"}`} onClick={() => void run((c) => c.call("ToggleVirtualCam"))}>
                {vcamActive ? "Stop" : "Start"}
              </button>
            </div>
            <div className="panel-card obs-out-card">
              <div><small className="eyebrow">REPLAY BUFFER</small><strong>{replayActive ? "Buffering" : "Off"}</strong></div>
              <div className="btn-row">
                {replayActive && (
                  <button className="button small" onClick={() => void run((c) => c.call("SaveReplayBuffer"), "Saved OBS replay buffer.")}>Save</button>
                )}
                <button className={`button small ${replayActive ? "danger" : "quiet"}`} onClick={() => void run((c) => c.call("ToggleReplayBuffer"))}>
                  {replayActive ? "Stop" : "Start"}
                </button>
              </div>
            </div>
          </div>

          <div className="obs-main-grid">
            {/* Scenes & Studio Mode */}
            <section className="panel-card">
              <div className="strip-header">
                <strong>SCENES &amp; TRANSITIONS</strong>
                <button className={`button small ${studioMode ? "primary" : "quiet"}`} onClick={() => void run((c) => c.call("SetStudioModeEnabled", { studioModeEnabled: !studioMode }))}>
                  Studio {studioMode ? "On" : "Off"}
                </button>
              </div>
              <div className="obs-scene-list">
                {scenes.map((sc) => (
                  <div
                    key={sc.uuid}
                    className={`obs-scene ${sc.name === currentScene ? "selected" : ""} ${studioMode && sc.name === previewScene ? "preview-sel" : ""}`}
                    onClick={() =>
                      void run((c) =>
                        studioMode
                          ? c.call("SetCurrentPreviewScene", { sceneUuid: sc.uuid })
                          : c.call("SetCurrentProgramScene", { sceneUuid: sc.uuid }),
                      )
                    }
                  >
                    <span>{sc.name}</span>
                    {sc.name === currentScene && <span className="tally-pgm">PGM</span>}
                    {studioMode && sc.name === previewScene && sc.name !== currentScene && <span className="tally-pvw">PVW</span>}
                    <button
                      className="icon-mini danger-text"
                      title={`Remove OBS scene "${sc.name}"`}
                      onClick={(e) => {
                        e.stopPropagation();
                        void run((c) => c.call("RemoveScene", { sceneUuid: sc.uuid }), `Removed OBS scene ${sc.name}.`);
                      }}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
              <div className="transition-controls">
                <select value={transitionName} onChange={(e) => void run((c) => c.call("SetCurrentSceneTransition", { transitionName: e.target.value }))}>
                  {transitions.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
                <input
                  type="number"
                  min={50}
                  max={20000}
                  step={50}
                  value={transitionDuration}
                  onChange={(e) => setTransitionDuration(Number(e.target.value) || 300)}
                  onBlur={() => void run((c) => c.call("SetCurrentSceneTransitionDuration", { transitionDuration }))}
                />
                {studioMode && (
                  <button className="button small primary" onClick={() => void run((c) => c.call("TriggerStudioModeTransition"), "Transition triggered.")}>
                    Transition →
                  </button>
                )}
              </div>
            </section>

            {/* Scene Sources + Filters */}
            <section className="panel-card">
              <div className="strip-header">
                <strong>SOURCES · {currentScene}</strong>
                <button className="button small primary" onClick={() => void addStageDeskBrowserSource()}>
                  ＋ StageDesk Slides
                </button>
              </div>
              <div className="obs-source-add">
                <select value={newInputKind} onChange={(e) => setNewInputKind(e.target.value)}>
                  {inputKinds.map((k) => <option key={k} value={k}>{k}</option>)}
                </select>
                <input placeholder="Source name" value={newInputName} onChange={(e) => setNewInputName(e.target.value)} />
                <button
                  className="button small primary"
                  onClick={() => {
                    const trimmed = newInputName.trim();
                    if (!trimmed || !newInputKind || !currentScene) {
                      setError("Select a source type, enter a source name, and ensure a scene is active.");
                      return;
                    }
                    void run(
                      (c) => c.call("CreateInput", { sceneName: currentScene, inputName: trimmed, inputKind: newInputKind }),
                      `Added ${trimmed}.`,
                    ).then(() => setNewInputName(""));
                  }}
                >
                  ＋ Add
                </button>
              </div>
              <div className="dock-list compact-dock">
                {sources.map((src) => (
                  <div
                    key={src.id}
                    className={`source-row ${selectedSourceName === src.name ? "selected" : ""}`}
                    onClick={() => setSelectedSourceName(src.name)}
                  >
                    <span className="source-row-label">
                      <strong>{src.name}</strong>
                      <small>{src.kind}</small>
                    </span>
                    <div className="source-row-btns" onClick={(e) => e.stopPropagation()}>
                      <button
                        className={`button small ${src.enabled ? "primary" : "quiet"}`}
                        onClick={() => void run((c) => c.call("SetSceneItemEnabled", { sceneName: currentScene, sceneItemId: src.id, sceneItemEnabled: !src.enabled }))}
                      >
                        {src.enabled ? "On" : "Off"}
                      </button>
                      <button
                        className="button small quiet danger-text"
                        onClick={() => void run((c) => c.call("RemoveSceneItem", { sceneName: currentScene, sceneItemId: src.id }))}
                      >
                        ×
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Source Filters */}
              {selectedSourceName && (
                <div className="obs-filters-box">
                  <div className="strip-header">
                    <strong>FILTERS · {selectedSourceName}</strong>
                  </div>
                  <div className="obs-source-add">
                    <input value={filterKind} onChange={(e) => setFilterKind(e.target.value)} placeholder="Filter kind (e.g. color_filter_v2)" />
                    <input value={newFilterName} onChange={(e) => setNewFilterName(e.target.value)} placeholder="Filter name" />
                    <button
                      className="button small"
                      onClick={() =>
                        void run((c) =>
                          c.call("CreateSourceFilter", {
                            sourceName: selectedSourceName,
                            filterName: newFilterName.trim() || filterKind,
                            filterKind,
                          }),
                        ).then(() => {
                          setNewFilterName("");
                          if (clientRef.current) void refreshFilters(clientRef.current, selectedSourceName);
                        })
                      }
                    >
                      ＋ Filter
                    </button>
                  </div>
                  {filters.map((f) => (
                    <div className="obs-source-row" key={f.name}>
                      <span className="obs-source-name"><strong>{f.name}</strong><small>{f.kind}</small></span>
                      <button
                        className={`button small ${f.enabled ? "primary" : "quiet"}`}
                        onClick={() =>
                          void run((c) =>
                            c.call("SetSourceFilterEnabled", {
                              sourceName: selectedSourceName,
                              filterName: f.name,
                              filterEnabled: !f.enabled,
                            }),
                          ).then(() => clientRef.current && refreshFilters(clientRef.current, selectedSourceName))
                        }
                      >
                        {f.enabled ? "On" : "Off"}
                      </button>
                      <button
                        className="button small quiet danger-text"
                        onClick={() =>
                          void run((c) => c.call("RemoveSourceFilter", { sourceName: selectedSourceName, filterName: f.name })).then(
                            () => clientRef.current && refreshFilters(clientRef.current, selectedSourceName),
                          )
                        }
                      >
                        ×
                      </button>
                    </div>
                  ))}
                  {filters.length === 0 && <p className="hint-note">No filters on this source.</p>}
                </div>
              )}
            </section>

            {/* OBS Full Audio Mixer with live meters */}
            <section className="panel-card obs-mixer-span">
              <div className="strip-header">
                <strong>OBS AUDIO MIXER ({audioInputs.length} CHANNELS)</strong>
              </div>
              <div className="obs-audio-grid">
                {audioInputs.map((ch) => (
                  <div className="mixer-channel" key={ch.name}>
                    <div className="mixer-head">
                      <strong>{ch.name}</strong>
                      <span className="db-readout">{Math.round(ch.volume * 100)}%</span>
                    </div>
                    <div className="vu-meter">
                      <div className="vu-fill" style={{ width: `${Math.min(100, ch.meter * 100)}%` }} />
                    </div>
                    <div className="mixer-controls">
                      <button
                        className={`button small ${ch.muted ? "danger" : "quiet"}`}
                        onClick={() => void run((c) => c.call("SetInputMute", { inputName: ch.name, inputMuted: !ch.muted }))}
                      >
                        {ch.muted ? "Muted" : "Mute"}
                      </button>
                      <input
                        type="range"
                        min={0}
                        max={2}
                        step={0.02}
                        value={ch.volume}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          setAudioInputs((curr) => curr.map((x) => (x.name === ch.name ? { ...x, volume: v } : x)));
                        }}
                        onMouseUp={(e) =>
                          void run((c) => c.call("SetInputVolume", { inputName: ch.name, inputVolumeMul: Number(e.currentTarget.value) }))
                        }
                        onTouchEnd={(e) =>
                          void run((c) => c.call("SetInputVolume", { inputName: ch.name, inputVolumeMul: Number(e.currentTarget.value) }))
                        }
                        onKeyUp={(e) =>
                          void run((c) => c.call("SetInputVolume", { inputName: ch.name, inputVolumeMul: Number(e.currentTarget.value) }))
                        }
                      />
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
}

