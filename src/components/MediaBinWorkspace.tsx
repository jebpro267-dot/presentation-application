import { useEffect, useRef, useState } from "react";
import { formatBytes } from "../state/storage";
import type { MediaAssetMeta } from "../types";

type MediaBinWorkspaceProps = {
  mediaAssets: MediaAssetMeta[];
  playingAudioIds: string[];
  onUploadMedia: (files: FileList) => Promise<void>;
  onDeleteMedia: (id: string) => Promise<void>;
  getMediaUrl: (id: string) => Promise<string | null>;
  onToggleAudioAsset: (asset: MediaAssetMeta) => Promise<void>;
  onStopAudioAsset: (id: string) => void;
  onApplyMediaToLiveSlide: (asset: MediaAssetMeta) => Promise<void>;
};

export function MediaBinWorkspace({
  mediaAssets,
  playingAudioIds,
  onUploadMedia,
  onDeleteMedia,
  getMediaUrl,
  onToggleAudioAsset,
  onStopAudioAsset,
  onApplyMediaToLiveSlide,
}: MediaBinWorkspaceProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState<"all" | "image" | "video" | "audio">("all");
  const [previewUrls, setPreviewUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const next: Record<string, string> = {};
      for (const a of mediaAssets) {
        if (a.kind === "image" || a.kind === "video") {
          const url = await getMediaUrl(a.id);
          if (url && !cancelled) next[a.id] = url;
        }
      }
      if (!cancelled) setPreviewUrls(next);
    })();
    return () => { cancelled = true; };
  }, [mediaAssets, getMediaUrl]);

  const visible = mediaAssets.filter((a) => filter === "all" || a.kind === filter);

  return (
    <div className="panel-card media-bin-page">
      <div className="panel-title">
        <div>
          <p className="eyebrow">PERSISTENT INDEXEDDB LIBRARY</p>
          <h2>Media Bin ({mediaAssets.length} assets)</h2>
        </div>
        <div className="btn-row">
          <div className="segmented-tabs inline-tabs">
            {(["all", "image", "video", "audio"] as const).map((f) => (
              <button key={f} className={filter === f ? "active" : ""} onClick={() => setFilter(f)}>
                {f === "all" ? "All" : f === "image" ? "Images" : f === "video" ? "Videos" : "Audio"}
              </button>
            ))}
          </div>
          <input
            ref={fileRef}
            className="visually-hidden"
            type="file"
            multiple
            accept="image/*,video/*,audio/*"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) void onUploadMedia(e.target.files);
              if (fileRef.current) fileRef.current.value = "";
            }}
          />
          <button className="button small primary" onClick={() => fileRef.current?.click()}>
            ＋ Upload Media
          </button>
        </div>
      </div>

      <p className="hint-note">
        Files stay stored locally in your browser&apos;s IndexedDB across reloads. Image and video backgrounds automatically re-link on reload. Audio clips route directly into the Studio Mixer.
      </p>

      <div className="media-cards large-grid">
        {visible.map((asset) => {
          const isPlaying = playingAudioIds.includes(asset.id);
          return (
            <div className={`media-tile ${isPlaying ? "is-playing" : ""}`} key={asset.id}>
              <div className="media-thumb">
                {asset.kind === "image" && previewUrls[asset.id] ? (
                  <img src={previewUrls[asset.id]} alt={asset.name} />
                ) : asset.kind === "video" && previewUrls[asset.id] ? (
                  <video src={previewUrls[asset.id]} muted playsInline preload="metadata" />
                ) : (
                  <span className={isPlaying ? "audio-pulse" : ""}>
                    {isPlaying ? "♫ PLAYING" : "♫ AUDIO"}
                  </span>
                )}
              </div>
              <div className="media-tile-info">
                <strong title={asset.name}>{asset.name}</strong>
                <small>{asset.kind.toUpperCase()} · {formatBytes(asset.size)}</small>
              </div>
              <div className="media-tile-actions">
                {asset.kind === "audio" ? (
                  <>
                    <button
                      className={`button small ${isPlaying ? "primary" : ""}`}
                      onClick={() => void onToggleAudioAsset(asset)}
                    >
                      {isPlaying ? "Pause" : "Play"}
                    </button>
                    {isPlaying && (
                      <button className="button small quiet" onClick={() => onStopAudioAsset(asset.id)}>
                        Stop
                      </button>
                    )}
                  </>
                ) : (
                  <button className="button small primary" onClick={() => void onApplyMediaToLiveSlide(asset)}>
                    Set Live BG
                  </button>
                )}
                <button className="button small quiet danger-text" onClick={() => void onDeleteMedia(asset.id)}>
                  Delete
                </button>
              </div>
            </div>
          );
        })}
        {visible.length === 0 && (
          <div className="empty-state">
            No {filter === "all" ? "media" : filter} assets uploaded yet. Click <strong>＋ Upload Media</strong> to add files.
          </div>
        )}
      </div>
    </div>
  );
}

