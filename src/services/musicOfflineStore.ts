import type { MusicGenre, MusicTrack } from '../data/musicCatalog';

const DB_NAME = 'folio_music_offline_v1';
const DB_VERSION = 2;
const STORE_NAME = 'tracks';
const META_STORE_NAME = 'track_meta';

export interface OfflineTrackMeta {
  id: string;
  title: string;
  artist: string;
  genre: MusicGenre;
  sizeBytes: number;
  savedAt: number;
  mimeType: string;
}

interface StoredOfflineTrack extends OfflineTrackMeta {
  blob: Blob;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function isIndexedDbSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function openOfflineDb(): Promise<IDBDatabase | null> {
  if (!isIndexedDbSupported()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    let settled = false;
    const finish = (db: IDBDatabase | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(db);
    };
    const timer = window.setTimeout(() => {
      dbPromise = null;
      finish(null);
    }, 10000);

    try {
      const request = window.indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(META_STORE_NAME)) {
          db.createObjectStore(META_STORE_NAME, { keyPath: 'id' });
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          try {
            db.close();
          } catch {
            // ignore
          }
          dbPromise = null;
        };
        finish(db);
      };
      request.onerror = () => {
        dbPromise = null;
        finish(null);
      };
      request.onblocked = () => {
        dbPromise = null;
        finish(null);
      };
    } catch {
      dbPromise = null;
      finish(null);
    }
  });

  return dbPromise;
}

function extractMeta(row: Partial<StoredOfflineTrack> | undefined): OfflineTrackMeta | null {
  if (!row || typeof row.id !== 'string') return null;
  return {
    id: row.id,
    title: typeof row.title === 'string' ? row.title : 'Untitled Track',
    artist: typeof row.artist === 'string' ? row.artist : 'Unknown Artist',
    genre: row.genre as MusicGenre,
    sizeBytes: typeof row.sizeBytes === 'number' ? row.sizeBytes : 0,
    savedAt: typeof row.savedAt === 'number' ? row.savedAt : 0,
    mimeType: typeof row.mimeType === 'string' ? row.mimeType : 'audio/mpeg',
  };
}

function hasStoredBlob(row: Partial<StoredOfflineTrack> | undefined): boolean {
  if (!row) return false;
  if (row.blob instanceof Blob && row.blob.size > 0) return true;
  if (row.blob) {
    const byteLength = (row.blob as unknown as { byteLength?: number }).byteLength;
    if (typeof byteLength === 'number') return byteLength > 0;
  }
  return false;
}

