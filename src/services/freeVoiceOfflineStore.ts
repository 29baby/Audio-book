import type { Chapter, VoiceProfile } from '../types/audiobook';
import {
  buildChapterSentences,
  buildElevenLabsBatch,
} from '../utils/textAndTime';
import { loadBookChapters } from './storage';

export const FREE_VOICE_BATCH_MAX_CHARS = 650;

const DB_NAME = 'folio_free_voice_offline_v1';
const DB_VERSION = 1;
const CLIPS_STORE = 'clips';
const CHAPTERS_STORE = 'chapters';
const PREFS_KEY = 'folio.freevoice.prefs.v1';

export type OfflineClipKind = 'sample' | 'narration';

export interface StoredVoiceClip {
  key: string;
  voiceId: string;
  pitch: number;
  kind: OfflineClipKind;
  bookId?: string;
  chapterIndex?: number;
  sizeBytes: number;
  savedAt: number;
  mimeType?: string;
  audioData?: ArrayBuffer;
  blob?: Blob;
}

export interface OfflineChapterMeta {
  id: string;
  bookId: string;
  chapterIndex: number;
  chapterTitle: string;
  voiceId: string;
  pitch: number;
  clipCount: number;
  sizeBytes: number;
  savedAt: number;
}

export interface OfflineVoiceSummary {
  totalClips: number;
  totalBytes: number;
  sampleCount: number;
  sampleKeys: Set<string>;
  sampleBytesByKey: Map<string, number>;
  chapterCount: number;
  chapters: OfflineChapterMeta[];
  chaptersById: Map<string, OfflineChapterMeta>;
  offlineOnly: boolean;
}

interface SniffedVoiceAudioInfo {
  valid: boolean;
  mimeType: string;
  trimOffset: number;
}

function inspectVoiceAudioHeader(
  bytes: Uint8Array,
  fallbackMime = 'audio/mpeg'
): SniffedVoiceAudioInfo {
  if (bytes.byteLength < 16) {
    return { valid: false, mimeType: fallbackMime, trimOffset: 0 };
  }

  let offset = 0;
  while (offset < bytes.byteLength && offset < 2048 && bytes[offset] === 0x00) {
    offset += 1;
  }
  if (offset + 4 >= bytes.byteLength) {
    return { valid: false, mimeType: fallbackMime, trimOffset: 0 };
  }

  const b0 = bytes[offset];
  const b1 = bytes[offset + 1];
  const b2 = bytes[offset + 2];
  const b3 = bytes[offset + 3];

  // ID3v2 MP3 tag
  if (b0 === 0x49 && b1 === 0x44 && b2 === 0x33) {
    return { valid: true, mimeType: 'audio/mpeg', trimOffset: offset };
  }
  // MPEG ADTS frame sync (MP3 / MP2 / AAC)
  if (b0 === 0xff && (b1 & 0xe0) === 0xe0) {
    return { valid: true, mimeType: 'audio/mpeg', trimOffset: offset };
  }
  // Ogg / Opus container
  if (b0 === 0x4f && b1 === 0x67 && b2 === 0x67 && b3 === 0x53) {
    return { valid: true, mimeType: 'audio/ogg', trimOffset: offset };
  }
  // WAV / RIFF
  if (b0 === 0x52 && b1 === 0x49 && b2 === 0x46 && b3 === 0x46) {
    return { valid: true, mimeType: 'audio/wav', trimOffset: offset };
  }
  // Reject obvious HTML/JSON error payloads
  if (b0 === 0x3c || b0 === 0x7b || b0 === 0x5b) {
    return { valid: false, mimeType: fallbackMime, trimOffset: 0 };
  }

  // Scan further in the first 4KB for an MP3 frame sync
  const scanLimit = Math.min(bytes.byteLength - 2, 4096);
  for (let i = offset; i < scanLimit; i += 1) {
    if (bytes[i] === 0xff && (bytes[i + 1] & 0xe0) === 0xe0) {
      return { valid: true, mimeType: 'audio/mpeg', trimOffset: i };
    }
  }

  return {
    valid: fallbackMime.startsWith('audio/'),
    mimeType: fallbackMime.startsWith('audio/') ? fallbackMime : 'audio/mpeg',
    trimOffset: 0,
  };
}

