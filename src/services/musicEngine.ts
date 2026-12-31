import {
  MUSIC_CATALOG,
  resolveDirectMusicStreamUrl,
  type MusicGenre,
  type MusicTrack,
} from '../data/musicCatalog';
import {
  clearAllOfflineTracks,
  deleteOfflineTrack,
  getOfflineTrackBlob,
  listOfflineTrackMetaDetailed,
  saveOfflineTrack,
  type OfflineTrackMeta,
} from './musicOfflineStore';
import {
  clearStoredTrackCovers,
  ensureTrackCover,
  getCachedTrackCoverUrl,
  hasOfflineTrackCoverBlob,
  hydrateTrackCoversFromIdb,
  saveTrackCoverForOffline,
} from './musicCoverStore';
import type { CloudMusicState } from './accountSyncService';
import { youtubePlayer } from './youtubePlayer';
import {
  getArtistProfileByKey,
  normalizeArtistKey,
  orderArtistTracksWithLikesFirst,
  trackMatchesAnyArtist,
} from '../utils/musicArtists';

export type RepeatMode = 'all' | 'one' | 'off';
export type MusicFilter = 'All' | 'Favorites' | 'Saved Genres' | 'Offline' | MusicGenre;

export interface MusicPlayerState {
  currentTrack: MusicTrack | null;
  genreFilter: MusicFilter;
  favoriteIds: string[];
  savedGenres: MusicGenre[];
  savedArtists: string[];
  downloadedIds: string[];
  downloadedSizes: Record<string, number>;
  downloadingMap: Record<string, number>;
  offlineBytes: number;
  offlineHydrated: boolean;
  offlineMeta: OfflineTrackMeta[];
  cloudDownloadedIds: string[];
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
  queueRevision: number;
  previewTrack: MusicTrack | null;
  previewPlaying: boolean;
  previewLoading: boolean;
  previewCurrentTime: number;
  previewDuration: number;
  previewBytes: number;
  previewFullBytes: number | null;
  previewFromOffline: boolean;
  previewError: string | null;
  isYouTubeTrack: boolean;
  isBackgroundDucked: boolean;
}

interface CachedPreviewEntry {
  blob: Blob;
  duration: number;
  fullBytes: number | null;
  fromOffline: boolean;
}

const MAX_PREVIEW_CACHE_ITEMS = 15;
const MAX_OFFLINE_BLOB_CACHE_ITEMS = 16;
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
const MAX_DECODED_BUFFER_CACHE_ITEMS = 2;

const BOOK_DUCK_FACTOR = 0.22;

function perceptualVolume(vol: number): number {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(vol) ? vol : 0));
  if (clamped <= 0) return 0;
  // Smooth perceptual curve so every step on the slider is clearly audible from 100% down to 1%
  return Math.pow(clamped, 1.5);
}

function detectLockedVolumeDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  if (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) return true;
  try {
    const probe = new Audio();
    probe.volume = 0.25;
    return Math.abs(probe.volume - 0.25) > 0.05;
  } catch {
    return false;
  }
}

function decodeAudioDataCompat(ctx: AudioContext, data: ArrayBuffer): Promise<AudioBuffer> {
  return new Promise((resolve, reject) => {
    try {
      const maybePromise = ctx.decodeAudioData(
        data,
        (decoded) => resolve(decoded),
        (err) => reject(err ?? new Error('Failed to decode audio'))
      );
      if (maybePromise && typeof (maybePromise as Promise<AudioBuffer>).then === 'function') {
        (maybePromise as Promise<AudioBuffer>).then(resolve, reject);
      }
    } catch (err) {
      reject(err);
    }
  });
}

