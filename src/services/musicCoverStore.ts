import { MUSIC_ARTWORK_URLS, MUSIC_CATALOG } from '../data/musicCatalog';

const DB_NAME = 'folio-music-covers-db';
const DB_VERSION = 1;
const STORE_NAME = 'covers';
const MISS_STORAGE_KEY = 'folio.music.coverMisses.v2';
const MISS_TTL_MS = 30 * 60 * 1000;
const ITUNES_MAX_CONCURRENT = 3;
const ITUNES_MIN_SPACING_MS = 80;

interface StoredCoverRecord {
  trackId: string;
  blob: Blob;
  savedAt: number;
}

type CoverListener = () => void;

const listeners = new Set<CoverListener>();
const objectUrlByTrackId = new Map<string, string>();
const remoteFallbackUrlByTrackId = new Map<string, string>();
const dataUrlByTrackId = new Map<string, string>();
const dataUrlInFlightByTrackId = new Map<string, Promise<string | null>>();
const inFlightByTrackId = new Map<string, Promise<string | null>>();
const MAX_DATA_URL_CACHE_ITEMS = 16;

export interface CoverTrackHint {
  artworkUrl?: string;
  title?: string;
  artist?: string;
}
let missingCache: Record<string, number> | null = null;
let idbHydrated = false;
let idbHydratePromise: Promise<void> | null = null;

function emit(): void {
  listeners.forEach((fn) => fn());
}

function storeDataUrl(trackId: string, dataUrl: string): void {
  if (dataUrlByTrackId.has(trackId)) {
    dataUrlByTrackId.delete(trackId);
  }
  dataUrlByTrackId.set(trackId, dataUrl);
  while (dataUrlByTrackId.size > MAX_DATA_URL_CACHE_ITEMS) {
    const oldest = dataUrlByTrackId.keys().next().value;
    if (oldest === undefined) break;
    dataUrlByTrackId.delete(oldest);
  }
}

function blobToDataUrl(blob: Blob): Promise<string | null> {
  if (typeof FileReader === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const reader = new FileReader();
      reader.onload = () => {
        resolve(typeof reader.result === 'string' ? reader.result : null);
      };
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    } catch {
      resolve(null);
    }
  });
}

function readMissingCache(): Record<string, number> {
  if (missingCache) return missingCache;
  try {
    const raw = window.localStorage.getItem(MISS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, number>;
      if (parsed && typeof parsed === 'object') {
        missingCache = parsed;
        return missingCache;
      }
    }
  } catch {
    // ignore storage errors
  }
  missingCache = {};
  return missingCache;
}

function markMissing(trackId: string): void {
  const cache = readMissingCache();
  cache[trackId] = Date.now() + MISS_TTL_MS;
  try {
    window.localStorage.setItem(MISS_STORAGE_KEY, JSON.stringify(cache));
  } catch {
    // ignore storage errors
  }
}

function isKnownMissing(trackId: string): boolean {
  const cache = readMissingCache();
  const expiresAt = cache[trackId] ?? 0;
  if (expiresAt > Date.now()) return true;
  if (expiresAt > 0) {
    delete cache[trackId];
  }
  return false;
}

function clearMissing(trackId: string): void {
  const cache = readMissingCache();
  if (trackId in cache) {
    delete cache[trackId];
    try {
      window.localStorage.setItem(MISS_STORAGE_KEY, JSON.stringify(cache));
    } catch {
      // ignore
    }
  }
}

let coverDbPromise: Promise<IDBDatabase | null> | null = null;

function openCoverDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  if (coverDbPromise) return coverDbPromise;

  coverDbPromise = new Promise((resolve) => {
    let settled = false;
    const finish = (database: IDBDatabase | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(database);
    };
    const timer = window.setTimeout(() => {
      coverDbPromise = null;
      finish(null);
    }, 3500);

    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const database = req.result;
        if (!database.objectStoreNames.contains(STORE_NAME)) {
          database.createObjectStore(STORE_NAME, { keyPath: 'trackId' });
        }
      };
      req.onsuccess = () => {
        const database = req.result;
        database.onversionchange = () => {
          try {
            database.close();
          } catch {
            // ignore
          }
          coverDbPromise = null;
        };
        finish(database);
      };
      req.onerror = () => {
        coverDbPromise = null;
        finish(null);
      };
      req.onblocked = () => {
        coverDbPromise = null;
        finish(null);
      };
    } catch {
      coverDbPromise = null;
      finish(null);
    }
  });

  return coverDbPromise;
}