export async function listOfflineTrackMetaDetailed(): Promise<{
  ok: boolean;
  items: OfflineTrackMeta[];
}> {
  const db = await openOfflineDb();
  if (!db) return { ok: false, items: [] };

  const hasMetaStore = db.objectStoreNames.contains(META_STORE_NAME);
  const hasTrackStore = db.objectStoreNames.contains(STORE_NAME);
  if (!hasTrackStore) return { ok: true, items: [] };

  // Fast path: verify track_meta IDs match tracks store keys exactly (loads zero Blobs!)
  if (hasMetaStore) {
    const fastCheck = await new Promise<{
      meta: OfflineTrackMeta[];
      trackKeys: string[];
    } | null>((resolve) => {
      try {
        const tx = db.transaction([META_STORE_NAME, STORE_NAME], 'readonly');
        let meta: OfflineTrackMeta[] = [];
        let trackKeys: string[] = [];
        let doneCount = 0;

        const maybeFinish = () => {
          doneCount += 1;
          if (doneCount === 2) resolve({ meta, trackKeys });
        };

        const metaReq = tx.objectStore(META_STORE_NAME).getAll();
        metaReq.onsuccess = () => {
          const rows = Array.isArray(metaReq.result) ? metaReq.result : [];
          meta = rows
            .map((r) => extractMeta(r as Partial<StoredOfflineTrack>))
            .filter((m): m is OfflineTrackMeta => Boolean(m));
          maybeFinish();
        };
        metaReq.onerror = () => resolve(null);

        const keysReq = tx.objectStore(STORE_NAME).getAllKeys();
        keysReq.onsuccess = () => {
          trackKeys = Array.isArray(keysReq.result)
            ? keysReq.result.filter((k): k is string => typeof k === 'string')
            : [];
          maybeFinish();
        };
        keysReq.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });

    if (fastCheck) {
      const metaIdSet = new Set(fastCheck.meta.map((m) => m.id));
      const trackKeySet = new Set(fastCheck.trackKeys);
      const exactMatch =
        metaIdSet.size === trackKeySet.size &&
        fastCheck.trackKeys.every((k) => metaIdSet.has(k));

      if (exactMatch) {
        const sorted = [...fastCheck.meta].sort((a, b) => b.savedAt - a.savedAt);
        return { ok: true, items: sorted };
      }
    }
  }

  // Upgrade, partial meta store, or legacy v1 downloads: stream tracks via cursor and backfill track_meta
  return new Promise<{ ok: boolean; items: OfflineTrackMeta[] }>((resolve) => {
    try {
      const stores = hasMetaStore ? [STORE_NAME, META_STORE_NAME] : [STORE_NAME];
      const tx = db.transaction(stores, hasMetaStore ? 'readwrite' : 'readonly');
      const tracksStore = tx.objectStore(STORE_NAME);
      const metaStore = hasMetaStore ? tx.objectStore(META_STORE_NAME) : null;
      const metaList: OfflineTrackMeta[] = [];
      const seenIds = new Set<string>();

      const req = tracksStore.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          if (metaStore) {
            const pruneReq = metaStore.getAllKeys();
            pruneReq.onsuccess = () => {
              const keys = Array.isArray(pruneReq.result) ? pruneReq.result : [];
              for (const k of keys) {
                if (typeof k === 'string' && !seenIds.has(k)) {
                  try {
                    metaStore.delete(k);
                  } catch {
                    // ignore stale prune errors
                  }
                }
              }
            };
          }
          return;
        }
        const row = cursor.value as StoredOfflineTrack | undefined;
        if (row && typeof row.id === 'string' && hasStoredBlob(row)) {
          const meta = extractMeta(row);
          if (meta) {
            if (meta.sizeBytes <= 0 && row.blob instanceof Blob) {
              meta.sizeBytes = row.blob.size;
            }
            seenIds.add(meta.id);
            metaList.push(meta);
            try {
              metaStore?.put(meta);
            } catch {
              // ignore backfill write errors
            }
          }
        }
        cursor.continue();
      };
      tx.oncomplete = () => {
        metaList.sort((a, b) => b.savedAt - a.savedAt);
        resolve({ ok: true, items: metaList });
      };
      tx.onerror = () => resolve({ ok: false, items: [] });
    } catch {
      resolve({ ok: false, items: [] });
    }
  });
}

export async function listOfflineTrackMeta(): Promise<OfflineTrackMeta[]> {
  const result = await listOfflineTrackMetaDetailed();
  return result.items;
}