export async function normalizeVoiceAudioBlob(
  blob: Blob,
  hintedMime = 'audio/mpeg'
): Promise<{ blob: Blob; buffer: ArrayBuffer; mimeType: string }> {
  const cleanHint =
    hintedMime && hintedMime.startsWith('audio/')
      ? hintedMime.split(';')[0].trim()
      : blob.type && blob.type.startsWith('audio/')
      ? blob.type.split(';')[0].trim()
      : 'audio/mpeg';

  const rawBuffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(rawBuffer);
  const info = inspectVoiceAudioHeader(bytes, cleanHint);
  if (!info.valid) {
    throw new Error('Downloaded voice audio was invalid or corrupted.');
  }

  const finalBuffer = info.trimOffset > 0 ? rawBuffer.slice(info.trimOffset) : rawBuffer;
  if (finalBuffer.byteLength < 500) {
    throw new Error('Downloaded voice audio was empty.');
  }
  const normalizedBlob = new Blob([finalBuffer], { type: info.mimeType });
  return { blob: normalizedBlob, buffer: finalBuffer, mimeType: info.mimeType };
}

function hydrateStoredVoiceClipBlob(row: StoredVoiceClip | undefined): Blob | null {
  if (!row) return null;
  const mime =
    row.mimeType && row.mimeType.startsWith('audio/') ? row.mimeType : 'audio/mpeg';
  if (row.audioData instanceof ArrayBuffer && row.audioData.byteLength >= 500) {
    const bytes = new Uint8Array(row.audioData);
    const info = inspectVoiceAudioHeader(bytes, mime);
    if (!info.valid) return null;
    const finalBuf = info.trimOffset > 0 ? row.audioData.slice(info.trimOffset) : row.audioData;
    return new Blob([finalBuf], { type: info.mimeType });
  }
  if (row.blob instanceof Blob && row.blob.size >= 500) {
    if (!row.blob.type || !row.blob.type.startsWith('audio/')) {
      return new Blob([row.blob], { type: mime });
    }
    return row.blob;
  }
  return null;
}

// Synchronous LRU RAM cache so audio.play() starts inside mobile user gestures
const WARM_CLIP_CACHE_LIMIT = 80;
const warmedClipCache = new Map<string, Blob>();

function setWarmOfflineVoiceClip(key: string, blob: Blob): void {
  if (!key || blob.size < 500) return;
  if (warmedClipCache.has(key)) {
    warmedClipCache.delete(key);
  } else if (warmedClipCache.size >= WARM_CLIP_CACHE_LIMIT) {
    const oldest = warmedClipCache.keys().next().value;
    if (oldest !== undefined) warmedClipCache.delete(oldest);
  }
  warmedClipCache.set(key, blob);
}

export function getWarmOfflineVoiceClipSync(key: string): Blob | null {
  if (!key) return null;
  const hit = warmedClipCache.get(key);
  if (!hit) return null;
  // Refresh LRU order
  warmedClipCache.delete(key);
  warmedClipCache.set(key, hit);
  return hit;
}

export function normalizeFreePitch(pitch: number): number {
  if (!Number.isFinite(pitch)) return 1;
  return Number(Math.max(0.7, Math.min(1.35, pitch)).toFixed(2));
}

export function buildFreeVoiceClipKey(
  voiceId: string,
  pitch: number,
  text: string
): string {
  const cleanVoice = voiceId.trim() || 'clara-us';
  const cleanPitch = normalizeFreePitch(pitch);
  return `free:${cleanVoice}|${cleanPitch}|${text}`;
}

export function buildOfflineChapterId(
  bookId: string,
  chapterIndex: number,
  voiceId: string,
  pitch: number
): string {
  const cleanVoice = voiceId.trim() || 'clara-us';
  const cleanPitch = normalizeFreePitch(pitch);
  return `${bookId}|${chapterIndex}|${cleanVoice}|${cleanPitch}`;
}

