import {
  MUSIC_CATALOG,
  type MusicGenre,
  type MusicTrack,
} from '../data/musicCatalog';

export type RepeatMode = 'all' | 'one' | 'off';
export type MusicFilter = 'All' | 'Favorites' | 'Saved Genres' | MusicGenre;

export interface MusicPlayerState {
  currentTrack: MusicTrack | null;
  genreFilter: MusicFilter;
  favoriteIds: string[];
  savedGenres: MusicGenre[];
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
  private listeners = new Set<MusicListener>();
  private genreFilter: MusicFilter = 'All';
  private favoriteIds = new Set<string>();
  private savedGenres = new Set<MusicGenre>();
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
        validGenres.has(saved.genreFilter as MusicGenre);
      if (valid) this.genreFilter = saved.genreFilter;
    }
    this.rebuildQueue(undefined, false);
  }

  private persist(): void {
    saveMusicPrefs({
      volume: this.volume,
      shuffle: this.shuffle,
      repeat: this.repeat,
      genreFilter: this.genreFilter,
      favoriteIds: Array.from(this.favoriteIds),
      savedGenres: Array.from(this.savedGenres),
    });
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
      el.volume = this.isVolumeLocked() ? 1 : perceptualVolume(clamped);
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
    if (this.prefetchTimer !== null) {
      window.clearTimeout(this.prefetchTimer);
    }
    const nextIdx = (this.currentIndex + 1) % this.queue.length;
    const nextId = this.queue[nextIdx];
    if (!nextId || nextId === this.currentTrack?.id) return;

    const gainStep = this.isVolumeLocked() ? quantizeGainStep(this.volume) || 100 : 100;
    const gainQuery = gainStep > 0 && gainStep < 100 ? `?gain=${gainStep}` : '';
    const gen = this.playGeneration;

    this.prefetchTimer = window.setTimeout(() => {
      this.prefetchTimer = null;
      if (this.playGeneration !== gen || !this.isPlaying) return;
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
    el.preload = 'auto';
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
    return {
      currentTrack: this.currentTrack,
      genreFilter: this.genreFilter,
      favoriteIds: Array.from(this.favoriteIds),
      savedGenres: Array.from(this.savedGenres),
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

    this.clearAsyncTimers();
    this.playGeneration += 1;
    const gen = this.playGeneration;

    if (!options?.isInternalRetry) {
      this.retriedDirectForGen = Boolean(options?.forceDirectStream);
      this.retriedTransientForGen = false;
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
          : track.genre === this.genreFilter);
      if (!inCurrentGenre) {
        this.genreFilter = track.genre;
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
    this.isLoading = true;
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
    if (el) {
      this.applyElementVolume(el, next);
      if (this.currentTrack && next > 0 && this.isVolumeLocked()) {
        const nextStep = quantizeGainStep(next);
        if (nextStep !== this.activeGainStep && nextStep > 0) {
          if (this.gainReloadTimer !== null) {
            window.clearTimeout(this.gainReloadTimer);
          }
          const trackSnapshot = this.currentTrack;
          this.gainReloadTimer = window.setTimeout(() => {
            this.gainReloadTimer = null;
            if (!this.currentTrack || this.currentTrack.id !== trackSnapshot.id || this.volume <= 0 || !this.audio) {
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