function configureAudioSessionPlayback(): void {
  if (typeof navigator === 'undefined') return;
  try {
    const nav = navigator as Navigator & { audioSession?: { type?: string } };
    if (nav.audioSession && nav.audioSession.type !== 'playback') {
      nav.audioSession.type = 'playback';
    }
  } catch {
    // Ignore unsupported browsers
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
  savedArtists?: string[];
  offlineOnly?: boolean;
  currentTrackId?: string;
  currentTime?: number;
}

function getMusicStorageKey(uid: string | null): string {
  return uid ? `${STORAGE_KEY}.${uid}` : STORAGE_KEY;
}

function loadSavedMusicPrefs(uid: string | null = null): SavedMusicPrefs {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(getMusicStorageKey(uid));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as SavedMusicPrefs;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveMusicPrefs(prefs: SavedMusicPrefs, uid: string | null = null): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getMusicStorageKey(uid), JSON.stringify(prefs));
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
  private offlineFallbackAudio: HTMLAudioElement | null = null;
  private previewAudio: HTMLAudioElement | null = null;
  private audioCtx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private analyserBins: Uint8Array<ArrayBuffer> | null = null;
  private mediaElementSource: MediaElementAudioSourceNode | null = null;
  private mediaElementRouted = false;
  private previewMediaElementSource: MediaElementAudioSourceNode | null = null;
  private previewMediaElementRouted = false;
  private usingWebAudioOffline = false;
  private usingOfflineFallbackEl = false;
  private usingYouTube = false;
  private lastPausedAt = 0;
  private activeOfflineBuffer: AudioBuffer | null = null;
  private activeOfflineSource: AudioBufferSourceNode | null = null;
  private offlineStartCtxTime = 0;
  private offlinePauseOffset = 0;
  private offlineTickTimer: number | null = null;
  private decodedBufferCache = new Map<string, AudioBuffer>();
  private usingWebAudioPreview = false;
  private activePreviewBuffer: AudioBuffer | null = null;
  private activePreviewSource: AudioBufferSourceNode | null = null;
  private previewStartCtxTime = 0;
  private previewPauseOffset = 0;
  private previewTickTimer: number | null = null;
  private isSwappingSource = false;
  private listeners = new Set<MusicListener>();
  private genreFilter: MusicFilter = 'All';
  private favoriteIds = new Set<string>();
  private savedGenres = new Set<MusicGenre>();
  private savedArtists = new Set<string>();
  private downloadedIds = new Set<string>();
  private downloadedSizes = new Map<string, number>();
  private offlineMetaMap = new Map<string, OfflineTrackMeta>();
  private offlineHydrated = false;
  private offlineHydratePromise: Promise<void> | null = null;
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
  private queueRevision = 0;
  private manualQueueCount = 0;
  private currentTrack: MusicTrack | null = null;
  private isPlaying = false;
  private isLoading = false;
  private currentTime = 0;
  private duration = 0;
  private shuffle = false;
  private repeat: RepeatMode = 'all';
  private volume = 0.7;
  private error: string | null = null;
  private lockedVolumeDevice: boolean | null = null;
  private loadGuardTimer: number | null = null;
  private retryTimer: number | null = null;
  private prefetchTimer: number | null = null;
  private playGeneration = 0;
  private retriedTransientForGen = false;
  private consecutiveErrors = 0;
  private recentHistory: string[] = [];
  private activeUserId: string | null = null;
  private cloudSavedOfflineIds = new Set<string>();
  private onCloudChange: ((snap: CloudMusicState) => void) | null = null;
  private onTrackPlayEvent: ((track: MusicTrack, positionSec: number, durationSec: number) => void) | null = null;
  private lastRecordedTrackEventKey = '';
  private cloudEmitSuppressed = false;
  private pendingCloudPosition = 0;
  private isBookPlaying = false;
  private volumeRampTimers = new WeakMap<HTMLAudioElement, number>();
  private audioCtxRecoveryTimer: number | null = null;
  private resumeGuardTimer: number | null = null;
  private lastLocalPersistMs = 0;

  constructor() {
    const saved = loadSavedMusicPrefs(null);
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
    if (Array.isArray(saved.savedArtists)) {
      for (const a of saved.savedArtists) {
        if (typeof a === 'string') {
          const norm = normalizeArtistKey(a);
          if (norm && getArtistProfileByKey(norm)) {
            this.savedArtists.add(norm);
          }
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
    if (typeof saved.currentTrackId === 'string' && saved.currentTrackId) {
      const found = this.findTrackById(saved.currentTrackId);
      if (found) {
        this.currentTrack = found;
        const pos =
          typeof saved.currentTime === 'number' && Number.isFinite(saved.currentTime)
            ? Math.max(0, saved.currentTime)
            : 0;
        this.pendingCloudPosition = pos;
        this.currentTime = pos;
      }
    }
    this.rebuildQueue(this.currentTrack?.id, false);
    if (typeof window !== 'undefined') {
      youtubePlayer.setCallbacks({
        onStatusChange: (status, errMsg) => {
          if (!this.usingYouTube) return;
          if (status === 'loading') {
            this.isLoading = true;
            this.error = null;
            this.emit();
          } else if (status === 'playing') {
            this.isLoading = false;
            this.isPlaying = true;
            this.error = null;
            this.updateMediaSession();
            this.notifyCloudChange();
            this.emit();
          } else if (status === 'paused') {
            this.isLoading = false;
            this.isPlaying = false;
            this.pendingCloudPosition = this.currentTime;
            this.updateMediaSession();
            this.persist();
            this.emit();
          } else if (status === 'ended') {
            this.isLoading = false;
            this.isPlaying = false;
            if (this.repeat === 'one' && this.currentTrack?.youtubeId) {
              this.currentTime = 0;
              youtubePlayer.seekTo(0);
              youtubePlayer.play();
              this.emit();
              return;
            }
            this.advance(1, true, { isAutoAdvance: true });
          } else if (status === 'error') {
            this.isLoading = false;
            this.isPlaying = false;
            this.error = errMsg ?? 'Unable to play this YouTube track.';
            this.emit();
          }
        },
        onTimeUpdate: (ct, dur) => {
          if (!this.usingYouTube) return;
          this.currentTime = ct;
          if (dur > 0) this.duration = dur;
          this.maybePersistPositionThrottled();
          this.emit();
        },
      });
      window.setTimeout(() => {
        void this.hydrateOfflineIndex();
      }, 0);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
          if (this.currentTrack) {
            this.persist();
          }
          return;
        }
        if (document.visibilityState === 'visible') {
          if (!this.offlineHydrated || this.downloadedIds.size === 0) {
            void this.refreshOfflineIndex();
          }
          if (
            this.audioCtx &&
            this.audioCtx.state !== 'running' &&
            (this.isPlaying || this.isLoading || this.previewPlaying || this.previewLoading)
          ) {
            void this.audioCtx.resume().catch(() => {});
          }
        }
      });
      window.addEventListener('pagehide', () => {
        if (this.currentTrack) {
          this.persist();
        }
      });
      const wakeCtxOnGesture = () => {
        if (
          this.audioCtx &&
          this.audioCtx.state !== 'running' &&
          (this.isPlaying || this.isLoading || this.previewPlaying || this.previewLoading)
        ) {
          configureAudioSessionPlayback();
          void this.audioCtx.resume().catch(() => {});
        }
      };
      document.addEventListener('pointerdown', wakeCtxOnGesture, { capture: true, passive: true });
      document.addEventListener('touchstart', wakeCtxOnGesture, { capture: true, passive: true });
      document.addEventListener('keydown', wakeCtxOnGesture, { capture: true, passive: true });
    }
  }

  private ensureAudioContext(): { ctx: AudioContext; gain: GainNode } | null {
    if (typeof window === 'undefined') return null;
    if (this.audioCtx && this.audioCtx.state === 'closed') {
      // OS closed the AudioContext during long background sleep; rebuild cleanly
      this.audioCtx = null;
      this.masterGain = null;
      this.analyser = null;
      this.analyserBins = null;
      this.mediaElementSource = null;
      this.mediaElementRouted = false;
      this.previewMediaElementSource = null;
      this.previewMediaElementRouted = false;
    }
    if (this.audioCtx && this.masterGain) {
      return { ctx: this.audioCtx, gain: this.masterGain };
    }
    const Ctor =
      window.AudioContext ||
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      configureAudioSessionPlayback();
      const ctx = new Ctor();
      const gain = ctx.createGain();
      gain.gain.value = this.getEffectiveGain(this.volume);
      gain.connect(ctx.destination);
      try {
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.84;
        gain.connect(analyser);
        this.analyser = analyser;
        this.analyserBins = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      } catch {
        this.analyser = null;
        this.analyserBins = null;
      }
      ctx.addEventListener('statechange', () => {
        if (ctx.state === 'running') {
          if (this.audioCtxRecoveryTimer !== null) {
            window.clearTimeout(this.audioCtxRecoveryTimer);
            this.audioCtxRecoveryTimer = null;
          }
          this.applyMasterGain(this.volume, false);
        } else if (ctx.state === 'interrupted') {
          // Another app started playing audio (or iOS interrupted audio focus):
          // yield cleanly and save exact resume offset instead of fighting it.
          if (this.audioCtxRecoveryTimer !== null) {
            window.clearTimeout(this.audioCtxRecoveryTimer);
            this.audioCtxRecoveryTimer = null;
          }
          if (this.previewPlaying && this.usingWebAudioPreview) {
            this.pausePreview();
          }
          if (this.isPlaying) {
            if (this.usingWebAudioOffline && this.activeOfflineBuffer) {
              this.offlinePauseOffset = Math.max(
                0,
                Math.min(
                  this.activeOfflineBuffer.duration,
                  ctx.currentTime - this.offlineStartCtxTime
                )
              );
              this.currentTime = this.offlinePauseOffset;
              this.stopOfflineBufferSource(false);
            }
            this.pendingCloudPosition = this.currentTime;
            this.lastPausedAt = Date.now();
            this.isPlaying = false;
            this.isLoading = false;
            this.persist();
            this.updateMediaSession();
            this.emit();
          }
        } else if (
          ctx.state === 'suspended' &&
          this.isPlaying &&
          this.usingWebAudioOffline &&
          this.currentTrack
        ) {
          // Screen lock / OS suspended Web Audio mid-song: try resuming, and if still silent after 450ms fall back to native <audio> blob playback.
          void ctx.resume().catch(() => {});
          if (this.audioCtxRecoveryTimer !== null) {
            window.clearTimeout(this.audioCtxRecoveryTimer);
          }
          const trackSnap = this.currentTrack;
          const offsetSnap = this.currentTime;
          const genSnap = this.playGeneration;
          this.audioCtxRecoveryTimer = window.setTimeout(() => {
            this.audioCtxRecoveryTimer = null;
            if (
              this.audioCtx &&
              this.audioCtx.state === 'suspended' &&
              this.usingWebAudioOffline &&
              this.isPlaying &&
              this.playGeneration === genSnap &&
              this.currentTrack?.id === trackSnap.id
            ) {
              const cachedBlob = this.offlineBlobCache.get(trackSnap.id);
              if (cachedBlob) {
                const targetEl = this.ensureAudio();
                if (!targetEl) return;
                this.stopOfflineBufferSource(true);
                this.usingWebAudioOffline = false;
                this.usingOfflineFallbackEl = false;
                this.revokeActiveObjectUrl();
                const url = URL.createObjectURL(cachedBlob);
                this.activeObjectUrl = url;
                this.applyElementVolume(targetEl, this.volume, false);
                this.isSwappingSource = true;
                try {
                  targetEl.src = url;
                } finally {
                  this.isSwappingSource = false;
                }
                const restoreOffset = () => {
                  if (offsetSnap > 0.25 && Number.isFinite(targetEl.duration) && offsetSnap < targetEl.duration - 0.5) {
                    try {
                      targetEl.currentTime = offsetSnap;
                    } catch {
                      // ignore
                    }
                  }
                };
                if (targetEl.readyState >= 1) restoreOffset();
                else targetEl.addEventListener('loadedmetadata', restoreOffset, { once: true });
                void targetEl.play().catch(() => {});
              }
            }
          }, 450);
        }
      });
      this.audioCtx = ctx;
      this.masterGain = gain;
      return { ctx, gain };
    } catch {
      return null;
    }
  }

  private resumeAudioContext(createIfMissing = true): void {
    if (this.audioCtx && this.audioCtx.state === 'closed') {
      this.audioCtx = null;
      this.masterGain = null;
      this.mediaElementSource = null;
      this.mediaElementRouted = false;
      this.previewMediaElementSource = null;
      this.previewMediaElementRouted = false;
    }
    if (!this.audioCtx) {
      if (!createIfMissing) return;
      const bundle = this.ensureAudioContext();
      if (!bundle) return;
    }
    configureAudioSessionPlayback();
    if (this.audioCtx && this.audioCtx.state !== 'running') {
      void this.audioCtx.resume().catch(() => {});
    }
  }

  private getEffectiveVolume(rawVol = this.volume): number {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(rawVol) ? rawVol : 0));
    if (!this.isBookPlaying || clamped <= 0) return clamped;
    // Book narration is the foreground voice: lower background music when both play together
    return clamped * BOOK_DUCK_FACTOR;
  }

  private getEffectiveGain(rawVol = this.volume): number {
    const base = perceptualVolume(rawVol);
    if (base <= 0 || !this.isBookPlaying) return base;
    // Duck ~13 dB under the user's chosen music slider while book narration plays
    return base * BOOK_DUCK_FACTOR;
  }

  private applyMasterGain(vol: number, smooth = true): void {
    const target = this.getEffectiveGain(vol);
    if (!this.masterGain || !this.audioCtx) return;
    const now = this.audioCtx.currentTime;
    try {
      this.masterGain.gain.cancelScheduledValues(now);
      if (smooth && this.audioCtx.state === 'running') {
        this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
        this.masterGain.gain.setTargetAtTime(target, now, 0.07);
      } else {
        this.masterGain.gain.setValueAtTime(target, now);
      }
    } catch {
      this.masterGain.gain.value = target;
    }
  }

  private ensureMediaElementRouted(el: HTMLAudioElement): boolean {
    if (this.mediaElementRouted && this.mediaElementSource) return true;
    if (typeof window === 'undefined') return false;
    const bundle = this.ensureAudioContext();
    if (!bundle) return false;
    try {
      if (el.crossOrigin !== 'anonymous') {
        el.crossOrigin = 'anonymous';
      }
      if (!this.mediaElementSource) {
        this.mediaElementSource = bundle.ctx.createMediaElementSource(el);
        this.mediaElementSource.connect(bundle.gain);
      }
      this.mediaElementRouted = true;
      return true;
    } catch {
      return false;
    }
  }

  private ensurePreviewMediaElementRouted(el: HTMLAudioElement): boolean {
    if (this.previewMediaElementRouted && this.previewMediaElementSource) return true;
    if (typeof window === 'undefined') return false;
    const bundle = this.ensureAudioContext();
    if (!bundle) return false;
    try {
      if (el.crossOrigin !== 'anonymous') {
        el.crossOrigin = 'anonymous';
      }
      if (!this.previewMediaElementSource) {
        this.previewMediaElementSource = bundle.ctx.createMediaElementSource(el);
        this.previewMediaElementSource.connect(bundle.gain);
      }
      this.previewMediaElementRouted = true;
      return true;
    } catch {
      return false;
    }
  }

  private cacheDecodedBuffer(id: string, buffer: AudioBuffer): void {
    if (this.decodedBufferCache.has(id)) {
      this.decodedBufferCache.delete(id);
    }
    this.decodedBufferCache.set(id, buffer);
    if (this.decodedBufferCache.size > MAX_DECODED_BUFFER_CACHE_ITEMS) {
      const oldestKey = this.decodedBufferCache.keys().next().value;
      if (oldestKey) this.decodedBufferCache.delete(oldestKey);
    }
  }

  private stopOfflineTick(): void {
    if (this.offlineTickTimer !== null) {
      window.clearInterval(this.offlineTickTimer);
      this.offlineTickTimer = null;
    }
  }

  private stopOfflineBufferSource(resetOffset = false): void {
    this.stopOfflineTick();
    if (this.activeOfflineSource) {
      try {
        this.activeOfflineSource.onended = null;
        this.activeOfflineSource.stop();
        this.activeOfflineSource.disconnect();
      } catch {
        // Already stopped
      }
      this.activeOfflineSource = null;
    }
    if (resetOffset) {
      this.offlinePauseOffset = 0;
      this.activeOfflineBuffer = null;
      this.usingWebAudioOffline = false;
    }
  }

  private startOfflineBufferPlayback(
    buffer: AudioBuffer,
    offsetSec: number,
    gen: number
  ): boolean {
    const bundle = this.ensureAudioContext();
    if (!bundle) return false;
    this.resumeAudioContext();
    this.applyMasterGain(this.volume, false);
    this.stopOfflineBufferSource(false);

    const safeOffset = Math.max(0, Math.min(Math.max(0, buffer.duration - 0.01), offsetSec));
    const source = bundle.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(bundle.gain);

    this.usingWebAudioOffline = true;
    this.usingOfflineFallbackEl = false;
    this.activeOfflineBuffer = buffer;
    this.activeOfflineSource = source;
    this.offlineStartCtxTime = bundle.ctx.currentTime - safeOffset;
    this.offlinePauseOffset = safeOffset;
    this.duration = buffer.duration;
    this.currentTime = safeOffset;
    this.isPlaying = true;
    this.isLoading = false;
    this.error = null;
    this.consecutiveErrors = 0;

    source.onended = () => {
      if (this.activeOfflineSource !== source) return;
      this.activeOfflineSource = null;
      this.stopOfflineTick();
      if (this.playGeneration !== gen || this.isSwappingSource) return;
      if (this.repeat === 'one' && this.currentTrack && this.activeOfflineBuffer) {
        this.startOfflineBufferPlayback(this.activeOfflineBuffer, 0, gen);
        return;
      }
      this.offlinePauseOffset = 0;
      this.advance(1, true, { isAutoAdvance: true });
    };

    try {
      source.start(0, safeOffset);
    } catch {
      this.activeOfflineSource = null;
      return false;
    }

    this.offlineTickTimer = window.setInterval(() => {
      if (!this.usingWebAudioOffline || !this.isPlaying || !this.audioCtx || !this.activeOfflineBuffer) {
        return;
      }
      const elapsed = this.audioCtx.currentTime - this.offlineStartCtxTime;
      const clamped = Math.max(0, Math.min(this.activeOfflineBuffer.duration, elapsed));
      this.currentTime = clamped;
      this.offlinePauseOffset = clamped;
      this.maybePersistPositionThrottled();
      this.emit();
    }, 200);

    this.updateMediaSession();
    this.scheduleNextPrefetch();
    if (this.currentTrack) {
      this.emitTrackPlayEventIfNeeded(this.currentTrack);
    }
    this.notifyCloudChange();
    this.emit();
    return true;
  }

  private stopPreviewTick(): void {
    if (this.previewTickTimer !== null) {
      window.clearInterval(this.previewTickTimer);
      this.previewTickTimer = null;
    }
  }

  private stopPreviewBufferSource(resetOffset = false): void {
    this.stopPreviewTick();
    if (this.activePreviewSource) {
      try {
        this.activePreviewSource.onended = null;
        this.activePreviewSource.stop();
        this.activePreviewSource.disconnect();
      } catch {
        // Already stopped
      }
      this.activePreviewSource = null;
    }
    if (resetOffset) {
      this.previewPauseOffset = 0;
      this.activePreviewBuffer = null;
      this.usingWebAudioPreview = false;
    }
  }

  private startPreviewBufferPlayback(
    buffer: AudioBuffer,
    offsetSec: number,
    capSec: number,
    gen: number
  ): boolean {
    const bundle = this.ensureAudioContext();
    if (!bundle) return false;
    this.resumeAudioContext();
    this.applyMasterGain(this.volume, false);
    this.stopPreviewBufferSource(false);

    const maxDur = Math.max(0.1, Math.min(buffer.duration, capSec));
    const safeOffset = Math.max(0, Math.min(Math.max(0, maxDur - 0.05), offsetSec));
    const remaining = Math.max(0.05, maxDur - safeOffset);

    const source = bundle.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(bundle.gain);

    this.usingWebAudioPreview = true;
    this.activePreviewBuffer = buffer;
    this.activePreviewSource = source;
    this.previewStartCtxTime = bundle.ctx.currentTime - safeOffset;
    this.previewPauseOffset = safeOffset;
    this.previewDuration = maxDur;
    this.previewCurrentTime = safeOffset;
    this.previewPlaying = true;
    this.previewLoading = false;
    this.previewError = null;

    source.onended = () => {
      if (this.activePreviewSource !== source) return;
      this.activePreviewSource = null;
      this.stopPreviewTick();
      if (this.previewGeneration !== gen) return;
      this.previewPlaying = false;
      this.previewCurrentTime = 0;
      this.previewPauseOffset = 0;
      this.emit();
    };

    try {
      source.start(0, safeOffset, remaining);
    } catch {
      this.activePreviewSource = null;
      return false;
    }

    this.previewTickTimer = window.setInterval(() => {
      if (!this.usingWebAudioPreview || !this.previewPlaying || !this.audioCtx) return;
      const elapsed = this.audioCtx.currentTime - this.previewStartCtxTime;
      if (elapsed >= maxDur) {
        this.stopPreviewBufferSource(false);
        this.previewPlaying = false;
        this.previewCurrentTime = 0;
        this.previewPauseOffset = 0;
        this.emit();
        return;
      }
      this.previewCurrentTime = Math.max(0, elapsed);
      this.previewPauseOffset = this.previewCurrentTime;
      this.emit();
    }, 150);

    this.emit();
    return true;
  }

  private pauseAllHtmlAudio(includeFallback = true): void {
    this.isSwappingSource = true;
    try {
      if (this.audio && !this.audio.paused) {
        this.audio.pause();
      }
      if (includeFallback && this.offlineFallbackAudio && !this.offlineFallbackAudio.paused) {
        this.offlineFallbackAudio.pause();
      }
    } finally {
      this.isSwappingSource = false;
    }
  }

  private getActiveHtmlAudio(): HTMLAudioElement | null {
    if (this.usingOfflineFallbackEl && this.offlineFallbackAudio) {
      return this.offlineFallbackAudio;
    }
    return this.audio;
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

  public refreshOfflineIndex(): Promise<void> {
    return this.hydrateOfflineIndex();
  }

  private async hydrateOfflineIndex(): Promise<void> {
    if (this.offlineHydratePromise) return this.offlineHydratePromise;

    const task = (async () => {
      try {
        const res = await listOfflineTrackMetaDetailed();
        if (!res.ok) {
          // Keep any previously loaded downloads intact if IndexedDB timed out or was busy
          this.offlineHydrated = true;
          this.emit();
          return;
        }
        const metaList = res.items;
        this.downloadedIds.clear();
        this.downloadedSizes.clear();
        this.offlineMetaMap.clear();
        let total = 0;
        for (const item of metaList) {
          this.downloadedIds.add(item.id);
          this.downloadedSizes.set(item.id, item.sizeBytes);
          this.offlineMetaMap.set(item.id, item);
          total += item.sizeBytes;
        }
        this.offlineBytes = total;
        this.offlineHydrated = true;
        if (this.genreFilter === 'Offline') {
          this.rebuildQueue(this.currentTrack?.id, true);
        }
        // Pre-warm at most the current track (if offline) and the most recent saved track
        const warmIds: string[] = [];
        if (this.currentTrack?.id && this.downloadedIds.has(this.currentTrack.id)) {
          warmIds.push(this.currentTrack.id);
        }
        for (const item of metaList) {
          if (warmIds.length >= 2) break;
          if (!warmIds.includes(item.id)) warmIds.push(item.id);
        }
        for (const id of warmIds) {
          this.warmOfflineTrack(id);
        }
        // Hydrate cached album covers from IndexedDB and backfill real offline blobs for downloaded songs
        void hydrateTrackCoversFromIdb().then(async () => {
          if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
          let fetched = 0;
          for (const item of metaList) {
            if (fetched >= 40) break;
            if (hasOfflineTrackCoverBlob(item.id)) continue;
            fetched += 1;
            await saveTrackCoverForOffline(item.id, {
              title: item.title,
              artist: item.artist,
            });
          }
        });
        this.emit();
      } finally {
        this.offlineHydratePromise = null;
      }
    })();

    this.offlineHydratePromise = task;
    return task;
  }

  private savePositionLocally(): void {
    this.lastLocalPersistMs = Date.now();
    saveMusicPrefs(
      {
        volume: this.volume,
        shuffle: this.shuffle,
        repeat: this.repeat,
        genreFilter: this.genreFilter,
        favoriteIds: Array.from(this.favoriteIds),
        savedGenres: Array.from(this.savedGenres),
        savedArtists: Array.from(this.savedArtists),
        offlineOnly: this.offlineOnly,
        currentTrackId: this.currentTrack?.id ?? '',
        currentTime: Number.isFinite(this.currentTime) ? this.currentTime : 0,
      },
      this.activeUserId
    );
  }

  private maybePersistPositionThrottled(): void {
    if (Date.now() - this.lastLocalPersistMs < 4000) return;
    this.savePositionLocally();
  }

  private persist(): void {
    this.savePositionLocally();
    this.notifyCloudChange();
  }

  private notifyCloudChange(): void {
    if (this.cloudEmitSuppressed || !this.activeUserId || !this.onCloudChange) return;
    this.onCloudChange(this.getCloudSnapshot());
  }

  public setCloudSyncCallbacks(callbacks: {
    onChange?: (snap: CloudMusicState) => void;
    onTrackPlay?: (track: MusicTrack, positionSec: number, durationSec: number) => void;
  }): void {
    this.onCloudChange = callbacks.onChange ?? null;
    this.onTrackPlayEvent = callbacks.onTrackPlay ?? null;
  }

  public getCloudSnapshot(): CloudMusicState {
    const mergedOfflineIds = new Set<string>([
      ...this.downloadedIds,
      ...this.cloudSavedOfflineIds,
    ]);
    return {
      volume: this.volume,
      shuffle: this.shuffle,
      repeat: this.repeat,
      genreFilter: this.genreFilter,
      offlineOnly: this.offlineOnly,
      favoriteIds: Array.from(this.favoriteIds),
      savedGenres: Array.from(this.savedGenres),
      savedArtists: Array.from(this.savedArtists),
      downloadedIds: Array.from(mergedOfflineIds),
      recentHistory: this.recentHistory.slice(0, 50),
      currentTrackId: this.currentTrack?.id ?? '',
      currentTime: Number.isFinite(this.currentTime) ? this.currentTime : 0,
    };
  }

  public getLegacyPrefsSnapshot(): CloudMusicState | null {
    const saved = loadSavedMusicPrefs(null);
    const hasAny =
      saved.volume !== undefined ||
      saved.shuffle !== undefined ||
      saved.repeat !== undefined ||
      saved.genreFilter !== undefined ||
      (Array.isArray(saved.favoriteIds) && saved.favoriteIds.length > 0) ||
      (Array.isArray(saved.savedGenres) && saved.savedGenres.length > 0) ||
      (Array.isArray(saved.savedArtists) && saved.savedArtists.length > 0);
    if (!hasAny) return null;
    return {
      volume: typeof saved.volume === 'number' ? Math.max(0, Math.min(1, saved.volume)) : 0.7,
      shuffle: Boolean(saved.shuffle),
      repeat:
        saved.repeat === 'one' || saved.repeat === 'off' ? saved.repeat : 'all',
      genreFilter: typeof saved.genreFilter === 'string' ? saved.genreFilter : 'All',
      offlineOnly: Boolean(saved.offlineOnly),
      favoriteIds: Array.isArray(saved.favoriteIds) ? saved.favoriteIds : [],
      savedGenres: Array.isArray(saved.savedGenres) ? saved.savedGenres : [],
      savedArtists: Array.isArray(saved.savedArtists) ? saved.savedArtists : [],
      downloadedIds: Array.from(this.downloadedIds),
      recentHistory: [],
      currentTrackId: '',
      currentTime: 0,
    };
  }

  public applyCloudSnapshot(uid: string, snap: CloudMusicState | null): void {
    this.activeUserId = uid;
    this.cloudEmitSuppressed = true;
    try {
      const validGenres = new Set<MusicGenre>(MUSIC_CATALOG.map((t) => t.genre));
      const validIds = new Set(MUSIC_CATALOG.map((t) => t.id));

      const source: Partial<CloudMusicState> = snap ?? loadSavedMusicPrefs(uid);
      this.volume =
        typeof source.volume === 'number' && Number.isFinite(source.volume)
          ? Math.max(0, Math.min(1, source.volume))
          : 0.7;
      this.shuffle = typeof source.shuffle === 'boolean' ? source.shuffle : false;
      this.repeat =
        source.repeat === 'all' || source.repeat === 'one' || source.repeat === 'off'
          ? source.repeat
          : 'all';
      this.offlineOnly = typeof source.offlineOnly === 'boolean' ? source.offlineOnly : false;

      this.favoriteIds.clear();
      if (Array.isArray(source.favoriteIds)) {
        for (const id of source.favoriteIds) {
          if (typeof id === 'string' && validIds.has(id)) {
            this.favoriteIds.add(id);
          }
        }
      }

      this.savedGenres.clear();
      if (Array.isArray(source.savedGenres)) {
        for (const g of source.savedGenres) {
          if (typeof g === 'string' && validGenres.has(g as MusicGenre)) {
            this.savedGenres.add(g as MusicGenre);
          }
        }
      }

      this.savedArtists.clear();
      if (Array.isArray(source.savedArtists)) {
        for (const a of source.savedArtists) {
          if (typeof a === 'string') {
            const norm = normalizeArtistKey(a);
            if (norm && getArtistProfileByKey(norm)) {
              this.savedArtists.add(norm);
            }
          }
        }
      }

      this.cloudSavedOfflineIds.clear();
      if (Array.isArray(source.downloadedIds)) {
        for (const id of source.downloadedIds) {
          if (typeof id === 'string' && validIds.has(id)) {
            this.cloudSavedOfflineIds.add(id);
          }
        }
      }

      if (typeof source.genreFilter === 'string') {
        const gf = source.genreFilter;
        const ok =
          gf === 'All' ||
          gf === 'Favorites' ||
          gf === 'Saved Genres' ||
          gf === 'Offline' ||
          validGenres.has(gf as MusicGenre);
        this.genreFilter = ok ? (gf as MusicFilter) : 'All';
      } else {
        this.genreFilter = 'All';
      }

      this.recentHistory = Array.isArray(source.recentHistory)
        ? source.recentHistory.filter((id) => typeof id === 'string' && validIds.has(id)).slice(0, 50)
        : [];

      this.syncActiveOutputVolumes(false);

      const trackIdToRestore = snap?.currentTrackId ?? source.currentTrackId;
      const trackTimeToRestore = snap?.currentTrackId
        ? Number(snap.currentTime)
        : Number(source.currentTime);
      if (trackIdToRestore && !this.isPlaying) {
        const found = this.findTrackById(trackIdToRestore);
        if (found) {
          this.currentTrack = found;
          const pos = Number.isFinite(trackTimeToRestore)
            ? Math.max(0, trackTimeToRestore)
            : 0;
          this.pendingCloudPosition = pos;
          this.currentTime = pos;
        }
      }

      this.rebuildQueue(this.currentTrack?.id, true);
      saveMusicPrefs(
        {
          volume: this.volume,
          shuffle: this.shuffle,
          repeat: this.repeat,
          genreFilter: this.genreFilter,
          favoriteIds: Array.from(this.favoriteIds),
          savedGenres: Array.from(this.savedGenres),
          savedArtists: Array.from(this.savedArtists),
          offlineOnly: this.offlineOnly,
          currentTrackId: this.currentTrack?.id ?? '',
          currentTime: Number.isFinite(this.currentTime) ? this.currentTime : 0,
        },
        uid
      );
      this.emit();
      void this.refreshOfflineIndex();
    } finally {
      this.cloudEmitSuppressed = false;
    }
  }

  public resetForSignOut(): void {
    this.stop();
    this.stopPreview(true);
    this.activeUserId = null;
    this.cloudSavedOfflineIds.clear();
    this.favoriteIds.clear();
    this.savedGenres.clear();
    this.savedArtists.clear();
    this.genreFilter = 'All';
    this.offlineOnly = false;
    this.shuffle = false;
    this.repeat = 'all';
    this.volume = 0.7;
    this.currentTrack = null;
    this.currentTime = 0;
    this.duration = 0;
    this.pendingCloudPosition = 0;
    this.recentHistory = [];
    this.lastRecordedTrackEventKey = '';
    this.rebuildQueue(undefined, false);
    this.emit();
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
    if (this.resumeGuardTimer !== null) {
      window.clearTimeout(this.resumeGuardTimer);
      this.resumeGuardTimer = null;
    }
  }

  private isVolumeLocked(): boolean {
    if (this.lockedVolumeDevice === null) {
      this.lockedVolumeDevice = detectLockedVolumeDevice();
    }
    return this.lockedVolumeDevice;
  }

  public getFilteredTracks(genre: MusicFilter = this.genreFilter): MusicTrack[] {
    if (genre === 'All') return MUSIC_CATALOG;
    if (genre === 'Favorites') {
      const byId = new Map(MUSIC_CATALOG.map((t) => [t.id, t]));
      const ordered: MusicTrack[] = [];
      for (const id of this.favoriteIds) {
        const track = byId.get(id);
        if (track) ordered.push(track);
      }
      return ordered;
    }
    if (genre === 'Saved Genres') {
      if (this.savedGenres.size === 0 && this.savedArtists.size === 0) return [];
      return MUSIC_CATALOG.filter(
        (t) =>
          this.savedGenres.has(t.genre) ||
          trackMatchesAnyArtist(t.id, this.savedArtists)
      );
    }
    if (genre === 'Offline') {
      const ordered: MusicTrack[] = [];
      for (const id of this.downloadedIds) {
        const track = this.findTrackById(id);
        if (track) ordered.push(track);
      }
      return ordered;
    }
    return MUSIC_CATALOG.filter((t) => t.genre === genre);
  }

  private findTrackById(id: string): MusicTrack | null {
    const exact = MUSIC_CATALOG.find((t) => t.id === id);
    if (exact) return exact;
    const meta = this.offlineMetaMap.get(id);
    if (!meta) return null;
    const normTitle = meta.title.trim().toLowerCase();
    const normArtist = meta.artist.trim().toLowerCase();
    const byName = MUSIC_CATALOG.find(
      (t) =>
        t.title.trim().toLowerCase() === normTitle &&
        t.artist.trim().toLowerCase() === normArtist
    );
    if (byName) {
      return {
        ...byName,
        id: meta.id,
      };
    }
    return {
      id: meta.id,
      title: meta.title || 'Untitled Track',
      artist: meta.artist || 'Unknown Artist',
      genre: (meta.genre || 'Hits') as MusicGenre,
      streamUrl: resolveDirectMusicStreamUrl(meta.id),
    };
  }

  private recordHistory(trackId: string): void {
    this.recentHistory = [
      trackId,
      ...this.recentHistory.filter((id) => id !== trackId),
    ].slice(0, 50);
  }

  private emitTrackPlayEventIfNeeded(track: MusicTrack): void {
    if (!this.activeUserId || !this.onTrackPlayEvent) return;
    const key = `${this.playGeneration}:${track.id}`;
    if (this.lastRecordedTrackEventKey === key) return;
    this.lastRecordedTrackEventKey = key;
    this.onTrackPlayEvent(track, this.currentTime, this.duration);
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
    this.manualQueueCount = 0;
    this.queueRevision += 1;
  }

  private cancelElementVolumeRamp(el: HTMLAudioElement): void {
    const timerId = this.volumeRampTimers.get(el);
    if (typeof timerId === 'number' && typeof window !== 'undefined') {
      window.clearInterval(timerId);
      this.volumeRampTimers.delete(el);
    }
  }

  private applyElementVolume(el: HTMLAudioElement, vol: number, smooth = false): void {
    this.cancelElementVolumeRamp(el);
    const targetGain = this.getEffectiveGain(vol);

    if (this.audioCtx) {
      if (el === this.audio && !this.mediaElementRouted) {
        this.ensureMediaElementRouted(el);
      } else if (el === this.previewAudio && !this.previewMediaElementRouted) {
        this.ensurePreviewMediaElementRouted(el);
      }
    }

    const isRouted =
      (this.mediaElementRouted && el === this.audio) ||
      (this.previewMediaElementRouted && el === this.previewAudio);

    if (isRouted) {
      // Routed through Web Audio masterGain: works continuously from 100% down to 0%
      // even on iOS/iPadOS where HTMLMediaElement.volume is a read-only OS no-op.
      this.applyMasterGain(vol, smooth);
      el.muted = targetGain <= 0;
      try {
        el.volume = 1;
      } catch {
        // iOS read-only volume
      }
      return;
    }

    const targetVol = targetGain <= 0 ? 0 : Math.max(0.001, targetGain);
    el.muted = targetGain <= 0;
    try {
      el.volume = Math.max(0, Math.min(1, targetVol));
    } catch {}

    if (this.isVolumeLocked()) {
      return;
    }

    const startVol = el.muted ? 0 : el.volume;

    if (
      !smooth ||
      typeof window === 'undefined' ||
      el.paused ||
      (typeof document !== 'undefined' && document.visibilityState === 'hidden') ||
      Math.abs(targetVol - startVol) < 0.005
    ) {
      el.muted = targetGain <= 0;
      try {
        el.volume = Math.max(0, Math.min(1, targetVol));
      } catch {}
      return;
    }

    if (targetGain > 0) {
      el.muted = false;
    }

    const durationMs = 240;
    const stepMs = 30;
    const totalSteps = Math.max(1, Math.round(durationMs / stepMs));
    let currentStep = 0;

    const timerId = window.setInterval(() => {
      currentStep += 1;
      const progress = Math.min(1, currentStep / totalSteps);
      const eased = 1 - Math.pow(1 - progress, 3);
      const nextVal = startVol + (targetVol - startVol) * eased;
      try {
        el.volume = Math.max(0, Math.min(1, nextVal));
      } catch {}
      if (progress >= 1) {
        this.cancelElementVolumeRamp(el);
        try {
          el.volume = Math.max(0, Math.min(1, targetVol));
        } catch {}
        el.muted = targetGain <= 0;
      }
    }, stepMs);

    this.volumeRampTimers.set(el, timerId);
  }

  private syncActiveOutputVolumes(smooth = true): void {
    // Only resume an already-created AudioContext here — never create a new suspended one outside a user gesture
    if (this.audioCtx && this.audioCtx.state !== 'running' && (this.isPlaying || this.previewPlaying)) {
      this.resumeAudioContext(false);
    }
    this.applyMasterGain(this.volume, smooth);
    if (this.audio) {
      this.applyElementVolume(this.audio, this.volume, smooth);
    }
    if (this.offlineFallbackAudio) {
      this.applyElementVolume(this.offlineFallbackAudio, this.volume, smooth);
    }
    if (this.previewAudio) {
      this.applyElementVolume(this.previewAudio, this.volume, smooth);
    }
    youtubePlayer.setVolume(this.getEffectiveVolume(this.volume));
  }

  private buildTrackSrc(track: MusicTrack, cacheBust = false): string {
    const base = resolveDirectMusicStreamUrl(track.id, track.streamUrl);
    if (!base) return '';
    if (!cacheBust) return base;
    const sep = base.includes('?') ? '&' : '?';
    return `${base}${sep}r=${Date.now()}`;
  }

  private scheduleNextPrefetch(): void {
    // Direct client-side streaming needs no server-side prefetch endpoint.
    if (this.prefetchTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.prefetchTimer);
      this.prefetchTimer = null;
    }
  }

  private updateMediaSession(): void {
    // Notify the centralized Media Session coordinator in useAudioEngine:
    // the book owns the phone's lock-screen / outside controls while playing,
    // and the active song takes over when the book is paused or not playing.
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
            this.decodedBufferCache.delete(track.id);
            if (this.isVolumeLocked()) {
              const bundle = this.ensureAudioContext();
              if (bundle) {
                try {
                  const decoded = await decodeAudioDataCompat(bundle.ctx, await repaired.arrayBuffer());
                  if (this.playGeneration !== gen || this.currentTrack?.id !== track.id) return;
                  this.cacheDecodedBuffer(track.id, decoded);
                  if (this.startOfflineBufferPlayback(decoded, 0, gen)) return;
                } catch {
                  // Fall through to HTMLAudioElement fallback
                }
              }
            }
            const targetEl = this.ensureAudio();
            if (!targetEl) return;
            this.usingOfflineFallbackEl = false;
            this.revokeActiveObjectUrl();
            const url = URL.createObjectURL(repaired);
            this.activeObjectUrl = url;
            if (targetEl.crossOrigin !== 'anonymous') {
              targetEl.crossOrigin = 'anonymous';
            }
            this.ensureMediaElementRouted(targetEl);
            targetEl.src = url;
            this.applyElementVolume(targetEl, this.volume, false);
            this.loadGuardTimer = window.setTimeout(() => {
              this.loadGuardTimer = null;
              if (this.playGeneration !== gen || !this.isLoading || this.isPlaying) return;
              this.isLoading = false;
              this.isPlaying = false;
              this.error = `Could not play offline copy of "${track.title}". Remove and re-download it.`;
              this.emit();
            }, 6000);
            await targetEl.play();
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

    // 1. Retry once after a short backoff for transient network blips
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
          cacheBust: true,
        });
      }, 550);
      return;
    }

    this.isLoading = false;
    this.isPlaying = false;
    this.consecutiveErrors += 1;
    if (this.consecutiveErrors <= 3 && this.queue.length > 1) {
      this.advance(1, true, { isAutoAdvance: true });
      return;
    }
    this.error = `Could not stream "${track.title}" from its audio source. Tap Next to skip or try again.`;
    this.emit();
  }

  private attachAudioListeners(el: HTMLAudioElement, isFallback: boolean): void {
    const isActiveSource = () => {
      if (this.usingWebAudioOffline) return false;
      return isFallback ? this.usingOfflineFallbackEl : !this.usingOfflineFallbackEl;
    };

    el.addEventListener('loadedmetadata', () => {
      if (!isActiveSource()) return;
      this.duration = Number.isFinite(el.duration) ? el.duration : 0;
      this.emit();
    });

    el.addEventListener('canplay', () => {
      if (!isActiveSource()) return;
      if (this.loadGuardTimer !== null) {
        window.clearTimeout(this.loadGuardTimer);
        this.loadGuardTimer = null;
      }
    });

    el.addEventListener('timeupdate', () => {
      if (!isActiveSource()) return;
      this.currentTime = el.currentTime || 0;
      if (Number.isFinite(el.duration) && el.duration > 0) {
        this.duration = el.duration;
      }
      if (this.audioCtx && this.audioCtx.state !== 'running' && this.isPlaying) {
        void this.audioCtx.resume().catch(() => {});
      }
      this.maybePersistPositionThrottled();
      this.emit();
    });

    el.addEventListener('playing', () => {
      if (!isActiveSource()) return;
      if (this.loadGuardTimer !== null) {
        window.clearTimeout(this.loadGuardTimer);
        this.loadGuardTimer = null;
      }
      if (this.resumeGuardTimer !== null) {
        window.clearTimeout(this.resumeGuardTimer);
        this.resumeGuardTimer = null;
      }
      configureAudioSessionPlayback();
      if (this.audioCtx && this.audioCtx.state !== 'running') {
        void this.audioCtx.resume().catch(() => {});
      }
      this.applyElementVolume(el, this.volume, false);
      this.isPlaying = true;
      this.isLoading = false;
      this.error = null;
      this.consecutiveErrors = 0;
      this.updateMediaSession();
      this.scheduleNextPrefetch();
      if (this.currentTrack) {
        this.emitTrackPlayEventIfNeeded(this.currentTrack);
      }
      this.notifyCloudChange();
      this.emit();
    });

    el.addEventListener('pause', () => {
      if (this.isSwappingSource || !isActiveSource()) return;
      this.lastPausedAt = Date.now();
      this.isPlaying = false;
      this.isLoading = false;
      this.pendingCloudPosition = this.currentTime;
      this.updateMediaSession();
      this.persist();
      this.emit();
    });

    el.addEventListener('waiting', () => {
      if (!isActiveSource()) return;
      if (this.currentTrack && this.isPlaying) {
        this.isLoading = true;
        this.emit();
      }
    });

    el.addEventListener('ended', () => {
      if (this.isSwappingSource || !isActiveSource()) return;
      if (this.repeat === 'one' && this.currentTrack) {
        el.currentTime = 0;
        el.play().catch(() => {});
        return;
      }
      this.advance(1, true, { isAutoAdvance: true });
    });

    el.addEventListener('error', () => {
      if (this.isSwappingSource || !isActiveSource() || !this.currentTrack) return;
      if (!el.getAttribute('src') && !el.currentSrc) return;
      this.handleTrackLoadFailure();
    });
  }

  private ensureAudio(): HTMLAudioElement | null {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
    if (this.audio) return this.audio;

    const el = new Audio();
    el.crossOrigin = 'anonymous';
    // Use metadata preload instead of auto so unused tracks don't burn mobile data
    el.preload = 'metadata';
    el.setAttribute('playsinline', '');
    el.setAttribute('webkit-playsinline', '');
    if (this.audioCtx) {
      this.ensureMediaElementRouted(el);
    }
    this.applyElementVolume(el, this.volume);
    this.attachAudioListeners(el, false);
    this.audio = el;
    return el;
  }

  private ensureOfflineFallbackAudio(): HTMLAudioElement | null {
    return this.ensureAudio();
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
      savedArtists: Array.from(this.savedArtists),
      downloadedIds: Array.from(this.downloadedIds),
      downloadedSizes: sizesObj,
      downloadingMap: downloadingObj,
      offlineBytes: this.offlineBytes,
      offlineHydrated: this.offlineHydrated,
      offlineMeta: Array.from(this.offlineMetaMap.values()).sort((a, b) => b.savedAt - a.savedAt),
      cloudDownloadedIds: Array.from(this.cloudSavedOfflineIds),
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
      queueRevision: this.queueRevision,
      previewTrack: this.previewTrack,
      previewPlaying: this.previewPlaying,
      previewLoading: this.previewLoading,
      previewCurrentTime: this.previewCurrentTime,
      previewDuration: this.previewDuration,
      previewBytes: this.previewBytes,
      previewFullBytes: this.previewFullBytes,
      previewFromOffline: this.previewFromOffline,
      previewError: this.previewError,
      isYouTubeTrack: Boolean(this.currentTrack?.youtubeId),
      isBackgroundDucked: this.isBookPlaying && (this.isPlaying || this.previewPlaying),
    };
  }

  public getPlaybackMotion(): {
    active: boolean;
    energy: number;
    bass: number;
    trackId: string;
    genre: MusicGenre | null;
    playbackTime: number;
    isLiveSignal: boolean;
  } {
    const isPreview = this.previewPlaying && Boolean(this.previewTrack);
    const active = isPreview || this.isPlaying;
    const track = isPreview ? this.previewTrack : this.currentTrack;
    const playbackTime = isPreview ? this.previewCurrentTime : this.currentTime;

    if (!active || !track) {
      return {
        active: false,
        energy: 0,
        bass: 0,
        trackId: track?.id ?? '',
        genre: track?.genre ?? null,
        playbackTime,
        isLiveSignal: false,
      };
    }

    let energy = 0;
    let bass = 0;
    let isLiveSignal = false;

    if (
      this.analyser &&
      this.analyserBins &&
      this.audioCtx &&
      this.audioCtx.state === 'running'
    ) {
      try {
        this.analyser.getByteFrequencyData(this.analyserBins);
        const len = this.analyserBins.length;
        let sum = 0;
        let bassSum = 0;
        const bassCount = Math.min(8, len);
        for (let i = 0; i < len; i += 1) {
          const v = this.analyserBins[i];
          sum += v;
          if (i < bassCount) bassSum += v;
        }
        const avg = len > 0 ? sum / (len * 255) : 0;
        const bassAvg = bassCount > 0 ? bassSum / (bassCount * 255) : 0;
        if (avg > 0.008 || bassAvg > 0.012) {
          // Normalize gently so quiet songs stay calm and louder sections breathe smoothly
          energy = Math.min(1, avg * 2.1);
          bass = Math.min(1, bassAvg * 1.55);
          isLiveSignal = true;
        }
      } catch {
        isLiveSignal = false;
      }
    }

    return {
      active,
      energy,
      bass,
      trackId: track.id,
      genre: track.genre,
      playbackTime,
      isLiveSignal,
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
      // Prepend so newly favorited songs appear at the top (newest first)
      this.favoriteIds = new Set([trackId, ...this.favoriteIds]);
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

  public isSavedArtist(artistKey: string): boolean {
    return this.savedArtists.has(normalizeArtistKey(artistKey));
  }

  public toggleSavedArtist(artistKey: string): void {
    const key = normalizeArtistKey(artistKey);
    if (!key || !getArtistProfileByKey(key)) return;
    if (this.savedArtists.has(key)) {
      this.savedArtists.delete(key);
    } else {
      this.savedArtists.add(key);
    }
    if (this.genreFilter === 'Saved Genres') {
      this.rebuildQueue(this.currentTrack?.id, true);
    }
    this.persist();
    this.emit();
  }

  public clearSavedArtists(): void {
    this.savedArtists.clear();
    if (this.genreFilter === 'Saved Genres') {
      this.rebuildQueue(this.currentTrack?.id, true);
    }
    this.persist();
    this.emit();
  }

  public clearAllSavedMix(): void {
    this.savedGenres.clear();
    this.savedArtists.clear();
    if (this.genreFilter === 'Saved Genres') {
      this.rebuildQueue(this.currentTrack?.id, true);
    }
    this.persist();
    this.emit();
  }

  public getQueueTracks(maxAhead = 40): MusicTrack[] {
    if (this.queue.length === 0) return [];
    const byId = new Map(MUSIC_CATALOG.map((t) => [t.id, t]));
    const startIdx = this.currentIndex >= 0 ? this.currentIndex : 0;
    const out: MusicTrack[] = [];
    const count = Math.min(maxAhead, this.queue.length);
    for (let i = 0; i < count; i += 1) {
      const idx = (startIdx + i) % this.queue.length;
      const track = byId.get(this.queue[idx]);
      if (track) out.push(track);
    }
    return out;
  }

  public getDetailedQueue(limit = 500): {
    nowPlaying: MusicTrack | null;
    nowPlayingIndex: number;
    upcoming: Array<{ track: MusicTrack; queueIndex: number }>;
    totalUpcoming: number;
  } {
    const byId = new Map(MUSIC_CATALOG.map((t) => [t.id, t]));
    const nowPlaying = this.currentTrack;
    const nowPlayingIndex =
      nowPlaying && this.currentIndex >= 0 && this.currentIndex < this.queue.length
        ? this.currentIndex
        : -1;
    const startIdx = nowPlaying ? (nowPlayingIndex >= 0 ? nowPlayingIndex + 1 : 0) : 0;
    const upcoming: Array<{ track: MusicTrack; queueIndex: number }> = [];
    let totalUpcoming = 0;
    for (let i = startIdx; i < this.queue.length; i += 1) {
      const track = byId.get(this.queue[i]);
      if (!track) continue;
      totalUpcoming += 1;
      if (upcoming.length < limit) {
        upcoming.push({ track, queueIndex: i });
      }
    }
    return {
      nowPlaying,
      nowPlayingIndex,
      upcoming,
      totalUpcoming,
    };
  }

  public getRecentTracks(limit = 12): MusicTrack[] {
    if (this.recentHistory.length === 0) return [];
    const byId = new Map(MUSIC_CATALOG.map((t) => [t.id, t]));
    const out: MusicTrack[] = [];
    for (const id of this.recentHistory) {
      const track = byId.get(id);
      if (track) out.push(track);
      if (out.length >= limit) break;
    }
    return out;
  }

  public playNext(track: MusicTrack): void {
    this.playNextMany([track]);
  }

  public playNextMany(tracks: MusicTrack[]): void {
    const seen = new Set<string>();
    const ids: string[] = [];
    for (const t of tracks) {
      if (t && !seen.has(t.id) && this.findTrackById(t.id)) {
        seen.add(t.id);
        ids.push(t.id);
      }
    }
    if (ids.length === 0) return;

    if (!this.currentTrack || this.queue.length === 0) {
      this.queue = ids;
      this.currentIndex = 0;
      this.manualQueueCount = Math.max(0, ids.length - 1);
      this.queueRevision += 1;
      this.persist();
      const first = this.findTrackById(ids[0]);
      if (first) this.playTrack(first, { keepQueue: true, queueIndex: 0 });
      return;
    }

    const baseIdx = Math.max(0, Math.min(this.queue.length - 1, this.currentIndex));
    const head = this.queue.slice(0, baseIdx + 1);
    const idSet = new Set(ids);
    const existingUpcoming = this.queue.slice(baseIdx + 1);
    const clampedManual = Math.max(0, Math.min(this.manualQueueCount, existingUpcoming.length));
    const existingManual = existingUpcoming.slice(0, clampedManual).filter((id) => !idSet.has(id));
    const existingAuto = existingUpcoming.slice(clampedManual).filter((id) => !idSet.has(id));

    this.queue = [...head, ...ids, ...existingManual, ...existingAuto];
    this.currentIndex = baseIdx;
    this.manualQueueCount = ids.length + existingManual.length;
    this.queueRevision += 1;
    this.scheduleNextPrefetch();
    this.savePositionLocally();
    this.emit();
  }

  public addToQueue(track: MusicTrack): void {
    this.addManyToQueue([track]);
  }

  public addManyToQueue(tracks: MusicTrack[]): void {
    const seen = new Set<string>();
    const ids: string[] = [];
    for (const t of tracks) {
      if (t && !seen.has(t.id) && this.findTrackById(t.id)) {
        seen.add(t.id);
        ids.push(t.id);
      }
    }
    if (ids.length === 0) return;

    if (!this.currentTrack || this.queue.length === 0) {
      this.queue = ids;
      this.currentIndex = 0;
      this.manualQueueCount = Math.max(0, ids.length - 1);
      this.queueRevision += 1;
      this.persist();
      const first = this.findTrackById(ids[0]);
      if (first) this.playTrack(first, { keepQueue: true, queueIndex: 0 });
      return;
    }

    const baseIdx = Math.max(0, Math.min(this.queue.length - 1, this.currentIndex));
    const head = this.queue.slice(0, baseIdx + 1);
    const idSet = new Set(ids);
    const existingUpcoming = this.queue.slice(baseIdx + 1);
    const clampedManual = Math.max(0, Math.min(this.manualQueueCount, existingUpcoming.length));
    // Keep previously explicitly-queued items first, append new Add-to-Queue items right after them,
    // and deduplicate matching tracks from the trailing auto-queue so upcoming order stays intuitive & synced
    const existingManual = existingUpcoming.slice(0, clampedManual).filter((id) => !idSet.has(id));
    const existingAuto = existingUpcoming.slice(clampedManual).filter((id) => !idSet.has(id));

    this.queue = [...head, ...existingManual, ...ids, ...existingAuto];
    this.currentIndex = baseIdx;
    this.manualQueueCount = existingManual.length + ids.length;
    this.queueRevision += 1;
    this.scheduleNextPrefetch();
    this.savePositionLocally();
    this.emit();
  }

  public removeFromQueue(queueIndex: number): void {
    if (queueIndex < 0 || queueIndex >= this.queue.length) return;
    if (this.currentTrack && queueIndex === this.currentIndex) return;
    const minUpcomingIdx = this.currentTrack ? Math.max(0, this.currentIndex + 1) : 0;
    if (
      queueIndex >= minUpcomingIdx &&
      queueIndex < minUpcomingIdx + this.manualQueueCount
    ) {
      this.manualQueueCount = Math.max(0, this.manualQueueCount - 1);
    }
    this.queue = this.queue.filter((_, idx) => idx !== queueIndex);
    if (queueIndex < this.currentIndex) {
      this.currentIndex = Math.max(0, this.currentIndex - 1);
    }
    this.queueRevision += 1;
    this.scheduleNextPrefetch();
    this.savePositionLocally();
    this.emit();
  }

  public moveQueueItem(fromQueueIndex: number, toQueueIndex: number): void {
    const minIdx = this.currentTrack ? Math.max(0, this.currentIndex + 1) : 0;
    if (
      fromQueueIndex < minIdx ||
      fromQueueIndex >= this.queue.length ||
      toQueueIndex < minIdx ||
      toQueueIndex >= this.queue.length ||
      fromQueueIndex === toQueueIndex
    ) {
      return;
    }
    const next = [...this.queue];
    const [moved] = next.splice(fromQueueIndex, 1);
    next.splice(toQueueIndex, 0, moved);
    this.queue = next;

    const fromManual = fromQueueIndex < minIdx + this.manualQueueCount;
    const toManual = toQueueIndex < minIdx + this.manualQueueCount;
    if (!fromManual && toManual) {
      this.manualQueueCount += 1;
    } else if (fromManual && !toManual) {
      this.manualQueueCount = Math.max(
        this.manualQueueCount - 1,
        toQueueIndex - minIdx + 1
      );
    }

    this.queueRevision += 1;
    this.scheduleNextPrefetch();
    this.savePositionLocally();
    this.emit();
  }

  public clearUpcomingQueue(): void {
    if (this.currentTrack && this.currentIndex >= 0 && this.queue[this.currentIndex]) {
      this.queue = [this.queue[this.currentIndex]];
      this.currentIndex = 0;
    } else if (this.currentTrack) {
      this.queue = [this.currentTrack.id];
      this.currentIndex = 0;
    } else {
      this.queue = [];
      this.currentIndex = -1;
    }
    this.manualQueueCount = 0;
    this.queueRevision += 1;
    this.savePositionLocally();
    this.emit();
  }

  public playQueueIndex(queueIndex: number): void {
    if (queueIndex < 0 || queueIndex >= this.queue.length) return;
    const track = this.findTrackById(this.queue[queueIndex]);
    if (!track) return;
    const prevUpcomingStart = this.currentTrack ? Math.max(0, this.currentIndex + 1) : 0;
    if (queueIndex >= prevUpcomingStart) {
      const skipped = queueIndex - prevUpcomingStart + 1;
      this.manualQueueCount = Math.max(0, this.manualQueueCount - skipped);
    } else {
      this.manualQueueCount = 0;
    }
    this.consecutiveErrors = 0;
    this.currentIndex = queueIndex;
    this.queueRevision += 1;
    this.playTrack(track, { keepQueue: true, queueIndex });
  }

  public playTrackList(
    tracks: MusicTrack[],
    options?: { shuffle?: boolean; startTrackId?: string; filter?: MusicFilter }
  ): void {
    const pool = this.offlineOnly
      ? tracks.filter((t) => this.downloadedIds.has(t.id))
      : tracks;
    if (pool.length === 0) return;

    this.consecutiveErrors = 0;
    if (options?.filter !== undefined) {
      this.genreFilter = options.filter;
    }
    this.repeat = 'all';

    if (options?.shuffle) {
      this.shuffle = true;
      const avoid = this.getAvoidFirstSet(pool.length);
      if (this.currentTrack) avoid.add(this.currentTrack.id);
      this.queue = buildSmartShuffledIds(pool, {
        pinFirstId: options.startTrackId,
        avoidFirstIds: options.startTrackId ? undefined : avoid,
      });
      this.currentIndex = 0;
    } else {
      this.shuffle = false;
      this.queue = pool.map((t) => t.id);
      const startIdx = options?.startTrackId
        ? this.queue.indexOf(options.startTrackId)
        : 0;
      this.currentIndex = startIdx >= 0 ? startIdx : 0;
    }

    this.manualQueueCount = 0;
    this.queueRevision += 1;
    this.persist();
    const target = this.findTrackById(this.queue[this.currentIndex]);
    if (target) this.playTrack(target, { keepQueue: true, queueIndex: this.currentIndex });
  }

  public playArtistMix(
    artistKey: string,
    options?: { shuffle?: boolean; startTrackId?: string }
  ): void {
    const profile = getArtistProfileByKey(artistKey);
    if (!profile || profile.tracks.length === 0) return;
    const { combined } = orderArtistTracksWithLikesFirst(
      profile.tracks,
      Array.from(this.favoriteIds)
    );
    const pool = this.offlineOnly
      ? combined.filter((t) => this.downloadedIds.has(t.id))
      : combined;
    if (pool.length === 0) return;

    this.consecutiveErrors = 0;
    this.repeat = 'all';

    if (options?.shuffle) {
      this.shuffle = true;
      const ids = pool.map((t) => t.id);
      for (let i = ids.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [ids[i], ids[j]] = [ids[j], ids[i]];
      }
      if (options.startTrackId && ids.includes(options.startTrackId)) {
        this.queue = [options.startTrackId, ...ids.filter((id) => id !== options.startTrackId)];
      } else {
        this.queue = ids;
      }
      this.currentIndex = 0;
    } else {
      this.shuffle = false;
      this.queue = pool.map((t) => t.id);
      const startIdx = options?.startTrackId
        ? this.queue.indexOf(options.startTrackId)
        : 0;
      this.currentIndex = startIdx >= 0 ? startIdx : 0;
    }

    this.manualQueueCount = 0;
    this.queueRevision += 1;
    this.persist();
    const target = this.findTrackById(this.queue[this.currentIndex]);
    if (target) this.playTrack(target, { keepQueue: true, queueIndex: this.currentIndex });
  }

  public playSavedGenresMix(shuffle = false): void {
    const pool = this.getFilteredTracks('Saved Genres');
    const usable = this.offlineOnly
      ? pool.filter((t) => this.downloadedIds.has(t.id))
      : pool;
    if (usable.length === 0) return;
    this.consecutiveErrors = 0;
    this.genreFilter = 'Saved Genres';
    this.shuffle = shuffle;
    this.repeat = 'all';
    const ids = usable.map((t) => t.id);
    if (shuffle) {
      for (let i = ids.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [ids[i], ids[j]] = [ids[j], ids[i]];
      }
    }
    this.queue = ids;
    this.currentIndex = 0;
    this.manualQueueCount = 0;
    this.queueRevision += 1;
    this.persist();
    const first = this.findTrackById(this.queue[0]);
    if (first) this.playTrack(first, { keepQueue: true, queueIndex: 0 });
  }

  public playTrack(
    track: MusicTrack,
    options?: {
      keepQueue?: boolean;
      queueIndex?: number;
      isInternalRetry?: boolean;
      isAutoAdvance?: boolean;
      cacheBust?: boolean;
      resumeTimeSec?: number;
    }
  ): void {
    const el = this.ensureAudio();
    if (!el) return;

    // Unlock Web Audio and route <audio> through masterGain inside the user gesture
    // on iOS/iPadOS BEFORE any async work (e.g. IndexedDB offline blob lookup).
    this.resumeAudioContext(true);
    this.ensureMediaElementRouted(el);
    this.applyMasterGain(this.volume, false);

    // Pause any active low-data teaser so full track and preview never overlap
    this.stopPreview(true);

    this.clearAsyncTimers();
    this.stopOfflineBufferSource(true);
    this.pauseAllHtmlAudio(true);
    this.usingOfflineFallbackEl = false;
    this.playGeneration += 1;
    const gen = this.playGeneration;
    const resumeAt =
      typeof options?.resumeTimeSec === 'number' && Number.isFinite(options.resumeTimeSec)
        ? Math.max(0, options.resumeTimeSec)
        : 0;

    if (!options?.isInternalRetry) {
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
          ? this.savedGenres.has(track.genre) ||
            trackMatchesAnyArtist(track.id, this.savedArtists)
          : this.genreFilter === 'Offline'
          ? this.downloadedIds.has(track.id)
          : track.genre === this.genreFilter);
      if (!inCurrentGenre) {
        this.genreFilter =
          this.downloadedIds.has(track.id) && this.offlineOnly ? 'Offline' : track.genre;
      }
      this.rebuildQueue(track.id, false);
    } else {
      if (
        typeof options?.queueIndex === 'number' &&
        options.queueIndex >= 0 &&
        options.queueIndex < this.queue.length
      ) {
        this.currentIndex = options.queueIndex;
      } else {
        const idx = this.queue.indexOf(track.id);
        if (idx >= 0) this.currentIndex = idx;
      }
    }

    this.currentTrack = track;
    this.recordHistory(track.id);
    this.currentTime = resumeAt;
    this.pendingCloudPosition = resumeAt;
    this.duration = track.youtubeId && track.duration ? track.duration : 0;
    this.error = null;
    this.isPlayingOffline = false;
    this.isPlaying = false;
    this.isLoading = true;
    this.savePositionLocally();

    const attachResumeSeek = (targetEl: HTMLAudioElement) => {
      if (resumeAt <= 0.25) return;
      const applySeek = () => {
        if (this.playGeneration !== gen) return;
        const dur = Number.isFinite(targetEl.duration) ? targetEl.duration : 0;
        const safeSeek = dur > 1 ? Math.min(dur - 0.5, resumeAt) : resumeAt;
        try {
          targetEl.currentTime = Math.max(0, safeSeek);
        } catch {
          // Ignore seek failures before buffer is ready
        }
      };
      if (targetEl.readyState >= 1) {
        applySeek();
      } else {
        targetEl.addEventListener('loadedmetadata', applySeek, { once: true });
      }
    };

    // Route YouTube tracks through the keyless YouTube IFrame Player API
    if (track.youtubeId) {
      this.usingYouTube = true;
      this.usingWebAudioOffline = false;
      this.usingOfflineFallbackEl = false;
      this.emit();
      this.updateMediaSession();
      void youtubePlayer.loadAndPlay(track.youtubeId, {
        startSeconds: resumeAt,
        title: track.title,
        artist: track.artist,
        volume: this.getEffectiveVolume(this.volume),
      });
      return;
    }

    if (this.usingYouTube) {
      this.usingYouTube = false;
      youtubePlayer.stop();
    }
    this.emit();

    const playOfflineViaElement = (blob: Blob) => {
      if (this.playGeneration !== gen) return;
      const targetEl = el;
      if (!targetEl) return;
      this.usingWebAudioOffline = false;
      this.usingOfflineFallbackEl = false;
      this.revokeActiveObjectUrl();
      const url = URL.createObjectURL(blob);
      this.activeObjectUrl = url;
      this.isPlayingOffline = true;

      if (targetEl.crossOrigin !== 'anonymous') {
        targetEl.crossOrigin = 'anonymous';
      }
      this.ensureMediaElementRouted(targetEl);
      this.applyElementVolume(targetEl, this.volume, false);
      this.isSwappingSource = true;
      try {
        // Do NOT call el.load() right before el.play() on blob: URLs — preserves mobile Safari gesture tokens
        targetEl.src = url;
      } finally {
        this.isSwappingSource = false;
      }
      attachResumeSeek(targetEl);
      this.emit();

      this.loadGuardTimer = window.setTimeout(() => {
        this.loadGuardTimer = null;
        if (this.playGeneration !== gen || !this.isLoading || this.isPlaying) return;
        this.handleTrackLoadFailure();
      }, 6000);

      targetEl
        .play()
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

    const playOfflineBlob = (blob: Blob) => {
      if (this.playGeneration !== gen) return;
      this.isPlayingOffline = true;

      // Only use Web Audio buffer playback on iOS/locked-volume devices when BOTH:
      // 1) the decoded AudioBuffer is already warm in memory (zero lag, zero main-thread MP3 decode glitch!), AND
      // 2) the AudioContext is actually 'running' (zero silent playback!).
      // Otherwise start immediately via native HTMLAudioElement blob: URL.
      if (
        this.isVolumeLocked() &&
        this.audioCtx &&
        this.audioCtx.state === 'running'
      ) {
        const cachedBuf = this.decodedBufferCache.get(track.id);
        if (cachedBuf) {
          this.revokeActiveObjectUrl();
          if (this.startOfflineBufferPlayback(cachedBuf, resumeAt, gen)) return;
        }
      }

      playOfflineViaElement(blob);
    };

    // Fast synchronous path: if offline buffer or blob is already warmed in memory
    if (
      this.isVolumeLocked() &&
      this.downloadedIds.has(track.id) &&
      this.audioCtx &&
      this.audioCtx.state === 'running'
    ) {
      const cachedBuf = this.decodedBufferCache.get(track.id);
      if (cachedBuf) {
        this.isPlayingOffline = true;
        this.revokeActiveObjectUrl();
        if (this.startOfflineBufferPlayback(cachedBuf, resumeAt, gen)) return;
      }
    }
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
        this.pauseAllHtmlAudio(true);
        this.isPlaying = false;
        this.isLoading = false;
        this.isPlayingOffline = false;
        if (options?.isAutoAdvance) {
          const nextOffline = this.queue
            .map((id) => this.findTrackById(id))
            .find(
              (t): t is MusicTrack =>
                Boolean(t && this.downloadedIds.has(t.id) && t.id !== track.id)
            );
          if (nextOffline) {
            this.playTrack(nextOffline, { keepQueue: true, isAutoAdvance: true });
            return;
          }
        }
        this.error =
          'Offline Only is on — download this song first or turn off Offline Only to stream.';
        this.emit();
        return;
      }

      this.revokeActiveObjectUrl();
      this.usingWebAudioOffline = false;
      this.usingOfflineFallbackEl = false;
      this.isPlayingOffline = false;

      if (el.crossOrigin !== 'anonymous') {
        el.crossOrigin = 'anonymous';
      }
      this.ensureMediaElementRouted(el);

      this.applyElementVolume(el, this.volume, false);
      this.isSwappingSource = true;
      try {
        el.src = this.buildTrackSrc(track, Boolean(options?.cacheBust));
        el.load();
      } finally {
        this.isSwappingSource = false;
      }
      attachResumeSeek(el);
      this.emit();

      this.loadGuardTimer = window.setTimeout(() => {
        this.loadGuardTimer = null;
        if (this.playGeneration !== gen || !this.isLoading || this.isPlaying) return;
        this.handleTrackLoadFailure();
      }, 16000);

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
            this.error = 'Tap Play again to start this song.';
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
    if (track.youtubeId) {
      this.error = 'YouTube tracks stream directly and cannot be saved offline.';
      this.emit();
      return false;
    }
    if (this.downloadedIds.has(track.id)) {
      if (!hasOfflineTrackCoverBlob(track.id)) {
        void saveTrackCoverForOffline(track.id, {
          artworkUrl: track.artworkUrl,
          title: track.title,
          artist: track.artist,
        });
      }
      return true;
    }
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
        const downloadUrl = resolveDirectMusicStreamUrl(track.id, track.streamUrl);
        if (!downloadUrl) {
          throw new Error(`No direct audio link is available for "${track.title}".`);
        }
        const res = await fetch(downloadUrl, { method: 'GET', signal: controller.signal });
        resetStallTimer();
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (!res.ok || ct.includes('text/html') || ct.includes('application/json')) {
          throw new Error(`Could not download "${track.title}" from its audio source.`);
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
        // Prepend so newly downloaded songs appear at the top (newest first)
        this.downloadedIds = new Set([track.id, ...this.downloadedIds]);
        this.downloadedSizes.set(track.id, meta.sizeBytes);
        this.offlineMetaMap.set(track.id, meta);
        this.offlineBytes = Math.max(0, this.offlineBytes - prevSize + meta.sizeBytes);
        this.cloudSavedOfflineIds = new Set([track.id, ...this.cloudSavedOfflineIds]);
        if (this.genreFilter === 'Offline') {
          this.rebuildQueue(this.currentTrack?.id, true);
        }
        this.notifyCloudChange();
        void saveTrackCoverForOffline(track.id, {
          artworkUrl: track.artworkUrl,
          title: track.title,
          artist: track.artist,
        });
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
    this.decodedBufferCache.delete(trackId);
    const prevSize = this.downloadedSizes.get(trackId) ?? 0;
    this.downloadedIds.delete(trackId);
    this.cloudSavedOfflineIds.delete(trackId);
    this.downloadedSizes.delete(trackId);
    this.offlineMetaMap.delete(trackId);
    this.offlineBytes = Math.max(0, this.offlineBytes - prevSize);
    if (this.currentTrack?.id === trackId && this.isPlayingOffline) {
      this.isPlayingOffline = false;
    }
    if (this.genreFilter === 'Offline') {
      this.rebuildQueue(this.currentTrack?.id, true);
    }
    this.notifyCloudChange();
    this.emit();
  }

  public async clearAllDownloads(): Promise<void> {
    await clearAllOfflineTracks();
    void clearStoredTrackCovers();
    this.offlineBlobCache.clear();
    this.decodedBufferCache.clear();
    this.downloadedIds.clear();
    this.cloudSavedOfflineIds.clear();
    this.downloadedSizes.clear();
    this.offlineMetaMap.clear();
    this.offlineBytes = 0;
    this.isPlayingOffline = false;
    if (this.genreFilter === 'Offline') {
      this.rebuildQueue(undefined, false);
    }
    this.notifyCloudChange();
    this.emit();
  }

  private ensurePreviewAudio(): HTMLAudioElement | null {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
    if (this.previewAudio) return this.previewAudio;

    const el = new Audio();
    el.crossOrigin = 'anonymous';
    el.preload = 'none';
    el.setAttribute('playsinline', '');
    el.setAttribute('webkit-playsinline', '');
    if (this.audioCtx) {
      this.ensurePreviewMediaElementRouted(el);
    }
    this.applyElementVolume(el, this.volume);

    el.addEventListener('loadedmetadata', () => {
      if (this.usingWebAudioPreview) return;
      const nativeDur = Number.isFinite(el.duration) ? el.duration : 0;
      this.previewDuration = Math.min(PREVIEW_CAP_SECONDS, nativeDur || PREVIEW_CAP_SECONDS);
      this.emit();
    });

    el.addEventListener('timeupdate', () => {
      if (this.usingWebAudioPreview) return;
      const t = el.currentTime || 0;
      // Soft cap track teasers at 22s in the preview deck
      if (t >= PREVIEW_CAP_SECONDS) {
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
      if (this.usingWebAudioPreview) return;
      if (this.audioCtx && this.audioCtx.state !== 'running') {
        void this.audioCtx.resume().catch(() => {});
      }
      this.applyElementVolume(el, this.volume, false);
      this.previewPlaying = true;
      this.previewLoading = false;
      this.previewError = null;
      this.updateMediaSession();
      this.emit();
    });

    el.addEventListener('pause', () => {
      if (this.usingWebAudioPreview) return;
      this.previewPlaying = false;
      this.previewLoading = false;
      this.updateMediaSession();
      this.emit();
    });

    el.addEventListener('ended', () => {
      if (this.usingWebAudioPreview) return;
      this.previewPlaying = false;
      this.previewCurrentTime = 0;
      this.updateMediaSession();
      this.emit();
    });

    el.addEventListener('error', () => {
      if (this.usingWebAudioPreview || !this.previewTrack) return;
      if (!el.getAttribute('src') && !el.currentSrc) return;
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
    if (track.youtubeId) {
      this.playTrack(track);
      return;
    }
    const el = this.ensurePreviewAudio();
    if (!el) return;

    this.resumeAudioContext(true);
    this.ensurePreviewMediaElementRouted(el);
    this.applyMasterGain(this.volume, false);

    // Pause full-track player cleanly so only one song plays at a time
    if (this.isPlaying || this.isLoading) {
      this.pause();
    }

    this.stopPreviewBufferSource(true);
    if (!el.paused) {
      el.pause();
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

    const playPreviewBlob = async (blob: Blob, capSec: number) => {
      if (this.previewGeneration !== gen) return;
      if (
        this.isVolumeLocked() &&
        this.audioCtx &&
        this.audioCtx.state === 'running' &&
        blob.size <= 2_500_000
      ) {
        try {
          const decoded = await decodeAudioDataCompat(this.audioCtx, await blob.arrayBuffer());
          if (this.previewGeneration !== gen) return;
          this.revokePreviewObjectUrl();
          if (this.startPreviewBufferPlayback(decoded, 0, capSec, gen)) return;
        } catch {
          // Fall through to HTMLAudioElement
        }
      }
      this.usingWebAudioPreview = false;
      this.revokePreviewObjectUrl();
      const url = URL.createObjectURL(blob);
      this.previewObjectUrl = url;
      if (el.crossOrigin !== 'anonymous') {
        el.crossOrigin = 'anonymous';
      }
      this.ensurePreviewMediaElementRouted(el);
      this.applyElementVolume(el, this.volume, false);
      el.src = url;
      el.load();
      await el.play().catch(() => {});
    };

    try {
      // 1. If full track is already saved offline, play teaser directly from IndexedDB (0 data!)
      const offlineBlob = await getOfflineTrackBlob(track.id);
      if (this.previewGeneration !== gen) return;
      if (offlineBlob) {
        this.previewFromOffline = true;
        this.previewBytes = 0;
        this.previewFullBytes = offlineBlob.size;
        this.previewDuration = PREVIEW_CAP_SECONDS;
        await playPreviewBlob(offlineBlob, PREVIEW_CAP_SECONDS);
        return;
      }

      // 2. Check small in-memory LRU cache so repeat previews cost 0 extra mobile data
      const cached = this.previewCache.get(track.id);
      if (cached) {
        this.previewFromOffline = false;
        this.previewBytes = cached.blob.size;
        this.previewFullBytes = cached.fullBytes;
        this.previewDuration = cached.duration;
        await playPreviewBlob(cached.blob, cached.duration || PREVIEW_CAP_SECONDS);
        return;
      }

      // 3. Stream a 22s teaser directly from the track's public audio URL (zero backend proxy)
      const directUrl = resolveDirectMusicStreamUrl(track.id, track.streamUrl);
      if (!directUrl) {
        throw new Error('Preview unavailable');
      }
      this.usingWebAudioPreview = false;
      this.revokePreviewObjectUrl();
      this.previewFromOffline = false;
      this.previewBytes = 0;
      this.previewDuration = PREVIEW_CAP_SECONDS;
      if (el.crossOrigin !== 'anonymous') {
        el.crossOrigin = 'anonymous';
      }
      this.ensurePreviewMediaElementRouted(el);
      this.applyElementVolume(el, this.volume, false);
      el.src = directUrl;
      el.load();
      await el.play();
    } catch {
      if (this.previewGeneration !== gen) return;
      this.previewLoading = false;
      this.previewPlaying = false;
      this.previewError = `Could not load a preview for "${track.title}" right now.`;
      this.emit();
    }
  }

  public async togglePreview(track: MusicTrack): Promise<void> {
    if (this.previewTrack?.id === track.id) {
      if (this.previewPlaying) {
        this.pausePreview();
      } else if (
        (this.usingWebAudioPreview && this.activePreviewBuffer && !this.previewError) ||
        (this.previewAudio && this.previewAudio.src && !this.previewError)
      ) {
        this.resumePreview();
      } else {
        await this.startPreview(track);
      }
      return;
    }
    await this.startPreview(track);
  }

  public pausePreview(): void {
    if (this.usingWebAudioPreview) {
      if (this.previewPlaying && this.audioCtx) {
        this.previewPauseOffset = Math.max(
          0,
          Math.min(
            this.previewDuration || PREVIEW_CAP_SECONDS,
            this.audioCtx.currentTime - this.previewStartCtxTime
          )
        );
        this.previewCurrentTime = this.previewPauseOffset;
      }
      this.stopPreviewBufferSource(false);
      this.previewPlaying = false;
      this.previewLoading = false;
      this.emit();
      return;
    }
    if (this.previewAudio) {
      this.previewAudio.pause();
    }
  }

  public resumePreview(): void {
    if (!this.previewTrack) return;
    configureAudioSessionPlayback();
    this.resumeAudioContext();
    if (this.isPlaying || this.isLoading) {
      this.pause();
    }
    if (this.usingWebAudioPreview && this.activePreviewBuffer) {
      const cap = this.previewDuration > 0 ? this.previewDuration : PREVIEW_CAP_SECONDS;
      this.startPreviewBufferPlayback(
        this.activePreviewBuffer,
        this.previewPauseOffset,
        cap,
        this.previewGeneration
      );
      return;
    }
    const el = this.previewAudio;
    if (
      !el ||
      el.error ||
      el.networkState === HTMLMediaElement.NETWORK_NO_SOURCE ||
      el.readyState === 0
    ) {
      void this.startPreview(this.previewTrack);
      return;
    }
    this.ensurePreviewMediaElementRouted(el);
    this.applyElementVolume(el, this.volume, false);
    el.play().catch(() => {
      if (this.previewTrack) {
        void this.startPreview(this.previewTrack);
      }
    });
  }

  public stopPreview(clearTrack = false): void {
    this.previewGeneration += 1;
    this.stopPreviewBufferSource(clearTrack);
    if (this.previewAudio) {
      this.previewAudio.pause();
      this.previewAudio.currentTime = 0;
    }
    this.previewPlaying = false;
    this.previewLoading = false;
    this.previewCurrentTime = 0;
    this.previewPauseOffset = 0;
    if (clearTrack) {
      this.revokePreviewObjectUrl();
      this.previewTrack = null;
      this.previewError = null;
    }
    this.emit();
  }

  public seekPreview(seconds: number): void {
    if (!Number.isFinite(seconds)) return;
    const cap = this.previewDuration > 0 ? this.previewDuration : PREVIEW_CAP_SECONDS;
    const clamped = Math.max(0, Math.min(cap, seconds));
    if (this.usingWebAudioPreview && this.activePreviewBuffer) {
      this.previewPauseOffset = clamped;
      this.previewCurrentTime = clamped;
      if (this.previewPlaying) {
        this.startPreviewBufferPlayback(
          this.activePreviewBuffer,
          clamped,
          cap,
          this.previewGeneration
        );
      } else {
        this.emit();
      }
      return;
    }
    const el = this.previewAudio;
    if (!el) return;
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
    this.manualQueueCount = 0;
    this.queueRevision += 1;
    this.persist();
    const first = this.findTrackById(this.queue[0]);
    if (first) this.playTrack(first, { keepQueue: true, queueIndex: 0 });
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
    if (!this.currentTrack) return;
    configureAudioSessionPlayback();
    this.resumeAudioContext();
    this.stopPreview(true);
    const track = this.currentTrack;
    const savedPos = Math.max(0, this.currentTime || this.pendingCloudPosition || 0);

    if (track.youtubeId) {
      this.usingYouTube = true;
      this.error = null;
      this.isLoading = true;
      this.emit();
      youtubePlayer.setVolume(this.getEffectiveVolume(this.volume));
      if (youtubePlayer.getCurrentVideoId() !== track.youtubeId) {
        void youtubePlayer.loadAndPlay(track.youtubeId, {
          startSeconds: savedPos,
          title: track.title,
          artist: track.artist,
          volume: this.getEffectiveVolume(this.volume),
        });
      } else {
        youtubePlayer.play();
      }
      return;
    }

    const isHiddenBg =
      typeof document !== 'undefined' && document.visibilityState === 'hidden';
    const pausedDurationMs = this.lastPausedAt > 0 ? Date.now() - this.lastPausedAt : 0;
    const isLongPause = pausedDurationMs > 90_000;

    if (this.usingWebAudioOffline && this.activeOfflineBuffer) {
      const genAtResume = this.playGeneration;
      const offsetAtResume = this.offlinePauseOffset || savedPos;
      // On locked screen / background after suspension, iOS often refuses to wake Web Audio BufferSource;
      // jump straight to native <audio> blob playback so sound resumes immediately without entering the site.
      if (isHiddenBg && this.audioCtx && this.audioCtx.state !== 'running') {
        const cachedBlob = this.offlineBlobCache.get(track.id);
        if (cachedBlob) {
          this.stopOfflineBufferSource(true);
          this.usingWebAudioOffline = false;
          this.usingOfflineFallbackEl = false;
          const nativeEl = this.ensureAudio();
          if (nativeEl) {
            this.revokeActiveObjectUrl();
            const url = URL.createObjectURL(cachedBlob);
            this.activeObjectUrl = url;
            this.isSwappingSource = true;
            try {
              nativeEl.src = url;
            } finally {
              this.isSwappingSource = false;
            }
            const restoreOffset = () => {
              if (
                offsetAtResume > 0.25 &&
                Number.isFinite(nativeEl.duration) &&
                offsetAtResume < nativeEl.duration - 0.5
              ) {
                try {
                  nativeEl.currentTime = offsetAtResume;
                } catch {}
              }
            };
            if (nativeEl.readyState >= 1) restoreOffset();
            else nativeEl.addEventListener('loadedmetadata', restoreOffset, { once: true });
            this.applyElementVolume(nativeEl, this.volume, false);
            this.isLoading = true;
            this.emit();
            void nativeEl.play().catch(() => {
              if (this.playGeneration === genAtResume) {
                this.playTrack(track, { keepQueue: true, resumeTimeSec: offsetAtResume });
              }
            });
            return;
          }
        }
      }
      if (this.startOfflineBufferPlayback(this.activeOfflineBuffer, offsetAtResume, genAtResume)) {
        if (this.resumeGuardTimer !== null) {
          window.clearTimeout(this.resumeGuardTimer);
        }
        this.resumeGuardTimer = window.setTimeout(() => {
          this.resumeGuardTimer = null;
          if (
            this.playGeneration === genAtResume &&
            this.isPlaying &&
            this.usingWebAudioOffline &&
            this.audioCtx &&
            this.audioCtx.state !== 'running' &&
            this.currentTrack?.id === track.id
          ) {
            this.playTrack(track, { keepQueue: true, resumeTimeSec: offsetAtResume });
          }
        }, 450);
        return;
      }
    }

    const el = this.getActiveHtmlAudio() ?? this.ensureAudio();
    if (!el) return;
    const remoteSocketLikelyStale = !this.isPlayingOffline && isLongPause;
    if (
      this.error ||
      el.error ||
      el.networkState === HTMLMediaElement.NETWORK_NO_SOURCE ||
      el.readyState === 0 ||
      (!el.getAttribute('src') && !el.currentSrc) ||
      remoteSocketLikelyStale
    ) {
      this.consecutiveErrors = 0;
      this.lastPausedAt = 0;
      this.playTrack(track, {
        keepQueue: true,
        resumeTimeSec: savedPos,
        cacheBust: !this.isPlayingOffline,
      });
      return;
    }

    this.error = null;
    this.ensureMediaElementRouted(el);
    this.applyElementVolume(el, this.volume, false);
    this.isLoading = true;
    this.emit();

    const gen = this.playGeneration;
    if (this.resumeGuardTimer !== null) {
      window.clearTimeout(this.resumeGuardTimer);
    }
    this.resumeGuardTimer = window.setTimeout(() => {
      this.resumeGuardTimer = null;
      if (
        this.playGeneration === gen &&
        (this.isLoading || !this.isPlaying) &&
        this.currentTrack?.id === track.id
      ) {
        // Long-paused stream socket stalled silently after app switch — reload seamlessly at exact second
        this.playTrack(track, {
          keepQueue: true,
          resumeTimeSec: savedPos,
          cacheBust: !this.isPlayingOffline,
        });
      }
    }, 2200);

    el.play()
      .then(() => {
        if (this.playGeneration !== gen) return;
        if (this.resumeGuardTimer !== null) {
          window.clearTimeout(this.resumeGuardTimer);
          this.resumeGuardTimer = null;
        }
        if (this.audioCtx && this.audioCtx.state !== 'running') {
          void this.audioCtx.resume().catch(() => {});
        }
        this.lastPausedAt = 0;
        this.updateMediaSession();
      })
      .catch((err: unknown) => {
        if (this.playGeneration !== gen) return;
        if (this.resumeGuardTimer !== null) {
          window.clearTimeout(this.resumeGuardTimer);
          this.resumeGuardTimer = null;
        }
        const name = (err as { name?: string })?.name;
        if (name === 'AbortError') return;
        if (name === 'NotAllowedError') {
          this.isLoading = false;
          this.error = 'Tap Play again to continue playback.';
          this.emit();
          return;
        }
        // OS reclaimed decoder or stale stream — reload seamlessly at the exact timestamp
        this.playTrack(track, {
          keepQueue: true,
          resumeTimeSec: savedPos,
          cacheBust: !this.isPlayingOffline,
        });
      });
  }

  public pause(): void {
    this.lastPausedAt = Date.now();
    this.clearAsyncTimers();
    if (this.usingYouTube) {
      youtubePlayer.pause();
      this.isPlaying = false;
      this.isLoading = false;
      this.pendingCloudPosition = this.currentTime;
      this.updateMediaSession();
      this.persist();
      this.emit();
      return;
    }
    if (this.usingWebAudioOffline) {
      if (this.isPlaying && this.audioCtx && this.activeOfflineBuffer) {
        this.offlinePauseOffset = Math.max(
          0,
          Math.min(
            this.activeOfflineBuffer.duration,
            this.audioCtx.currentTime - this.offlineStartCtxTime
          )
        );
        this.currentTime = this.offlinePauseOffset;
      }
      this.stopOfflineBufferSource(false);
      this.pendingCloudPosition = this.currentTime;
      this.isPlaying = false;
      this.isLoading = false;
      this.updateMediaSession();
      this.persist();
      this.emit();
      return;
    }
    const el = this.getActiveHtmlAudio();
    if (el) {
      el.pause();
    }
  }

  public stop(): void {
    this.playGeneration += 1;
    this.clearAsyncTimers();
    if (this.usingYouTube) {
      this.usingYouTube = false;
      youtubePlayer.stop();
    }
    this.stopOfflineBufferSource(true);
    this.pauseAllHtmlAudio(true);
    if (this.audio) {
      this.audio.currentTime = 0;
    }
    if (this.offlineFallbackAudio) {
      this.offlineFallbackAudio.currentTime = 0;
    }
    this.usingOfflineFallbackEl = false;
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
    if (delta > 0) {
      this.manualQueueCount = Math.max(0, this.manualQueueCount - delta);
    }
    if (nextIdx >= this.queue.length) {
      if (autoFromEnd && this.repeat === 'off' && this.consecutiveErrors === 0) {
        this.isPlaying = false;
        this.currentTime = 0;
        this.offlinePauseOffset = 0;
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
      this.manualQueueCount = 0;
    } else if (nextIdx < 0) {
      nextIdx = this.queue.length - 1;
      this.manualQueueCount = 0;
    }

    this.currentIndex = nextIdx;
    this.queueRevision += 1;
    const track = this.findTrackById(this.queue[nextIdx]);
    if (track) {
      this.playTrack(track, {
        keepQueue: true,
        queueIndex: nextIdx,
        isAutoAdvance: options?.isAutoAdvance,
      });
    }
  }

  public next(): void {
    this.consecutiveErrors = 0;
    this.advance(1, false);
  }

  public previous(): void {
    if (this.currentTime > 3) {
      this.seek(0);
      return;
    }
    this.consecutiveErrors = 0;
    this.advance(-1, false);
  }

  public seek(seconds: number): void {
    if (!Number.isFinite(seconds)) return;
    const maxDur = this.duration > 0 ? this.duration : 0;
    const clamped = Math.max(0, maxDur > 0 ? Math.min(maxDur, seconds) : seconds);
    if (this.usingYouTube) {
      this.currentTime = clamped;
      youtubePlayer.seekTo(clamped);
      this.emit();
      return;
    }
    if (this.usingWebAudioOffline && this.activeOfflineBuffer) {
      this.offlinePauseOffset = clamped;
      this.currentTime = clamped;
      if (this.isPlaying) {
        this.startOfflineBufferPlayback(this.activeOfflineBuffer, clamped, this.playGeneration);
      } else {
        this.emit();
      }
      return;
    }
    const el = this.getActiveHtmlAudio();
    if (!el) return;
    el.currentTime = clamped;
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

  public setBookPlaying(playing: boolean): void {
    const next = Boolean(playing);
    if (this.isBookPlaying === next) return;
    this.isBookPlaying = next;
    this.syncActiveOutputVolumes(true);
    this.emit();
  }

  public setVolume(vol: number): void {
    const next = Math.max(0, Math.min(1, Number.isFinite(vol) ? vol : 0));
    this.volume = next;
    this.persist();
    this.resumeAudioContext(
      this.isPlaying || this.isLoading || this.previewPlaying || this.previewLoading || Boolean(this.audioCtx)
    );
    if (this.audio && !this.mediaElementRouted && this.audioCtx) {
      this.ensureMediaElementRouted(this.audio);
    }
    if (this.previewAudio && !this.previewMediaElementRouted && this.audioCtx) {
      this.ensurePreviewMediaElementRouted(this.previewAudio);
    }
    this.syncActiveOutputVolumes(false);
    this.emit();
  }
}

export const musicEngine = new MusicPlayerEngine();