export async function getOfflineTrackBlob(id: string): Promise<Blob | null> {
  if (!id) return null;
  const db = await openOfflineDb();
  if (!db) return null;

  return new Promise<Blob | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(id);
      req.onsuccess = () => {
        const row = req.result as StoredOfflineTrack | undefined;
        if (row && row.blob instanceof Blob && row.blob.size > 0) {
          resolve(row.blob);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveOfflineTrack(
  track: MusicTrack,
  blob: Blob
): Promise<OfflineTrackMeta> {
  const db = await openOfflineDb();
  if (!db) {
    throw new Error('Offline storage is unavailable on this browser.');
  }

  const mimeType = blob.type && blob.type.startsWith('audio/') ? blob.type : 'audio/mpeg';
  const meta: OfflineTrackMeta = {
    id: track.id,
    title: track.title,
    artist: track.artist,
    genre: track.genre,
    sizeBytes: blob.size,
    savedAt: Date.now(),
    mimeType,
  };
  const record: StoredOfflineTrack = {
    ...meta,
    blob,
  };

  return new Promise<OfflineTrackMeta>((resolve, reject) => {
    try {
      const hasMetaStore = db.objectStoreNames.contains(META_STORE_NAME);
      const stores = hasMetaStore ? [STORE_NAME, META_STORE_NAME] : [STORE_NAME];
      const tx = db.transaction(stores, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      if (hasMetaStore) {
        tx.objectStore(META_STORE_NAME).put(meta);
      }
      tx.oncomplete = () => resolve(meta);
      tx.onerror = () => {
        reject(tx.error ?? new Error('Could not save song for offline playback.'));
      };
    } catch (err) {
      reject(err instanceof Error ? err : new Error('Could not save song offline.'));
    }
  });
}

export async function deleteOfflineTrack(id: string): Promise<void> {
  if (!id) return;
  const db = await openOfflineDb();
  if (!db) return;

  return new Promise<void>((resolve) => {
    try {
      const hasMetaStore = db.objectStoreNames.contains(META_STORE_NAME);
      const stores = hasMetaStore ? [STORE_NAME, META_STORE_NAME] : [STORE_NAME];
      const tx = db.transaction(stores, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      if (hasMetaStore) {
        tx.objectStore(META_STORE_NAME).delete(id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function clearAllOfflineTracks(): Promise<void> {
  const db = await openOfflineDb();
  if (!db) return;

  return new Promise<void>((resolve) => {
    try {
      const hasMetaStore = db.objectStoreNames.contains(META_STORE_NAME);
      const stores = hasMetaStore ? [STORE_NAME, META_STORE_NAME] : [STORE_NAME];
      const tx = db.transaction(stores, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      if (hasMetaStore) {
        tx.objectStore(META_STORE_NAME).clear();
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  const mb = bytes / (1024 * 1024);
  return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1)} MB`;
}

function getAudioExtensionForMime(mimeType: string): string {
  const m = mimeType.toLowerCase();
  if (m.includes('mp4') || m.includes('m4a') || m.includes('aac')) return 'm4a';
  if (m.includes('ogg') || m.includes('opus')) return 'ogg';
  if (m.includes('wav')) return 'wav';
  if (m.includes('flac')) return 'flac';
  if (m.includes('webm')) return 'webm';
  return 'mp3';
}

export function buildOfflineTrackFileName(
  track: Pick<MusicTrack, 'title' | 'artist'>,
  mimeType: string
): string {
  const raw = `${track.artist} - ${track.title}`;
  const safe = raw
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  const ext = getAudioExtensionForMime(mimeType);
  return `${safe || 'Folio Track'}.${ext}`;
}

export type ShareOfflineResult = 'shared' | 'downloaded' | 'cancelled' | 'missing';

export async function shareOfflineTrackToFiles(
  track: MusicTrack
): Promise<ShareOfflineResult> {
  const blob = await getOfflineTrackBlob(track.id);
  if (!blob) return 'missing';

  const mimeType =
    blob.type && blob.type.startsWith('audio/') ? blob.type : 'audio/mpeg';
  const fileName = buildOfflineTrackFileName(track, mimeType);

  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function'
  ) {
    try {
      const file = new File([blob], fileName, { type: mimeType });
      const canShareFiles =
        typeof navigator.canShare !== 'function' ||
        navigator.canShare({ files: [file] });
      if (canShareFiles) {
        await navigator.share({
          files: [file],
          title: track.title,
          text: `${track.title} — ${track.artist}`,
        });
        return 'shared';
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        return 'cancelled';
      }
      // Fall through to direct browser download when share sheet is blocked or unavailable
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'downloaded';
}

