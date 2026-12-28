import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import type { MusicGenre } from '../data/musicCatalog';
import { db, handleFirestoreError, OperationType, withFirestoreRetry } from './firebase';

export interface VinylDiscRecord {
  id: string;
  name: string;
  kind: 'photo' | 'solid';
  imageUrl?: string;
  fallbackGradient: string;
  dotColor: string;
  grooveDark: string;
  grooveLight: string;
  trackGapColor: string;
  deadWaxFill: string;
  builtIn: boolean;
  createdAtMs: number;
}

export interface VinylCollectionState {
  activeDiscId: string;
  customDiscs: VinylDiscRecord[];
  allDiscs: VinylDiscRecord[];
  activeDisc: VinylDiscRecord;
}

const ACTIVE_KEY = 'folio.vinyl.activeDiscId.v1';
const DB_NAME = 'folio-vinyl-db';
const DB_VERSION = 1;
const STORE_NAME = 'discs';
const MAX_CUSTOM_DISCS = 24;
const MAX_DATA_URL_LEN = 155_000;
const SAFE_ID_RE = /^[a-zA-Z0-9_-]+$/;

export const BUILT_IN_VINYL_DISCS: VinylDiscRecord[] = [
  {
    id: 'folio-default',
    name: 'Folio Default',
    kind: 'photo',
    imageUrl: '/assets/aistudio/BF5EAB8C-29D5-4847-94F5-05DA86E97F25_3fdb842a.jpeg',
    fallbackGradient:
      'linear-gradient(180deg, #8f6473 0%, #6d1f26 50%, #8f6473 100%)',
    dotColor: '#f27994',
    grooveDark: 'rgba(18, 6, 10, 0.28)',
    grooveLight: 'rgba(255, 224, 232, 0.18)',
    trackGapColor: 'rgba(28, 4, 8, 0.44)',
    deadWaxFill: 'rgba(30, 8, 12, 0.24)',
    builtIn: true,
    createdAtMs: 3,
  },
  {
    id: 'flower-boy',
    name: 'Flower Boy',
    kind: 'photo',
    imageUrl: '/assets/aistudio/IMG_6387_c0d1ccca.jpeg',
    fallbackGradient:
      'linear-gradient(180deg, #f7a61c 0%, #ef6c1b 42%, #c92c1e 64%, #3c4d24 100%)',
    dotColor: '#f5a623',
    grooveDark: 'rgba(18, 12, 8, 0.30)',
    grooveLight: 'rgba(255, 246, 224, 0.20)',
    trackGapColor: 'rgba(14, 10, 6, 0.48)',
    deadWaxFill: 'rgba(22, 14, 8, 0.26)',
    builtIn: true,
    createdAtMs: 2,
  },
  {
    id: 'crimson-rose',
    name: 'Crimson Rose',
    kind: 'solid',
    fallbackGradient:
      'radial-gradient(circle at 50% 50%, #c91e40 0%, #f6385c 38%, #e82c50 62%, #f6385c 80%, #d92246 94%, #8f112a 100%)',
    dotColor: '#f6385c',
    grooveDark: 'rgba(84, 6, 22, 0.42)',
    grooveLight: 'rgba(255, 204, 216, 0.30)',
    trackGapColor: 'rgba(72, 4, 20, 0.62)',
    deadWaxFill: '#d92448',
    builtIn: true,
    createdAtMs: 1,
  },
];

const DEFAULT_DISC = BUILT_IN_VINYL_DISCS[0];

type VinylListener = (state: VinylCollectionState) => void;

const listeners = new Set<VinylListener>();
let activeDiscId = readStoredActiveId();
let customDiscs: VinylDiscRecord[] = [];
let activeUserId: string | null = null;
let idbLoaded = false;

function readStoredActiveId(): string {
  try {
    const val = window.localStorage.getItem(ACTIVE_KEY)?.trim() || '';
    if (val && SAFE_ID_RE.test(val)) return val;
  } catch {
    // ignore storage errors
  }
  return DEFAULT_DISC.id;
}

function writeStoredActiveId(id: string): void {
  try {
    window.localStorage.setItem(ACTIVE_KEY, id);
  } catch {
    // ignore storage errors
  }
}

function resolveSnapshot(): VinylCollectionState {
  const allDiscs = [...customDiscs, ...BUILT_IN_VINYL_DISCS];
  const activeDisc = allDiscs.find((d) => d.id === activeDiscId) ?? DEFAULT_DISC;
  return {
    activeDiscId: activeDisc.id,
    customDiscs: [...customDiscs],
    allDiscs,
    activeDisc,
  };
}

