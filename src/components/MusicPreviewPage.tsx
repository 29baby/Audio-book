import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Download,
  HardDrive,
  Headphones,
  Heart,
  Loader2,
  Pause,
  Play,
  Search,
  Share,
  Trash2,
  WifiOff,
} from 'lucide-react';
import {
  MUSIC_CATALOG,
  MUSIC_GENRES,
  type MusicGenre,
  type MusicTrack,
} from '../data/musicCatalog';
import { musicEngine, type MusicPlayerState } from '../services/musicEngine';
import {
  formatBytes,
  shareOfflineTrackToFiles,
} from '../services/musicOfflineStore';
import {
  ensureTrackCover,
  getCachedTrackCoverUrl,
  subscribeTrackCovers,
} from '../services/musicCoverStore';
import { SongCoverThumb } from './SongCoverThumb';

type PreviewTab = 'All' | 'Favorites' | 'Offline' | MusicGenre;

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

interface MusicPreviewPageProps {
  initialTrack?: MusicTrack | null;
  onBack: () => void;
  onPlayFullOffline?: (track: MusicTrack) => void;
}

export function MusicPreviewPage({
  initialTrack,
  onBack,
  onPlayFullOffline,
}: MusicPreviewPageProps) {
  const [state, setState] = useState<MusicPlayerState>(() => musicEngine.getState());
  const [selectedTrack, setSelectedTrack] = useState<MusicTrack>(
    () =>
      initialTrack ??
      state.previewTrack ??
      state.currentTrack ??
      MUSIC_CATALOG[0]
  );
  const [activeTab, setActiveTab] = useState<PreviewTab>('All');
  const [query, setQuery] = useState('');
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [confirmBatch, setConfirmBatch] = useState(false);
  const [batchRunning, setBatchRunning] = useState(false);
  const [sharingTrackId, setSharingTrackId] = useState<string | null>(null);
  const [shareNotice, setShareNotice] = useState<string | null>(null);
  const [coverVersion, setCoverVersion] = useState(0);

  useEffect(() => {
    return musicEngine.subscribe(setState);
  }, []);

  useEffect(() => {
    return subscribeTrackCovers(() => setCoverVersion((v) => v + 1));
  }, []);

  useEffect(() => {
    void ensureTrackCover(selectedTrack.id);
  }, [selectedTrack.id]);

  const selectedCoverUrl = useMemo(() => {
    void coverVersion;
    return getCachedTrackCoverUrl(selectedTrack.id) ?? selectedTrack.artworkUrl ?? null;
  }, [coverVersion, selectedTrack.artworkUrl, selectedTrack.id]);

  useEffect(() => {
    if (initialTrack) {
      setSelectedTrack(initialTrack);
      void musicEngine.startPreview(initialTrack);
    }
  }, [initialTrack]);

  useEffect(() => {
    setConfirmBatch(false);
  }, [activeTab, query]);

  const favoriteIdSet = useMemo(
    () => new Set(state.favoriteIds),
    [state.favoriteIds]
  );
  const downloadedIdSet = useMemo(
    () => new Set(state.downloadedIds),
    [state.downloadedIds]
  );

  const tabs = useMemo<PreviewTab[]>(() => {
    const genres = MUSIC_GENRES.filter((g): g is MusicGenre => g !== 'All');
    return ['All', 'Offline', 'Favorites', ...genres];
  }, []);

  const trackById = useMemo(
    () => new Map(MUSIC_CATALOG.map((t) => [t.id, t])),
    []
  );

  const visibleTracks = useMemo(() => {
    const q = query.trim().toLowerCase();
    let base: MusicTrack[];
    if (activeTab === 'Offline') {
      base = state.downloadedIds
        .map((id) => trackById.get(id))
        .filter((t): t is MusicTrack => Boolean(t));
    } else if (activeTab === 'Favorites') {
      base = state.favoriteIds
        .map((id) => trackById.get(id))
        .filter((t): t is MusicTrack => Boolean(t));
    } else if (activeTab !== 'All') {
      base = MUSIC_CATALOG.filter((track) => track.genre === activeTab);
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
  }, [activeTab, query, state.downloadedIds, state.favoriteIds, trackById]);

  const tabCounts = useMemo(() => {
    const counts: Record<string, number> = {
      All: MUSIC_CATALOG.length,
      Offline: state.downloadedIds.length,
      Favorites: state.favoriteIds.length,
    };
    for (const t of MUSIC_CATALOG) {
      counts[t.genre] = (counts[t.genre] ?? 0) + 1;
    }
    return counts;
  }, [state.downloadedIds.length, state.favoriteIds.length]);

  const missingInView = useMemo(
    () => visibleTracks.filter((t) => !downloadedIdSet.has(t.id)),
    [downloadedIdSet, visibleTracks]
  );

  const isSelectedPreviewActive = state.previewTrack?.id === selectedTrack.id;
  const isSelectedPreviewPlaying = isSelectedPreviewActive && state.previewPlaying;
  const isSelectedPreviewLoading = isSelectedPreviewActive && state.previewLoading;
  const isSelectedDownloaded = downloadedIdSet.has(selectedTrack.id);
  const selectedSize = state.downloadedSizes[selectedTrack.id] ?? null;
  const selectedDownloadPct = state.downloadingMap[selectedTrack.id];
  const isSelectedDownloading = selectedDownloadPct !== undefined;

  const previewDuration =
    isSelectedPreviewActive && state.previewDuration > 0
      ? state.previewDuration
      : 22;
  const previewCurrent = isSelectedPreviewActive ? state.previewCurrentTime : 0;

  const savingsPct = useMemo(() => {
    if (
      !isSelectedPreviewActive ||
      state.previewFromOffline ||
      !state.previewBytes ||
      !state.previewFullBytes ||
      state.previewFullBytes <= state.previewBytes
    ) {
      return null;
    }
    return Math.round((1 - state.previewBytes / state.previewFullBytes) * 100);
  }, [
    isSelectedPreviewActive,
    state.previewBytes,
    state.previewFromOffline,
    state.previewFullBytes,
  ]);

  const handleSelectAndPreview = (track: MusicTrack) => {
    setSelectedTrack(track);
    void musicEngine.togglePreview(track);
  };

  const handleDownloadBatch = async () => {
    const batch = missingInView.slice(0, 20);
    if (batch.length === 0) return;
    setConfirmBatch(false);
    setBatchRunning(true);
    try {
      await musicEngine.downloadTracks(batch);
    } finally {
      setBatchRunning(false);
    }
  };

  const handleShareTrack = async (track: MusicTrack) => {
    if (sharingTrackId) return;
    setSharingTrackId(track.id);
    setShareNotice(null);
    try {
      const result = await shareOfflineTrackToFiles(track);
      if (result === 'downloaded') {
        setShareNotice(`Saved "${track.title}" as an audio file.`);
      } else if (result === 'missing') {
        setShareNotice(`Could not find offline audio for "${track.title}". Try downloading it again.`);
      }
    } finally {
      setSharingTrackId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#cfc9bb] pb-4 dark:border-[#2c322e]">
        <div className="space-y-2 min-w-0">
          <button
            type="button"
            onClick={() => {
              musicEngine.stopPreview(false);
              onBack();
            }}
            className="inline-flex min-h-[38px] items-center gap-2 rounded-xl border border-[#c4bdb0] bg-[#f4f0e7] px-3.5 py-1.5 text-xs sm:text-sm font-semibold text-[#1e2620] hover:bg-[#e9e3d6] dark:border-[#353c37] dark:bg-[#151a17] dark:text-[#d8d4cc] dark:hover:bg-[#222824] cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="h-4 w-4" strokeWidth={2.4} />
            Back to Music Library
          </button>

          <div className="flex items-center gap-3 pt-1">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#b8b1a3] bg-[#f1ede4] text-[#1a3b2b] dark:border-[#353c37] dark:bg-[#232925] dark:text-[#b8cfc0]">
              <Headphones className="h-6 w-6" strokeWidth={2.35} />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-xl sm:text-2xl font-semibold text-[#121614] dark:text-[#eae7e0]">
                Song Previews &amp; Offline Downloads
              </h2>
              <p className="text-sm font-medium text-[#49524b] dark:text-[#9ca59e] tabular-nums">
                {state.downloadedIds.length} saved offline · {formatBytes(state.offlineBytes)} on device · 0 data when playing offline
              </p>
            </div>
          </div>
        </div>

        {/* Offline Only Switch */}
        <button
          type="button"
          onClick={() => musicEngine.setOfflineOnly(!state.offlineOnly)}
          aria-pressed={state.offlineOnly}
          className={`inline-flex min-h-[42px] items-center gap-2 rounded-xl border px-4 py-2 text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap transition-colors ${
            state.offlineOnly
              ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
              : 'border-[#c4bdb0] bg-[#f4f0e7] text-[#353d37] hover:bg-[#e9e3d6] dark:border-[#353c37] dark:bg-[#151a17] dark:text-[#cfd4cf] dark:hover:bg-[#222824]'
          }`}
        >
          <WifiOff className="h-[18px] w-[18px]" strokeWidth={2.35} />
          {state.offlineOnly ? 'Offline Only: On' : 'Offline Only: Off'}
        </button>
      </div>

      {/* Featured Low-Data Teaser Deck */}
      <div className="rounded-2xl border border-[#cfc9bb] bg-[#f4f0e7] p-5 sm:p-6 dark:border-[#2c322e] dark:bg-[#151a17] space-y-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 flex-1 items-start gap-4">
            <SongCoverThumb
              track={selectedTrack}
              resolvedCoverUrl={selectedCoverUrl}
              className="h-20 w-20 sm:h-24 sm:w-24 rounded-xl shadow-[0_8px_20px_rgba(18,22,20,0.16)] ring-1 ring-black/10 dark:ring-white/10"
            />
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-xs sm:text-sm font-semibold text-[#5d2833] dark:text-[#d4aeb4]">
                {selectedTrack.genre}
                {isSelectedDownloaded
                  ? ` · Saved offline (${selectedSize ? formatBytes(selectedSize) : 'local'}) · 0 data`
                  : isSelectedPreviewActive && state.previewBytes > 0
                  ? ` · Low-data teaser (${formatBytes(state.previewBytes)}${
                      savingsPct ? ` · ${savingsPct}% less data` : ''
                    })`
                  : ' · ~22s low-data teaser (~130 KB)'}
              </p>
              <h3 className="font-magazine text-2xl sm:text-3xl font-extrabold tracking-[-0.032em] text-[#121614] dark:text-[#f2efe9] leading-[1.08]">
                {selectedTrack.title}
              </h3>
              <p className="text-sm sm:text-base font-medium text-[#49524b] dark:text-[#a4aba5]">
                {selectedTrack.artist}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => musicEngine.toggleFavorite(selectedTrack.id)}
            aria-pressed={favoriteIdSet.has(selectedTrack.id)}
            aria-label={
              favoriteIdSet.has(selectedTrack.id)
                ? `Remove ${selectedTrack.title} from favorites`
                : `Add ${selectedTrack.title} to favorites`
            }
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border cursor-pointer transition-colors ${
              favoriteIdSet.has(selectedTrack.id)
                ? 'border-[#b98d96] bg-[#f5e9ec] text-[#6d2c3a] dark:border-[#6a414a] dark:bg-[#332025] dark:text-[#e2b4bd]'
                : 'border-[#c4bdb0] bg-[#fcfbf8] text-[#49524b] hover:text-[#6d2c3a] dark:border-[#353c37] dark:bg-[#1e2420] dark:text-[#a4aba5]'
            }`}
          >
            <Heart
              className={`h-5 w-5 ${favoriteIdSet.has(selectedTrack.id) ? 'fill-current' : ''}`}
              strokeWidth={2.35}
            />
          </button>
        </div>

        {/* Teaser Scrubber */}
        <div className="space-y-2">
          <input
            type="range"
            aria-label="Seek song preview"
            min={0}
            max={previewDuration}
            step={0.25}
            value={Math.min(previewCurrent, previewDuration)}
            disabled={!isSelectedPreviewActive}
            onChange={(e) => musicEngine.seekPreview(Number(e.target.value))}
            className="h-2 w-full cursor-pointer appearance-none rounded-full bg-[#d6d0c3] accent-[#1a3b2b] disabled:opacity-50 dark:bg-[#2a312c] dark:accent-[#b8cfc0]"
          />
          <div className="flex items-center justify-between text-xs sm:text-sm font-medium text-[#5a635c] dark:text-[#98a19a] tabular-nums">
            <span>{formatClock(previewCurrent)}</span>
            <span>
              {isSelectedPreviewActive && state.previewFromOffline
                ? 'Playing teaser from device (0 data)'
                : isSelectedPreviewActive && state.previewBytes > 0
                ? `${formatBytes(state.previewBytes)} clip${
                    state.previewFullBytes
                      ? ` vs ${formatBytes(state.previewFullBytes)} full song`
                      : ''
                  }`
                : 'Teaser loads only ~130 KB'}
            </span>
            <span>{formatClock(previewDuration)}</span>
          </div>
        </div>

        {/* Primary Preview & Download Actions */}
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => handleSelectAndPreview(selectedTrack)}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#1a3b2b] px-5 py-2.5 text-sm font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer whitespace-nowrap"
          >
            {isSelectedPreviewLoading ? (
              <Loader2 className="h-[18px] w-[18px] animate-spin" strokeWidth={2.5} />
            ) : isSelectedPreviewPlaying ? (
              <Pause className="h-[18px] w-[18px] fill-current" strokeWidth={2.4} />
            ) : (
              <Play className="h-[18px] w-[18px] fill-current" strokeWidth={2.4} />
            )}
            {isSelectedPreviewPlaying
              ? 'Pause Teaser'
              : isSelectedPreviewLoading
              ? 'Loading Teaser...'
              : 'Play 22s Preview'}
          </button>

          {isSelectedDownloaded ? (
            <>
              <button
                type="button"
                onPointerDown={() => musicEngine.warmOfflineTrack(selectedTrack.id)}
                onClick={() => {
                  musicEngine.playTrack(selectedTrack);
                  if (onPlayFullOffline) onPlayFullOffline(selectedTrack);
                }}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#1a3b2b] bg-[#dce8df] px-4 py-2.5 text-sm font-semibold text-[#163626] hover:bg-[#cee0d2] dark:border-[#b8cfc0] dark:bg-[#223429] dark:text-[#d5eadc] cursor-pointer whitespace-nowrap"
              >
                <Check className="h-[18px] w-[18px]" strokeWidth={2.5} />
                Play Full Offline (0 Data)
              </button>
              <button
                type="button"
                disabled={sharingTrackId === selectedTrack.id}
                onClick={() => void handleShareTrack(selectedTrack)}
                aria-label={`Share ${selectedTrack.title} to save in Files`}
                title="Share or save audio file to Files"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#c4bdb0] bg-[#fcfbf8] px-4 py-2.5 text-sm font-semibold text-[#1a3b2b] hover:bg-[#e5eee8] disabled:opacity-60 dark:border-[#353c37] dark:bg-[#1e2420] dark:text-[#b8cfc0] dark:hover:bg-[#253129] cursor-pointer whitespace-nowrap"
              >
                {sharingTrackId === selectedTrack.id ? (
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.35} />
                ) : (
                  <Share className="h-4 w-4" strokeWidth={2.35} />
                )}
                Share to Files
              </button>
              <button
                type="button"
                onClick={() => void musicEngine.removeDownload(selectedTrack.id)}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#c4bdb0] bg-[#fcfbf8] px-4 py-2.5 text-sm font-semibold text-[#5c3030] hover:bg-[#f4e7e7] dark:border-[#3d3434] dark:bg-[#1e2420] dark:text-[#e2b4b4] dark:hover:bg-[#2e2020] cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="h-4 w-4" strokeWidth={2.35} />
                Remove Download
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={isSelectedDownloading}
              onClick={() => void musicEngine.downloadTrack(selectedTrack)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#1a3b2b] bg-[#fcfbf8] px-4 py-2.5 text-sm font-semibold text-[#1a3b2b] hover:bg-[#e5eee8] disabled:opacity-70 dark:border-[#b8cfc0] dark:bg-[#1c231f] dark:text-[#b8cfc0] dark:hover:bg-[#253129] cursor-pointer whitespace-nowrap tabular-nums"
            >
              {isSelectedDownloading ? (
                <>
                  <Loader2 className="h-[18px] w-[18px] animate-spin" strokeWidth={2.4} />
                  {selectedDownloadPct >= 0 ? `Saving ${selectedDownloadPct}%` : 'Saving...'}
                </>
              ) : (
                <>
                  <Download className="h-[18px] w-[18px]" strokeWidth={2.4} />
                  Download for Offline
                </>
              )}
            </button>
          )}
        </div>

        {isSelectedDownloading && selectedDownloadPct >= 0 && (
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#dad4c6] dark:bg-[#2a312c]">
            <div
              className="h-full rounded-full bg-[#1a3b2b] transition-all duration-150 dark:bg-[#b8cfc0]"
              style={{ width: `${Math.max(4, selectedDownloadPct)}%` }}
            />
          </div>
        )}

        {shareNotice && (
          <p
            role="status"
            className="text-xs sm:text-sm font-medium text-[#1a3b2b] dark:text-[#b8cfc0]"
          >
            {shareNotice}
          </p>
        )}

        {isSelectedPreviewActive && state.previewError && (
          <p
            role="alert"
            className="rounded-xl border border-[#d6b3b3] bg-[#f9eded] px-4 py-2.5 text-sm font-medium text-[#7c2828] dark:border-[#5b3434] dark:bg-[#2c1c1c] dark:text-[#efb8b8]"
          >
            {state.previewError}
          </p>
        )}
      </div>

      {/* Filter Tabs & Search */}
      <div className="space-y-3.5">
        <div className="flex items-center gap-2 overflow-x-auto pb-1.5">
          {tabs.map((tab) => {
            const active = activeTab === tab;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveTab(tab)}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors tabular-nums ${
                  active
                    ? tab === 'Favorites'
                      ? 'border-[#6d2c3a] bg-[#6d2c3a] text-[#fcfbf8] dark:border-[#d4aeb4] dark:bg-[#d4aeb4] dark:text-[#231417]'
                      : 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                    : 'border-[#c4bdb0] bg-[#f4f0e7] text-[#353d37] hover:bg-[#e9e3d6] dark:border-[#353c37] dark:bg-[#151a17] dark:text-[#b2b9b3] dark:hover:bg-[#222824]'
                }`}
              >
                {tab} ({tabCounts[tab] ?? 0})
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search
              className="pointer-events-none absolute top-1/2 left-3.5 h-[18px] w-[18px] -translate-y-1/2 text-[#636c65] dark:text-[#8e9790]"
              strokeWidth={2.4}
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search songs to preview or download..."
              aria-label="Search songs to preview or download"
              className="w-full rounded-xl border border-[#c4bdb0] bg-[#f4f0e7] py-2.5 pr-4 pl-10 text-sm text-[#121614] placeholder:text-[#6e7670] focus:border-[#1a3b2b] focus:outline-none dark:border-[#353c37] dark:bg-[#151a17] dark:text-[#eae7e0] dark:placeholder:text-[#7e8780]"
            />
          </div>

          {missingInView.length > 0 && activeTab !== 'Offline' && (
            <div className="flex items-center gap-2">
              {confirmBatch ? (
                <>
                  <span className="text-xs sm:text-sm font-medium text-[#49524b] dark:text-[#a4aba5] tabular-nums">
                    Download {Math.min(20, missingInView.length)} songs?
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleDownloadBatch()}
                    className="min-h-[38px] rounded-xl bg-[#1a3b2b] px-3.5 py-1.5 text-xs sm:text-sm font-semibold text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer whitespace-nowrap"
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmBatch(false)}
                    className="min-h-[38px] rounded-xl border border-[#c4bdb0] bg-[#fcfbf8] px-3 py-1.5 text-xs sm:text-sm font-semibold text-[#49524b] dark:border-[#353c37] dark:bg-[#1e2420] dark:text-[#a4aba5] cursor-pointer whitespace-nowrap"
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={batchRunning}
                  onClick={() => {
                    if (missingInView.length <= 3) {
                      void handleDownloadBatch();
                    } else {
                      setConfirmBatch(true);
                    }
                  }}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[#c4bdb0] bg-[#f4f0e7] px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#1a3b2b] hover:bg-[#e5eee8] disabled:opacity-60 dark:border-[#353c37] dark:bg-[#151a17] dark:text-[#b8cfc0] dark:hover:bg-[#222824] cursor-pointer whitespace-nowrap tabular-nums"
                >
                  {batchRunning ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Download className="h-4 w-4" strokeWidth={2.4} />
                  )}
                  {batchRunning
                    ? 'Downloading...'
                    : `Save ${Math.min(20, missingInView.length)} Shown Offline`}
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Track List */}
      <div className="max-h-[380px] overflow-y-auto divide-y divide-[#e4dfd3] rounded-xl border border-[#cfc9bb] bg-[#f8f5ef] dark:divide-[#262c28] dark:border-[#2c322e] dark:bg-[#161b18]">
        {activeTab === 'Offline' && visibleTracks.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 px-4 py-10 text-center">
            <HardDrive
              className="h-7 w-7 text-[#1a3b2b] dark:text-[#b8cfc0]"
              strokeWidth={2.2}
              aria-hidden="true"
            />
            <div className="space-y-1">
              <p className="text-sm sm:text-base font-semibold text-[#1e2620] dark:text-[#eae7e0]">
                No downloaded songs yet
              </p>
              <p className="text-sm font-medium text-[#5a635c] dark:text-[#98a19a]">
                Preview any song with a tiny teaser, then tap Download to play it offline with zero mobile data.
              </p>
            </div>
          </div>
        ) : visibleTracks.length === 0 ? (
          <p className="py-10 text-center text-sm font-medium text-[#5a635c] dark:text-[#98a19a]">
            No songs match your search.
          </p>
        ) : (
          visibleTracks.map((track) => {
            const isSelected = selectedTrack.id === track.id;
            const isPreviewing = state.previewTrack?.id === track.id;
            const isPreviewPlay = isPreviewing && state.previewPlaying;
            const isPreviewLoad = isPreviewing && state.previewLoading;
            const isSaved = downloadedIdSet.has(track.id);
            const dlPct = state.downloadingMap[track.id];
            const isDl = dlPct !== undefined;
            const size = state.downloadedSizes[track.id];

            return (
              <div
                key={track.id}
                className={`flex items-center justify-between gap-2 px-3 sm:px-4 py-3 transition-colors ${
                  isSelected
                    ? 'bg-[#e6efe9] dark:bg-[#202d25]'
                    : 'hover:bg-[#efebe1] dark:hover:bg-[#1f2521]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleSelectAndPreview(track)}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left cursor-pointer"
                >
                  <span className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl ring-1 ring-black/10 dark:ring-white/10">
                    <SongCoverThumb track={track} className="h-10 w-10 rounded-xl" />
                    {(isPreviewLoad || isPreviewPlay) && (
                      <span className="absolute inset-0 flex items-center justify-center bg-black/50 text-white">
                        {isPreviewLoad ? (
                          <Loader2 className="h-[18px] w-[18px] animate-spin" />
                        ) : (
                          <Pause className="h-[18px] w-[18px] fill-current" />
                        )}
                      </span>
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p
                      className={`truncate font-magazine text-[15px] sm:text-base font-extrabold tracking-[-0.022em] ${
                        isSelected
                          ? 'text-[#163626] dark:text-[#c7dfd0]'
                          : 'text-[#121614] dark:text-[#eae7e0]'
                      }`}
                    >
                      {track.title}
                    </p>
                    <p className="truncate text-xs sm:text-sm font-medium text-[#5a635c] dark:text-[#98a19a] tabular-nums">
                      {track.artist}
                      {isSaved && size ? ` · Offline (${formatBytes(size)})` : ''}
                    </p>
                  </div>
                </button>

                <div className="flex items-center gap-1.5 shrink-0">
                  {isSaved ? (
                    <>
                      <button
                        type="button"
                        disabled={sharingTrackId === track.id}
                        onClick={() => void handleShareTrack(track)}
                        aria-label={`Share ${track.title} to save in Files`}
                        title="Share or save audio file to Files"
                        className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center gap-1.5 rounded-xl border border-[#c4bdb0] bg-[#fcfbf8] px-2.5 py-1.5 text-xs font-semibold text-[#1a3b2b] hover:bg-[#e5eee8] disabled:opacity-60 dark:border-[#353c37] dark:bg-[#1c221e] dark:text-[#b8cfc0] dark:hover:bg-[#243129] cursor-pointer whitespace-nowrap"
                      >
                        {sharingTrackId === track.id ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Share className="h-4 w-4" strokeWidth={2.35} />
                        )}
                        <span className="hidden sm:inline">Share</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void musicEngine.removeDownload(track.id)}
                        aria-label={`Remove offline download for ${track.title}`}
                        title="Saved offline — click to remove"
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#b4cab9] bg-[#dce8df] px-3 py-1.5 text-xs font-semibold text-[#163626] hover:bg-[#f1e1e1] hover:border-[#d1adad] hover:text-[#6d2828] dark:border-[#3c5443] dark:bg-[#223429] dark:text-[#c7dfd0] dark:hover:bg-[#332020] dark:hover:text-[#efb8b8] cursor-pointer whitespace-nowrap"
                      >
                        <Check className="h-4 w-4" strokeWidth={2.5} />
                        <span className="hidden sm:inline">Offline</span>
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={isDl}
                      onClick={() => void musicEngine.downloadTrack(track)}
                      aria-label={`Download ${track.title} for offline listening`}
                      title="Download full song for zero-data offline playback"
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#c4bdb0] bg-[#fcfbf8] px-3 py-1.5 text-xs font-semibold text-[#1a3b2b] hover:bg-[#e5eee8] disabled:opacity-70 dark:border-[#353c37] dark:bg-[#1c221e] dark:text-[#b8cfc0] dark:hover:bg-[#243129] cursor-pointer whitespace-nowrap tabular-nums"
                    >
                      {isDl ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>{dlPct >= 0 ? `${dlPct}%` : '...'}</span>
                        </>
                      ) : (
                        <>
                          <Download className="h-4 w-4" strokeWidth={2.35} />
                          <span className="hidden sm:inline">Save</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Offline Storage Footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#cfc9bb] bg-[#f4f0e7] px-4 py-3.5 dark:border-[#2c322e] dark:bg-[#151a17]">
        <div className="flex items-center gap-3 min-w-0">
          <HardDrive
            className="h-5 w-5 shrink-0 text-[#1a3b2b] dark:text-[#b8cfc0]"
            strokeWidth={2.3}
          />
          <p className="text-xs sm:text-sm font-medium text-[#353d37] dark:text-[#cfd4cf] tabular-nums">
            {state.downloadedIds.length} songs saved ({formatBytes(state.offlineBytes)}) in this browser. Previews use ~130 KB clips and downloaded songs cost zero mobile data.
          </p>
        </div>

        {state.downloadedIds.length > 0 && (
          <div className="flex items-center gap-2 shrink-0">
            {confirmClearAll ? (
              <>
                <button
                  type="button"
                  onClick={async () => {
                    await musicEngine.clearAllDownloads();
                    setConfirmClearAll(false);
                  }}
                  className="min-h-[38px] rounded-lg bg-[#7c2828] px-3 py-1.5 text-xs font-semibold text-white cursor-pointer whitespace-nowrap"
                >
                  Clear All
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearAll(false)}
                  className="min-h-[38px] rounded-lg border border-[#c4bdb0] bg-[#fcfbf8] px-3 py-1.5 text-xs font-semibold text-[#49524b] dark:border-[#353c37] dark:bg-[#1e2420] dark:text-[#a4aba5] cursor-pointer whitespace-nowrap"
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClearAll(true)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#c4bdb0] bg-[#fcfbf8] px-3 py-1.5 text-xs font-semibold text-[#5c3030] hover:bg-[#f4e7e7] dark:border-[#3d3434] dark:bg-[#1e2420] dark:text-[#e2b4b4] cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5" strokeWidth={2.3} />
                Clear Downloads
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