async function readCoverBlobFromIdb(trackId: string): Promise<Blob | null> {
  const database = await openCoverDb();
  if (!database) return null;
  return new Promise((resolve) => {
    try {
      const tx = database.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(trackId);
      req.onsuccess = () => {
        const row = req.result as StoredCoverRecord | undefined;
        resolve(row?.blob instanceof Blob && row.blob.size > 0 ? row.blob : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeCoverBlobToIdb(trackId: string, blob: Blob): Promise<void> {
  const database = await openCoverDb();
  if (!database) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = database.transaction(STORE_NAME, 'readwrite');
      const record: StoredCoverRecord = { trackId, blob, savedAt: Date.now() };
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function registerObjectUrl(trackId: string, blob: Blob): string {
  const existing = objectUrlByTrackId.get(trackId);
  if (existing) return existing;
  const url = URL.createObjectURL(blob);
  objectUrlByTrackId.set(trackId, url);
  clearMissing(trackId);
  return url;
}

export async function hydrateTrackCoversFromIdb(): Promise<void> {
  if (idbHydrated) return;
  if (idbHydratePromise) return idbHydratePromise;
  idbHydratePromise = (async () => {
    const database = await openCoverDb();
    if (!database) {
      idbHydrated = true;
      return;
    }
    await new Promise<void>((resolve) => {
      try {
        const tx = database.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).openCursor();
        let added = false;
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) return;
          const row = cursor.value as StoredCoverRecord | undefined;
          if (
            row &&
            typeof row.trackId === 'string' &&
            row.blob instanceof Blob &&
            row.blob.size > 0 &&
            !objectUrlByTrackId.has(row.trackId)
          ) {
            registerObjectUrl(row.trackId, row.blob);
            added = true;
          }
          cursor.continue();
        };
        tx.oncomplete = () => {
          if (added) emit();
          resolve();
        };
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    idbHydrated = true;
  })();
  return idbHydratePromise;
}

const itunesQueue: Array<() => void> = [];
let itunesActive = 0;
let lastItunesStart = 0;
const remoteCoverUrlByQuery = new Map<string, string>();

function scheduleItunesTask<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const run = () => {
      const now = Date.now();
      const waitMs = Math.max(0, ITUNES_MIN_SPACING_MS - (now - lastItunesStart));
      itunesActive += 1;
      window.setTimeout(() => {
        lastItunesStart = Date.now();
        fn()
          .then(resolve, reject)
          .finally(() => {
            itunesActive -= 1;
            const next = itunesQueue.shift();
            if (next) next();
          });
      }, waitMs);
    };

    if (itunesActive < ITUNES_MAX_CONCURRENT) {
      run();
    } else {
      itunesQueue.push(run);
    }
  });
}

async function queryItunesCover(
  term: string
): Promise<{ url: string | null; transientError: boolean }> {
  const cleaned = term.trim();
  if (!cleaned) return { url: null, transientError: false };
  const cacheKey = cleaned.toLowerCase();
  const cached = remoteCoverUrlByQuery.get(cacheKey);
  if (cached) return { url: cached, transientError: false };

  return scheduleItunesTask(async () => {
    try {
      const resp = await fetch(
        `https://itunes.apple.com/search?term=${encodeURIComponent(cleaned)}&media=music&entity=song&limit=3`
      );
      if (!resp.ok) {
        return { url: null, transientError: resp.status === 429 || resp.status >= 500 };
      }
      const data = (await resp.json()) as {
        results?: Array<{ artworkUrl100?: string }>;
      };
      const art = data.results?.find(
        (r) => typeof r.artworkUrl100 === 'string' && r.artworkUrl100.startsWith('https://')
      )?.artworkUrl100;
      if (art) {
        const hiRes = art.replace(/100x100bb/i, '600x600bb');
        remoteCoverUrlByQuery.set(cacheKey, hiRes);
        return { url: hiRes, transientError: false };
      }
      return { url: null, transientError: false };
    } catch {
      return { url: null, transientError: true };
    }
  });
}

function getBundledArtworkUrl(trackId: string | undefined | null): string | null {
  if (!trackId) return null;
  const direct = MUSIC_ARTWORK_URLS[trackId];
  if (direct && direct.startsWith('https://')) {
    return direct;
  }
  return null;
}

export function hasOfflineTrackCoverBlob(trackId: string | undefined | null): boolean {
  if (!trackId) return false;
  const mem = objectUrlByTrackId.get(trackId);
  return Boolean(mem && mem.startsWith('blob:'));
}

export function getCachedTrackCoverUrl(trackId: string | undefined | null): string | null {
  if (!trackId) return null;
  const mem = objectUrlByTrackId.get(trackId);
  if (mem) return mem;
  const remoteFallback = remoteFallbackUrlByTrackId.get(trackId);
  if (remoteFallback) return remoteFallback;
  return getBundledArtworkUrl(trackId);
}

export function getCachedTrackCoverDataUrl(trackId: string | undefined | null): string | null {
  if (!trackId) return null;
  return dataUrlByTrackId.get(trackId) ?? null;
}

export async function ensureTrackCoverDataUrl(
  trackId: string | undefined | null
): Promise<string | null> {
  if (!trackId) return null;
  const existing = dataUrlByTrackId.get(trackId);
  if (existing) return existing;

  const direct = getBundledArtworkUrl(trackId);
  if (direct && direct.startsWith('https://img.youtube.com/')) {
    return null;
  }

  const pending = dataUrlInFlightByTrackId.get(trackId);
  if (pending) return pending;

  const task = (async () => {
    try {
      const url = await ensureTrackCover(trackId);
      if (!url || url.startsWith('https://img.youtube.com/')) return null;
      const blob = await readCoverBlobFromIdb(trackId);
      if (!blob) return null;
      const dataUrl = await blobToDataUrl(blob);
      if (!dataUrl || !dataUrl.startsWith('data:image/')) return null;
      storeDataUrl(trackId, dataUrl);
      emit();
      return dataUrl;
    } catch {
      return null;
    } finally {
      dataUrlInFlightByTrackId.delete(trackId);
    }
  })();

  dataUrlInFlightByTrackId.set(trackId, task);
  return task;
}

async function fetchCoverImageBlob(url: string): Promise<Blob | null> {
  if (!url || !url.startsWith('https://')) return null;
  try {
    const resp = await fetch(url, { mode: 'cors', credentials: 'omit' });
    if (!resp.ok) return null;
    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    if (contentType && !contentType.startsWith('image/')) return null;
    const blob = await resp.blob();
    if (blob.size >= 500) {
      return blob;
    }
  } catch {
    // CORS or transient network error
  }
  return null;
}

async function lookupFallbackCoverUrl(
  trackId: string,
  hint?: CoverTrackHint
): Promise<{ url: string | null; transientError: boolean }> {
  const catalogTrack = MUSIC_CATALOG.find((t) => t.id === trackId);
  const rawTitle = hint?.title || catalogTrack?.title || '';
  const rawArtist = hint?.artist || catalogTrack?.artist || '';
  if (!rawTitle && !rawArtist) {
    return { url: null, transientError: false };
  }
  const cleanTitle = rawTitle
    .replace(/\(.*?\)|\[.*?\]/g, '')
    .replace(/\b(?:feat\.?|ft\.?|live|remix|version|audio|hd)\b.*/i, '')
    .replace(/[-–—/]+/g, ' ')
    .trim();
  const primaryArtist = rawArtist
    .split(/\s+(?:&|x|\+)\s+/i)[0]
    .replace(/\(.*?\)/g, '')
    .trim();

  const primaryLookup = await queryItunesCover(`${primaryArtist} ${cleanTitle}`);
  if (primaryLookup.url) return primaryLookup;
  if (!primaryLookup.transientError && primaryArtist) {
    return queryItunesCover(primaryArtist);
  }
  return primaryLookup;
}

export async function ensureTrackCover(
  trackId: string | undefined | null,
  options?: { forceNetwork?: boolean; hint?: CoverTrackHint }
): Promise<string | null> {
  if (!trackId) return null;

  const mem = objectUrlByTrackId.get(trackId);
  if (mem && mem.startsWith('blob:')) return mem;

  const direct =
    (options?.hint?.artworkUrl && options.hint.artworkUrl.startsWith('https://')
      ? options.hint.artworkUrl
      : null) ?? getBundledArtworkUrl(trackId);
  if (direct && (direct.startsWith('https://img.youtube.com/') || !options?.forceNetwork)) {
    return direct;
  }

  const existingPromise = inFlightByTrackId.get(trackId);
  if (existingPromise) return existingPromise;

  const task = (async () => {
    try {
      // 1. Always check IndexedDB first so downloaded songs work 100% offline
      const storedBlob = await readCoverBlobFromIdb(trackId);
      if (storedBlob) {
        const url = registerObjectUrl(trackId, storedBlob);
        emit();
        return url;
      }

      // 2. If offline or already known missing (unless forced on explicit download/backfill), skip network
      if (!options?.forceNetwork && isKnownMissing(trackId)) {
        return null;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return null;
      }

      // 3. Look up directly client-side (bundled artwork URL first, then throttled iTunes Search API)
      let remoteCoverUrl: string | null = direct;
      let sawTransientError = false;
      if (!remoteCoverUrl) {
        const lookup = await lookupFallbackCoverUrl(trackId, options?.hint);
        remoteCoverUrl = lookup.url;
        sawTransientError = lookup.transientError;
      }

      if (!remoteCoverUrl) {
        if (!sawTransientError) {
          markMissing(trackId);
        }
        return null;
      }

      // 4. Download and persist the image blob into IndexedDB for true offline playback
      let blob = await fetchCoverImageBlob(remoteCoverUrl);

      // If the bundled URL couldn't be fetched as a blob, try a fresh iTunes lookup
      if (!blob && direct) {
        const fallback = await lookupFallbackCoverUrl(trackId, options?.hint);
        if (fallback.url && fallback.url !== remoteCoverUrl) {
          const fallbackBlob = await fetchCoverImageBlob(fallback.url);
          if (fallbackBlob) {
            blob = fallbackBlob;
            remoteCoverUrl = fallback.url;
          }
        }
      }

      if (blob) {
        await writeCoverBlobToIdb(trackId, blob);
        const url = registerObjectUrl(trackId, blob);
        remoteFallbackUrlByTrackId.delete(trackId);
        emit();
        return url;
      }

      // Keep remote URL separate so hasOfflineTrackCoverBlob() stays strictly accurate
      remoteFallbackUrlByTrackId.set(trackId, remoteCoverUrl);
      clearMissing(trackId);
      emit();
      return remoteCoverUrl;
    } catch {
      return null;
    } finally {
      inFlightByTrackId.delete(trackId);
    }
  })();

  inFlightByTrackId.set(trackId, task);
  return task;
}

/**
 * Fetches and persists the cover blob in IndexedDB whenever a song is downloaded
 * so offline playback always displays its artwork with zero network dependency.
 */
export async function saveTrackCoverForOffline(
  trackId: string,
  hint?: CoverTrackHint
): Promise<void> {
  if (!trackId) return;
  await ensureTrackCover(trackId, { forceNetwork: true, hint });
}

export async function clearStoredTrackCovers(): Promise<void> {
  for (const url of objectUrlByTrackId.values()) {
    if (url.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    }
  }
  objectUrlByTrackId.clear();
  remoteFallbackUrlByTrackId.clear();
  dataUrlByTrackId.clear();
  missingCache = {};
  try {
    window.localStorage.removeItem(MISS_STORAGE_KEY);
  } catch {
    // ignore
  }
  const database = await openCoverDb();
  if (!database) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = database.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  emit();
}

export function subscribeTrackCovers(listener: CoverListener): () => void {
  listeners.add(listener);
  void hydrateTrackCoversFromIdb();
  return () => {
    listeners.delete(listener);
  };
}
