import { useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  Check,
  Download,
  HardDrive,
  Headphones,
  Heart,
  Layers,
  Loader2,
  Music,
  Pause,
  Play,
  Plus,
  Repeat,
  Repeat1,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  WifiOff,
} from 'lucide-react';
import {
  MUSIC_CATALOG,
  MUSIC_GENRES,
  type MusicGenre,
  type MusicTrack,
} from '../data/musicCatalog';
import {
  musicEngine,
  type MusicFilter,
  type MusicPlayerState,
} from '../services/musicEngine';
import { formatBytes } from '../services/musicOfflineStore';
import { MusicPreviewPage } from './MusicPreviewPage';

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

interface MusicLibrarySectionProps {
  id?: string;
}

export function MusicLibrarySection({ id }: MusicLibrarySectionProps) {
  const [state, setState] = useState<MusicPlayerState>(() => musicEngine.getState());
  const [query, setQuery] = useState('');
  const [showPreviewPage, setShowPreviewPage] = useState(false);
  const [previewInitialTrack, setPreviewInitialTrack] = useState<MusicTrack | null>(null);

  useEffect(() => {
    return musicEngine.subscribe(setState);
  }, []);

  useEffect(() => {
    const handleOpenFull = () => {
      setShowPreviewPage(false);
      setPreviewInitialTrack(null);
    };
    window.addEventListener('folio:open-full-music-library', handleOpenFull);
    return () => window.removeEventListener('folio:open-full-music-library', handleOpenFull);
  }, []);

  const favoriteIdSet = useMemo(
    () => new Set(state.favoriteIds),
    [state.favoriteIds]
  );

  const savedGenreSet = useMemo(
    () => new Set<MusicGenre>(state.savedGenres),
    [state.savedGenres]
  );

  const downloadedIdSet = useMemo(
    () => new Set(state.downloadedIds),
    [state.downloadedIds]
  );

  const allMusicGenres = useMemo<MusicGenre[]>(
    () => MUSIC_GENRES.filter((g): g is MusicGenre => g !== 'All'),
    []
  );

  const categories = useMemo<MusicFilter[]>(
    () => ['All', 'Offline', 'Favorites', 'Saved Genres', ...allMusicGenres],
    [allMusicGenres]
  );

  const visibleTracks = useMemo(() => {
    const q = query.trim().toLowerCase();
    return MUSIC_CATALOG.filter((track) => {
      if (state.genreFilter === 'Offline') {
        if (!downloadedIdSet.has(track.id)) return false;
      } else if (state.genreFilter === 'Favorites') {
        if (!favoriteIdSet.has(track.id)) return false;
      } else if (state.genreFilter === 'Saved Genres') {
        if (!savedGenreSet.has(track.genre)) return false;
      } else if (state.genreFilter !== 'All' && track.genre !== state.genreFilter) {
        return false;
      }
      if (!q) return true;
      return (
        track.title.toLowerCase().includes(q) ||
        track.artist.toLowerCase().includes(q) ||
        track.genre.toLowerCase().includes(q)
      );
    });
  }, [downloadedIdSet, favoriteIdSet, query, savedGenreSet, state.genreFilter]);

  const genreCounts = useMemo(() => {
    const counts: Record<string, number> = {
      All: MUSIC_CATALOG.length,
      Offline: state.downloadedIds.length,
      Favorites: state.favoriteIds.length,
      'Saved Genres': 0,
    };
    for (const track of MUSIC_CATALOG) {
      counts[track.genre] = (counts[track.genre] ?? 0) + 1;
      if (savedGenreSet.has(track.genre)) {
        counts['Saved Genres'] += 1;
      }
    }
    return counts;
  }, [savedGenreSet, state.downloadedIds.length, state.favoriteIds.length]);

  const activeSpecificGenre: MusicGenre | null =
    state.genreFilter !== 'All' &&
    state.genreFilter !== 'Offline' &&
    state.genreFilter !== 'Favorites' &&
    state.genreFilter !== 'Saved Genres'
      ? state.genreFilter
      : null;
  const isActiveGenreSaved = activeSpecificGenre
    ? savedGenreSet.has(activeSpecificGenre)
    : false;

  const canShuffleCurrent =
    state.genreFilter === 'Offline'
      ? downloadedIdSet.size > 0
      : state.genreFilter === 'Favorites'
      ? favoriteIdSet.size > 0
      : state.genreFilter === 'Saved Genres'
      ? savedGenreSet.size > 0
      : true;
  const isCurrentFavorite = state.currentTrack
    ? favoriteIdSet.has(state.currentTrack.id)
    : false;

  const progressPct =
    state.duration > 0
      ? Math.min(100, Math.max(0, (state.currentTime / state.duration) * 100))
      : 0;

  const openPreviewFor = (track: MusicTrack | null) => {
    setPreviewInitialTrack(track);
    setShowPreviewPage(true);
    if (id && typeof document !== 'undefined') {
      document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  if (showPreviewPage) {
    return (
      <section
        id={id}
        tabIndex={-1}
        aria-label="Song previews and offline downloads"
        className="folio-card scroll-mt-4 rounded-2xl bg-[#fcfbf8] p-5 sm:p-7 dark:bg-[#1c201d] space-y-6 focus:outline-none"
      >
        <MusicPreviewPage
          initialTrack={previewInitialTrack}
          onBack={() => {
            setPreviewInitialTrack(null);
            setShowPreviewPage(false);
          }}
          onPlayFullOffline={() => {
            setPreviewInitialTrack(null);
            setShowPreviewPage(false);
          }}
        />
      </section>
    );
  }

  return (
    <section
      id={id}
      tabIndex={-1}
      aria-label="Music library player"
      className="folio-card scroll-mt-4 rounded-2xl bg-[#fcfbf8] p-5 sm:p-7 dark:bg-[#1c201d] space-y-6 focus:outline-none"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3.5 border-b border-[#cfc9bb] pb-4 dark:border-[#2c322e]">
        <div className="flex items-center gap-3.5 min-w-0">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#b8b1a3] bg-[#f1ede4] text-[#1a3b2b] dark:border-[#353c37] dark:bg-[#232925] dark:text-[#b8cfc0]">
            <Music className="h-6 w-6" strokeWidth={2.35} />
          </span>
          <div className="min-w-0">
            <h2 className="font-display text-xl sm:text-2xl font-semibold text-[#121614] dark:text-[#eae7e0]">
              Music Library &amp; Mix Player
            </h2>
            <p className="text-sm font-medium text-[#49524b] dark:text-[#9ca59e]">
              {MUSIC_CATALOG.length} free songs across {MUSIC_GENRES.length - 1} genres · plays independently outside the tab
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => openPreviewFor(state.currentTrack)}
            className="folio-btn inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[#c4bdb0] bg-[#f4f0e7] px-4 py-2 text-xs sm:text-sm font-semibold text-[#1a3b2b] hover:bg-[#e5eee8] dark:border-[#353c37] dark:bg-[#151a17] dark:text-[#b8cfc0] dark:hover:bg-[#222824] cursor-pointer whitespace-nowrap transition-colors tabular-nums"
          >
            <Headphones className="h-[18px] w-[18px]" strokeWidth={2.35} />
            Preview &amp; Offline
            {state.downloadedIds.length > 0 ? ` (${state.downloadedIds.length})` : ''}
          </button>

          {activeSpecificGenre && (
            <button
              type="button"
              onClick={() => musicEngine.toggleSavedGenre(activeSpecificGenre)}
              aria-pressed={isActiveGenreSaved}
              className={`folio-btn inline-flex min-h-[42px] items-center gap-2 rounded-xl border px-4 py-2 text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                isActiveGenreSaved
                  ? 'border-[#1a3b2b] bg-[#dce8df] text-[#163626] dark:border-[#b8cfc0] dark:bg-[#223429] dark:text-[#b8cfc0]'
                  : 'border-[#c4bdb0] bg-[#f4f0e7] text-[#353d37] hover:bg-[#e9e3d6] dark:border-[#353c37] dark:bg-[#151a17] dark:text-[#b2b9b3] dark:hover:bg-[#222824]'
              }`}
            >
              {isActiveGenreSaved ? (
                <Check className="h-[18px] w-[18px]" strokeWidth={2.5} />
              ) : (
                <Plus className="h-[18px] w-[18px]" strokeWidth={2.5} />
              )}
              {isActiveGenreSaved ? 'Saved in Genres' : 'Add Full Genre'}
            </button>
          )}

          <button
            type="button"
            disabled={!canShuffleCurrent}
            onClick={() => musicEngine.playShuffleMix(state.genreFilter)}
            className="folio-btn inline-flex min-h-[42px] items-center gap-2 rounded-xl border-transparent bg-[#1a3b2b] px-4 py-2 text-xs sm:text-sm font-semibold text-[#fcfbf8] hover:bg-[#122a1e] disabled:opacity-45 disabled:cursor-not-allowed dark:border-transparent dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer whitespace-nowrap"
          >
            <Shuffle className="h-[18px] w-[18px]" strokeWidth={2.4} />
            Shuffle {state.genreFilter === 'All' ? 'All Mix' : state.genreFilter}
          </button>
        </div>
      </div>

      {/* Now Playing Transport Bar */}
      <div className="rounded-xl border border-[#cfc9bb] bg-[#f4f0e7] p-4 sm:p-6 dark:border-[#2c322e] dark:bg-[#151a17] space-y-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1">
            <p className="text-xs sm:text-sm font-semibold text-[#5d2833] dark:text-[#d4aeb4]">
              {state.currentTrack
                ? `${state.currentTrack.genre}${
                    state.shuffle
                      ? ` · Mixed ${state.queuePosition}/${state.queueLength}`
                      : state.queueLength > 0
                      ? ` · ${state.queuePosition}/${state.queueLength}`
                      : ''
                  }${state.isPlayingOffline ? ' · Offline (0 data)' : ''}`
                : state.offlineOnly
                ? 'Offline Only mode · 0 mobile data'
                : 'Ready to play'}
            </p>
            <h3 className="mt-0.5 font-display text-xl sm:text-2xl font-semibold text-[#121614] dark:text-[#f2efe9] truncate">
              {state.currentTrack ? state.currentTrack.title : 'Pick a song or tap Shuffle Mix'}
            </h3>
            <p className="text-sm font-medium text-[#49524b] dark:text-[#a4aba5] truncate">
              {state.currentTrack
                ? state.currentTrack.artist
                : 'Auto-advances cleanly to the next track even when you leave this tab.'}
            </p>
          </div>

          {/* Transport Buttons */}
          <div className="flex items-center justify-start sm:justify-end gap-2 shrink-0">
            {state.currentTrack && (
              <button
                type="button"
                onClick={() => musicEngine.toggleFavorite(state.currentTrack!.id)}
                aria-label={
                  isCurrentFavorite
                    ? `Remove ${state.currentTrack.title} from favorites`
                    : `Add ${state.currentTrack.title} to favorites`
                }
                aria-pressed={isCurrentFavorite}
                title={isCurrentFavorite ? 'Remove from favorites' : 'Save to favorites'}
                className={`flex h-11 w-11 items-center justify-center rounded-xl border cursor-pointer transition-colors ${
                  isCurrentFavorite
                    ? 'border-[#b98d96] bg-[#f5e9ec] text-[#6d2c3a] dark:border-[#6a414a] dark:bg-[#332025] dark:text-[#e2b4bd]'
                    : 'border-[#c4bdb0] bg-[#fcfbf8] text-[#49524b] hover:text-[#6d2c3a] dark:border-[#353c37] dark:bg-[#1e2420] dark:text-[#a4aba5] dark:hover:text-[#e2b4bd]'
                }`}
              >
                <Heart
                  className={`h-5 w-5 ${isCurrentFavorite ? 'fill-current' : ''}`}
                  strokeWidth={2.35}
                />
              </button>
            )}
            <button
              type="button"
              onClick={() => musicEngine.toggleShuffle()}
              aria-label={state.shuffle ? 'Turn shuffle off' : 'Turn shuffle on'}
              aria-pressed={state.shuffle}
              title="Shuffle mix"
              className={`flex h-11 w-11 items-center justify-center rounded-xl border cursor-pointer transition-colors ${
                state.shuffle
                  ? 'border-[#1a3b2b] bg-[#dce8df] text-[#163626] dark:border-[#b8cfc0] dark:bg-[#223429] dark:text-[#b8cfc0]'
                  : 'border-[#c4bdb0] bg-[#fcfbf8] text-[#49524b] hover:text-[#121614] dark:border-[#353c37] dark:bg-[#1e2420] dark:text-[#a4aba5]'
              }`}
            >
              <Shuffle className="h-5 w-5" strokeWidth={2.35} />
            </button>

            <button
              type="button"
              onClick={() => musicEngine.previous()}
              aria-label="Previous song"
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#c4bdb0] bg-[#fcfbf8] text-[#121614] hover:bg-[#ebe6db] dark:border-[#353c37] dark:bg-[#1e2420] dark:text-[#eae7e0] dark:hover:bg-[#28302b] cursor-pointer"
            >
              <SkipBack className="h-5 w-5" strokeWidth={2.35} />
            </button>

            <button
              type="button"
              onClick={() => musicEngine.togglePlayPause()}
              aria-label={state.isPlaying ? 'Pause music' : 'Play music'}
              className="flex h-[52px] w-[52px] items-center justify-center rounded-full bg-[#1a3b2b] text-[#fcfbf8] hover:bg-[#122a1e] dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer shadow-sm"
            >
              {state.isLoading ? (
                <Loader2 className="h-6 w-6 animate-spin" strokeWidth={2.5} />
              ) : state.isPlaying ? (
                <Pause className="h-6 w-6 fill-current" strokeWidth={2.4} />
              ) : (
                <Play className="h-6 w-6 fill-current translate-x-[1px]" strokeWidth={2.4} />
              )}
            </button>

            <button
              type="button"
              onClick={() => musicEngine.next()}
              aria-label="Next song"
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#c4bdb0] bg-[#fcfbf8] text-[#121614] hover:bg-[#ebe6db] dark:border-[#353c37] dark:bg-[#1e2420] dark:text-[#eae7e0] dark:hover:bg-[#28302b] cursor-pointer"
            >
              <SkipForward className="h-5 w-5" strokeWidth={2.35} />
            </button>

            <button
              type="button"
              onClick={() => musicEngine.cycleRepeat()}
              aria-label={`Repeat mode: ${state.repeat}`}
              title={`Repeat: ${state.repeat === 'all' ? 'All' : state.repeat === 'one' ? 'One' : 'Off'}`}
              className={`flex h-11 w-11 items-center justify-center rounded-xl border cursor-pointer transition-colors ${
                state.repeat !== 'off'
                  ? 'border-[#1a3b2b] bg-[#dce8df] text-[#163626] dark:border-[#b8cfc0] dark:bg-[#223429] dark:text-[#b8cfc0]'
                  : 'border-[#c4bdb0] bg-[#fcfbf8] text-[#49524b] hover:text-[#121614] dark:border-[#353c37] dark:bg-[#1e2420] dark:text-[#a4aba5]'
              }`}
            >
              {state.repeat === 'one' ? (
                <Repeat1 className="h-5 w-5" strokeWidth={2.35} />
              ) : (
                <Repeat className="h-5 w-5" strokeWidth={2.35} />
              )}
            </button>
          </div>
        </div>

        {/* Seek Progress Bar */}
        <div className="space-y-2">
          <div className="relative flex items-center">
            <input
              type="range"
              aria-label="Seek music position"
              min={0}
              max={state.duration > 0 ? state.duration : 100}
              step={0.5}
              value={state.duration > 0 ? Math.min(state.currentTime, state.duration) : 0}
              disabled={!state.currentTrack || state.duration <= 0}
              onChange={(e) => musicEngine.seek(Number(e.target.value))}
              className="h-2 w-full cursor-pointer appearance-none rounded-full bg-[#d6d0c3] accent-[#1a3b2b] disabled:opacity-50 dark:bg-[#2a312c] dark:accent-[#b8cfc0]"
            />
          </div>
          <div className="flex items-center justify-between text-xs sm:text-sm font-medium text-[#5a635c] dark:text-[#98a19a] tabular-nums">
            <span>{formatClock(state.currentTime)}</span>
            <span>
              {state.repeat === 'one'
                ? 'Repeat one'
                : state.repeat === 'all'
                ? 'Auto-next queue'
                : 'Stops after track'}
              {' · '}
              {Math.round(progressPct)}%
            </span>
            <span>{formatClock(state.duration)}</span>
          </div>
        </div>

        {/* Independent Music Volume (0% - 100%) */}
        <div className="flex items-center gap-3 pt-2 border-t border-[#ddd7c9] dark:border-[#262d28]">
          <button
            type="button"
            onClick={() => musicEngine.setVolume(state.volume > 0 ? 0 : 0.35)}
            aria-label={state.volume > 0 ? 'Mute music' : 'Unmute music'}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#c4bdb0] bg-[#fcfbf8] text-[#121614] hover:bg-[#ebe6db] dark:border-[#353c37] dark:bg-[#1e2420] dark:text-[#eae7e0] cursor-pointer"
          >
            {state.volume === 0 ? (
              <VolumeX className="h-5 w-5" strokeWidth={2.35} />
            ) : (
              <Volume2 className="h-5 w-5" strokeWidth={2.35} />
            )}
          </button>
          <span className="text-xs sm:text-sm font-semibold text-[#353d37] dark:text-[#cfd4cf] whitespace-nowrap">
            Music Level
          </span>
          <input
            type="range"
            aria-label="Music volume"
            min={0}
            max={1}
            step={0.01}
            value={state.volume}
            onChange={(e) => musicEngine.setVolume(Number(e.target.value))}
            className="h-2 flex-1 cursor-pointer appearance-none rounded-full bg-[#d6d0c3] accent-[#1a3b2b] dark:bg-[#2a312c] dark:accent-[#b8cfc0]"
          />
          <span className="min-w-[76px] text-right text-xs sm:text-sm font-semibold text-[#353d37] dark:text-[#cfd4cf] tabular-nums whitespace-nowrap">
            {state.volume === 0 ? '0% (Muted)' : `${Math.round(state.volume * 100)}%`}
          </span>
        </div>

        {/* Data Saver / Offline Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-[#ddd7c9] dark:border-[#262d28]">
          <p className="text-xs sm:text-sm font-medium text-[#49524b] dark:text-[#9ca59e] tabular-nums">
            {state.downloadedIds.length > 0
              ? `${state.downloadedIds.length} offline (${formatBytes(state.offlineBytes)}) · plays with zero mobile data`
              : 'Save songs offline or preview ~130 KB clips to save mobile data'}
          </p>
          <button
            type="button"
            onClick={() => musicEngine.setOfflineOnly(!state.offlineOnly)}
            aria-pressed={state.offlineOnly}
            className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors ${
              state.offlineOnly
                ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                : 'border-[#c4bdb0] bg-[#fcfbf8] text-[#353d37] hover:bg-[#e9e3d6] dark:border-[#353c37] dark:bg-[#1e2420] dark:text-[#cfd4cf]'
            }`}
          >
            <WifiOff className="h-3.5 w-3.5" strokeWidth={2.35} />
            {state.offlineOnly ? 'Offline Only: On' : 'Offline Only'}
          </button>
        </div>

        {state.error && (
          <p
            role="alert"
            className="rounded-xl border border-[#d6b3b3] bg-[#f9eded] px-4 py-2.5 text-sm font-medium text-[#7c2828] dark:border-[#5b3434] dark:bg-[#2c1c1c] dark:text-[#efb8b8]"
          >
            {state.error}
          </p>
        )}
      </div>

      {/* Genre Strip & Search */}
      <div className="space-y-3.5">
        <div className="flex items-center gap-2 overflow-x-auto pb-1.5">
          {categories.map((category) => {
            const active = state.genreFilter === category;
            const isFavorites = category === 'Favorites';
            const isSavedGenres = category === 'Saved Genres';
            const isOfflineTab = category === 'Offline';
            return (
              <button
                key={category}
                type="button"
                onClick={() => musicEngine.setGenreFilter(category)}
                className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors tabular-nums ${
                  active
                    ? isFavorites
                      ? 'border-[#6d2c3a] bg-[#6d2c3a] text-[#fcfbf8] dark:border-[#d4aeb4] dark:bg-[#d4aeb4] dark:text-[#231417]'
                      : 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                    : 'border-[#c4bdb0] bg-[#f4f0e7] text-[#353d37] hover:bg-[#e9e3d6] dark:border-[#353c37] dark:bg-[#151a17] dark:text-[#b2b9b3] dark:hover:bg-[#222824]'
                }`}
              >
                {isOfflineTab && (
                  <HardDrive
                    className={`h-4 w-4 shrink-0 ${
                      active
                        ? ''
                        : downloadedIdSet.size > 0
                        ? 'text-[#1a3b2b] dark:text-[#b8cfc0]'
                        : 'text-[#5a635c] dark:text-[#98a19a]'
                    }`}
                    strokeWidth={2.35}
                    aria-hidden="true"
                  />
                )}
                {isFavorites && (
                  <Heart
                    className={`h-4 w-4 shrink-0 ${
                      active || favoriteIdSet.size > 0 ? 'fill-current' : ''
                    } ${active ? '' : 'text-[#6d2c3a] dark:text-[#d4aeb4]'}`}
                    strokeWidth={2.4}
                    aria-hidden="true"
                  />
                )}
                {isSavedGenres && (
                  <Layers
                    className={`h-4 w-4 shrink-0 ${
                      active
                        ? ''
                        : savedGenreSet.size > 0
                        ? 'text-[#1a3b2b] dark:text-[#b8cfc0]'
                        : 'text-[#5a635c] dark:text-[#98a19a]'
                    }`}
                    strokeWidth={2.4}
                    aria-hidden="true"
                  />
                )}
                {category} ({genreCounts[category] ?? 0})
              </button>
            );
          })}
        </div>

        {state.genreFilter === 'Saved Genres' && (
          <div className="rounded-xl border border-[#cfc9bb] bg-[#f4f0e7] p-4 dark:border-[#2c322e] dark:bg-[#151a17] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <Bookmark
                  className="h-5 w-5 shrink-0 text-[#1a3b2b] dark:text-[#b8cfc0]"
                  strokeWidth={2.4}
                  aria-hidden="true"
                />
                <p className="text-sm font-semibold text-[#121614] dark:text-[#eae7e0]">
                  Saved Genres ({state.savedGenres.length}) — tap any genre to add or remove all its songs at once
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {state.savedGenres.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => musicEngine.playSavedGenresMix()}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#1a3b2b] px-3 py-1.5 text-xs sm:text-sm font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer whitespace-nowrap"
                    >
                      <Play className="h-4 w-4 fill-current" />
                      Play All Saved
                    </button>
                    <button
                      type="button"
                      onClick={() => musicEngine.clearSavedGenres()}
                      className="min-h-[38px] rounded-lg border border-[#c4bdb0] bg-[#fcfbf8] px-3 py-1.5 text-xs sm:text-sm font-semibold text-[#49524b] hover:bg-[#e9e3d6] dark:border-[#353c37] dark:bg-[#1e2420] dark:text-[#a4aba5] cursor-pointer whitespace-nowrap"
                    >
                      Clear
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {allMusicGenres.map((genre) => {
                const isAdded = savedGenreSet.has(genre);
                return (
                  <button
                    key={genre}
                    type="button"
                    onClick={() => musicEngine.toggleSavedGenre(genre)}
                    aria-pressed={isAdded}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors tabular-nums ${
                      isAdded
                        ? 'border-[#1a3b2b] bg-[#dce8df] text-[#163626] dark:border-[#b8cfc0] dark:bg-[#223429] dark:text-[#b8cfc0]'
                        : 'border-[#ccc5b7] bg-[#fcfbf8] text-[#49524b] hover:bg-[#ece6d9] dark:border-[#323934] dark:bg-[#1c221e] dark:text-[#a4aba5] dark:hover:bg-[#262d28]'
                    }`}
                  >
                    {isAdded ? (
                      <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={2.5} aria-hidden="true" />
                    ) : (
                      <Plus className="h-3.5 w-3.5 shrink-0" strokeWidth={2.5} aria-hidden="true" />
                    )}
                    {genre} ({genreCounts[genre] ?? 0})
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="relative max-w-md">
          <Search
            className="pointer-events-none absolute top-1/2 left-3.5 h-[18px] w-[18px] -translate-y-1/2 text-[#636c65] dark:text-[#8e9790]"
            strokeWidth={2.4}
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search songs, artists, or genres..."
            aria-label="Search music library"
            className="w-full rounded-xl border border-[#c4bdb0] bg-[#f4f0e7] py-2.5 pr-4 pl-10 text-sm text-[#121614] placeholder:text-[#6e7670] focus:border-[#1a3b2b] focus:outline-none dark:border-[#353c37] dark:bg-[#151a17] dark:text-[#eae7e0] dark:placeholder:text-[#7e8780]"
          />
        </div>
      </div>

      {/* Scrollable Tracklist */}
      <div className="max-h-[340px] overflow-y-auto divide-y divide-[#e4dfd3] rounded-xl border border-[#cfc9bb] bg-[#f8f5ef] dark:divide-[#262c28] dark:border-[#2c322e] dark:bg-[#161b18]">
        {state.genreFilter === 'Offline' && downloadedIdSet.size === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 px-4 py-10 text-center">
            <HardDrive
              className="h-7 w-7 text-[#1a3b2b] dark:text-[#b8cfc0]"
              strokeWidth={2.3}
              aria-hidden="true"
            />
            <div className="space-y-1">
              <p className="text-sm sm:text-base font-semibold text-[#1e2620] dark:text-[#eae7e0]">
                No offline songs downloaded yet
              </p>
              <p className="text-sm font-medium text-[#5a635c] dark:text-[#98a19a]">
                Preview a tiny teaser first, then tap Download on any song for zero-data offline playback.
              </p>
            </div>
            <button
              type="button"
              onClick={() => openPreviewFor(null)}
              className="mt-1 inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#1a3b2b] px-4 py-2 text-sm font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer whitespace-nowrap"
            >
              <Headphones className="h-4 w-4" strokeWidth={2.35} />
              Open Song Previews
            </button>
          </div>
        ) : state.genreFilter === 'Favorites' && favoriteIdSet.size === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 px-4 py-10 text-center">
            <Heart
              className="h-7 w-7 text-[#6d2c3a] dark:text-[#d4aeb4]"
              strokeWidth={2.3}
              aria-hidden="true"
            />
            <div className="space-y-1">
              <p className="text-sm sm:text-base font-semibold text-[#1e2620] dark:text-[#eae7e0]">
                No favorite songs yet
              </p>
              <p className="text-sm font-medium text-[#5a635c] dark:text-[#98a19a]">
                Tap the heart beside any song to save it here.
              </p>
            </div>
            <button
              type="button"
              onClick={() => musicEngine.setGenreFilter('All')}
              className="mt-1 min-h-[40px] rounded-xl border border-[#c4bdb0] bg-[#fcfbf8] px-4 py-2 text-sm font-semibold text-[#1a3b2b] hover:bg-[#ece6d9] dark:border-[#353c37] dark:bg-[#1f2521] dark:text-[#b8cfc0] dark:hover:bg-[#28302b] cursor-pointer whitespace-nowrap"
            >
              Browse all songs
            </button>
          </div>
        ) : state.genreFilter === 'Saved Genres' && savedGenreSet.size === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 px-4 py-10 text-center">
            <Layers
              className="h-7 w-7 text-[#1a3b2b] dark:text-[#b8cfc0]"
              strokeWidth={2.3}
              aria-hidden="true"
            />
            <div className="space-y-1">
              <p className="text-sm sm:text-base font-semibold text-[#1e2620] dark:text-[#eae7e0]">
                No full genres saved yet
              </p>
              <p className="text-sm font-medium text-[#5a635c] dark:text-[#98a19a]">
                Tap any genre button above to add all of its songs here, then play or shuffle your custom mix.
              </p>
            </div>
          </div>
        ) : visibleTracks.length === 0 ? (
          <p className="py-10 text-center text-sm font-medium text-[#5a635c] dark:text-[#98a19a]">
            No songs match your search.
          </p>
        ) : (
          visibleTracks.map((track, idx) => {
            const isCurrent = state.currentTrack?.id === track.id;
            const isThisPlaying = isCurrent && state.isPlaying;
            const isFav = favoriteIdSet.has(track.id);
            const isOffline = downloadedIdSet.has(track.id);
            const dlPct = state.downloadingMap[track.id];
            const isDl = dlPct !== undefined;
            return (
              <div
                key={track.id}
                className={`flex w-full items-center gap-1 pr-2 transition-colors ${
                  isCurrent
                    ? 'bg-[#e6efe9] dark:bg-[#202d25]'
                    : 'hover:bg-[#efebe1] dark:hover:bg-[#1f2521]'
                }`}
              >
                <button
                  type="button"
                  onPointerDown={() => {
                    if (isOffline) musicEngine.warmOfflineTrack(track.id);
                  }}
                  onClick={() => {
                    if (isCurrent) {
                      musicEngine.togglePlayPause();
                    } else {
                      musicEngine.playTrack(track);
                    }
                  }}
                  className="flex min-w-0 flex-1 items-center justify-between gap-3 py-3 pl-4 pr-1 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#ebe6da] text-[#1a3b2b] dark:bg-[#232b26] dark:text-[#b8cfc0] text-xs font-bold tabular-nums">
                      {isCurrent && state.isLoading ? (
                        <Loader2 className="h-[18px] w-[18px] animate-spin" />
                      ) : isThisPlaying ? (
                        <Pause className="h-[18px] w-[18px] fill-current" />
                      ) : isCurrent ? (
                        <Play className="h-[18px] w-[18px] fill-current translate-x-[0.5px]" />
                      ) : (
                        idx + 1
                      )}
                    </span>
                    <div className="min-w-0">
                      <p
                        className={`truncate text-sm sm:text-base ${
                          isCurrent
                            ? 'font-bold text-[#163626] dark:text-[#c7dfd0]'
                            : 'font-semibold text-[#121614] dark:text-[#eae7e0]'
                        }`}
                      >
                        {track.title}
                      </p>
                      <p className="truncate text-xs sm:text-sm font-medium text-[#5a635c] dark:text-[#98a19a] tabular-nums">
                        {track.artist}
                        {isOffline && state.downloadedSizes[track.id]
                          ? ` · Offline (${formatBytes(state.downloadedSizes[track.id])})`
                          : ''}
                      </p>
                    </div>
                  </div>
                  <span className="hidden md:inline shrink-0 text-xs font-semibold text-[#5d2833] dark:text-[#d4aeb4]">
                    {track.genre}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => openPreviewFor(track)}
                  aria-label={`Preview ${track.title}`}
                  title="Preview low-data teaser (~130 KB)"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[#5a635c] hover:bg-[#e5e0d4] hover:text-[#1a3b2b] dark:text-[#8e9790] dark:hover:bg-[#28302b] dark:hover:text-[#b8cfc0] cursor-pointer transition-colors"
                >
                  <Headphones className="h-[18px] w-[18px]" strokeWidth={2.3} />
                </button>
                <button
                  type="button"
                  disabled={isDl}
                  onClick={() => {
                    if (isOffline) {
                      void musicEngine.removeDownload(track.id);
                    } else {
                      void musicEngine.downloadTrack(track);
                    }
                  }}
                  aria-label={
                    isOffline
                      ? `Remove offline download for ${track.title}`
                      : `Download ${track.title} for offline listening`
                  }
                  title={isOffline ? 'Saved offline — click to remove' : 'Download for offline (0 data)'}
                  className={`flex h-10 min-w-[40px] shrink-0 items-center justify-center rounded-xl px-1.5 cursor-pointer transition-colors text-xs font-semibold tabular-nums ${
                    isOffline
                      ? 'text-[#1a3b2b] hover:bg-[#f1e1e1] hover:text-[#6d2828] dark:text-[#b8cfc0] dark:hover:bg-[#332020] dark:hover:text-[#efb8b8]'
                      : 'text-[#5a635c] hover:bg-[#e5eee8] hover:text-[#1a3b2b] dark:text-[#8e9790] dark:hover:bg-[#243129] dark:hover:text-[#b8cfc0]'
                  }`}
                >
                  {isDl ? (
                    <span className="inline-flex items-center gap-1">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      {dlPct >= 0 ? `${dlPct}%` : ''}
                    </span>
                  ) : isOffline ? (
                    <Check className="h-[18px] w-[18px]" strokeWidth={2.5} />
                  ) : (
                    <Download className="h-[18px] w-[18px]" strokeWidth={2.3} />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => musicEngine.toggleFavorite(track.id)}
                  aria-label={
                    isFav
                      ? `Remove ${track.title} from favorites`
                      : `Add ${track.title} to favorites`
                  }
                  aria-pressed={isFav}
                  title={isFav ? 'Remove from favorites' : 'Save to favorites'}
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl cursor-pointer transition-colors ${
                    isFav
                      ? 'text-[#6d2c3a] hover:bg-[#efe0e4] dark:text-[#e2b4bd] dark:hover:bg-[#332025]'
                      : 'text-[#7c837d] hover:bg-[#e5e0d4] hover:text-[#6d2c3a] dark:text-[#7e8780] dark:hover:bg-[#28302b] dark:hover:text-[#e2b4bd]'
                  }`}
                >
                  <Heart
                    className={`h-5 w-5 ${isFav ? 'fill-current' : ''}`}
                    strokeWidth={2.35}
                  />
                </button>
              </div>
            );
          })
        )}
      </div>

      <p className="text-xs leading-relaxed text-[#626b64] dark:text-[#8e9790]">
        Runs independently from Landscape Soundscapes and your audiobook — layer rain or fireplace right over your music. Free &amp; public-domain tracks via Mixkit, Musopen, and Internet Archive.
      </p>
    </section>
  );
}
