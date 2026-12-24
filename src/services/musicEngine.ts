import {
  MUSIC_CATALOG,
  type MusicGenre,
  type MusicTrack,
} from '../data/musicCatalog';
import {
  clearAllOfflineTracks,
  deleteOfflineTrack,
  getOfflineTrackBlob,
  listOfflineTrackMeta,
  saveOfflineTrack,
} from './musicOfflineStore';

export type RepeatMode = 'all' | 'one' | 'off';
export type MusicFilter = 'All' | 'Favorites' | 'Saved Genres' | 'Offline' | MusicGenre;

export interface MusicPlayerState {
  currentTrack: MusicTrack | null;
  genreFilter: MusicFilter;
  favoriteIds: string[];
  savedGenres: MusicGenre[];
  downloadedIds: string[];
  downloadedSizes: Record<string, number>;
  downloadingMap: Record<string, number>;
  offlineBytes: number;
  offlineOnly: boolean;
  isPlayingOffline: boolean;
  isPlaying: boolean;
  isLoading: boolean;
  currentTime: number;
  duration: number;
  shuffle: boolean;
  repeat: RepeatMode;
  volume: number;
  error: string | null;
  queueLength: number;
  queuePosition: number;
  previewTrack: MusicTrack | null;
  previewPlaying: boolean;
  previewLoading: boolean;
  previewCurrentTime: number;
  previewDuration: number;
  previewBytes: number;
  previewFullBytes: number | null;
  previewFromOffline: boolean;
  previewError: string | null;
}

interface CachedPreviewEntry {
  blob: Blob;
  duration: number;
  fullBytes: number | null;
  fromOffline: boolean;
}

const MAX_PREVIEW_CACHE_ITEMS = 15;
const MAX_OFFLINE_BLOB_CACHE_ITEMS = 8;
const PREVIEW_CAP_SECONDS = 22;
const DOWNLOAD_STALL_TIMEOUT_MS = 25_000;

interface SniffedAudioInfo {
  valid: boolean;
  mimeType: string;
  trimOffset: number;
}

function inspectAudioHeader(bytes: Uint8Array, fallbackMime = 'audio/mpeg'): SniffedAudioInfo {
  if (bytes.byteLength < 16) {
    return { valid: false, mimeType: fallbackMime, trimOffset: 0 };
  }

  // Skip leading null padding bytes (some Internet Archive MP3s start with hundreds of 0x00 bytes)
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
  // MPEG ADTS frame sync (MP3 / AAC)
  if (b0 === 0xff && (b1 & 0xe0) === 0xe0) {
    return { valid: true, mimeType: 'audio/mpeg', trimOffset: offset };
  }
  // Ogg container
  if (b0 === 0x4f && b1 === 0x67 && b2 === 0x67 && b3 === 0x53) {
    return { valid: true, mimeType: 'audio/ogg', trimOffset: offset };
  }
  // FLAC
  if (b0 === 0x66 && b1 === 0x4c && b2 === 0x61 && b3 === 0x43) {
    return { valid: true, mimeType: 'audio/flac', trimOffset: offset };
  }
  // WAV / RIFF
  if (b0 === 0x52 && b1 === 0x49 && b2 === 0x46 && b3 === 0x46) {
    return { valid: true, mimeType: 'audio/wav', trimOffset: offset };
  }
  // MP4 / M4A ftyp box at offset+4
  if (
    offset + 8 <= bytes.byteLength &&
    bytes[offset + 4] === 0x66 &&
    bytes[offset + 5] === 0x74 &&
    bytes[offset + 6] === 0x79 &&
    bytes[offset + 7] === 0x70
  ) {
    return { valid: true, mimeType: 'audio/mp4', trimOffset: offset };
  }
  // Reject obvious HTML/JSON error payloads
  if (b0 === 0x3c || b0 === 0x7b || b0 === 0x5b) {
    return { valid: false, mimeType: fallbackMime, trimOffset: 0 };
  }
  // Scan further in the first 4KB for an MP3 frame sync just in case of custom headers
  const scanLimit = Math.min(bytes.byteLength - 2, 4096);
  for (let i = offset; i < scanLimit; i += 1) {
    if (bytes[i] === 0xff && (bytes[i + 1] & 0xf6) === 0xf2) {
      return { valid: true, mimeType: 'audio/mpeg', trimOffset: i };
    }
  }

  return {
    valid: fallbackMime.startsWith('audio/'),
    mimeType: fallbackMime.startsWith('audio/') ? fallbackMime : 'audio/mpeg',
    trimOffset: 0,
  };
}

async function normalizeAudioBlob(blob: Blob, hintedMime?: string): Promise<Blob> {
  const cleanHint =
    hintedMime && hintedMime.startsWith('audio/')
      ? hintedMime.split(';')[0].trim()
      : blob.type && blob.type.startsWith('audio/')
      ? blob.type.split(';')[0].trim()
      : 'audio/mpeg';
  const headBuf = new Uint8Array(await blob.slice(0, 4096).arrayBuffer());
  const info = inspectAudioHeader(headBuf, cleanHint);
  if (!info.valid) {
    throw new Error('Downloaded file was not valid audio.');
  }
  const sliced = info.trimOffset > 0 ? blob.slice(info.trimOffset) : blob;
  if (sliced.type === info.mimeType && info.trimOffset === 0) {
    return sliced;
  }
  return new Blob([sliced], { type: info.mimeType });
}

function isNetworkSaveDataActive(): boolean {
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

type MusicListener = (state: MusicPlayerState) => void;

const STORAGE_KEY = 'folio.music.prefs.v1';
const GAIN_STEPS = [10, 20, 35, 55, 75, 100];

function quantizeGainStep(vol: number): number {
  const pct = Math.max(0, Math.min(100, Math.round(vol * 100)));
  if (pct <= 0) return 0;
  let best = GAIN_STEPS[0];
  let bestDiff = Math.abs(pct - best);
  for (const step of GAIN_STEPS) {
    const diff = Math.abs(pct - step);
    if (diff < bestDiff) {
      best = step;
      bestDiff = diff;
    }
  }
  return best;
}

function perceptualVolume(vol: number): number {
  const clamped = Math.max(0, Math.min(1, vol));
  if (clamped <= 0) return 0;
  return Math.pow(clamped, 2.2);
}

function detectLockedVolumeDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  if (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) return true;
  try {
    const probe = new Audio();
    probe.volume = 0.25;
    return probe.volume > 0.99;
  } catch {
    return false;
  }
}

function randomInt(maxExclusive: number): number {
  if (maxExclusive <= 1) return 0;
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
    let value = 0;
    do {
      crypto.getRandomValues(buf);
      value = buf[0];
    } while (value >= limit);
    return value % maxExclusive;
  }
  return Math.floor(Math.random() * maxExclusive);
}