function emit(): void {
  const snap = resolveSnapshot();
  listeners.forEach((fn) => fn(snap));
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (database: IDBDatabase | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(database);
    };
    const timer = window.setTimeout(() => finish(null), 3500);
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const database = req.result;
        if (!database.objectStoreNames.contains(STORE_NAME)) {
          database.createObjectStore(STORE_NAME, { keyPath: 'id' });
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
        };
        finish(database);
      };
      req.onerror = () => finish(null);
      req.onblocked = () => finish(null);
    } catch {
      finish(null);
    }
  });
}

async function readAllFromIdb(): Promise<VinylDiscRecord[]> {
  const database = await openDb();
  if (!database) return [];
  return new Promise((resolve) => {
    try {
      const tx = database.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? req.result : [];
        const valid = rows
          .filter(
            (r): r is VinylDiscRecord =>
              Boolean(r) &&
              typeof r.id === 'string' &&
              typeof r.name === 'string' &&
              typeof r.imageUrl === 'string' &&
              r.imageUrl.startsWith('data:image/')
          )
          .sort((a, b) => b.createdAtMs - a.createdAtMs);
        resolve(valid);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

async function putInIdb(record: VinylDiscRecord): Promise<void> {
  const database = await openDb();
  if (!database) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = database.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function deleteFromIdb(id: string): Promise<void> {
  const database = await openDb();
  if (!database) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = database.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function buildCustomPhotoRecord(params: {
  id: string;
  name: string;
  imageUrl: string;
  dotColor?: string;
  createdAtMs: number;
}): VinylDiscRecord {
  const safeDot =
    params.dotColor && /^#[0-9a-fA-F]{6}$/.test(params.dotColor)
      ? params.dotColor
      : '#f5a623';
  return {
    id: params.id,
    name: params.name.trim().slice(0, 60) || 'Custom Vinyl',
    kind: 'photo',
    imageUrl: params.imageUrl,
    fallbackGradient: `radial-gradient(circle at 50% 50%, ${safeDot} 0%, #2b241d 100%)`,
    dotColor: safeDot,
    grooveDark: 'rgba(18, 12, 8, 0.30)',
    grooveLight: 'rgba(255, 246, 224, 0.20)',
    trackGapColor: 'rgba(14, 10, 6, 0.48)',
    deadWaxFill: 'rgba(22, 14, 8, 0.26)',
    builtIn: false,
    createdAtMs: params.createdAtMs,
  };
}

function cleanNameFromFile(fileName: string): string {
  const stripped = fileName.replace(/\.[a-zA-Z0-9]+$/, '').replace(/[_-]+/g, ' ').trim();
  if (!stripped) return 'Custom Vinyl';
  return stripped.slice(0, 48).replace(/\b\w/g, (m) => m.toUpperCase());
}

function extractCenterDotHex(canvas: HTMLCanvasElement): string {
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) return '#f5a623';
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let bestR = 245;
    let bestG = 166;
    let bestB = 35;
    let bestScore = -1;
    const step = 16 * 4;
    for (let i = 0; i < data.length; i += step) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const a = data[i + 3];
      if (a < 200) continue;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const sat = max === 0 ? 0 : (max - min) / max;
      const lum = max / 255;
      // Pick a bright vivid swatch so the dot reads crisply against the black center
      const score = sat * 1.4 + (lum > 0.35 && lum < 0.92 ? 0.8 : 0.1);
      if (score > bestScore) {
        bestScore = score;
        bestR = r;
        bestG = g;
        bestB = b;
      }
    }
    const hex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
    return `#${hex(bestR)}${hex(bestG)}${hex(bestB)}`;
  } catch {
    return '#f5a623';
  }
}

export async function compressVinylImageFile(
  file: File
): Promise<{ dataUrl: string; dotColor: string; suggestedName: string }> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read that image file.'));
      el.src = objectUrl;
    });

    const srcSize = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
    if (srcSize <= 0) {
      throw new Error('Selected image has invalid dimensions.');
    }
    const sx = ((img.naturalWidth || img.width) - srcSize) / 2;
    const sy = ((img.naturalHeight || img.height) - srcSize) / 2;

    const sizes = [512, 448, 384, 320];
    const qualities = [0.84, 0.74, 0.64, 0.52];
    const canvas = document.createElement('canvas');
    let chosenUrl = '';
    let dotColor = '#f5a623';

    for (const size of sizes) {
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Image processing is not supported on this device.');
      ctx.clearRect(0, 0, size, size);
      ctx.drawImage(img, sx, sy, srcSize, srcSize, 0, 0, size, size);
      if (size === sizes[0]) {
        dotColor = extractCenterDotHex(canvas);
      }

      for (const q of qualities) {
        const candidate = canvas.toDataURL('image/jpeg', q);
        if (candidate.length <= MAX_DATA_URL_LEN) {
          chosenUrl = candidate;
          break;
        }
      }
      if (chosenUrl) break;
    }

    if (!chosenUrl) {
      throw new Error('That image is too detailed to save. Please try another photo.');
    }

    return {
      dataUrl: chosenUrl,
      dotColor,
      suggestedName: cleanNameFromFile(file.name),
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function ensureVinylStoreHydrated(): Promise<void> {
  if (idbLoaded) return;
  idbLoaded = true;
  const saved = await readAllFromIdb();
  if (saved.length > 0) {
    customDiscs = saved.slice(0, MAX_CUSTOM_DISCS);
    emit();
  }
}

export async function syncVinylFromCloud(uid: string | null): Promise<void> {
  activeUserId = uid;
  await ensureVinylStoreHydrated();
  if (!uid) return;

  try {
    const discsPath = `users/${uid}/vinylDiscs`;
    const discsSnap = await withFirestoreRetry(() =>
      getDocs(
        query(
          collection(db, discsPath),
          where('ownerId', '==', uid),
          limit(MAX_CUSTOM_DISCS)
        )
      )
    );

    const cloudDiscs: VinylDiscRecord[] = [];
    for (const docSnap of discsSnap.docs) {
      const data = docSnap.data();
      const id = typeof data.id === 'string' && SAFE_ID_RE.test(data.id) ? data.id : docSnap.id;
      const imageUrl = typeof data.imageDataUrl === 'string' ? data.imageDataUrl : '';
      if (!imageUrl.startsWith('data:image/')) continue;
      const rec = buildCustomPhotoRecord({
        id,
        name: typeof data.name === 'string' ? data.name : 'Custom Vinyl',
        imageUrl,
        dotColor: typeof data.dotColor === 'string' ? data.dotColor : '#f5a623',
        createdAtMs: Number(data.createdAtMs) || Date.now(),
      });
      cloudDiscs.push(rec);
      void putInIdb(rec);
    }

    if (cloudDiscs.length > 0) {
      const merged = new Map<string, VinylDiscRecord>();
      for (const local of customDiscs) merged.set(local.id, local);
      for (const cloud of cloudDiscs) merged.set(cloud.id, cloud);
      customDiscs = Array.from(merged.values())
        .sort((a, b) => b.createdAtMs - a.createdAtMs)
        .slice(0, MAX_CUSTOM_DISCS);
    }

    const settingsRef = doc(db, 'users', uid, 'settings', 'vinyl');
    const settingsSnap = await withFirestoreRetry(() => getDoc(settingsRef));
    if (settingsSnap.exists()) {
      const cloudActive = settingsSnap.data()?.activeDiscId;
      if (typeof cloudActive === 'string' && SAFE_ID_RE.test(cloudActive)) {
        const all = [...customDiscs, ...BUILT_IN_VINYL_DISCS];
        if (all.some((d) => d.id === cloudActive)) {
          activeDiscId = cloudActive;
          writeStoredActiveId(cloudActive);
        }
      }
    }

    emit();
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `users/${uid}/vinylDiscs`);
  }
}

export async function selectVinylDisc(discId: string): Promise<void> {
  const all = [...customDiscs, ...BUILT_IN_VINYL_DISCS];
  const exists = all.some((d) => d.id === discId);
  if (!exists) return;
  activeDiscId = discId;
  writeStoredActiveId(discId);
  emit();

  if (activeUserId) {
    const uid = activeUserId;
    const settingsPath = `users/${uid}/settings/vinyl`;
    try {
      await withFirestoreRetry(() =>
        setDoc(doc(db, settingsPath), {
          ownerId: uid,
          activeDiscId: discId,
          updatedAt: serverTimestamp(),
        })
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, settingsPath);
    }
  }
}

export async function addCustomVinylDisc(
  file: File,
  customName?: string
): Promise<VinylDiscRecord> {
  const { dataUrl, dotColor, suggestedName } = await compressVinylImageFile(file);
  const now = Date.now();
  const id = `vinyl-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const record = buildCustomPhotoRecord({
    id,
    name: customName?.trim() || suggestedName,
    imageUrl: dataUrl,
    dotColor,
    createdAtMs: now,
  });

  customDiscs = [record, ...customDiscs].slice(0, MAX_CUSTOM_DISCS);
  activeDiscId = record.id;
  writeStoredActiveId(record.id);
  emit();

  await putInIdb(record);

  if (activeUserId) {
    const uid = activeUserId;
    const discPath = `users/${uid}/vinylDiscs/${id}`;
    const settingsPath = `users/${uid}/settings/vinyl`;
    try {
      await withFirestoreRetry(() =>
        setDoc(doc(db, discPath), {
          id,
          ownerId: uid,
          name: record.name,
          imageDataUrl: dataUrl,
          dotColor: record.dotColor,
          createdAtMs: now,
          createdAt: serverTimestamp(),
        })
      );
      await withFirestoreRetry(() =>
        setDoc(doc(db, settingsPath), {
          ownerId: uid,
          activeDiscId: id,
          updatedAt: serverTimestamp(),
        })
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, discPath);
    }
  }

  return record;
}

export async function removeCustomVinylDisc(discId: string): Promise<void> {
  const target = customDiscs.find((d) => d.id === discId);
  if (!target || target.builtIn) return;

  customDiscs = customDiscs.filter((d) => d.id !== discId);
  const fallbackNeeded = activeDiscId === discId;
  if (fallbackNeeded) {
    activeDiscId = DEFAULT_DISC.id;
    writeStoredActiveId(activeDiscId);
  }
  emit();

  await deleteFromIdb(discId);

  if (activeUserId) {
    const uid = activeUserId;
    const discPath = `users/${uid}/vinylDiscs/${discId}`;
    try {
      await withFirestoreRetry(() => deleteDoc(doc(db, discPath)));
      if (fallbackNeeded) {
        const settingsPath = `users/${uid}/settings/vinyl`;
        await withFirestoreRetry(() =>
          setDoc(doc(db, settingsPath), {
            ownerId: uid,
            activeDiscId: DEFAULT_DISC.id,
            updatedAt: serverTimestamp(),
          })
        );
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, discPath);
    }
  }
}

export function getVinylState(): VinylCollectionState {
  return resolveSnapshot();
}

export function subscribeVinylState(listener: VinylListener): () => void {
  listeners.add(listener);
  listener(resolveSnapshot());
  void ensureVinylStoreHydrated();
  return () => {
    listeners.delete(listener);
  };
}

const VINYL_GENRE_BASE_DEG_PER_SEC: Record<MusicGenre, number> = {
  Ambient: 24,
  Piano: 26,
  'Opera & Vocals': 27,
  Folk: 28,
  Acoustic: 29,
  'Lo-Fi & Chill': 30,
  Classical: 31,
  Blues: 31,
  Cinematic: 32,
  Jazz: 34,
  Country: 35,
  'Soul & R&B': 35,
  'Orchestral Pop & Choral Soul': 35,
  'Post-Dubstep & Emotive R&B': 36,
  Indie: 38,
  'Alt Hip-Hop, Neo-Soul & Alt R&B': 39,
  'Soultronica & Psychedelic R&B': 40,
  'Popular Songs': 42,
  Trending: 44,
  Pop: 41,
  'Hip-Hop': 43,
  Funk: 44,
  Rock: 45,
  Electronic: 46,
  Techno: 47,
  'Techno & Vocals': 46,
};

/**
 * Returns a calm, steady rotation speed (deg/sec) calibrated to the song's
 * genre with a subtle deterministic track nuance so every song turns smoothly
 * like a weighted belt-drive turntable with zero stuttering or clock ticks.
 */
export function getVinylSongSpeedDegPerSec(
  trackId: string | undefined | null,
  genre: MusicGenre | undefined | null
): number {
  const base = genre ? VINYL_GENRE_BASE_DEG_PER_SEC[genre] ?? 35 : 35;
  if (!trackId) return base;
  let h = 2166136261;
  for (let i = 0; i < trackId.length; i += 1) {
    h ^= trackId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const offset = (((h >>> 0) % 1000) / 1000 - 0.5) * 5; // -2.5 to +2.5 deg/sec
  return Math.max(22, Math.min(48, base + offset));
}
