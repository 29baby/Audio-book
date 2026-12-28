import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Download,
  Headphones,
  Heart,
  Loader2,
  Music,
  Pause,
  Play,
  Plus,
  Repeat,
  Repeat1,
  Search,
  Share,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  WifiOff,
  X,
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
import {
  formatBytes,
  shareOfflineTrackToFiles,
} from '../services/musicOfflineStore';
import {
  ensureTrackCover,
  getCachedTrackCoverUrl,
  subscribeTrackCovers,
} from '../services/musicCoverStore';
import { MusicPreviewPage } from './MusicPreviewPage';
import { SongCoverThumb } from './SongCoverThumb';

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
  const [sharingTrackId, setSharingTrackId] = useState<string | null>(null);
  const [failedDeckCoverUrl, setFailedDeckCoverUrl] = useState<string | null>(null);

  const handleShareOfflineTrack = async (track: MusicTrack) => {
    if (sharingTrackId) return;
    setSharingTrackId(track.id);
    try {
      await shareOfflineTrackToFiles(track);
    } finally {
      setSharingTrackId(null);
    }
  };

  useEffect(() => {
    return musicEngine.subscribe(setState);
  }, []);

  const [coverVersion, setCoverVersion] = useState(0);

  useEffect(() => {
    return subscribeTrackCovers(() => setCoverVersion((v) => v + 1));
  }, []);

  const activePreviewTrack =
    state.previewTrack &&
    (state.previewPlaying ||
      state.previewLoading ||
      state.previewCurrentTime > 0 ||
      Boolean(state.previewError))
      ? state.previewTrack
      : null;
  const isDeckPreview = Boolean(activePreviewTrack);
  const deckDisplayTrack = activePreviewTrack ?? state.currentTrack;
  const deckIsPlaying = isDeckPreview ? state.previewPlaying : state.isPlaying;
  const deckIsLoading = isDeckPreview ? state.previewLoading : state.isLoading;
  const deckDuration = isDeckPreview
    ? state.previewDuration > 0
      ? state.previewDuration
      : 22
    : state.duration;
  const deckCurrentTime = isDeckPreview ? state.previewCurrentTime : state.currentTime;

  const activeDeckTrack = activePreviewTrack ?? state.currentTrack;
  const activeDeckTrackId = activeDeckTrack?.id ?? null;

  useEffect(() => {
    if (!activeDeckTrackId) return;
    void ensureTrackCover(activeDeckTrackId);
  }, [activeDeckTrackId]);

  const activeDeckCoverUrl = useMemo(() => {
    void coverVersion;
    if (!activeDeckTrackId) return null;
    const cached = getCachedTrackCoverUrl(activeDeckTrackId);
    if (cached && cached !== failedDeckCoverUrl) return cached;
    const direct = activeDeckTrack?.artworkUrl;
    if (direct && direct !== failedDeckCoverUrl) return direct;
    return null;
  }, [activeDeckTrack?.artworkUrl, activeDeckTrackId, coverVersion, failedDeckCoverUrl]);

  const isYouTubeLetterboxedArt =
    Boolean(activeDeckCoverUrl) &&
    activeDeckCoverUrl!.includes('img.youtube.com/') &&
    activeDeckCoverUrl!.includes('hqdefault.jpg');

  useEffect(() => {
    const handleOpenFull = () => {
      setShowPreviewPage(false);
      setPreviewInitialTrack(null);
    };
    window.addEventListener('folio:open-full-music-library', handleOpenFull);
    return () => window.removeEventListener('folio:open-full-music-library', handleOpenFull);
  }, []);

  const favoriteIdSet = useMemo(() => new Set(state.favoriteIds), [state.favoriteIds]);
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
  const trackById = useMemo(
    () => new Map(MUSIC_CATALOG.map((t) => [t.id, t])),
    []
  );

  const visibleTracks = useMemo(() => {
    const q = query.trim().toLowerCase();
    let base: MusicTrack[];
    if (state.genreFilter === 'Offline') {
      base = state.downloadedIds
        .map((trackId) => trackById.get(trackId))
        .filter((t): t is MusicTrack => Boolean(t));
    } else if (state.genreFilter === 'Favorites') {
      base = state.favoriteIds
        .map((trackId) => trackById.get(trackId))
        .filter((t): t is MusicTrack => Boolean(t));
    } else if (state.genreFilter === 'Saved Genres') {
      base = MUSIC_CATALOG.filter((track) => savedGenreSet.has(track.genre));
    } else if (state.genreFilter !== 'All') {
      base = MUSIC_CATALOG.filter((track) => track.genre === state.genreFilter);
    } else {
      base = MUSIC_CATALOG;
    }

    if (!q) return base;
    return base.filter(
      (track) =>
        track.title.toLowerCase().includes(q) ||
        track.artist.toLowerCase().includes(q) ||
        track.genre.toLowerCase().includes(q)
    );
  }, [query, savedGenreSet, state.downloadedIds, state.favoriteIds, state.genreFilter, trackById]);

  const savedGenresTrackCount = useMemo(() => {
    let count = 0;
    for (const track of MUSIC_CATALOG) {
      if (savedGenreSet.has(track.genre)) count += 1;
    }
    return count;
  }, [savedGenreSet]);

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

  const isCurrentFavorite = deckDisplayTrack
    ? favoriteIdSet.has(deckDisplayTrack.id)
    : false;
  const isCurrentOffline = deckDisplayTrack
    ? downloadedIdSet.has(deckDisplayTrack.id)
    : false;
  const currentDlPct = deckDisplayTrack
    ? state.downloadingMap[deckDisplayTrack.id]
    : undefined;
  const isCurrentDownloading = currentDlPct !== undefined;

  const progressPct =
    deckDuration > 0
      ? Math.min(100, Math.max(0, (deckCurrentTime / deckDuration) * 100))
      : 0;
  const volumePct = Math.round(state.volume * 100);

  const pickPreviewCandidate = (pool: MusicTrack[]): MusicTrack | null => {
    if (pool.length === 0) return null;
    if (pool.length === 1) return pool[0];
    const withoutCurrent = pool.filter((t) => t.id !== state.previewTrack?.id);
    const choices = withoutCurrent.length > 0 ? withoutCurrent : pool;
    return choices[Math.floor(Math.random() * choices.length)] ?? choices[0];
  };

  const handleTogglePreviewPool = (pool: MusicTrack[], isPoolPreviewActive: boolean) => {
    if (isPoolPreviewActive) {
      musicEngine.pausePreview();
      return;
    }
    const candidate = pickPreviewCandidate(pool);
    if (candidate) {
      void musicEngine.startPreview(candidate);
    }
  };

  const savedGenresPool = useMemo(
    () => MUSIC_CATALOG.filter((track) => savedGenreSet.has(track.genre)),
    [savedGenreSet]
  );

  const isVisiblePoolPreviewActive = Boolean(
    state.previewTrack &&
      (state.previewPlaying || state.previewLoading) &&
      visibleTracks.some((t) => t.id === state.previewTrack?.id)
  );
  const isMixPreviewActive = Boolean(
    state.previewTrack &&
      (state.previewPlaying || state.previewLoading) &&
      savedGenreSet.has(state.previewTrack.genre)
  );

  const primaryTabs: Array<{ key: MusicFilter; label: string; count?: number }> = [
    { key: 'All', label: 'All', count: MUSIC_CATALOG.length },
    { key: 'Favorites', label: 'Favorites', count: state.favoriteIds.length },
    { key: 'Offline', label: 'Offline', count: state.downloadedIds.length },
    { key: 'Saved Genres', label: 'Saved', count: savedGenresTrackCount },
  ];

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
      aria-label="Music player"
      className="folio-card scroll-mt-4 overflow-hidden rounded-2xl bg-[#fcfbf8] dark:bg-[#1c201d] focus:outline-none"
    >
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(330px,410px)_1fr]">
        {/* ================================================================
            LEFT: FULL-BLEED NOW PLAYING ARTWORK DECK (edge-to-edge under volume)
           ================================================================ */}
        <div className="relative isolate flex min-h-[500px] sm:min-h-[550px] lg:min-h-[590px] flex-col justify-between overflow-hidden bg-[#101412] text-white border-b border-[#dfd9cc] lg:border-b-0 lg:border-r dark:border-[#2a312c]">
          {/* Base full-bleed cover layer spanning top edge down past the volume bar */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 overflow-hidden"
            style={{
              background:
                'radial-gradient(circle at 50% 34%, #24342b 0%, #141c17 55%, #0b0e0c 100%)',
            }}
          >
            {!activeDeckCoverUrl && (
              <div className="absolute inset-x-0 top-[22%] flex items-center justify-center text-white/16">
                <Music className="h-20 w-20" strokeWidth={1.35} />
              </div>
            )}

            {activeDeckCoverUrl && (
              <img
                key={activeDeckCoverUrl}
                src={activeDeckCoverUrl}
                alt=""
                draggable={false}
                referrerPolicy="no-referrer"
                onError={() => setFailedDeckCoverUrl(activeDeckCoverUrl)}
                className={`absolute inset-0 h-full w-full object-cover object-center transition-transform duration-700 ease-out motion-reduce:transition-none ${
                  isYouTubeLetterboxedArt
                    ? deckIsPlaying
                      ? 'scale-[1.39]'
                      : 'scale-[1.35]'
                    : deckIsPlaying
                    ? 'scale-[1.03]'
                    : 'scale-100'
                }`}
              />
            )}

            {/* Atmospheric blurred continuation beneath controls & volume */}
            {activeDeckCoverUrl && (
              <img
                key={`blur-${activeDeckCoverUrl}`}
                src={activeDeckCoverUrl}
                alt=""
                draggable={false}
                referrerPolicy="no-referrer"
                className="absolute inset-0 h-full w-full object-cover object-center blur-2xl scale-[1.2] saturate-[1.25] opacity-90"
                style={{
                  WebkitMaskImage:
                    'linear-gradient(to bottom, transparent 24%, rgba(0,0,0,0.6) 48%, rgba(0,0,0,0.95) 72%, black 100%)',
                  maskImage:
                    'linear-gradient(to bottom, transparent 24%, rgba(0,0,0,0.6) 48%, rgba(0,0,0,0.95) 72%, black 100%)',
                }}
              />
            )}

            {/* Measured editorial contrast scrim guaranteeing >7:1 legibility */}
            <div
              className="absolute inset-0"
              style={{
                background:
                  'linear-gradient(180deg, rgba(8,10,9,0.52) 0%, rgba(8,10,9,0.14) 16%, rgba(8,10,9,0) 28%, rgba(8,10,9,0) 40%, rgba(8,10,9,0.48) 54%, rgba(8,10,9,0.82) 70%, rgba(7,9,8,0.91) 86%, rgba(6,8,7,0.95) 100%)',
              }}
            />
            <div className="absolute inset-0 ring-1 ring-inset ring-white/10" />
          </div>

          {/* Top status bar */}
          <div className="relative z-10 flex items-center justify-between gap-2 px-5 pt-5 pb-2 text-xs font-medium text-white/90 drop-shadow-[0_1px_4px_rgba(0,0,0,0.55)] sm:px-7 sm:pt-6">
            <span>
              {isDeckPreview
                ? state.previewLoading
                  ? 'Loading preview'
                  : state.previewPlaying
                  ? 'Preview · 22s clip'
                  : 'Preview paused'
                : state.isPlaying
                ? 'Now Playing'
                : state.currentTrack
                ? 'Paused'
                : 'Music Player'}
            </span>
            {isDeckPreview && activePreviewTrack ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => musicEngine.playTrack(activePreviewTrack)}
                  className="text-xs font-semibold text-white hover:underline cursor-pointer"
                >
                  Play full
                </button>
                <button
                  type="button"
                  onClick={() => musicEngine.stopPreview(true)}
                  aria-label="Close preview"
                  title="Close preview"
                  className="flex h-7 w-7 items-center justify-center rounded-full bg-black/35 text-white/90 backdrop-blur-sm hover:bg-black/55 hover:text-white cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={2.2} />
                </button>
              </div>
            ) : (
              state.currentTrack && (
                <span className="tabular-nums text-white/85">
                  {state.isPlayingOffline
                    ? 'Offline'
                    : state.queueLength > 0
                    ? `${state.queuePosition} / ${state.queueLength}`
                    : ''}
                </span>
              )
            )}
          </div>

          {/* Unobstructed upper artwork tap stage */}
          <button
            type="button"
            onClick={() =>
              isDeckPreview && activePreviewTrack
                ? void musicEngine.togglePreview(activePreviewTrack)
                : musicEngine.togglePlayPause()
            }
            aria-label={
              deckDisplayTrack
                ? `${deckIsPlaying ? 'Pause' : 'Play'} ${deckDisplayTrack.title}`
                : deckIsPlaying
                ? 'Pause music'
                : 'Play music'
            }
            className="group/stage relative z-10 flex w-full flex-1 min-h-[210px] sm:min-h-[245px] items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/60"
          >
            <span className="flex h-14 w-14 items-center justify-center rounded-full bg-black/40 text-white opacity-0 backdrop-blur-md ring-1 ring-white/25 transition-all duration-200 group-hover/stage:opacity-100 group-focus-visible/stage:opacity-100 group-active/stage:scale-95">
              {deckIsLoading ? (
                <Loader2 className="h-6 w-6 animate-spin" strokeWidth={2.4} />
              ) : deckIsPlaying ? (
                <Pause className="h-6 w-6 fill-current" />
              ) : (
                <Play className="h-6 w-6 fill-current translate-x-[1px]" />
              )}
            </span>
          </button>

          {/* Bottom controls docked seamlessly over the glowing cover continuation */}
          <div className="relative z-10 space-y-5 px-5 pt-4 pb-6 sm:px-7 sm:pb-7">
            <div className="space-y-1 text-left">
              <h2 className="font-display text-2xl sm:text-[26px] font-semibold leading-tight text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.45)] text-balance">
                {deckDisplayTrack ? deckDisplayTrack.title : 'Choose a song'}
              </h2>
              <p className="truncate text-sm text-white/80">
                {deckDisplayTrack
                  ? `${deckDisplayTrack.artist} · ${deckDisplayTrack.genre}`
                  : `${MUSIC_CATALOG.length} songs across ${MUSIC_GENRES.length - 1} genres`}
              </p>
            </div>

            {/* Crisp translucent seek bar */}
            <div className="space-y-1.5">
              <div className="group/seek relative flex h-5 items-center">
                <div className="h-[3.5px] w-full overflow-hidden rounded-full bg-white/25">
                  <div
                    className="h-full rounded-full bg-white"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_1px_6px_rgba(0,0,0,0.5)] opacity-85 transition-transform group-hover/seek:scale-125 group-hover/seek:opacity-100"
                  style={{ left: `${progressPct}%` }}
                />
                <input
                  type="range"
                  aria-label={isDeckPreview ? 'Seek song preview' : 'Seek music position'}
                  min={0}
                  max={deckDuration > 0 ? deckDuration : 100}
                  step={0.25}
                  value={deckDuration > 0 ? Math.min(deckCurrentTime, deckDuration) : 0}
                  disabled={!deckDisplayTrack || deckDuration <= 0}
                  onChange={(e) => {
                    const sec = Number(e.target.value);
                    if (isDeckPreview) musicEngine.seekPreview(sec);
                    else musicEngine.seek(sec);
                  }}
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-default"
                />
              </div>
              <div className="flex items-center justify-between text-xs text-white/75 tabular-nums">
                <span>{formatClock(deckCurrentTime)}</span>
                <span>{formatClock(deckDuration)}</span>
              </div>
            </div>

            {/* Calm high-contrast transport controls */}
            <div className="flex items-center justify-between gap-2 sm:justify-center sm:gap-4">
              <button
                type="button"
                onClick={() => musicEngine.toggleShuffle()}
                aria-label={state.shuffle ? 'Turn shuffle off' : 'Turn shuffle on'}
                aria-pressed={state.shuffle}
                className={`flex h-10 w-10 items-center justify-center rounded-full cursor-pointer transition-colors ${
                  state.shuffle
                    ? 'bg-white/22 text-white backdrop-blur-sm'
                    : 'text-white/70 hover:bg-white/12 hover:text-white'
                }`}
              >
                <Shuffle className="h-[18px] w-[18px]" strokeWidth={2.1} />
              </button>

              <button
                type="button"
                onClick={() => musicEngine.previous()}
                aria-label="Previous song"
                className="flex h-11 w-11 items-center justify-center rounded-full text-white/90 hover:bg-white/14 hover:text-white cursor-pointer transition-colors"
              >
                <SkipBack className="h-5 w-5" strokeWidth={2.2} />
              </button>

              <button
                type="button"
                onClick={() =>
                  isDeckPreview && activePreviewTrack
                    ? void musicEngine.togglePreview(activePreviewTrack)
                    : musicEngine.togglePlayPause()
                }
                aria-label={
                  isDeckPreview
                    ? deckIsPlaying
                      ? 'Pause preview'
                      : 'Play preview'
                    : deckIsPlaying
                    ? 'Pause music'
                    : 'Play music'
                }
                className="flex h-14 w-14 items-center justify-center rounded-full bg-white text-[#101412] shadow-[0_10px_28px_rgba(0,0,0,0.42)] hover:bg-[#f4f1ea] cursor-pointer transition-transform active:scale-95"
              >
                {deckIsLoading ? (
                  <Loader2 className="h-6 w-6 animate-spin" strokeWidth={2.4} />
                ) : deckIsPlaying ? (
                  <Pause className="h-6 w-6 fill-current" />
                ) : (
                  <Play className="h-6 w-6 fill-current translate-x-[1px]" />
                )}
              </button>

              <button
                type="button"
                onClick={() => musicEngine.next()}
                aria-label="Next song"
                className="flex h-11 w-11 items-center justify-center rounded-full text-white/90 hover:bg-white/14 hover:text-white cursor-pointer transition-colors"
              >
                <SkipForward className="h-5 w-5" strokeWidth={2.2} />
              </button>

              <button
                type="button"
                onClick={() => musicEngine.cycleRepeat()}
                aria-label={`Repeat mode: ${state.repeat}`}
                className={`flex h-10 w-10 items-center justify-center rounded-full cursor-pointer transition-colors ${
                  state.repeat !== 'off'
                    ? 'bg-white/22 text-white backdrop-blur-sm'
                    : 'text-white/70 hover:bg-white/12 hover:text-white'
                }`}
              >
                {state.repeat === 'one' ? (
                  <Repeat1 className="h-[18px] w-[18px]" strokeWidth={2.1} />
                ) : (
                  <Repeat className="h-[18px] w-[18px]" strokeWidth={2.1} />
                )}
              </button>
            </div>

            {/* Bottom utility row: volume hairline + favorite + download/share */}
            <div className="space-y-2.5 pt-1">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => musicEngine.setVolume(state.volume > 0 ? 0 : 0.35)}
                  aria-label={state.volume > 0 ? 'Mute music' : 'Unmute music'}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white/80 hover:bg-white/12 hover:text-white cursor-pointer transition-colors"
                >
                  {state.volume === 0 ? (
                    <VolumeX className="h-[18px] w-[18px]" strokeWidth={2.1} />
                  ) : (
                    <Volume2 className="h-[18px] w-[18px]" strokeWidth={2.1} />
                  )}
                </button>

                <div className="group/vol relative flex h-5 flex-1 items-center">
                  <div className="h-[3px] w-full overflow-hidden rounded-full bg-white/25">
                    <div
                      className="h-full rounded-full bg-white"
                      style={{ width: `${volumePct}%` }}
                    />
                  </div>
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow opacity-0 transition-opacity group-hover/vol:opacity-100"
                    style={{ left: `${volumePct}%` }}
                  />
                  <input
                    type="range"
                    aria-label="Music volume"
                    min={0}
                    max={1}
                    step={0.01}
                    value={state.volume}
                    onChange={(e) => musicEngine.setVolume(Number(e.target.value))}
                    className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                  />
                </div>

                {deckDisplayTrack && (
                  <div className="flex items-center gap-1 shrink-0">
                    {!deckDisplayTrack.youtubeId && (
                      <>
                        <button
                          type="button"
                          onClick={() => void musicEngine.togglePreview(deckDisplayTrack)}
                          aria-label={
                            isDeckPreview && deckIsPlaying
                              ? `Pause preview for ${deckDisplayTrack.title}`
                              : `Preview ${deckDisplayTrack.title}`
                          }
                          aria-pressed={Boolean(isDeckPreview && deckIsPlaying)}
                          title={isDeckPreview && deckIsPlaying ? 'Pause preview' : 'Preview 22s clip'}
                          className={`flex h-9 w-9 items-center justify-center rounded-full cursor-pointer transition-colors ${
                            isDeckPreview && (deckIsPlaying || deckIsLoading)
                              ? 'bg-white/22 text-white'
                              : 'text-white/75 hover:bg-white/12 hover:text-white'
                          }`}
                        >
                          <Headphones className="h-4 w-4" strokeWidth={2.1} />
                        </button>

                        <button
                          type="button"
                          disabled={isCurrentDownloading}
                          onClick={() => {
                            if (isCurrentOffline) {
                              void musicEngine.removeDownload(deckDisplayTrack.id);
                            } else {
                              void musicEngine.downloadTrack(deckDisplayTrack);
                            }
                          }}
                          aria-label={
                            isCurrentOffline
                              ? `Remove offline download for ${deckDisplayTrack.title}`
                              : `Download ${deckDisplayTrack.title}`
                          }
                          className={`flex h-9 min-w-[36px] items-center justify-center rounded-full px-1.5 text-xs font-medium tabular-nums cursor-pointer transition-colors disabled:opacity-60 ${
                            isCurrentOffline
                              ? 'bg-white/18 text-white hover:bg-[#7c2828]/60 hover:text-white'
                              : 'text-white/75 hover:bg-white/12 hover:text-white'
                          }`}
                        >
                          {isCurrentDownloading ? (
                            <span className="inline-flex items-center gap-1">
                              <Loader2 className="h-4 w-4 animate-spin" />
                              {currentDlPct >= 0 ? `${currentDlPct}%` : ''}
                            </span>
                          ) : isCurrentOffline ? (
                            <Check className="h-4 w-4" strokeWidth={2.4} />
                          ) : (
                            <Download className="h-4 w-4" strokeWidth={2.1} />
                          )}
                        </button>
                        {isCurrentOffline && (
                          <button
                            type="button"
                            disabled={sharingTrackId === deckDisplayTrack.id}
                            onClick={() => void handleShareOfflineTrack(deckDisplayTrack)}
                            aria-label={`Share ${deckDisplayTrack.title} to save in Files`}
                            title="Share or save audio file to Files"
                            className="flex h-9 w-9 items-center justify-center rounded-full text-white/85 hover:bg-white/14 hover:text-white disabled:opacity-60 cursor-pointer transition-colors"
                          >
                            {sharingTrackId === deckDisplayTrack.id ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <Share className="h-4 w-4" strokeWidth={2.1} />
                            )}
                          </button>
                        )}
                      </>
                    )}

                    <button
                      type="button"
                      onClick={() => musicEngine.toggleFavorite(deckDisplayTrack.id)}
                      aria-label={
                        isCurrentFavorite
                          ? `Remove ${deckDisplayTrack.title} from favorites`
                          : `Add ${deckDisplayTrack.title} to favorites`
                      }
                      aria-pressed={isCurrentFavorite}
                      className={`flex h-9 w-9 items-center justify-center rounded-full cursor-pointer transition-colors ${
                        isCurrentFavorite
                          ? 'text-[#ff8da1]'
                          : 'text-white/75 hover:bg-white/12 hover:text-[#ff8da1]'
                      }`}
                    >
                      <Heart
                        className={`h-4 w-4 ${isCurrentFavorite ? 'fill-current' : ''}`}
                        strokeWidth={2.15}
                      />
                    </button>
                  </div>
                )}
              </div>

              {(isDeckPreview ? state.previewError : state.error) && (
                <p
                  role="alert"
                  className="text-center text-xs font-medium text-[#ffc7c7]"
                >
                  {isDeckPreview ? state.previewError : state.error}
                </p>
              )}
            </div>
          </div>
        </div>

        {/* ================================================================
            RIGHT: QUIET CURATED LIBRARY (underline tabs, dropdown genre, hairline rows)
           ================================================================ */}
        <div className="flex min-w-0 flex-col">
          {/* Search + Shuffle Mix bar */}
          <div className="flex flex-wrap items-center gap-3 border-b border-[#e5dfd3] px-5 py-4 sm:px-7 dark:border-[#272e29]">
            <div className="relative min-w-[180px] flex-1">
              <Search
                className="pointer-events-none absolute top-1/2 left-0 h-4 w-4 -translate-y-1/2 text-[#6b746d] dark:text-[#869089]"
                strokeWidth={2.1}
                aria-hidden="true"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search songs or artists"
                aria-label="Search music library"
                className="w-full bg-transparent py-1.5 pl-6 pr-2 text-sm text-[#121614] placeholder:text-[#78817a] focus:outline-none dark:text-[#eae7e0] dark:placeholder:text-[#7a847c]"
              />
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={visibleTracks.length === 0}
                onClick={() =>
                  handleTogglePreviewPool(visibleTracks, isVisiblePoolPreviewActive)
                }
                aria-pressed={isVisiblePoolPreviewActive}
                title={
                  isVisiblePoolPreviewActive
                    ? 'Pause active preview'
                    : 'Preview a 22s clip from this view'
                }
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer whitespace-nowrap transition-colors disabled:opacity-40 ${
                  isVisiblePoolPreviewActive
                    ? 'bg-[#e6eee8] text-[#163626] dark:bg-[#233229] dark:text-[#c7dfd0]'
                    : 'text-[#566059] hover:bg-[#efebe2] hover:text-[#121614] dark:text-[#9fa8a1] dark:hover:bg-[#262d28] dark:hover:text-[#eae7e0]'
                }`}
              >
                {isVisiblePoolPreviewActive ? (
                  <Pause className="h-3.5 w-3.5 fill-current" />
                ) : (
                  <Headphones className="h-3.5 w-3.5" strokeWidth={2.15} />
                )}
                {isVisiblePoolPreviewActive ? 'Pause' : 'Preview'}
              </button>

              <button
                type="button"
                disabled={!canShuffleCurrent}
                onClick={() => musicEngine.playShuffleMix(state.genreFilter)}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#e6eee8] px-3.5 py-1.5 text-xs font-semibold text-[#163626] hover:bg-[#d8e5db] disabled:opacity-40 dark:bg-[#233229] dark:text-[#c7dfd0] dark:hover:bg-[#2b3e32] cursor-pointer whitespace-nowrap shrink-0 transition-colors"
              >
                <Shuffle className="h-3.5 w-3.5" strokeWidth={2.25} />
                Shuffle
              </button>
            </div>
          </div>

          {/* Clean underline tabs + compact genre selector */}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-[#e5dfd3] px-5 sm:px-7 dark:border-[#272e29]">
            <div className="flex items-center gap-5 overflow-x-auto">
              {primaryTabs.map((tab) => {
                const active = state.genreFilter === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => musicEngine.setGenreFilter(tab.key)}
                    className={`relative py-3 text-xs sm:text-sm whitespace-nowrap shrink-0 cursor-pointer transition-colors tabular-nums ${
                      active
                        ? 'font-semibold text-[#121614] dark:text-[#f2efe9]'
                        : 'font-medium text-[#666f68] hover:text-[#121614] dark:text-[#8f9992] dark:hover:text-[#eae7e0]'
                    }`}
                  >
                    {tab.label}
                    {typeof tab.count === 'number' && tab.count > 0 && (
                      <span className="ml-1.5 text-[11px] font-normal text-[#7a837c] dark:text-[#78827b]">
                        {tab.count}
                      </span>
                    )}
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-0 bottom-0 h-[2px] bg-[#1a3b2b] dark:bg-[#b8cfc0]"
                      />
                    )}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2 py-2">
              <select
                aria-label="Filter by genre"
                value={activeSpecificGenre ?? ''}
                onChange={(e) => {
                  const val = e.target.value;
                  musicEngine.setGenreFilter(val ? (val as MusicGenre) : 'All');
                }}
                className="max-w-[170px] cursor-pointer rounded-lg bg-[#f3efe6] px-2.5 py-1.5 text-xs font-medium text-[#2c342f] focus:outline-none dark:bg-[#151a17] dark:text-[#cfd5d0]"
              >
                <option value="">All genres</option>
                {allMusicGenres.map((genre) => (
                  <option key={genre} value={genre}>
                    {genre}
                  </option>
                ))}
              </select>

              {activeSpecificGenre && (
                <button
                  type="button"
                  onClick={() => musicEngine.toggleSavedGenre(activeSpecificGenre)}
                  aria-pressed={isActiveGenreSaved}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer whitespace-nowrap"
                >
                  {isActiveGenreSaved ? (
                    <Check className="h-3.5 w-3.5" strokeWidth={2.4} />
                  ) : (
                    <Plus className="h-3.5 w-3.5" strokeWidth={2.4} />
                  )}
                  {isActiveGenreSaved ? 'Saved' : 'Save'}
                </button>
              )}
            </div>
          </div>

          {/* Saved Genres selector drawer (only when viewing Saved tab) */}
          {state.genreFilter === 'Saved Genres' && (
            <div className="border-b border-[#e5dfd3] bg-[#f7f3eb] px-5 py-3.5 sm:px-7 dark:border-[#272e29] dark:bg-[#171c19] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-[#566059] dark:text-[#98a29b]">
                  {state.savedGenres.length === 0
                    ? 'Pick genres to mix together'
                    : `${state.savedGenres.length} saved`}
                </p>
                {state.savedGenres.length > 0 && (
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        handleTogglePreviewPool(savedGenresPool, isMixPreviewActive)
                      }
                      aria-pressed={isMixPreviewActive}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#4e5750] hover:text-[#1a3b2b] dark:text-[#9fa8a1] dark:hover:text-[#b8cfc0] cursor-pointer"
                    >
                      {isMixPreviewActive ? (
                        <Pause className="h-3.5 w-3.5 fill-current" />
                      ) : (
                        <Headphones className="h-3.5 w-3.5" strokeWidth={2.15} />
                      )}
                      {isMixPreviewActive ? 'Pause preview' : 'Preview mix'}
                    </button>
                    <button
                      type="button"
                      onClick={() => musicEngine.playSavedGenresMix()}
                      className="text-xs font-semibold text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer"
                    >
                      Play mix
                    </button>
                    <button
                      type="button"
                      onClick={() => musicEngine.clearSavedGenres()}
                      className="text-xs font-medium text-[#6c756e] hover:text-[#121614] dark:text-[#8f9992] cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {allMusicGenres.map((genre) => {
                  const isAdded = savedGenreSet.has(genre);
                  return (
                    <button
                      key={genre}
                      type="button"
                      onClick={() => musicEngine.toggleSavedGenre(genre)}
                      aria-pressed={isAdded}
                      className={`rounded-md px-2.5 py-1 text-xs cursor-pointer transition-colors ${
                        isAdded
                          ? 'bg-[#1a3b2b] font-medium text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                          : 'text-[#4e5750] hover:bg-[#e8e2d6] dark:text-[#9fa8a1] dark:hover:bg-[#262d28]'
                      }`}
                    >
                      {genre}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Breathable hairline tracklist */}
          <div className="max-h-[430px] lg:max-h-[490px] flex-1 overflow-y-auto divide-y divide-[#ece7dc] dark:divide-[#242b26]">
            {state.genreFilter === 'Offline' && downloadedIdSet.size === 0 ? (
              <div className="px-6 py-14 text-center space-y-2.5">
                <p className="text-sm font-medium text-[#2c342f] dark:text-[#e3e0d9]">
                  No offline songs yet
                </p>
                <p className="text-xs text-[#69726b] dark:text-[#8f9992]">
                  Tap the download icon on any song for zero-data playback.
                </p>
                <button
                  type="button"
                  onClick={() => openPreviewFor(null)}
                  className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer"
                >
                  <Headphones className="h-3.5 w-3.5" />
                  Open Song Previews
                </button>
              </div>
            ) : state.genreFilter === 'Favorites' && favoriteIdSet.size === 0 ? (
              <div className="px-6 py-14 text-center space-y-2">
                <p className="text-sm font-medium text-[#2c342f] dark:text-[#e3e0d9]">
                  No favorites yet
                </p>
                <p className="text-xs text-[#69726b] dark:text-[#8f9992]">
                  Tap the heart beside any song to save it at the top.
                </p>
              </div>
            ) : visibleTracks.length === 0 ? (
              <p className="px-6 py-14 text-center text-sm text-[#69726b] dark:text-[#8f9992]">
                No matching songs.
              </p>
            ) : (
              visibleTracks.map((track, idx) => {
                const isCurrent = state.currentTrack?.id === track.id;
                const isThisPlaying = isCurrent && state.isPlaying;
                const isRowPreviewTarget = state.previewTrack?.id === track.id;
                const isRowPreviewPlaying = isRowPreviewTarget && state.previewPlaying;
                const isRowPreviewLoading = isRowPreviewTarget && state.previewLoading;
                const isFav = favoriteIdSet.has(track.id);
                const isOffline = downloadedIdSet.has(track.id);
                const dlPct = state.downloadingMap[track.id];
                const isDl = dlPct !== undefined;
                return (
                  <div
                    key={track.id}
                    className={`group flex items-center gap-2 px-4 sm:px-6 transition-colors ${
                      isCurrent || isRowPreviewPlaying || isRowPreviewLoading
                        ? 'bg-[#edf3ee] dark:bg-[#222d26]'
                        : 'hover:bg-[#f5f1e8] dark:hover:bg-[#202622]'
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
                      className="flex min-w-0 flex-1 items-center gap-3.5 py-3 text-left cursor-pointer"
                    >
                      <span
                        className={`flex h-6 w-6 shrink-0 items-center justify-center text-xs tabular-nums ${
                          isCurrent || isRowPreviewPlaying
                            ? 'text-[#1a3b2b] dark:text-[#b8cfc0]'
                            : 'text-[#838c85] dark:text-[#768079]'
                        }`}
                      >
                        {isCurrent && state.isLoading ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : isThisPlaying ? (
                          <Pause className="h-3.5 w-3.5 fill-current" />
                        ) : isCurrent ? (
                          <Play className="h-3.5 w-3.5 fill-current translate-x-[0.5px]" />
                        ) : (
                          idx + 1
                        )}
                      </span>

                      <SongCoverThumb
                        track={track}
                        className="h-10 w-10 rounded-lg ring-1 ring-black/10 dark:ring-white/10"
                      />

                      <div className="min-w-0 flex-1">
                        <p
                          className={`truncate text-sm ${
                            isCurrent || isRowPreviewPlaying
                              ? 'font-semibold text-[#163626] dark:text-[#cde3d5]'
                              : 'font-medium text-[#171c19] dark:text-[#eae7e0]'
                          }`}
                        >
                          {track.title}
                        </p>
                        <p className="truncate text-xs text-[#69726b] dark:text-[#8f9992] tabular-nums">
                          {track.artist}
                          {!activeSpecificGenre && ` · ${track.genre}`}
                        </p>
                      </div>
                    </button>

                    {/* Clean quiet row actions */}
                    <div className="flex items-center gap-0.5 shrink-0">
                      {!track.youtubeId && (
                        <>
                          <button
                            type="button"
                            onClick={() => void musicEngine.togglePreview(track)}
                            aria-label={
                              isRowPreviewPlaying
                                ? `Pause preview for ${track.title}`
                                : `Preview ${track.title}`
                            }
                            aria-pressed={isRowPreviewPlaying}
                            title={
                              isRowPreviewPlaying
                                ? 'Pause 22s preview'
                                : 'Preview 22s clip'
                            }
                            className={`flex h-8 w-8 items-center justify-center rounded-full cursor-pointer transition-all ${
                              isRowPreviewPlaying || isRowPreviewLoading
                                ? 'bg-[#dde8e0] text-[#1a3b2b] opacity-100 dark:bg-[#27382d] dark:text-[#b8cfc0]'
                                : 'text-[#7c857e] sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 hover:bg-[#e5dfd3] hover:text-[#1a3b2b] dark:hover:bg-[#2a322d] dark:hover:text-[#b8cfc0]'
                            }`}
                          >
                            {isRowPreviewLoading ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : isRowPreviewPlaying ? (
                              <Pause className="h-3.5 w-3.5 fill-current" />
                            ) : (
                              <Headphones className="h-3.5 w-3.5" strokeWidth={2.1} />
                            )}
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
                                : `Download ${track.title}`
                            }
                            className={`flex h-8 min-w-[32px] items-center justify-center rounded-full px-1 text-[11px] font-medium tabular-nums cursor-pointer transition-all ${
                              isOffline
                                ? 'text-[#1a3b2b] dark:text-[#b8cfc0] hover:bg-[#efe0e0] hover:text-[#7c2828] dark:hover:bg-[#332020] dark:hover:text-[#efb8b8]'
                                : isDl
                                ? 'text-[#1a3b2b] dark:text-[#b8cfc0]'
                                : 'text-[#838c85] sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 hover:bg-[#e5dfd3] hover:text-[#1a3b2b] dark:hover:bg-[#2a322d] dark:hover:text-[#b8cfc0]'
                            }`}
                          >
                            {isDl ? (
                              <span className="inline-flex items-center gap-0.5">
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                {dlPct >= 0 ? `${dlPct}%` : ''}
                              </span>
                            ) : isOffline ? (
                              <Check className="h-3.5 w-3.5" strokeWidth={2.4} />
                            ) : (
                              <Download className="h-3.5 w-3.5" strokeWidth={2.1} />
                            )}
                          </button>
                          {isOffline && (
                            <button
                              type="button"
                              disabled={sharingTrackId === track.id}
                              onClick={() => void handleShareOfflineTrack(track)}
                              aria-label={`Share ${track.title} to save in Files`}
                              title="Share or save audio file to Files"
                              className="flex h-8 w-8 items-center justify-center rounded-full text-[#1a3b2b] hover:bg-[#e5dfd3] disabled:opacity-60 dark:text-[#b8cfc0] dark:hover:bg-[#2a322d] cursor-pointer transition-all"
                            >
                              {sharingTrackId === track.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Share className="h-3.5 w-3.5" strokeWidth={2.1} />
                              )}
                            </button>
                          )}
                        </>
                      )}

                      <button
                        type="button"
                        onClick={() => musicEngine.toggleFavorite(track.id)}
                        aria-label={
                          isFav
                            ? `Remove ${track.title} from favorites`
                            : `Add ${track.title} to favorites`
                        }
                        aria-pressed={isFav}
                        className={`flex h-8 w-8 items-center justify-center rounded-full cursor-pointer transition-all ${
                          isFav
                            ? 'text-[#6d2c3a] dark:text-[#e2b4bd]'
                            : 'text-[#838c85] sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 hover:bg-[#e5dfd3] hover:text-[#6d2c3a] dark:hover:bg-[#2a322d] dark:hover:text-[#e2b4bd]'
                        }`}
                      >
                        <Heart
                          className={`h-3.5 w-3.5 ${isFav ? 'fill-current' : ''}`}
                          strokeWidth={2.1}
                        />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Subtle bottom footer bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e5dfd3] px-5 py-3 sm:px-7 text-xs text-[#69726b] dark:border-[#272e29] dark:text-[#8f9992]">
            <button
              type="button"
              onClick={() => openPreviewFor(state.currentTrack)}
              className="inline-flex items-center gap-1.5 font-medium hover:text-[#1a3b2b] dark:hover:text-[#b8cfc0] cursor-pointer transition-colors tabular-nums"
            >
              <Headphones className="h-3.5 w-3.5" strokeWidth={2.1} />
              Preview &amp; Offline
              {state.downloadedIds.length > 0 && ` · ${formatBytes(state.offlineBytes)}`}
            </button>

            <button
              type="button"
              onClick={() => musicEngine.setOfflineOnly(!state.offlineOnly)}
              aria-pressed={state.offlineOnly}
              className={`inline-flex items-center gap-1.5 font-medium cursor-pointer transition-colors ${
                state.offlineOnly
                  ? 'text-[#1a3b2b] dark:text-[#b8cfc0]'
                  : 'hover:text-[#121614] dark:hover:text-[#eae7e0]'
              }`}
            >
              <WifiOff className="h-3.5 w-3.5" strokeWidth={2.1} />
              {state.offlineOnly ? 'Offline only on' : 'Offline only'}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