function fisherYatesShuffle<T>(input: T[]): T[] {
  const arr = [...input];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Produces a genuinely randomized track order that actively prevents back-to-back
 * repeats of the same genre or artist and avoids starting with recently played songs.
 */
function buildSmartShuffledIds(
  items: MusicTrack[],
  options?: { pinFirstId?: string; avoidFirstIds?: Set<string> }
): string[] {
  const pinFirstId = options?.pinFirstId;
  const avoidFirstIds = options?.avoidFirstIds;

  if (items.length <= 1) {
    return items.map((t) => t.id);
  }

  let pinnedTrack: MusicTrack | null = null;
  let remaining = items;
  if (pinFirstId) {
    const found = items.find((t) => t.id === pinFirstId);
    if (found) {
      pinnedTrack = found;
      remaining = items.filter((t) => t.id !== pinFirstId);
    }
  }

  // Start with a fresh high-entropy shuffle of all candidate tracks
  const pool = fisherYatesShuffle(remaining);
  const result: MusicTrack[] = [];

  if (pinnedTrack) {
    result.push(pinnedTrack);
  }

  while (pool.length > 0) {
    const prev = result.length > 0 ? result[result.length - 1] : null;
    const isOpeningPick = result.length === 0;

    // Build candidate subsets ordered by best variety
    let candidates: number[] = [];

    if (prev) {
      const diffBoth: number[] = [];
      const diffGenre: number[] = [];
      const diffArtist: number[] = [];
      for (let i = 0; i < pool.length; i += 1) {
        const t = pool[i];
        const sameGenre = t.genre === prev.genre;
        const sameArtist = t.artist === prev.artist;
        if (!sameGenre && !sameArtist) diffBoth.push(i);
        else if (!sameGenre) diffGenre.push(i);
        else if (!sameArtist) diffArtist.push(i);
      }
      if (diffBoth.length > 0) candidates = diffBoth;
      else if (diffGenre.length > 0) candidates = diffGenre;
      else if (diffArtist.length > 0) candidates = diffArtist;
    } else if (avoidFirstIds && avoidFirstIds.size > 0) {
      const fresh: number[] = [];
      for (let i = 0; i < pool.length; i += 1) {
        if (!avoidFirstIds.has(pool[i].id)) fresh.push(i);
      }
      if (fresh.length > 0) candidates = fresh;
    }

    if (candidates.length === 0) {
      candidates = pool.map((_, i) => i);
    }

    // Weight subtly by remaining count per genre so larger genres distribute evenly
    // instead of clumping together at the end of the queue.
    let chosenPoolIdx = candidates[randomInt(candidates.length)];
    if (candidates.length > 1) {
      const genreCounts = new Map<string, number>();
      for (const idx of candidates) {
        const g = pool[idx].genre;
        genreCounts.set(g, (genreCounts.get(g) ?? 0) + 1);
      }
      if (genreCounts.size > 1) {
        let totalWeight = 0;
        const weights = candidates.map((idx) => {
          // Mild weighting keeps picks very random while preventing tail clumps
          const w = isOpeningPick ? 1 : Math.pow(genreCounts.get(pool[idx].genre) ?? 1, 0.75);
          totalWeight += w;
          return w;
        });
        let roll = (randomInt(1_000_000) / 1_000_000) * totalWeight;
        for (let k = 0; k < candidates.length; k += 1) {
          roll -= weights[k];
          if (roll <= 0) {
            chosenPoolIdx = candidates[k];
            break;
          }
        }
      }
    }

    const [picked] = pool.splice(chosenPoolIdx, 1);
    result.push(picked);
  }

  return result.map((t) => t.id);
}

interface SavedMusicPrefs {
  volume?: number;
  shuffle?: boolean;
  repeat?: RepeatMode;
  genreFilter?: MusicFilter;
  favoriteIds?: string[];
  savedGenres?: MusicGenre[];
  offlineOnly?: boolean;
}

function loadSavedMusicPrefs(): SavedMusicPrefs {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as SavedMusicPrefs;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveMusicPrefs(prefs: SavedMusicPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage errors
  }
}

/**
 * Independent native HTML5 <audio playsInline> Music Player Engine.
 * Plays 91+ free tracks across 16 genres outside the tab and on locked screens,
 * with automatic skip-to-next, Fisher-Yates shuffle mix, repeat modes, seek bar,
 * Media Session lock-screen controls, and true 0% mute (including iOS Safari).
 */
class MusicPlayerEngine {
  private audio: HTMLAudioElement | null = null;
  private previewAudio: HTMLAudioElement | null = null;
  private listeners = new Set<MusicListener>();
  private genreFilter: MusicFilter = 'All';
  private favoriteIds = new Set<string>();
  private savedGenres = new Set<MusicGenre>();
  private downloadedIds = new Set<string>();
  private downloadedSizes = new Map<string, number>();
  private downloadingMap = new Map<string, number>();
  private downloadInFlight = new Map<string, Promise<boolean>>();
  private offlineBytes = 0;
  private offlineOnly = false;
  private isPlayingOffline = false;
  private offlineBlobCache = new Map<string, Blob>();
  private activeObjectUrl: string | null = null;
  private previewObjectUrl: string | null = null;
  private retriedOfflineRepairForGen = false;
  private previewCache = new Map<string, CachedPreviewEntry>();
  private previewTrack: MusicTrack | null = null;
  private previewPlaying = false;
  private previewLoading = false;
  private previewCurrentTime = 0;
  private previewDuration = 0;
  private previewBytes = 0;
  private previewFullBytes: number | null = null;
  private previewFromOffline = false;
  private previewError: string | null = null;
  private previewGeneration = 0;
  private queue: string[] = [];
  private currentIndex = -1;
  private currentTrack: MusicTrack | null = null;
  private isPlaying = false;
  private isLoading = false;
  private currentTime = 0;
  private duration = 0;
  private shuffle = false;
  private repeat: RepeatMode = 'all';
  private volume = 0.4;
  private activeGainStep = 100;
  private error: string | null = null;
  private lockedVolumeDevice: boolean | null = null;
  private gainReloadTimer: number | null = null;
  private loadGuardTimer: number | null = null;
  private retryTimer: number | null = null;
  private prefetchTimer: number | null = null;
  private playGeneration = 0;
  private activeTrackUsingGain = false;
  private retriedDirectForGen = false;
  private retriedTransientForGen = false;
  private consecutiveErrors = 0;
  private recentHistory: string[] = [];

  constructor() {
    const saved = loadSavedMusicPrefs();
    const validGenres = new Set<MusicGenre>(MUSIC_CATALOG.map((t) => t.genre));
    if (typeof saved.volume === 'number' && Number.isFinite(saved.volume)) {
      this.volume = Math.max(0, Math.min(1, saved.volume));
    }
    if (typeof saved.shuffle === 'boolean') {
      this.shuffle = saved.shuffle;
    }
    if (typeof saved.offlineOnly === 'boolean') {
      this.offlineOnly = saved.offlineOnly;
    }
    if (saved.repeat === 'all' || saved.repeat === 'one' || saved.repeat === 'off') {
      this.repeat = saved.repeat;
    }
    if (Array.isArray(saved.favoriteIds)) {
      const validIds = new Set(MUSIC_CATALOG.map((t) => t.id));
      for (const id of saved.favoriteIds) {
        if (typeof id === 'string' && validIds.has(id)) {
          this.favoriteIds.add(id);
        }
      }
    }
    if (Array.isArray(saved.savedGenres)) {
      for (const g of saved.savedGenres) {
        if (typeof g === 'string' && validGenres.has(g as MusicGenre)) {
          this.savedGenres.add(g as MusicGenre);
        }
      }
    }
    if (typeof saved.genreFilter === 'string') {
      const valid =
        saved.genreFilter === 'All' ||
        saved.genreFilter === 'Favorites' ||
        saved.genreFilter === 'Saved Genres' ||
        saved.genreFilter === 'Offline' ||
        validGenres.has(saved.genreFilter as MusicGenre);
      if (valid) this.genreFilter = saved.genreFilter;
    }
    this.rebuildQueue(undefined, false);
    if (typeof window !== 'undefined') {
      void this.hydrateOfflineIndex();
    }
  }

  private cacheOfflineBlob(id: string, blob: Blob): void {
    if (this.offlineBlobCache.has(id)) {
      this.offlineBlobCache.delete(id);
    }
    this.offlineBlobCache.set(id, blob);
    if (this.offlineBlobCache.size > MAX_OFFLINE_BLOB_CACHE_ITEMS) {
      const oldestKey = this.offlineBlobCache.keys().next().value;
      if (oldestKey) this.offlineBlobCache.delete(oldestKey);
    }
  }

  public warmOfflineTrack(trackId: string): void {
    if (!this.downloadedIds.has(trackId) || this.offlineBlobCache.has(trackId)) return;
    void getOfflineTrackBlob(trackId).then((blob) => {
      if (blob && this.downloadedIds.has(trackId)) {
        this.cacheOfflineBlob(trackId, blob);
      }
    });
  }

  private async hydrateOfflineIndex(): Promise<void> {
    const metaList = await listOfflineTrackMeta();
    this.downloadedIds.clear();
    this.downloadedSizes.clear();
    let total = 0;
    for (const item of metaList) {
      this.downloadedIds.add(item.id);
      this.downloadedSizes.set(item.id, item.sizeBytes);
      total += item.sizeBytes;
    }
    this.offlineBytes = total;
    if (this.genreFilter === 'Offline') {
      this.rebuildQueue(this.currentTrack?.id, true);
    }
    // Pre-warm the 2 most recently saved offline tracks so tapping Play works synchronously on mobile
    for (const item of metaList.slice(0, 2)) {
      this.warmOfflineTrack(item.id);
    }
    this.emit();
  }

  private persist(): void {
    saveMusicPrefs({
      volume: this.volume,
      shuffle: this.shuffle,
      repeat: this.repeat,
      genreFilter: this.genreFilter,
      favoriteIds: Array.from(this.favoriteIds),
      savedGenres: Array.from(this.savedGenres),
      offlineOnly: this.offlineOnly,
    });
  }

  private revokeActiveObjectUrl(): void {
    if (this.activeObjectUrl) {
      URL.revokeObjectURL(this.activeObjectUrl);
      this.activeObjectUrl = null;
    }
  }

  private revokePreviewObjectUrl(): void {
    if (this.previewObjectUrl) {
      URL.revokeObjectURL(this.previewObjectUrl);
      this.previewObjectUrl = null;
    }
  }

  private clearAsyncTimers(): void {
    if (this.loadGuardTimer !== null) {
      window.clearTimeout(this.loadGuardTimer);
      this.loadGuardTimer = null;
    }
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.prefetchTimer !== null) {
      window.clearTimeout(this.prefetchTimer);
      this.prefetchTimer = null;
    }
  }

  private isVolumeLocked(): boolean {
    if (this.lockedVolumeDevice === null) {
      this.lockedVolumeDevice = detectLockedVolumeDevice();
    }
    return this.lockedVolumeDevice;
  }

  private getFilteredTracks(genre: MusicFilter = this.genreFilter): MusicTrack[] {
    if (genre === 'All') return MUSIC_CATALOG;
    if (genre === 'Favorites') {
      return MUSIC_CATALOG.filter((t) => this.favoriteIds.has(t.id));
    }
    if (genre === 'Saved Genres') {
      return MUSIC_CATALOG.filter((t) => this.savedGenres.has(t.genre));
    }
    if (genre === 'Offline') {
      return MUSIC_CATALOG.filter((t) => this.downloadedIds.has(t.id));
    }
    return MUSIC_CATALOG.filter((t) => t.genre === genre);
  }

  private findTrackById(id: string): MusicTrack | null {
    return MUSIC_CATALOG.find((t) => t.id === id) ?? null;
  }

  private recordHistory(trackId: string): void {
    this.recentHistory = [
      trackId,
      ...this.recentHistory.filter((id) => id !== trackId),
    ].slice(0, 16);
  }

  private getAvoidFirstSet(poolSize: number): Set<string> {
    if (poolSize <= 1) return new Set();
    const limit = Math.min(this.recentHistory.length, Math.max(1, Math.floor(poolSize * 0.6)));
    return new Set(this.recentHistory.slice(0, limit));
  }

  private rebuildQueue(pinTrackId?: string, keepCurrent = true): void {
    const list = this.getFilteredTracks();
    const targetPin =
      pinTrackId ?? (keepCurrent && this.currentTrack ? this.currentTrack.id : undefined);
    this.queue = this.shuffle
      ? buildSmartShuffledIds(list, {
          pinFirstId: targetPin,
          avoidFirstIds: targetPin ? undefined : this.getAvoidFirstSet(list.length),
        })
      : list.map((t) => t.id);

    if (targetPin) {
      const idx = this.queue.indexOf(targetPin);
      this.currentIndex = idx >= 0 ? idx : -1;
    } else if (this.queue.length > 0 && this.currentIndex < 0) {
      this.currentIndex = 0;
    } else if (this.queue.length === 0) {
      this.currentIndex = -1;
    }
  }

  private applyElementVolume(el: HTMLAudioElement, vol: number): void {
    const clamped = Math.max(0, Math.min(1, vol));
    if (clamped <= 0) {
      el.muted = true;
      el.volume = 0;
    } else {
      el.muted = false;
      // Use direct linear/gentle curve so reducing volume lowers audio and increasing raises it predictably
      el.volume = clamped;
    }
  }

  private buildTrackSrc(track: MusicTrack, gainStep: number, cacheBust = false): string {
    const params: string[] = [];
    if (this.isVolumeLocked() && gainStep > 0 && gainStep < 100) {
      params.push(`gain=${gainStep}`);
    }
    if (cacheBust) {
      params.push(`r=${Date.now()}`);
    }
    return params.length > 0 ? `${track.streamUrl}?${params.join('&')}` : track.streamUrl;
  }

  private scheduleNextPrefetch(): void {
    if (typeof window === 'undefined' || this.queue.length <= 1 || this.currentIndex < 0) return;
    // Never waste mobile data prefetching full upcoming songs when Offline Only or Save-Data is active
    if (this.offlineOnly || isNetworkSaveDataActive()) return;
    if (this.prefetchTimer !== null) {
      window.clearTimeout(this.prefetchTimer);
    }
    const nextIdx = (this.currentIndex + 1) % this.queue.length;
    const nextId = this.queue[nextIdx];
    if (!nextId || nextId === this.currentTrack?.id || this.downloadedIds.has(nextId)) return;

    const gainStep = this.isVolumeLocked() ? quantizeGainStep(this.volume) || 100 : 100;
    const gainQuery = gainStep > 0 && gainStep < 100 ? `?gain=${gainStep}` : '';
    const gen = this.playGeneration;

    this.prefetchTimer = window.setTimeout(() => {
      this.prefetchTimer = null;
      if (
        this.playGeneration !== gen ||
        !this.isPlaying ||
        this.offlineOnly ||
        this.downloadedIds.has(nextId) ||
        isNetworkSaveDataActive()
      ) {
        return;
      }
      fetch(`/api/music/prefetch/${encodeURIComponent(nextId)}${gainQuery}`, {
        method: 'POST',
      }).catch(() => {});
    }, 1800);
  }

  private updateMediaSession(): void {
    // Intentionally do NOT override navigator.mediaSession metadata or handlers here:
    // the OS lock-screen / outside audio player should always display the user's
    // reading content and book cover, never background music.
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('folio:music-playback-change'));
    }
  }

  private handleTrackLoadFailure(): void {
    const track = this.currentTrack;
    if (!track) return;

    const gen = this.playGeneration;
    if (this.loadGuardTimer !== null) {
      window.clearTimeout(this.loadGuardTimer);
      this.loadGuardTimer = null;
    }

    // 0. Dedicated recovery for offline blob: tracks (never silently skip or loop endlessly)
    if (this.isPlayingOffline) {
      if (!this.retriedOfflineRepairForGen) {
        this.retriedOfflineRepairForGen = true;
        this.isLoading = true;
        this.isPlaying = false;
        this.error = null;
        this.emit();
        void (async () => {
          try {
            const rawBlob =
              this.offlineBlobCache.get(track.id) ?? (await getOfflineTrackBlob(track.id));
            if (this.playGeneration !== gen || this.currentTrack?.id !== track.id) return;
            if (!rawBlob) {
              throw new Error('Missing offline audio');
            }
            const repaired = await normalizeAudioBlob(rawBlob);
            if (this.playGeneration !== gen || this.currentTrack?.id !== track.id) return;
            this.cacheOfflineBlob(track.id, repaired);
            const el = this.ensureAudio();
            if (!el) return;
            this.revokeActiveObjectUrl();
            const url = URL.createObjectURL(repaired);
            this.activeObjectUrl = url;
            el.src = url;
            this.loadGuardTimer = window.setTimeout(() => {
              this.loadGuardTimer = null;
              if (this.playGeneration !== gen || !this.isLoading || this.isPlaying) return;
              this.isLoading = false;
              this.isPlaying = false;
              this.error = `Could not play offline copy of "${track.title}". Remove and re-download it.`;
              this.emit();
            }, 6000);
            await el.play();
          } catch {
            if (this.playGeneration !== gen || this.currentTrack?.id !== track.id) return;
            this.clearAsyncTimers();
            this.isLoading = false;
            this.isPlaying = false;
            this.error = `Could not play offline copy of "${track.title}". Remove and re-download it.`;
            this.emit();
          }
        })();
        return;
      }

      this.isLoading = false;
      this.isPlaying = false;
      this.error = `Could not play offline copy of "${track.title}". Remove and re-download it.`;
      this.emit();
      return;
    }

    // 1. On iOS/iPad, fall back immediately from ?gain=XX to fast direct stream
    if (this.activeTrackUsingGain && !this.retriedDirectForGen) {
      this.retriedDirectForGen = true;
      this.playTrack(track, {
        keepQueue: true,
        isInternalRetry: true,
        forceDirectStream: true,
      });
      return;
    }

    // 2. Retry once after a short backoff for transient upstream 502/network blips
    if (!this.retriedTransientForGen) {
      this.retriedTransientForGen = true;
      this.isLoading = true;
      this.isPlaying = false;
      this.error = null;
      this.emit();
      this.retryTimer = window.setTimeout(() => {
        this.retryTimer = null;
        if (this.playGeneration !== gen || this.currentTrack?.id !== track.id) return;
        this.playTrack(track, {
          keepQueue: true,
          isInternalRetry: true,
          forceDirectStream: this.retriedDirectForGen,
          cacheBust: true,
        });
      }, 550);
      return;
    }

    this.isLoading = false;
    this.isPlaying = false;
    this.consecutiveErrors += 1;
    if (this.consecutiveErrors <= 5 && this.queue.length > 1) {
      this.advance(1, true, { isAutoAdvance: true });
      return;
    }
    this.error = 'Could not load this track right now. Tap Next to skip.';
    this.emit();
  }

  private ensureAudio(): HTMLAudioElement | null {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
    if (this.audio) return this.audio;

    const el = new Audio();
    // Use metadata preload instead of auto so unused tracks don't burn mobile data
    el.preload = 'metadata';
    el.setAttribute('playsinline', '');
    el.setAttribute('webkit-playsinline', '');
    this.applyElementVolume(el, this.volume);

    el.addEventListener('loadedmetadata', () => {
      this.duration = Number.isFinite(el.duration) ? el.duration : 0;
      this.emit();
    });

    el.addEventListener('canplay', () => {
      if (this.loadGuardTimer !== null) {
        window.clearTimeout(this.loadGuardTimer);
        this.loadGuardTimer = null;
      }
    });

    el.addEventListener('timeupdate', () => {
      this.currentTime = el.currentTime || 0;
      if (Number.isFinite(el.duration) && el.duration > 0) {
        this.duration = el.duration;
      }
      this.emit();
    });

    el.addEventListener('playing', () => {
      if (this.loadGuardTimer !== null) {
        window.clearTimeout(this.loadGuardTimer);
        this.loadGuardTimer = null;
      }
      this.isPlaying = true;
      this.isLoading = false;
      this.error = null;
      this.consecutiveErrors = 0;
      this.updateMediaSession();
      this.scheduleNextPrefetch();
      this.emit();
    });

    el.addEventListener('pause', () => {
      this.isPlaying = false;
      this.isLoading = false;
      this.updateMediaSession();
      this.emit();
    });

    el.addEventListener('waiting', () => {
      if (this.currentTrack && this.isPlaying) {
        this.isLoading = true;
        this.emit();
      }
    });

    el.addEventListener('ended', () => {
      if (this.repeat === 'one' && this.currentTrack) {
        el.currentTime = 0;
        el.play().catch(() => {});
        return;
      }
      this.advance(1, true, { isAutoAdvance: true });
    });

    el.addEventListener('error', () => {
      this.handleTrackLoadFailure();
    });

    this.audio = el;
    return el;
  }

  private emit(): void {
    const snap = this.getState();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  public getState(): MusicPlayerState {
    const sizesObj: Record<string, number> = {};
    for (const [k, v] of this.downloadedSizes) {
      sizesObj[k] = v;
    }
    const downloadingObj: Record<string, number> = {};
    for (const [k, v] of this.downloadingMap) {
      downloadingObj[k] = v;
    }
    return {
      currentTrack: this.currentTrack,
      genreFilter: this.genreFilter,
      favoriteIds: Array.from(this.favoriteIds),
      savedGenres: Array.from(this.savedGenres),
      downloadedIds: Array.from(this.downloadedIds),
      downloadedSizes: sizesObj,
      downloadingMap: downloadingObj,
      offlineBytes: this.offlineBytes,
      offlineOnly: this.offlineOnly,
      isPlayingOffline: this.isPlayingOffline,
      isPlaying: this.isPlaying,
      isLoading: this.isLoading,
      currentTime: this.currentTime,
      duration: this.duration,
      shuffle: this.shuffle,
      repeat: this.repeat,
      volume: this.volume,
      error: this.error,
      queueLength: this.queue.length,
      queuePosition: this.currentTrack && this.currentIndex >= 0 ? this.currentIndex + 1 : 0,
      previewTrack: this.previewTrack,
      previewPlaying: this.previewPlaying,
      previewLoading: this.previewLoading,
      previewCurrentTime: this.previewCurrentTime,
      previewDuration: this.previewDuration,
      previewBytes: this.previewBytes,
      previewFullBytes: this.previewFullBytes,
      previewFromOffline: this.previewFromOffline,
      previewError: this.previewError,
    };
  }

  public subscribe(listener: MusicListener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  public setGenreFilter(genre: MusicFilter): void {
    this.genreFilter = genre;
    this.rebuildQueue(this.currentTrack?.id, true);
    this.persist();
    this.emit();
  }

  public isFavorite(trackId: string): boolean {
    return this.favoriteIds.has(trackId);
  }

  public toggleFavorite(trackId: string): void {
    if (!MUSIC_CATALOG.some((t) => t.id === trackId)) return;
    if (this.favoriteIds.has(trackId)) {
      this.favoriteIds.delete(trackId);
    } else {
      this.favoriteIds.add(trackId);
    }
    if (this.genreFilter === 'Favorites') {
      this.rebuildQueue(this.currentTrack?.id, true);
    }
    this.persist();
    this.emit();
  }

  public isSavedGenre(genre: MusicGenre): boolean {
    return this.savedGenres.has(genre);
  }

  public toggleSavedGenre(genre: MusicGenre): void {
    if (!MUSIC_CATALOG.some((t) => t.genre === genre)) return;
    if (this.savedGenres.has(genre)) {
      this.savedGenres.delete(genre);
    } else {
      this.savedGenres.add(genre);
    }
    if (this.genreFilter === 'Saved Genres') {
      this.rebuildQueue(this.currentTrack?.id, true);
    }
    this.persist();
    this.emit();
  }

  public clearSavedGenres(): void {
    this.savedGenres.clear();
    if (this.genreFilter === 'Saved Genres') {
      this.rebuildQueue(this.currentTrack?.id, true);
    }
    this.persist();
    this.emit();
  }

  public playSavedGenresMix(): void {
    const pool = this.getFilteredTracks('Saved Genres');
    if (pool.length === 0) return;
    this.consecutiveErrors = 0;
    this.genreFilter = 'Saved Genres';
    this.shuffle = false;
    this.repeat = 'all';
    this.queue = pool.map((t) => t.id);
    this.currentIndex = 0;
    this.persist();
    const first = this.findTrackById(this.queue[0]);
    if (first) this.playTrack(first, { keepQueue: true });
  }

  public playTrack(
    track: MusicTrack,
    options?: {
      keepQueue?: boolean;
      isInternalRetry?: boolean;
      isAutoAdvance?: boolean;
      forceDirectStream?: boolean;
      cacheBust?: boolean;
    }
  ): void {
    const el = this.ensureAudio();
    if (!el) return;

    // Pause any active low-data teaser so full track and preview never overlap
    this.stopPreview(true);

    this.clearAsyncTimers();
    this.playGeneration += 1;
    const gen = this.playGeneration;

    if (!options?.isInternalRetry) {
      this.retriedDirectForGen = Boolean(options?.forceDirectStream);
      this.retriedTransientForGen = false;
      this.retriedOfflineRepairForGen = false;
      if (!options?.isAutoAdvance) {
        this.consecutiveErrors = 0;
      }
    }

    if (!options?.keepQueue) {
      const inCurrentGenre =
        this.genreFilter === 'All' ||
        (this.genreFilter === 'Favorites'
          ? this.favoriteIds.has(track.id)
          : this.genreFilter === 'Saved Genres'
          ? this.savedGenres.has(track.genre)
          : this.genreFilter === 'Offline'
          ? this.downloadedIds.has(track.id)
          : track.genre === this.genreFilter);
      if (!inCurrentGenre) {
        this.genreFilter = this.downloadedIds.has(track.id) && this.offlineOnly ? 'Offline' : track.genre;
      }
      this.rebuildQueue(track.id, false);
    } else {
      const idx = this.queue.indexOf(track.id);
      if (idx >= 0) this.currentIndex = idx;
    }

    this.currentTrack = track;
    this.recordHistory(track.id);
    this.currentTime = 0;
    this.duration = 0;
    this.error = null;
    this.isPlayingOffline = false;
    this.isLoading = true;
    this.emit();

    const playOfflineBlob = (blob: Blob) => {
      if (this.playGeneration !== gen) return;
      this.revokeActiveObjectUrl();
      const url = URL.createObjectURL(blob);
      this.activeObjectUrl = url;
      this.isPlayingOffline = true;
      this.activeGainStep = 100;
      this.activeTrackUsingGain = false;
      this.applyElementVolume(el, this.volume);
      // Do NOT call el.load() right before el.play() on blob: URLs — preserves mobile Safari gesture tokens
      el.src = url;
      this.emit();

      this.loadGuardTimer = window.setTimeout(() => {
        this.loadGuardTimer = null;
        if (this.playGeneration !== gen || !this.isLoading || this.isPlaying) return;
        this.handleTrackLoadFailure();
      }, 6000);

      el.play()
        .then(() => {
          if (this.playGeneration !== gen) return;
          this.updateMediaSession();
        })
        .catch((err: unknown) => {
          if (this.playGeneration !== gen) return;
          const name = (err as { name?: string })?.name;
          if (name === 'AbortError') return;
          this.clearAsyncTimers();
          this.isPlaying = false;
          this.isLoading = false;
          if (name === 'NotAllowedError') {
            this.error = 'Tap Play again to start this offline song.';
          } else {
            this.handleTrackLoadFailure();
            return;
          }
          this.emit();
        });
    };

    // Fast synchronous path: if offline blob is already warmed in memory, start playing
    // inside the user gesture with zero async IndexedDB gap!
    const cachedOfflineBlob = this.offlineBlobCache.get(track.id);
    if (cachedOfflineBlob && this.downloadedIds.has(track.id)) {
      playOfflineBlob(cachedOfflineBlob);
      return;
    }

    const startPlayback = async () => {
      const offlineBlob = await getOfflineTrackBlob(track.id);
      if (this.playGeneration !== gen) return;

      if (offlineBlob) {
        this.cacheOfflineBlob(track.id, offlineBlob);
        playOfflineBlob(offlineBlob);
        return;
      }

      if (this.offlineOnly) {
        this.revokeActiveObjectUrl();
        el.pause();
        this.isPlaying = false;
        this.isLoading = false;
        this.isPlayingOffline = false;
        if (options?.isAutoAdvance) {
          const nextOffline = this.queue
            .map((id) => this.findTrackById(id))
            .find((t): t is MusicTrack => Boolean(t && this.downloadedIds.has(t.id) && t.id !== track.id));
          if (nextOffline) {
            this.playTrack(nextOffline, { keepQueue: true, isAutoAdvance: true });
            return;
          }
        }
        this.error = 'Offline Only is on — download this song first or turn off Offline Only to stream.';
        this.emit();
        return;
      }

      this.revokeActiveObjectUrl();
      const desiredStep = options?.forceDirectStream
        ? 100
        : this.isVolumeLocked()
        ? quantizeGainStep(this.volume) || 100
        : 100;
      this.activeGainStep = desiredStep;
      this.activeTrackUsingGain = this.isVolumeLocked() && desiredStep > 0 && desiredStep < 100;
      this.applyElementVolume(el, this.volume);
      el.src = this.buildTrackSrc(track, desiredStep, Boolean(options?.cacheBust));
      el.load();
      this.emit();

      const stallTimeoutMs = this.activeTrackUsingGain ? 8500 : 16000;
      this.loadGuardTimer = window.setTimeout(() => {
        this.loadGuardTimer = null;
        if (this.playGeneration !== gen || !this.isLoading || this.isPlaying) return;
        this.handleTrackLoadFailure();
      }, stallTimeoutMs);

      el.play()
        .then(() => {
          if (this.playGeneration !== gen) return;
          this.updateMediaSession();
        })
        .catch((err: unknown) => {
          if (this.playGeneration !== gen) return;
          const name = (err as { name?: string })?.name;
          if (name === 'AbortError') return;
          if (name === 'NotAllowedError') {
            this.clearAsyncTimers();
            this.isPlaying = false;
            this.isLoading = false;
            this.error = null;
            this.emit();
            return;
          }
          // Let the audio error/load-guard handler manage stream fallbacks cleanly
        });
    };

    void startPlayback();
  }

  public isDownloaded(trackId: string): boolean {
    return this.downloadedIds.has(trackId);
  }

  public setOfflineOnly(enabled: boolean): void {
    this.offlineOnly = enabled;
    if (enabled && this.prefetchTimer !== null) {
      window.clearTimeout(this.prefetchTimer);
      this.prefetchTimer = null;
    }
    this.persist();
    this.emit();
  }

  public async downloadTrack(track: MusicTrack): Promise<boolean> {
    if (this.downloadedIds.has(track.id)) return true;
    const pending = this.downloadInFlight.get(track.id);
    if (pending) return pending;

    const task = (async (): Promise<boolean> => {
      this.downloadingMap.set(track.id, 0);
      this.error = null;
      this.emit();
      const controller = new AbortController();
      let stallTimer: number | null = window.setTimeout(
        () => controller.abort(),
        DOWNLOAD_STALL_TIMEOUT_MS
      );
      const resetStallTimer = () => {
        if (stallTimer !== null) window.clearTimeout(stallTimer);
        stallTimer = window.setTimeout(() => controller.abort(), DOWNLOAD_STALL_TIMEOUT_MS);
      };
      try {
        const sep = track.streamUrl.includes('?') ? '&' : '?';
        const downloadUrl = `${track.streamUrl}${sep}download=1`;
        const res = await fetch(downloadUrl, { method: 'GET', signal: controller.signal });
        resetStallTimer();
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (!res.ok || ct.includes('text/html') || ct.includes('application/json')) {
          throw new Error('Could not download song.');
        }

        const totalHeader = Number(res.headers.get('content-length') || 0);
        let rawBlob: Blob;

        if (res.body && typeof res.body.getReader === 'function') {
          const reader = res.body.getReader();
          const chunks: BlobPart[] = [];
          let received = 0;
          let lastPct = 0;
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            resetStallTimer();
            if (value) {
              chunks.push(value);
              received += value.byteLength;
              if (totalHeader > 0) {
                const pct = Math.min(99, Math.round((received / totalHeader) * 100));
                if (pct !== lastPct) {
                  lastPct = pct;
                  this.downloadingMap.set(track.id, pct);
                  this.emit();
                }
              } else if (this.downloadingMap.get(track.id) !== -1) {
                this.downloadingMap.set(track.id, -1);
                this.emit();
              }
            }
          }
          if (totalHeader > 0 && received < totalHeader * 0.98) {
            throw new Error('Download ended early before the full song finished.');
          }
          rawBlob = new Blob(chunks, {
            type: ct.startsWith('audio/') ? ct.split(';')[0].trim() : 'audio/mpeg',
          });
        } else {
          rawBlob = await res.blob();
        }

        if (rawBlob.size < 8_000) {
          throw new Error('Downloaded audio file was too small.');
        }

        const blob = await normalizeAudioBlob(rawBlob, ct);
        const meta = await saveOfflineTrack(track, blob);
        this.cacheOfflineBlob(track.id, blob);
        const prevSize = this.downloadedSizes.get(track.id) ?? 0;
        this.downloadedIds.add(track.id);
        this.downloadedSizes.set(track.id, meta.sizeBytes);
        this.offlineBytes = Math.max(0, this.offlineBytes - prevSize + meta.sizeBytes);
        if (this.genreFilter === 'Offline') {
          this.rebuildQueue(this.currentTrack?.id, true);
        }
        return true;
      } catch {
        this.error = `Could not download "${track.title}" right now. Try again on a stronger connection.`;
        return false;
      } finally {
        if (stallTimer !== null) {
          window.clearTimeout(stallTimer);
          stallTimer = null;
        }
        this.downloadingMap.delete(track.id);
        this.downloadInFlight.delete(track.id);
        this.emit();
      }
    })();

    this.downloadInFlight.set(track.id, task);
    return task;
  }

  public async downloadTracks(tracks: MusicTrack[]): Promise<number> {
    let savedCount = 0;
    for (const track of tracks) {
      if (this.downloadedIds.has(track.id)) continue;
      const ok = await this.downloadTrack(track);
      if (ok) savedCount += 1;
    }
    return savedCount;
  }

  public async removeDownload(trackId: string): Promise<void> {
    await deleteOfflineTrack(trackId);
    this.offlineBlobCache.delete(trackId);
    const prevSize = this.downloadedSizes.get(trackId) ?? 0;
    this.downloadedIds.delete(trackId);
    this.downloadedSizes.delete(trackId);
    this.offlineBytes = Math.max(0, this.offlineBytes - prevSize);
    if (this.currentTrack?.id === trackId && this.isPlayingOffline) {
      this.isPlayingOffline = false;
    }
    if (this.genreFilter === 'Offline') {
      this.rebuildQueue(this.currentTrack?.id, true);
    }
    this.emit();
  }

  public async clearAllDownloads(): Promise<void> {
    await clearAllOfflineTracks();
    this.offlineBlobCache.clear();
    this.downloadedIds.clear();
    this.downloadedSizes.clear();
    this.offlineBytes = 0;
    this.isPlayingOffline = false;
    if (this.genreFilter === 'Offline') {
      this.rebuildQueue(undefined, false);
    }
    this.emit();
  }

  private ensurePreviewAudio(): HTMLAudioElement | null {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
    if (this.previewAudio) return this.previewAudio;

    const el = new Audio();
    el.preload = 'none';
    el.setAttribute('playsinline', '');
    el.setAttribute('webkit-playsinline', '');
    this.applyElementVolume(el, this.volume);

    el.addEventListener('loadedmetadata', () => {
      const nativeDur = Number.isFinite(el.duration) ? el.duration : 0;
      if (this.previewFromOffline) {
        this.previewDuration = Math.min(PREVIEW_CAP_SECONDS, nativeDur || PREVIEW_CAP_SECONDS);
      } else if (nativeDur > 0) {
        this.previewDuration = nativeDur;
      }
      this.emit();
    });

    el.addEventListener('timeupdate', () => {
      const t = el.currentTime || 0;
      // Soft cap offline track teasers at 22s in the preview deck
      if (this.previewFromOffline && t >= PREVIEW_CAP_SECONDS) {
        el.pause();
        el.currentTime = 0;
        this.previewCurrentTime = 0;
        this.previewPlaying = false;
        this.emit();
        return;
      }
      this.previewCurrentTime = t;
      this.emit();
    });

    el.addEventListener('playing', () => {
      this.previewPlaying = true;
      this.previewLoading = false;
      this.previewError = null;
      this.emit();
    });

    el.addEventListener('pause', () => {
      this.previewPlaying = false;
      this.previewLoading = false;
      this.emit();
    });

    el.addEventListener('ended', () => {
      this.previewPlaying = false;
      this.previewCurrentTime = 0;
      this.emit();
    });

    el.addEventListener('error', () => {
      this.previewPlaying = false;
      this.previewLoading = false;
      this.previewError = 'Could not play preview right now.';
      this.emit();
    });

    this.previewAudio = el;
    return el;
  }

  private setPreviewCacheEntry(id: string, entry: CachedPreviewEntry): void {
    if (this.previewCache.has(id)) {
      this.previewCache.delete(id);
    }
    this.previewCache.set(id, entry);
    if (this.previewCache.size > MAX_PREVIEW_CACHE_ITEMS) {
      const oldestKey = this.previewCache.keys().next().value;
      if (oldestKey) this.previewCache.delete(oldestKey);
    }
  }

  public async startPreview(track: MusicTrack): Promise<void> {
    const el = this.ensurePreviewAudio();
    if (!el) return;

    // Pause full-track player cleanly so only one song plays at a time
    if (this.isPlaying || this.isLoading) {
      this.pause();
    }

    this.previewGeneration += 1;
    const gen = this.previewGeneration;

    this.previewTrack = track;
    this.previewLoading = true;
    this.previewPlaying = false;
    this.previewCurrentTime = 0;
    this.previewDuration = PREVIEW_CAP_SECONDS;
    this.previewBytes = 0;
    this.previewFullBytes = this.downloadedSizes.get(track.id) ?? null;
    this.previewFromOffline = false;
    this.previewError = null;
    this.emit();

    try {
      // 1. If full track is already saved offline, play teaser directly from IndexedDB (0 data!)
      const offlineBlob = await getOfflineTrackBlob(track.id);
      if (this.previewGeneration !== gen) return;
      if (offlineBlob) {
        this.revokePreviewObjectUrl();
        const url = URL.createObjectURL(offlineBlob);
        this.previewObjectUrl = url;
        this.previewFromOffline = true;
        this.previewBytes = 0;
        this.previewFullBytes = offlineBlob.size;
        this.previewDuration = PREVIEW_CAP_SECONDS;
        this.applyElementVolume(el, this.volume);
        el.src = url;
        el.load();
        await el.play().catch(() => {});
        return;
      }

      // 2. Check small in-memory LRU cache so repeat previews cost 0 extra mobile data
      const cached = this.previewCache.get(track.id);
      if (cached) {
        this.revokePreviewObjectUrl();
        const url = URL.createObjectURL(cached.blob);
        this.previewObjectUrl = url;
        this.previewFromOffline = false;
        this.previewBytes = cached.blob.size;
        this.previewFullBytes = cached.fullBytes;
        this.previewDuration = cached.duration;
        this.applyElementVolume(el, this.volume);
        el.src = url;
        el.load();
        await el.play().catch(() => {});
        return;
      }

      // 3. Fetch compact low-bitrate 22s mono teaser from /api/music/preview/:id
      const res = await fetch(`/api/music/preview/${encodeURIComponent(track.id)}`, {
        method: 'GET',
      });
      if (this.previewGeneration !== gen) return;
      if (!res.ok) {
        throw new Error('Preview unavailable');
      }
      const durHeader = Number(res.headers.get('X-Folio-Preview-Duration') || PREVIEW_CAP_SECONDS);
      const fullHeader = Number(res.headers.get('X-Folio-Full-Bytes') || 0);
      const blob = await res.blob();
      if (this.previewGeneration !== gen) return;
      if (blob.size < 2_000) {
        throw new Error('Preview too short');
      }

      const fullBytes = fullHeader > blob.size ? fullHeader : null;
      const duration = Number.isFinite(durHeader) && durHeader > 0 ? durHeader : PREVIEW_CAP_SECONDS;
      this.setPreviewCacheEntry(track.id, {
        blob,
        duration,
        fullBytes,
        fromOffline: false,
      });

      this.revokePreviewObjectUrl();
      const url = URL.createObjectURL(blob);
      this.previewObjectUrl = url;
      this.previewFromOffline = false;
      this.previewBytes = blob.size;
      this.previewFullBytes = fullBytes;
      this.previewDuration = duration;
      this.applyElementVolume(el, this.volume);
      el.src = url;
      el.load();
      await el.play().catch(() => {});
    } catch {
      if (this.previewGeneration !== gen) return;
      this.previewLoading = false;
      this.previewPlaying = false;
      this.previewError = 'Could not load preview for this song right now.';
      this.emit();
    }
  }

  public async togglePreview(track: MusicTrack): Promise<void> {
    if (this.previewTrack?.id === track.id) {
      if (this.previewPlaying) {
        this.pausePreview();
      } else if (this.previewAudio && this.previewAudio.src && !this.previewError) {
        this.resumePreview();
      } else {
        await this.startPreview(track);
      }
      return;
    }
    await this.startPreview(track);
  }

  public pausePreview(): void {
    if (this.previewAudio) {
      this.previewAudio.pause();
    }
  }

  public resumePreview(): void {
    const el = this.previewAudio;
    if (!el || !this.previewTrack) return;
    if (this.isPlaying || this.isLoading) {
      this.pause();
    }
    this.applyElementVolume(el, this.volume);
    el.play().catch(() => {});
  }

  public stopPreview(clearTrack = false): void {
    this.previewGeneration += 1;
    if (this.previewAudio) {
      this.previewAudio.pause();
      this.previewAudio.currentTime = 0;
    }
    this.previewPlaying = false;
    this.previewLoading = false;
    this.previewCurrentTime = 0;
    if (clearTrack) {
      this.revokePreviewObjectUrl();
      this.previewTrack = null;
      this.previewError = null;
    }
    this.emit();
  }

  public seekPreview(seconds: number): void {
    const el = this.previewAudio;
    if (!el || !Number.isFinite(seconds)) return;
    const cap = this.previewDuration > 0 ? this.previewDuration : PREVIEW_CAP_SECONDS;
    const clamped = Math.max(0, Math.min(cap, seconds));
    el.currentTime = clamped;
    this.previewCurrentTime = clamped;
    this.emit();
  }

  public playShuffleMix(genre?: MusicFilter): void {
    if (genre !== undefined) {
      this.genreFilter = genre;
    }
    const pool = this.getFilteredTracks();
    if (pool.length === 0) return;
    this.consecutiveErrors = 0;
    this.shuffle = true;
    this.repeat = 'all';
    const avoid = this.getAvoidFirstSet(pool.length);
    if (this.currentTrack) avoid.add(this.currentTrack.id);
    this.queue = buildSmartShuffledIds(pool, { avoidFirstIds: avoid });
    this.currentIndex = 0;
    this.persist();
    const first = this.findTrackById(this.queue[0]);
    if (first) this.playTrack(first, { keepQueue: true });
  }

  public togglePlayPause(): void {
    if (!this.currentTrack) {
      if (this.queue.length === 0) this.rebuildQueue(undefined, false);
      const nextTrack = this.findTrackById(this.queue[0]);
      if (nextTrack) this.playTrack(nextTrack, { keepQueue: true });
      return;
    }
    if (this.error) {
      this.consecutiveErrors = 0;
      this.playTrack(this.currentTrack, { keepQueue: true });
      return;
    }
    if (this.isPlaying) {
      this.pause();
    } else {
      this.resume();
    }
  }

  public resume(): void {
    const el = this.ensureAudio();
    if (!el || !this.currentTrack) return;
    if (this.error || el.error || el.networkState === HTMLMediaElement.NETWORK_NO_SOURCE) {
      this.consecutiveErrors = 0;
      this.playTrack(this.currentTrack, { keepQueue: true });
      return;
    }
    this.error = null;
    this.applyElementVolume(el, this.volume);
    this.isLoading = true;
    this.emit();
    const gen = this.playGeneration;
    el.play().catch((err: unknown) => {
      if (this.playGeneration !== gen) return;
      if ((err as { name?: string })?.name === 'AbortError') return;
      this.isLoading = false;
      this.emit();
    });
  }

  public pause(): void {
    this.clearAsyncTimers();
    if (this.audio) {
      this.audio.pause();
    }
  }

  public stop(): void {
    this.playGeneration += 1;
    this.clearAsyncTimers();
    if (this.gainReloadTimer !== null) {
      window.clearTimeout(this.gainReloadTimer);
      this.gainReloadTimer = null;
    }
    if (this.audio) {
      this.audio.pause();
      this.audio.currentTime = 0;
    }
    this.currentTime = 0;
    this.isPlaying = false;
    this.isLoading = false;
    this.error = null;
    this.emit();
  }

  private advance(
    delta: number,
    autoFromEnd = false,
    options?: { isAutoAdvance?: boolean }
  ): void {
    if (this.queue.length === 0) {
      this.rebuildQueue(undefined, false);
    }
    if (this.queue.length === 0) return;

    let nextIdx = this.currentIndex + delta;
    if (nextIdx >= this.queue.length) {
      if (autoFromEnd && this.repeat === 'off' && this.consecutiveErrors === 0) {
        this.isPlaying = false;
        this.currentTime = 0;
        this.emit();
        return;
      }
      if (this.shuffle) {
        const pool = this.getFilteredTracks();
        const avoid = this.getAvoidFirstSet(pool.length);
        if (this.currentTrack) avoid.add(this.currentTrack.id);
        this.queue = buildSmartShuffledIds(pool, { avoidFirstIds: avoid });
      }
      nextIdx = 0;
    } else if (nextIdx < 0) {
      nextIdx = this.queue.length - 1;
    }

    this.currentIndex = nextIdx;
    const track = this.findTrackById(this.queue[nextIdx]);
    if (track) {
      this.playTrack(track, {
        keepQueue: true,
        isAutoAdvance: options?.isAutoAdvance,
      });
    }
  }

  public next(): void {
    this.consecutiveErrors = 0;
    this.advance(1, false);
  }

  public previous(): void {
    if (this.audio && this.audio.currentTime > 3) {
      this.audio.currentTime = 0;
      this.currentTime = 0;
      this.emit();
      return;
    }
    this.consecutiveErrors = 0;
    this.advance(-1, false);
  }

  public seek(seconds: number): void {
    if (!this.audio || !Number.isFinite(seconds)) return;
    const maxDur = this.duration > 0 ? this.duration : 0;
    const clamped = Math.max(0, maxDur > 0 ? Math.min(maxDur, seconds) : seconds);
    this.audio.currentTime = clamped;
    this.currentTime = clamped;
    this.emit();
  }

  public toggleShuffle(): void {
    this.shuffle = !this.shuffle;
    this.rebuildQueue(this.currentTrack?.id, true);
    this.persist();
    this.emit();
  }

  public cycleRepeat(): void {
    this.repeat =
      this.repeat === 'all' ? 'one' : this.repeat === 'one' ? 'off' : 'all';
    this.persist();
    this.emit();
  }

  public setVolume(vol: number): void {
    const next = Math.max(0, Math.min(1, vol));
    this.volume = next;
    this.persist();
    const el = this.audio;
    if (this.previewAudio) {
      this.applyElementVolume(this.previewAudio, next);
    }
    if (el) {
      this.applyElementVolume(el, next);
      // Never trigger a server ?gain= reload when playing a local offline blob: track
      if (this.currentTrack && next > 0 && this.isVolumeLocked() && !this.isPlayingOffline) {
        const nextStep = quantizeGainStep(next);
        if (nextStep !== this.activeGainStep && nextStep > 0) {
          if (this.gainReloadTimer !== null) {
            window.clearTimeout(this.gainReloadTimer);
          }
          const trackSnapshot = this.currentTrack;
          this.gainReloadTimer = window.setTimeout(() => {
            this.gainReloadTimer = null;
            if (
              !this.currentTrack ||
              this.currentTrack.id !== trackSnapshot.id ||
              this.volume <= 0 ||
              !this.audio ||
              this.isPlayingOffline
            ) {
              return;
            }
            const prevTime = this.audio.currentTime || 0;
            const wasPlaying = !this.audio.paused || this.isPlaying;
            const gen = this.playGeneration;
            this.activeGainStep = nextStep;
            this.activeTrackUsingGain = nextStep < 100;
            this.retriedDirectForGen = false;
            this.audio.src = this.buildTrackSrc(trackSnapshot, nextStep);
            this.audio.load();
            this.audio.addEventListener(
              'loadedmetadata',
              () => {
                if (!this.audio || this.playGeneration !== gen) return;
                if (prevTime > 0 && Number.isFinite(this.audio.duration)) {
                  this.audio.currentTime = Math.min(
                    prevTime,
                    Math.max(0, this.audio.duration - 0.5)
                  );
                }
              },
              { once: true }
            );
            if (wasPlaying) {
              this.audio.play().catch(() => {});
            }
          }, 220);
        }
      }
    }
    this.emit();
  }
}

export const musicEngine = new MusicPlayerEngine();
