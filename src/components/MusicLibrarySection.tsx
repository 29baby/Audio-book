import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Download,
  Headphones,
  Heart,
  Loader2,
  Maximize2,
  Pause,
  Play,
  Plus,
  Search,
  Share,
  Shuffle,
  SkipBack,
  SkipForward,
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
  subscribeTrackCovers,
} from '../services/musicCoverStore';
import {
  getArtistProfileByKey,
  getPrimaryArtistProfileForTrack,
  getQualifiedArtistProfiles,
  trackMatchesAnyArtist,
  type ArtistProfile,
} from '../utils/musicArtists';
import { ArtistMosaicThumb, ArtistProfileView } from './ArtistProfileView';
import { MusicPreviewPage } from './MusicPreviewPage';
import { SongCoverThumb } from './SongCoverThumb';

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

type SectionTab = 'All' | 'Favorites' | 'Offline' | 'Artists' | 'Saved Genres' | MusicGenre;
type ArtistSort = 'songs' | 'liked' | 'name';

interface MusicLibrarySectionProps {
  id?: string;
  onOpenMusicPage?: (artistKey?: string) => void;
}

export function MusicLibrarySection({ id, onOpenMusicPage }: MusicLibrarySectionProps) {
  const [state, setState] = useState<MusicPlayerState>(() => musicEngine.getState());
  const [query, setQuery] = useState('');
  const [showArtistsTab, setShowArtistsTab] = useState(false);
  const [selectedArtistKey, setSelectedArtistKey] = useState<string | null>(null);
  const [artistSort, setArtistSort] = useState<ArtistSort>('songs');
  const [showPreviewPage, setShowPreviewPage] = useState(false);
  const [previewInitialTrack, setPreviewInitialTrack] = useState<MusicTrack | null>(null);
  const [sharingTrackId, setSharingTrackId] = useState<string | null>(null);
  const [, setCoverVersion] = useState(0);

  useEffect(() => {
    return musicEngine.subscribe(setState);
  }, []);

  useEffect(() => {
    return subscribeTrackCovers(() => setCoverVersion((v) => v + 1));
  }, []);

  useEffect(() => {
    const handleOpenFull = () => {
      setShowPreviewPage(false);
      setPreviewInitialTrack(null);
    };
    window.addEventListener('folio:open-full-music-library', handleOpenFull);
    return () => window.removeEventListener('folio:open-full-music-library', handleOpenFull);
  }, []);

  const activePreviewTrack =
    state.previewTrack &&
    (state.previewPlaying ||
      state.previewLoading ||
      state.previewCurrentTime > 0 ||
      Boolean(state.previewError))
      ? state.previewTrack
      : null;
  const isStripPreview = Boolean(activePreviewTrack);
  const stripTrack = activePreviewTrack ?? state.currentTrack;
  const stripIsPlaying = isStripPreview ? state.previewPlaying : state.isPlaying;
  const stripIsLoading = isStripPreview ? state.previewLoading : state.isLoading;
  const stripDuration = isStripPreview
    ? state.previewDuration > 0
      ? state.previewDuration
      : 22
    : state.duration;
  const stripCurrentTime = isStripPreview ? state.previewCurrentTime : state.currentTime;
  const stripPct =
    stripDuration > 0
      ? Math.min(100, Math.max(0, (stripCurrentTime / stripDuration) * 100))
      : 0;

  useEffect(() => {
    if (!stripTrack?.id) return;
    void ensureTrackCover(stripTrack.id);
  }, [stripTrack?.id]);

  const handleShareOfflineTrack = async (track: MusicTrack) => {
    if (sharingTrackId) return;
    setSharingTrackId(track.id);
    try {
      await shareOfflineTrackToFiles(track);
    } finally {
      setSharingTrackId(null);
    }
  };

  const trackById = useMemo(
    () => new Map(MUSIC_CATALOG.map((t) => [t.id, t])),
    []
  );
  const allMusicGenres = useMemo<MusicGenre[]>(
    () => MUSIC_GENRES.filter((g): g is MusicGenre => g !== 'All'),
    []
  );
  const qualifiedArtists = useMemo(() => getQualifiedArtistProfiles(), []);

  const favoriteIdSet = useMemo(() => new Set(state.favoriteIds), [state.favoriteIds]);
  const savedGenreSet = useMemo(
    () => new Set<MusicGenre>(state.savedGenres),
    [state.savedGenres]
  );
  const savedArtistSet = useMemo(
    () => new Set<string>(state.savedArtists),
    [state.savedArtists]
  );
  const downloadedIdSet = useMemo(
    () => new Set(state.downloadedIds),
    [state.downloadedIds]
  );

  const savedMixPool = useMemo(
    () =>
      MUSIC_CATALOG.filter(
        (track) =>
          savedGenreSet.has(track.genre) ||
          trackMatchesAnyArtist(track.id, savedArtistSet)
      ),
    [savedArtistSet, savedGenreSet]
  );

  const savedArtistProfiles = useMemo(
    () =>
      state.savedArtists
        .map((key) => getArtistProfileByKey(key))
        .filter((p): p is ArtistProfile => Boolean(p)),
    [state.savedArtists]
  );

  const activeTab: SectionTab = showArtistsTab ? 'Artists' : state.genreFilter;

  const activeSpecificGenre: MusicGenre | null =
    !showArtistsTab &&
    state.genreFilter !== 'All' &&
    state.genreFilter !== 'Offline' &&
    state.genreFilter !== 'Favorites' &&
    state.genreFilter !== 'Saved Genres'
      ? state.genreFilter
      : null;
  const isActiveGenreSaved = activeSpecificGenre
    ? savedGenreSet.has(activeSpecificGenre)
    : false;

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
      base = savedMixPool;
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
  }, [
    query,
    savedMixPool,
    state.downloadedIds,
    state.favoriteIds,
    state.genreFilter,
    trackById,
  ]);

  const likedCountByArtist = useMemo(() => {
    const map = new Map<string, number>();
    for (const profile of qualifiedArtists) {
      let count = 0;
      for (const t of profile.tracks) {
        if (favoriteIdSet.has(t.id)) count += 1;
      }
      if (count > 0) map.set(profile.key, count);
    }
    return map;
  }, [favoriteIdSet, qualifiedArtists]);

  const filteredArtists = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? qualifiedArtists.filter(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            p.genres.some((g) => g.toLowerCase().includes(q))
        )
      : [...qualifiedArtists];

    if (artistSort === 'liked') {
      list.sort(
        (a, b) =>
          (likedCountByArtist.get(b.key) ?? 0) - (likedCountByArtist.get(a.key) ?? 0) ||
          b.trackCount - a.trackCount
      );
    } else if (artistSort === 'name') {
      list.sort((a, b) => a.name.localeCompare(b.name));
    } else {
      list.sort((a, b) => b.trackCount - a.trackCount || a.name.localeCompare(b.name));
    }
    return list;
  }, [artistSort, likedCountByArtist, qualifiedArtists, query]);

  const selectedArtistProfile = useMemo(
    () => (selectedArtistKey ? getArtistProfileByKey(selectedArtistKey) : null),
    [selectedArtistKey]
  );

  const stripArtistProfile = useMemo(
    () => getPrimaryArtistProfileForTrack(stripTrack),
    [stripTrack]
  );

  const isStripFavorite = stripTrack ? favoriteIdSet.has(stripTrack.id) : false;

  const canShuffleCurrent =
    showArtistsTab
      ? true
      : state.genreFilter === 'Offline'
      ? downloadedIdSet.size > 0
      : state.genreFilter === 'Favorites'
      ? favoriteIdSet.size > 0
      : state.genreFilter === 'Saved Genres'
      ? savedMixPool.length > 0
      : true;

  const isVisiblePoolPreviewActive = Boolean(
    state.previewTrack &&
      (state.previewPlaying || state.previewLoading) &&
      visibleTracks.some((t) => t.id === state.previewTrack?.id)
  );
  const isMixPreviewActive = Boolean(
    state.previewTrack &&
      (state.previewPlaying || state.previewLoading) &&
      savedMixPool.some((t) => t.id === state.previewTrack?.id)
  );

  const handleTogglePreviewPool = (pool: MusicTrack[], isActive: boolean) => {
    if (isActive) {
      musicEngine.pausePreview();
      return;
    }
    if (pool.length === 0) return;
    const withoutCurrent = pool.filter((t) => t.id !== state.previewTrack?.id);
    const choices = withoutCurrent.length > 0 ? withoutCurrent : pool;
    const picked = choices[Math.floor(Math.random() * choices.length)] ?? choices[0];
    if (picked) void musicEngine.startPreview(picked);
  };

  const handleSelectTab = (tab: SectionTab) => {
    if (tab === 'Artists') {
      setShowArtistsTab(true);
      setSelectedArtistKey(null);
      return;
    }
    setShowArtistsTab(false);
    setSelectedArtistKey(null);
    musicEngine.setGenreFilter(tab as MusicFilter);
  };

  const handleOpenArtistProfile = (artistKey: string) => {
    setShowArtistsTab(true);
    setSelectedArtistKey(artistKey);
  };

  const openPreviewFor = (track: MusicTrack | null) => {
    setPreviewInitialTrack(track);
    setShowPreviewPage(true);
    if (id && typeof document !== 'undefined') {
      document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const primaryTabs: Array<{ key: SectionTab; label: string; count?: number }> = [
    { key: 'All', label: 'All', count: MUSIC_CATALOG.length },
    { key: 'Favorites', label: 'Favorites', count: state.favoriteIds.length },
    { key: 'Offline', label: 'Offline', count: state.downloadedIds.length },
    { key: 'Artists', label: 'Artists', count: qualifiedArtists.length },
    { key: 'Saved Genres', label: 'Saved', count: savedMixPool.length },
  ];

  const totalSavedItems = state.savedGenres.length + state.savedArtists.length;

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
      aria-label="Music library"
      className="folio-card scroll-mt-4 overflow-hidden rounded-2xl bg-[#fcfbf8] dark:bg-[#1c201d] focus:outline-none"
    >
      {/* ====================================================================
          COMPACT NOW PLAYING BAR (full stage lives on the dedicated Music page)
         ==================================================================== */}
      <div className="relative border-b border-[#e5dfd3] bg-[#f4f0e7] dark:border-[#272e29] dark:bg-[#171c19]">
        {/* Subtle progress hairline docked along the bottom edge */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-[#dfd9cc]/70 dark:bg-[#2a312c]"
        >
          <div
            className="h-full bg-[#1a3b2b] transition-[width] duration-200 dark:bg-[#b8cfc0]"
            style={{ width: `${stripPct}%` }}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          {/* Track identity */}
          <div className="flex min-w-0 flex-1 items-center gap-3.5">
            <button
              type="button"
              onClick={() => onOpenMusicPage?.()}
              aria-label="Open full Music page"
              className="shrink-0 cursor-pointer rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1a3b2b]"
            >
              {stripTrack ? (
                <SongCoverThumb
                  track={stripTrack}
                  className="h-12 w-12 rounded-xl ring-1 ring-black/10 dark:ring-white/10"
                />
              ) : (
                <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#e6e0d4] text-[#4f5951] dark:bg-[#242b26] dark:text-[#98a29b]">
                  <Headphones className="h-5 w-5" strokeWidth={2} />
                </span>
              )}
            </button>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onOpenMusicPage?.()}
                  className="truncate text-left font-display text-base sm:text-lg font-semibold leading-tight text-[#121614] hover:underline underline-offset-2 dark:text-[#f2efe9] cursor-pointer"
                >
                  {stripTrack ? stripTrack.title : 'Music Library'}
                </button>
              </div>
              <p className="truncate text-xs text-[#616b63] dark:text-[#98a29b] tabular-nums">
                {stripTrack ? (
                  <>
                    {stripArtistProfile ? (
                      <button
                        type="button"
                        onClick={() => handleOpenArtistProfile(stripArtistProfile.key)}
                        className="hover:text-[#1a3b2b] hover:underline dark:hover:text-[#b8cfc0] cursor-pointer"
                      >
                        {stripTrack.artist}
                      </button>
                    ) : (
                      <span>{stripTrack.artist}</span>
                    )}
                    {` · ${stripTrack.genre}`}
                    {stripDuration > 0 &&
                      ` · ${formatClock(stripCurrentTime)} / ${formatClock(stripDuration)}`}
                  </>
                ) : (
                  `${MUSIC_CATALOG.length} songs · ${qualifiedArtists.length} artist profiles`
                )}
              </p>
            </div>
          </div>

          {/* Compact transport + Open Music Page CTA */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => musicEngine.previous()}
              aria-label="Previous song"
              className="hidden sm:flex h-9 w-9 items-center justify-center rounded-full text-[#3d4640] hover:bg-[#e5dfd3] dark:text-[#c7cdc8] dark:hover:bg-[#242c27] cursor-pointer"
            >
              <SkipBack className="h-4 w-4" strokeWidth={2.2} />
            </button>

            <button
              type="button"
              onClick={() =>
                isStripPreview && activePreviewTrack
                  ? void musicEngine.togglePreview(activePreviewTrack)
                  : musicEngine.togglePlayPause()
              }
              aria-label={stripIsPlaying ? 'Pause music' : 'Play music'}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-[#1a3b2b] text-[#fcfbf8] hover:bg-[#122a1e] dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer transition-transform active:scale-95"
            >
              {stripIsLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.3} />
              ) : stripIsPlaying ? (
                <Pause className="h-4 w-4 fill-current" />
              ) : (
                <Play className="h-4 w-4 fill-current translate-x-[0.5px]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => musicEngine.next()}
              aria-label="Next song"
              className="hidden sm:flex h-9 w-9 items-center justify-center rounded-full text-[#3d4640] hover:bg-[#e5dfd3] dark:text-[#c7cdc8] dark:hover:bg-[#242c27] cursor-pointer"
            >
              <SkipForward className="h-4 w-4" strokeWidth={2.2} />
            </button>

            {stripTrack && (
              <button
                type="button"
                onClick={() => musicEngine.toggleFavorite(stripTrack.id)}
                aria-label={isStripFavorite ? 'Remove favorite' : 'Add favorite'}
                className={`hidden sm:flex h-9 w-9 items-center justify-center rounded-full cursor-pointer transition-colors ${
                  isStripFavorite
                    ? 'text-[#6d2c3a] dark:text-[#e2b4bd]'
                    : 'text-[#6a736c] hover:bg-[#e5dfd3] dark:hover:bg-[#242c27]'
                }`}
              >
                <Heart
                  className={`h-4 w-4 ${isStripFavorite ? 'fill-current' : ''}`}
                  strokeWidth={2.1}
                />
              </button>
            )}

            {onOpenMusicPage && (
              <button
                type="button"
                onClick={() => onOpenMusicPage()}
                className="ml-1 inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#c8c1b1] bg-[#fcfbf8] px-3 py-1.5 text-xs font-semibold text-[#121614] hover:bg-[#ede8dc] dark:border-[#343c36] dark:bg-[#1f2622] dark:text-[#eae7e0] dark:hover:bg-[#29322c] cursor-pointer whitespace-nowrap shrink-0 transition-colors"
              >
                <Maximize2 className="h-3.5 w-3.5 text-[#1a3b2b] dark:text-[#b8cfc0]" strokeWidth={2.2} />
                <span>Now Playing</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ====================================================================
          REDESIGNED NAVIGATION TABS: All · Favorites · Offline · Artists · Saved
         ==================================================================== */}
      <div className="border-b border-[#e5dfd3] px-4 sm:px-6 dark:border-[#272e29]">
        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-1">
          <div className="flex items-center gap-5 sm:gap-6 overflow-x-auto">
            {primaryTabs.map((tab) => {
              const active = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => handleSelectTab(tab.key)}
                  className={`relative py-3.5 text-xs sm:text-sm whitespace-nowrap shrink-0 cursor-pointer transition-colors tabular-nums ${
                    active
                      ? 'font-semibold text-[#121614] dark:text-[#f2efe9]'
                      : 'font-medium text-[#646d66] hover:text-[#121614] dark:text-[#8f9992] dark:hover:text-[#eae7e0]'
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

          {!showArtistsTab && (
            <div className="flex items-center gap-2 py-2">
              <select
                aria-label="Filter by genre"
                value={activeSpecificGenre ?? ''}
                onChange={(e) => {
                  const val = e.target.value;
                  setShowArtistsTab(false);
                  musicEngine.setGenreFilter(val ? (val as MusicGenre) : 'All');
                }}
                className="max-w-[165px] cursor-pointer rounded-lg bg-[#f3efe6] px-2.5 py-1.5 text-xs font-medium text-[#2c342f] focus:outline-none dark:bg-[#151a17] dark:text-[#cfd5d0]"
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
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer whitespace-nowrap"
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
          )}

          {showArtistsTab && !selectedArtistProfile && (
            <div className="flex items-center gap-2 py-2">
              <select
                aria-label="Sort artists"
                value={artistSort}
                onChange={(e) => setArtistSort(e.target.value as ArtistSort)}
                className="cursor-pointer rounded-lg bg-[#f3efe6] px-2.5 py-1.5 text-xs font-medium text-[#2c342f] focus:outline-none dark:bg-[#151a17] dark:text-[#cfd5d0]"
              >
                <option value="songs">Most songs</option>
                <option value="liked">Most liked</option>
                <option value="name">A–Z</option>
              </select>
            </div>
          )}
        </div>
      </div>

      {/* ====================================================================
          SEARCH & QUICK ACTIONS BAR (hidden while inspecting an artist profile)
         ==================================================================== */}
      {!(showArtistsTab && selectedArtistProfile) && (
        <div className="flex flex-wrap items-center gap-3 border-b border-[#e5dfd3] px-4 py-3 sm:px-6 dark:border-[#272e29]">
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
              placeholder={
                showArtistsTab
                  ? `Search ${qualifiedArtists.length} artists or genres`
                  : 'Search songs, artists, or genres'
              }
              aria-label={showArtistsTab ? 'Search artists' : 'Search music library'}
              className="w-full bg-transparent py-1.5 pl-6 pr-6 text-sm text-[#121614] placeholder:text-[#78817a] focus:outline-none dark:text-[#eae7e0] dark:placeholder:text-[#7a847c]"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="absolute top-1/2 right-0 -translate-y-1/2 text-[#7a837c] hover:text-[#121614] dark:hover:text-[#eae7e0] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!showArtistsTab && (
              <button
                type="button"
                disabled={visibleTracks.length === 0}
                onClick={() =>
                  handleTogglePreviewPool(visibleTracks, isVisiblePoolPreviewActive)
                }
                aria-pressed={isVisiblePoolPreviewActive}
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
            )}

            <button
              type="button"
              disabled={!canShuffleCurrent}
              onClick={() =>
                musicEngine.playShuffleMix(showArtistsTab ? 'All' : state.genreFilter)
              }
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#e6eee8] px-3.5 py-1.5 text-xs font-semibold text-[#163626] hover:bg-[#d8e5db] disabled:opacity-40 dark:bg-[#233229] dark:text-[#c7dfd0] dark:hover:bg-[#2b3e32] cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              <Shuffle className="h-3.5 w-3.5" strokeWidth={2.25} />
              Shuffle
            </button>
          </div>
        </div>
      )}

      {/* ====================================================================
          SAVED MIX PANEL (Combines Saved Genres + Saved Artists)
         ==================================================================== */}
      {!showArtistsTab && state.genreFilter === 'Saved Genres' && (
        <div className="border-b border-[#e5dfd3] bg-[#f7f3eb] px-4 py-4 sm:px-6 dark:border-[#272e29] dark:bg-[#171c19] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs sm:text-sm font-medium text-[#4d564f] dark:text-[#a8b0aa] tabular-nums">
              {totalSavedItems === 0
                ? 'Combine any genres and 3+ song artists to play together'
                : `${state.savedGenres.length} ${
                    state.savedGenres.length === 1 ? 'genre' : 'genres'
                  } · ${state.savedArtists.length} ${
                    state.savedArtists.length === 1 ? 'artist' : 'artists'
                  } · ${savedMixPool.length} songs`}
            </p>
            {totalSavedItems > 0 && (
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() =>
                    handleTogglePreviewPool(savedMixPool, isMixPreviewActive)
                  }
                  aria-pressed={isMixPreviewActive}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#4e5750] hover:text-[#1a3b2b] dark:text-[#9fa8a1] dark:hover:text-[#b8cfc0] cursor-pointer"
                >
                  {isMixPreviewActive ? (
                    <Pause className="h-3.5 w-3.5 fill-current" />
                  ) : (
                    <Headphones className="h-3.5 w-3.5" strokeWidth={2.15} />
                  )}
                  {isMixPreviewActive ? 'Pause' : 'Preview mix'}
                </button>
                <button
                  type="button"
                  onClick={() => musicEngine.playSavedGenresMix(false)}
                  className="text-xs font-semibold text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer"
                >
                  Play mix
                </button>
                <button
                  type="button"
                  onClick={() => musicEngine.playSavedGenresMix(true)}
                  className="text-xs font-semibold text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer"
                >
                  Shuffle mix
                </button>
                <button
                  type="button"
                  onClick={() => musicEngine.clearAllSavedMix()}
                  className="text-xs font-medium text-[#6c756e] hover:text-[#121614] dark:text-[#8f9992] cursor-pointer"
                >
                  Clear
                </button>
              </div>
            )}
          </div>

          {/* Saved Artists row */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#6b746d] dark:text-[#869089]">
                Saved Artists
              </span>
              <button
                type="button"
                onClick={() => handleSelectTab('Artists')}
                className="text-xs font-medium text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer"
              >
                Browse artists
              </button>
            </div>
            {savedArtistProfiles.length === 0 ? (
              <p className="text-xs text-[#69726b] dark:text-[#8f9992]">
                No artists saved yet. Open the Artists tab to add favorites to this mix.
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {savedArtistProfiles.map((prof) => (
                  <span
                    key={prof.key}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#1a3b2b] py-1 pl-2.5 pr-1.5 text-xs font-medium text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19]"
                  >
                    <button
                      type="button"
                      onClick={() => handleOpenArtistProfile(prof.key)}
                      className="hover:underline cursor-pointer"
                    >
                      {prof.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => musicEngine.toggleSavedArtist(prof.key)}
                      aria-label={`Remove ${prof.name} from saved mix`}
                      className="opacity-80 hover:opacity-100 cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Genres toggle row */}
          <div className="space-y-2">
            <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#6b746d] dark:text-[#869089]">
              Genres
            </span>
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
        </div>
      )}

      {/* ====================================================================
          MAIN BODY: ARTISTS DIRECTORY / ARTIST PROFILE / TRACKLIST
         ==================================================================== */}
      {showArtistsTab ? (
        selectedArtistProfile ? (
          <div className="max-h-[580px] overflow-y-auto">
            <ArtistProfileView
              profile={selectedArtistProfile}
              playerState={state}
              trackById={trackById}
              onBack={() => setSelectedArtistKey(null)}
              backLabel={`All ${qualifiedArtists.length} artists`}
            />
          </div>
        ) : (
          <div className="max-h-[560px] overflow-y-auto p-4 sm:p-6">
            {filteredArtists.length === 0 ? (
              <p className="py-14 text-center text-sm text-[#69726b] dark:text-[#8f9992]">
                No matching artists.
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {filteredArtists.map((profile) => {
                  const isSaved = savedArtistSet.has(profile.key);
                  const likedCount = likedCountByArtist.get(profile.key) ?? 0;
                  return (
                    <div
                      key={profile.key}
                      className="flex items-center gap-3 rounded-xl border border-[#e3ddd0] bg-[#f9f7f2] p-3 hover:border-[#bfb6a2] dark:border-[#2a312c] dark:bg-[#171c19] dark:hover:border-[#3d4740] transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedArtistKey(profile.key)}
                        className="flex min-w-0 flex-1 items-center gap-3 text-left cursor-pointer"
                      >
                        <ArtistMosaicThumb
                          profile={profile}
                          trackById={trackById}
                          className="h-14 w-14 rounded-lg"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-display text-base font-semibold text-[#121614] dark:text-[#f2efe9]">
                            {profile.name}
                          </p>
                          <p className="truncate text-xs text-[#69726b] dark:text-[#8f9992] tabular-nums">
                            {profile.trackCount} songs
                            {likedCount > 0 && ` · ${likedCount} liked`}
                          </p>
                        </div>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => musicEngine.playArtistMix(profile.key)}
                          aria-label={`Play ${profile.name}`}
                          className="flex h-8 w-8 items-center justify-center rounded-full bg-[#e6eee8] text-[#1a3b2b] hover:bg-[#d5e3d8] dark:bg-[#233229] dark:text-[#c7dfd0] cursor-pointer"
                        >
                          <Play className="h-3.5 w-3.5 fill-current translate-x-[0.5px]" />
                        </button>
                        <button
                          type="button"
                          onClick={() => musicEngine.toggleSavedArtist(profile.key)}
                          aria-pressed={isSaved}
                          aria-label={
                            isSaved
                              ? `Remove ${profile.name} from saved mix`
                              : `Save ${profile.name} to mix`
                          }
                          title={
                            isSaved ? 'Saved to mix (tap to remove)' : 'Save artist to mix'
                          }
                          className={`flex h-8 w-8 items-center justify-center rounded-full cursor-pointer transition-colors ${
                            isSaved
                              ? 'bg-[#1a3b2b] text-white dark:bg-[#b8cfc0] dark:text-[#141f19]'
                              : 'text-[#6c756e] hover:bg-[#e5dfd3] hover:text-[#121614] dark:text-[#98a29b] dark:hover:bg-[#28302b]'
                          }`}
                        >
                          {isSaved ? (
                            <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                          ) : (
                            <Plus className="h-3.5 w-3.5" strokeWidth={2.4} />
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )
      ) : (
        <div className="max-h-[540px] overflow-y-auto divide-y divide-[#ece7dc] dark:divide-[#242b26]">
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
                Tap the heart beside any song to save it here and pin it atop its artist profile.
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
              const artistProf = getPrimaryArtistProfileForTrack(track);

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
                    className="flex min-w-0 flex-1 items-center gap-3.5 py-2.5 text-left cursor-pointer"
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
                        className={`truncate font-magazine text-[15px] font-extrabold tracking-[-0.022em] ${
                          isCurrent || isRowPreviewPlaying
                            ? 'text-[#163626] dark:text-[#cde3d5]'
                            : 'text-[#171c19] dark:text-[#eae7e0]'
                        }`}
                      >
                        {track.title}
                      </p>
                      <p className="truncate text-xs text-[#69726b] dark:text-[#8f9992] tabular-nums">
                        {artistProf ? (
                          <span
                            role="link"
                            tabIndex={0}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenArtistProfile(artistProf.key);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                e.stopPropagation();
                                handleOpenArtistProfile(artistProf.key);
                              }
                            }}
                            className="hover:text-[#1a3b2b] hover:underline dark:hover:text-[#b8cfc0]"
                          >
                            {track.artist}
                          </span>
                        ) : (
                          track.artist
                        )}
                        {!activeSpecificGenre && ` · ${track.genre}`}
                        {isOffline && ' · Offline'}
                      </p>
                    </div>
                  </button>

                  {/* Row actions */}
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
                            if (isOffline) void musicEngine.removeDownload(track.id);
                            else void musicEngine.downloadTrack(track);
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
      )}

      {/* Subtle footer bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e5dfd3] px-4 py-3 sm:px-6 text-xs text-[#69726b] dark:border-[#272e29] dark:text-[#8f9992]">
        <button
          type="button"
          onClick={() => openPreviewFor(state.currentTrack)}
          className="inline-flex items-center gap-1.5 font-medium hover:text-[#1a3b2b] dark:hover:text-[#b8cfc0] cursor-pointer transition-colors tabular-nums"
        >
          <Headphones className="h-3.5 w-3.5" strokeWidth={2.1} />
          Preview &amp; Offline
          {state.downloadedIds.length > 0 && ` · ${formatBytes(state.offlineBytes)}`}
        </button>

        <div className="flex items-center gap-4">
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
    </section>
  );
}
