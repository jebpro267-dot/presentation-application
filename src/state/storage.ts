import type { MediaAssetMeta, Project } from "../types";

const DB_NAME = "stagedesk-db";
const DB_VERSION = 1;
const STORE_PROJECTS = "projects";
const STORE_MEDIA_META = "mediaMeta";
const STORE_MEDIA_BLOBS = "mediaBlobs";
const ACTIVE_PROJECT_KEY = "stagedesk.activeProjectId";

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_MEDIA_META)) {
        db.createObjectStore(STORE_MEDIA_META, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_MEDIA_BLOBS)) {
        db.createObjectStore(STORE_MEDIA_BLOBS);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB unavailable"));
  });
  return dbPromise;
}

export async function saveProjectToDb(project: Project): Promise<void> {
  const id = project.id || "default-project";
  const record: Project = { ...project, id, updatedAt: Date.now() };
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PROJECTS, "readwrite");
      tx.objectStore(STORE_PROJECTS).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    localStorage.setItem(ACTIVE_PROJECT_KEY, id);
  } catch {
    // Fallback for restricted storage contexts
    try {
      localStorage.setItem(`stagedesk.project.${id}`, JSON.stringify(record));
      localStorage.setItem(ACTIVE_PROJECT_KEY, id);
    } catch {
      // Ignore quota failures during fallback
    }
  }
}

export async function listProjectsFromDb(): Promise<Project[]> {
  try {
    const db = await openDb();
    const items = await new Promise<Project[]>((resolve, reject) => {
      const tx = db.transaction(STORE_PROJECTS, "readonly");
      const req = tx.objectStore(STORE_PROJECTS).getAll();
      req.onsuccess = () => resolve((req.result as Project[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    return items.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  } catch {
    return [];
  }
}

export async function loadActiveProjectFromDb(): Promise<Project | null> {
  const activeId = localStorage.getItem(ACTIVE_PROJECT_KEY);
  try {
    const db = await openDb();
    if (activeId) {
      const found = await new Promise<Project | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE_PROJECTS, "readonly");
        const req = tx.objectStore(STORE_PROJECTS).get(activeId);
        req.onsuccess = () => resolve(req.result as Project | undefined);
        req.onerror = () => reject(req.error);
      });
      if (found) return found;
    }
    const all = await listProjectsFromDb();
    return all[0] ?? null;
  } catch {
    if (activeId) {
      const raw = localStorage.getItem(`stagedesk.project.${activeId}`);
      if (raw) {
        try {
          return JSON.parse(raw) as Project;
        } catch {
          return null;
        }
      }
    }
    return null;
  }
}

export async function deleteProjectFromDb(id: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PROJECTS, "readwrite");
      tx.objectStore(STORE_PROJECTS).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    localStorage.removeItem(`stagedesk.project.${id}`);
  }
}

export async function saveMediaAsset(
  file: File,
  tags: string[] = [],
): Promise<{ meta: MediaAssetMeta; objectUrl: string }> {
  const kind: MediaAssetMeta["kind"] = file.type.startsWith("video/")
    ? "video"
    : file.type.startsWith("audio/")
      ? "audio"
      : "image";
  const meta: MediaAssetMeta = {
    id: crypto.randomUUID(),
    name: file.name,
    kind,
    mimeType: file.type || `${kind}/*`,
    size: file.size,
    createdAt: Date.now(),
    tags,
  };
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_MEDIA_META, STORE_MEDIA_BLOBS], "readwrite");
    tx.objectStore(STORE_MEDIA_META).put(meta);
    tx.objectStore(STORE_MEDIA_BLOBS).put(file, meta.id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  return { meta, objectUrl: URL.createObjectURL(file) };
}

export async function listMediaAssets(): Promise<MediaAssetMeta[]> {
  try {
    const db = await openDb();
    const items = await new Promise<MediaAssetMeta[]>((resolve, reject) => {
      const tx = db.transaction(STORE_MEDIA_META, "readonly");
      const req = tx.objectStore(STORE_MEDIA_META).getAll();
      req.onsuccess = () => resolve((req.result as MediaAssetMeta[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    return items.sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

const urlCache = new Map<string, string>();

export async function getMediaObjectUrl(id: string): Promise<string | null> {
  if (urlCache.has(id)) return urlCache.get(id)!;
  try {
    const db = await openDb();
    const blob = await new Promise<Blob | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_MEDIA_BLOBS, "readonly");
      const req = tx.objectStore(STORE_MEDIA_BLOBS).get(id);
      req.onsuccess = () => resolve(req.result as Blob | undefined);
      req.onerror = () => reject(req.error);
    });
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    urlCache.set(id, url);
    return url;
  } catch {
    return null;
  }
}

export async function deleteMediaAsset(id: string): Promise<void> {
  const cached = urlCache.get(id);
  if (cached) {
    URL.revokeObjectURL(cached);
    urlCache.delete(id);
  }
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_MEDIA_META, STORE_MEDIA_BLOBS], "readwrite");
    tx.objectStore(STORE_MEDIA_META).delete(id);
    tx.objectStore(STORE_MEDIA_BLOBS).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