export function formatVoiceBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  const mb = bytes / (1024 * 1024);
  return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1)} MB`;
}

// Reactive Offline-Only preference + summary broadcast
let offlineOnlyState = false;
let initializedPrefs = false;
const listeners = new Set<() => void>();

function loadOfflineOnlyPref(): boolean {
  if (initializedPrefs) return offlineOnlyState;
  initializedPrefs = true;
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { offlineOnly?: unknown };
    offlineOnlyState = Boolean(parsed?.offlineOnly);
  } catch {
    offlineOnlyState = false;
  }
  return offlineOnlyState;
}

export function isFreeVoiceOfflineOnly(): boolean {
  return loadOfflineOnlyPref();
}

export function setFreeVoiceOfflineOnly(enabled: boolean): void {
  initializedPrefs = true;
  offlineOnlyState = Boolean(enabled);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(
        PREFS_KEY,
        JSON.stringify({ offlineOnly: offlineOnlyState })
      );
    } catch {
      // Ignore storage errors
    }
  }
  notifyOfflineVoiceChange();
}

export function subscribeFreeVoiceOffline(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notifyOfflineVoiceChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function isFreeVoiceSaveDataActive(): boolean {
  if (typeof navigator === 'undefined') return false;
  const conn = (
    navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    }
  ).connection;
  if (!conn) return false;
  if (conn.saveData) return true;
  if (conn.effectiveType === '2g' || conn.effectiveType === 'slow-2g') return true;
  return false;
}

// IndexedDB plumbing
let dbPromise: Promise<IDBDatabase | null> | null = null;

function isIndexedDbSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function openDb(): Promise<IDBDatabase | null> {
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
    }, 3500);

    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(CLIPS_STORE)) {
          const store = db.createObjectStore(CLIPS_STORE, { keyPath: 'key' });
          store.createIndex('voiceId', 'voiceId', { unique: false });
          store.createIndex('bookChapter', ['bookId', 'chapterIndex'], {
            unique: false,
          });
        }
        if (!db.objectStoreNames.contains(CHAPTERS_STORE)) {
          db.createObjectStore(CHAPTERS_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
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
      req.onerror = () => {
        dbPromise = null;
        finish(null);
      };
      req.onblocked = () => {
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

export async function getOfflineVoiceClip(key: string): Promise<Blob | null> {
  if (!key) return null;
  const warm = getWarmOfflineVoiceClipSync(key);
  if (warm) return warm;

  const db = await openDb();
  if (!db) return null;

  return new Promise<Blob | null>((resolve) => {
    try {
      const tx = db.transaction(CLIPS_STORE, 'readonly');
      const req = tx.objectStore(CLIPS_STORE).get(key);
      req.onsuccess = () => {
        const row = req.result as StoredVoiceClip | undefined;
        const hydrated = hydrateStoredVoiceClipBlob(row);
        if (hydrated) {
          setWarmOfflineVoiceClip(key, hydrated);
          resolve(hydrated);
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

export async function warmOfflineVoiceClips(keys: string[]): Promise<void> {
  if (!keys.length) return;
  const missing = keys.filter((k) => k && !warmedClipCache.has(k));
  if (missing.length === 0) return;

  const db = await openDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(CLIPS_STORE, 'readonly');
      const store = tx.objectStore(CLIPS_STORE);
      for (const key of missing.slice(0, WARM_CLIP_CACHE_LIMIT)) {
        const req = store.get(key);
        req.onsuccess = () => {
          const row = req.result as StoredVoiceClip | undefined;
          const hydrated = hydrateStoredVoiceClipBlob(row);
          if (hydrated) {
            setWarmOfflineVoiceClip(key, hydrated);
          }
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function saveOfflineVoiceClip(params: {
  key: string;
  voiceId: string;
  pitch: number;
  kind: OfflineClipKind;
  blob: Blob;
  bookId?: string;
  chapterIndex?: number;
  silent?: boolean;
}): Promise<Blob> {
  const normalized = await normalizeVoiceAudioBlob(params.blob, 'audio/mpeg');
  setWarmOfflineVoiceClip(params.key, normalized.blob);

  const db = await openDb();
  if (!db) return normalized.blob;

  const record: StoredVoiceClip = {
    key: params.key,
    voiceId: params.voiceId.trim() || 'clara-us',
    pitch: normalizeFreePitch(params.pitch),
    kind: params.kind,
    bookId: params.bookId,
    chapterIndex: params.chapterIndex,
    sizeBytes: normalized.buffer.byteLength,
    savedAt: Date.now(),
    mimeType: normalized.mimeType,
    audioData: normalized.buffer,
  };

  await new Promise<void>((resolve, reject) => {
    try {
      const tx = db.transaction(CLIPS_STORE, 'readwrite');
      const req = tx.objectStore(CLIPS_STORE).put(record);
      req.onsuccess = () => resolve();
      req.onerror = () =>
        reject(req.error ?? new Error('Could not save offline voice audio.'));
    } catch (err) {
      reject(err instanceof Error ? err : new Error('Could not save voice offline.'));
    }
  });

  if (!params.silent) {
    notifyOfflineVoiceChange();
  }
  return normalized.blob;
}

export async function deleteOfflineVoiceClip(key: string): Promise<void> {
  warmedClipCache.delete(key);
  const db = await openDb();
  if (!db || !key) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(CLIPS_STORE, 'readwrite');
      const req = tx.objectStore(CLIPS_STORE).delete(key);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  notifyOfflineVoiceChange();
}

let summaryInFlight: Promise<OfflineVoiceSummary> | null = null;

export async function getOfflineVoiceSummary(): Promise<OfflineVoiceSummary> {
  if (summaryInFlight) return summaryInFlight;

  summaryInFlight = (async (): Promise<OfflineVoiceSummary> => {
    const empty: OfflineVoiceSummary = {
      totalClips: 0,
      totalBytes: 0,
      sampleCount: 0,
      sampleKeys: new Set(),
      sampleBytesByKey: new Map(),
      chapterCount: 0,
      chapters: [],
      chaptersById: new Map(),
      offlineOnly: isFreeVoiceOfflineOnly(),
    };

    const db = await openDb();
    if (!db) return empty;

    return new Promise<OfflineVoiceSummary>((resolve) => {
      try {
        const tx = db.transaction([CLIPS_STORE, CHAPTERS_STORE], 'readonly');
        const sampleKeys = new Set<string>();
        const sampleBytesByKey = new Map<string, number>();
        let totalClips = 0;
        let totalBytes = 0;
        let chapters: OfflineChapterMeta[] = [];

        const clipsCursorReq = tx.objectStore(CLIPS_STORE).openCursor();
        clipsCursorReq.onsuccess = () => {
          const cursor = clipsCursorReq.result;
          if (!cursor) return;
          const clip = cursor.value as StoredVoiceClip | undefined;
          if (clip && typeof clip.key === 'string') {
            totalClips += 1;
            const sz = typeof clip.sizeBytes === 'number' ? clip.sizeBytes : 0;
            totalBytes += sz;
            if (clip.kind === 'sample') {
              sampleKeys.add(clip.key);
              sampleBytesByKey.set(clip.key, sz);
            }
          }
          cursor.continue();
        };

        const chReq = tx.objectStore(CHAPTERS_STORE).getAll();
        chReq.onsuccess = () => {
          chapters = Array.isArray(chReq.result)
            ? (chReq.result as OfflineChapterMeta[])
            : [];
        };

        tx.oncomplete = () => {
          const sortedChapters = chapters
            .filter((c) => c && typeof c.id === 'string')
            .sort((a, b) => b.savedAt - a.savedAt);
          const chaptersById = new Map<string, OfflineChapterMeta>();
          for (const c of sortedChapters) {
            chaptersById.set(c.id, c);
          }
          resolve({
            totalClips,
            totalBytes,
            sampleCount: sampleKeys.size,
            sampleKeys,
            sampleBytesByKey,
            chapterCount: sortedChapters.length,
            chapters: sortedChapters,
            chaptersById,
            offlineOnly: isFreeVoiceOfflineOnly(),
          });
        };
        tx.onerror = () => resolve(empty);
      } catch {
        resolve(empty);
      }
    });
  })().finally(() => {
    summaryInFlight = null;
  });

  return summaryInFlight;
}

export async function deleteOfflineChapter(
  bookId: string,
  chapterIndex: number,
  voiceId: string,
  pitch: number
): Promise<void> {
  const db = await openDb();
  if (!db) return;
  const chapterId = buildOfflineChapterId(bookId, chapterIndex, voiceId, pitch);
  const cleanPitch = normalizeFreePitch(pitch);
  const cleanVoice = voiceId.trim() || 'clara-us';

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction([CLIPS_STORE, CHAPTERS_STORE], 'readwrite');
      tx.objectStore(CHAPTERS_STORE).delete(chapterId);
      const clipsStore = tx.objectStore(CLIPS_STORE);
      const req = clipsStore.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        const row = cursor.value as StoredVoiceClip;
        if (
          row.kind === 'narration' &&
          row.bookId === bookId &&
          row.chapterIndex === chapterIndex &&
          row.voiceId === cleanVoice &&
          row.pitch === cleanPitch
        ) {
          warmedClipCache.delete(row.key);
          cursor.delete();
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  notifyOfflineVoiceChange();
}

export async function clearAllOfflineVoiceData(): Promise<void> {
  warmedClipCache.clear();
  const db = await openDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction([CLIPS_STORE, CHAPTERS_STORE], 'readwrite');
      tx.objectStore(CLIPS_STORE).clear();
      tx.objectStore(CHAPTERS_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  notifyOfflineVoiceChange();
}

export async function downloadFreeVoiceSample(
  profile: VoiceProfile,
  text: string,
  pitch: number,
  signal?: AbortSignal
): Promise<{ blob: Blob; fromOffline: boolean }> {
  const cleanText = (text.trim() || `Hello, I am ${profile.name}.`).slice(0, 320);
  const cleanPitch = normalizeFreePitch(pitch);
  const key = buildFreeVoiceClipKey(profile.id, cleanPitch, cleanText);

  const existing = await getOfflineVoiceClip(key);
  if (existing) {
    return { blob: existing, fromOffline: true };
  }

  const res = await fetch('/api/free-tts/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      text: cleanText,
      voiceId: profile.id,
      pitch: cleanPitch,
    }),
  });

  if (!res.ok) {
    let msg = 'Could not download free voice sample right now.';
    try {
      const data = (await res.json()) as { error?: string };
      if (data?.error) msg = data.error;
    } catch {
      // Ignore
    }
    throw new Error(msg);
  }

  const rawBlob = await res.blob();
  if (rawBlob.size < 200) {
    throw new Error('Downloaded voice audio was empty.');
  }

  const savedBlob = await saveOfflineVoiceClip({
    key,
    voiceId: profile.id,
    pitch: cleanPitch,
    kind: 'sample',
    blob: rawBlob,
  });

  return { blob: savedBlob, fromOffline: false };
}

export function buildChapterFreeVoiceBatches(chapter: Chapter): string[] {
  const spans = buildChapterSentences(chapter);
  const texts: string[] = [];
  let idx = 0;
  while (idx < spans.length) {
    const batch = buildElevenLabsBatch(
      spans,
      idx,
      FREE_VOICE_BATCH_MAX_CHARS,
      true
    );
    if (!batch) break;
    texts.push(batch.text);
    idx = batch.endIdx + 1;
  }
  return texts;
}

export async function downloadChapterWithFreeVoice(params: {
  bookId: string;
  chapterIndex: number;
  chapterTitle: string;
  chapter: Chapter;
  voiceId: string;
  pitch: number;
  onProgress?: (completed: number, total: number, bytesSaved: number) => void;
  signal?: AbortSignal;
}): Promise<OfflineChapterMeta> {
  const cleanVoice = params.voiceId.trim() || 'clara-us';
  const cleanPitch = normalizeFreePitch(params.pitch);
  let targetChapter = params.chapter;
  if (!targetChapter.paragraphs || targetChapter.paragraphs.length === 0) {
    const storedChapters = await loadBookChapters(params.bookId);
    if (storedChapters && storedChapters.length > 0) {
      const matched =
        storedChapters.find((c) => c.id === params.chapter.id) ??
        storedChapters[params.chapterIndex];
      if (matched && Array.isArray(matched.paragraphs) && matched.paragraphs.length > 0) {
        targetChapter = { ...targetChapter, paragraphs: matched.paragraphs };
      }
    }
  }
  const texts = buildChapterFreeVoiceBatches(targetChapter);

  if (texts.length === 0) {
    throw new Error('This chapter has no text to download.');
  }

  const BATCH_CONCURRENCY = 4;
  const BATCH_TIMEOUT_MS = 20_000;
  const MAX_BATCH_RETRIES = 2;

  const fetchBatchWithRetry = async (text: string, abortSignal: AbortSignal): Promise<Blob> => {
    let lastError: Error | null = null;
    for (let attempt = 0; attempt <= MAX_BATCH_RETRIES; attempt += 1) {
      if (abortSignal.aborted) {
        throw new DOMException('Download cancelled', 'AbortError');
      }

      const batchController = new AbortController();
      let timedOut = false;
      const timer = window.setTimeout(() => {
        timedOut = true;
        batchController.abort();
      }, BATCH_TIMEOUT_MS);

      const onCallerAbort = () => batchController.abort();
      abortSignal.addEventListener('abort', onCallerAbort, { once: true });

      try {
        const res = await fetch('/api/free-tts/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: batchController.signal,
          body: JSON.stringify({
            text,
            voiceId: cleanVoice,
            pitch: cleanPitch,
          }),
        });

        if (!res.ok) {
          let msg = 'Could not download chapter audio right now.';
          try {
            const data = (await res.json()) as { error?: string };
            if (data?.error) msg = data.error;
          } catch {
            // Ignore
          }
          const retryable = res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504;
          if (!retryable || attempt === MAX_BATCH_RETRIES) {
            throw new Error(msg);
          }
          lastError = new Error(msg);
        } else {
          const blob = await res.blob();
          if (blob.size < 200) {
            throw new Error('Received empty audio clip while saving chapter.');
          }
          return blob;
        }
      } catch (err) {
        if (abortSignal.aborted) {
          throw new DOMException('Download cancelled', 'AbortError');
        }
        const message = timedOut
          ? 'Voice clip timed out while downloading.'
          : err instanceof Error
          ? err.message
          : 'Network error while downloading voice clip.';
        lastError = new Error(message);
        if (attempt === MAX_BATCH_RETRIES) {
          throw lastError;
        }
      } finally {
        window.clearTimeout(timer);
        abortSignal.removeEventListener('abort', onCallerAbort);
      }

      await new Promise<void>((resolve) => {
        const waitMs = attempt === 0 ? 450 : 1100;
        const done = () => {
          window.clearTimeout(waitTimer);
          abortSignal.removeEventListener('abort', done);
          resolve();
        };
        const waitTimer = window.setTimeout(done, waitMs);
        abortSignal.addEventListener('abort', done, { once: true });
      });
    }
    throw lastError ?? new Error('Could not download chapter audio right now.');
  };

  let totalBytes = 0;
  let completed = 0;
  let nextIdx = 0;
  let firstError: unknown = null;
  const workerController = new AbortController();
  const onParentAbort = () => workerController.abort();
  params.signal?.addEventListener('abort', onParentAbort, { once: true });

  const workerCount = Math.min(BATCH_CONCURRENCY, texts.length);

  try {
    const runWorker = async () => {
      while (true) {
        if (workerController.signal.aborted || params.signal?.aborted || firstError) {
          return;
        }
        const idx = nextIdx;
        nextIdx += 1;
        if (idx >= texts.length) return;

        const text = texts[idx];
        const key = buildFreeVoiceClipKey(cleanVoice, cleanPitch, text);
        try {
          const existing = await getOfflineVoiceClip(key);
          if (existing) {
            totalBytes += existing.size;
            completed += 1;
            params.onProgress?.(completed, texts.length, totalBytes);
            continue;
          }

          const blob = await fetchBatchWithRetry(text, workerController.signal);
          if (params.signal?.aborted) {
            throw new DOMException('Download cancelled', 'AbortError');
          }

          const savedBlob = await saveOfflineVoiceClip({
            key,
            voiceId: cleanVoice,
            pitch: cleanPitch,
            kind: 'narration',
            bookId: params.bookId,
            chapterIndex: params.chapterIndex,
            blob,
            silent: true,
          });

          totalBytes += savedBlob.size;
          completed += 1;
          params.onProgress?.(completed, texts.length, totalBytes);
        } catch (err) {
          if (!firstError) {
            firstError = err;
            workerController.abort();
          }
          return;
        }
      }
    };

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  } finally {
    params.signal?.removeEventListener('abort', onParentAbort);
  }

  if (firstError) {
    if (firstError instanceof DOMException && firstError.name === 'AbortError') {
      throw firstError;
    }
    const baseMsg =
      firstError instanceof Error
        ? firstError.message
        : 'Could not download chapter audio right now.';
    if (completed > 0) {
      throw new Error(
        `${baseMsg} Saved ${completed}/${texts.length} clips — tap Download again to resume.`
      );
    }
    throw new Error(baseMsg);
  }

  const meta: OfflineChapterMeta = {
    id: buildOfflineChapterId(
      params.bookId,
      params.chapterIndex,
      cleanVoice,
      cleanPitch
    ),
    bookId: params.bookId,
    chapterIndex: params.chapterIndex,
    chapterTitle: params.chapterTitle,
    voiceId: cleanVoice,
    pitch: cleanPitch,
    clipCount: texts.length,
    sizeBytes: totalBytes,
    savedAt: Date.now(),
  };

  const db = await openDb();
  if (db) {
    await new Promise<void>((resolve, reject) => {
      try {
        const tx = db.transaction(CHAPTERS_STORE, 'readwrite');
        const req = tx.objectStore(CHAPTERS_STORE).put(meta);
        req.onsuccess = () => resolve();
        req.onerror = () =>
          reject(req.error ?? new Error('Could not record offline chapter metadata.'));
      } catch (err) {
        reject(err instanceof Error ? err : new Error('Could not record offline chapter.'));
      }
    });
  }

  notifyOfflineVoiceChange();
  return meta;
}

export interface BookOfflineStats {
  savedCount: number;
  totalCount: number;
  totalBytes: number;
  isFullBookSaved: boolean;
}

export function getBookOfflineStats(
  summary: OfflineVoiceSummary | null,
  bookId: string,
  chapters: Chapter[],
  voiceId: string,
  pitch: number
): BookOfflineStats {
  const totalCount = chapters.length;
  if (!summary || totalCount === 0) {
    return { savedCount: 0, totalCount, totalBytes: 0, isFullBookSaved: false };
  }
  let savedCount = 0;
  let totalBytes = 0;
  for (let i = 0; i < totalCount; i++) {
    const id = buildOfflineChapterId(bookId, i, voiceId, pitch);
    const meta = summary.chaptersById.get(id);
    if (meta) {
      savedCount += 1;
      totalBytes += meta.sizeBytes || 0;
    }
  }
  return {
    savedCount,
    totalCount,
    totalBytes,
    isFullBookSaved: totalCount > 0 && savedCount === totalCount,
  };
}

export async function deleteOfflineBook(
  bookId: string,
  voiceId: string,
  pitch: number
): Promise<void> {
  const db = await openDb();
  if (!db) return;
  const cleanPitch = normalizeFreePitch(pitch);
  const cleanVoice = voiceId.trim() || 'clara-us';

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction([CLIPS_STORE, CHAPTERS_STORE], 'readwrite');
      const chStore = tx.objectStore(CHAPTERS_STORE);
      const chReq = chStore.openCursor();
      chReq.onsuccess = () => {
        const cursor = chReq.result;
        if (!cursor) return;
        const row = cursor.value as OfflineChapterMeta;
        if (
          row.bookId === bookId &&
          row.voiceId === cleanVoice &&
          row.pitch === cleanPitch
        ) {
          cursor.delete();
        }
        cursor.continue();
      };
      const clipsStore = tx.objectStore(CLIPS_STORE);
      const clipsReq = clipsStore.openCursor();
      clipsReq.onsuccess = () => {
        const cursor = clipsReq.result;
        if (!cursor) return;
        const row = cursor.value as StoredVoiceClip;
        if (
          row.kind === 'narration' &&
          row.bookId === bookId &&
          row.voiceId === cleanVoice &&
          row.pitch === cleanPitch
        ) {
          warmedClipCache.delete(row.key);
          cursor.delete();
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  notifyOfflineVoiceChange();
}

export async function deleteAllOfflineBookData(bookId: string): Promise<void> {
  const db = await openDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction([CLIPS_STORE, CHAPTERS_STORE], 'readwrite');
      const chStore = tx.objectStore(CHAPTERS_STORE);
      const chReq = chStore.openCursor();
      chReq.onsuccess = () => {
        const cursor = chReq.result;
        if (!cursor) return;
        const row = cursor.value as OfflineChapterMeta;
        if (row.bookId === bookId) {
          cursor.delete();
        }
        cursor.continue();
      };
      const clipsStore = tx.objectStore(CLIPS_STORE);
      const clipsReq = clipsStore.openCursor();
      clipsReq.onsuccess = () => {
        const cursor = clipsReq.result;
        if (!cursor) return;
        const row = cursor.value as StoredVoiceClip;
        if (row.kind === 'narration' && row.bookId === bookId) {
          warmedClipCache.delete(row.key);
          cursor.delete();
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  notifyOfflineVoiceChange();
}

export async function downloadBookWithFreeVoice(params: {
  bookId: string;
  chapters: Chapter[];
  voiceId: string;
  pitch: number;
  onProgress?: (info: {
    chapterIndex: number;
    chapterNumber: number;
    totalChapters: number;
    completedClips: number;
    totalClips: number;
    bytesSaved: number;
  }) => void;
  signal?: AbortSignal;
}): Promise<{ chaptersSaved: number; totalChapters: number; totalBytes: number }> {
  const cleanVoice = params.voiceId.trim() || 'clara-us';
  const cleanPitch = normalizeFreePitch(params.pitch);
  const totalChapters = params.chapters.length;

  if (totalChapters === 0) {
    throw new Error('This book has no chapters to download.');
  }

  const needsHydration = params.chapters.some(
    (ch) => !ch.paragraphs || ch.paragraphs.length === 0
  );
  let resolvedChapters = params.chapters;
  if (needsHydration) {
    const storedChapters = await loadBookChapters(params.bookId);
    if (storedChapters && storedChapters.length > 0) {
      resolvedChapters = params.chapters.map((ch, idx) => {
        if (ch.paragraphs && ch.paragraphs.length > 0) return ch;
        const matched =
          storedChapters.find((sc) => sc.id === ch.id) ?? storedChapters[idx];
        if (matched && Array.isArray(matched.paragraphs) && matched.paragraphs.length > 0) {
          return { ...ch, paragraphs: matched.paragraphs };
        }
        return ch;
      });
    }
  }

  const chapterBatchCounts = resolvedChapters.map(
    (ch) => buildChapterFreeVoiceBatches(ch).length
  );
  const rawTotalClips = chapterBatchCounts.reduce((sum, n) => sum + n, 0);
  if (rawTotalClips === 0) {
    throw new Error('This book has no narration text to download.');
  }
  const totalClips = rawTotalClips;

  let completedBeforeChapter = 0;
  let totalBytes = 0;
  let chaptersSaved = 0;

  for (let i = 0; i < totalChapters; i++) {
    if (params.signal?.aborted) {
      throw new DOMException('Download cancelled', 'AbortError');
    }
    const ch = resolvedChapters[i];
    const chTitle = ch.title?.trim() || `Chapter ${ch.number ?? i + 1}`;
    const count = chapterBatchCounts[i];

    if (count === 0) {
      continue;
    }

    const bytesBeforeChapter = totalBytes;
    const meta = await downloadChapterWithFreeVoice({
      bookId: params.bookId,
      chapterIndex: i,
      chapterTitle: chTitle,
      chapter: ch,
      voiceId: cleanVoice,
      pitch: cleanPitch,
      signal: params.signal,
      onProgress: (chCompleted, _chTotal, chBytes) => {
        params.onProgress?.({
          chapterIndex: i,
          chapterNumber: i + 1,
          totalChapters,
          completedClips: completedBeforeChapter + chCompleted,
          totalClips,
          bytesSaved: bytesBeforeChapter + chBytes,
        });
      },
    });

    completedBeforeChapter += count;
    totalBytes = bytesBeforeChapter + meta.sizeBytes;
    chaptersSaved += 1;
  }

  return { chaptersSaved, totalChapters, totalBytes };
}

