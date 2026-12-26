import { useEffect, useState } from 'react';
import {
  ArrowDownRight,
  Check,
  Download,
  Headphones,
  ListMusic,
  Loader2,
  Music,
  Pause,
  Play,
  Shuffle,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import { MUSIC_CATALOG, MUSIC_GENRES } from '../data/musicCatalog';
import { musicEngine, type MusicPlayerState } from '../services/musicEngine';

interface BookshelfMusicBranchProps {
  onGoToFullPlayer: () => void;
  variant?: 'library-card' | 'wood' | 'wall-round';
}

export function BookshelfMusicBranch({
  onGoToFullPlayer,
  variant = 'library-card',
}: BookshelfMusicBranchProps) {
  const [state, setState] = useState<MusicPlayerState>(() => musicEngine.getState());

  useEffect(() => {
    return musicEngine.subscribe(setState);
  }, []);

  const isPreviewMode = Boolean(
    state.previewTrack && (state.previewPlaying || state.previewLoading)
  );
  const displayTrack = isPreviewMode ? state.previewTrack : state.currentTrack;

  const subtitle = isPreviewMode && state.previewTrack
    ? `Preview · ${state.previewTrack.artist} · ${state.previewTrack.genre}`
    : state.currentTrack
    ? `${state.currentTrack.artist} · ${state.currentTrack.genre}${
        state.isPlayingOffline ? ' · Offline (0 data)' : ''
      }`
    : state.offlineOnly
    ? `${state.downloadedIds.length} offline songs · 0 mobile data`
    : `${MUSIC_CATALOG.length} tracks · ${MUSIC_GENRES.length - 1} genres · Mix & Vocals`;

  const handleTogglePreviewHere = () => {
    if (isPreviewMode) {
      musicEngine.pausePreview();
      return;
    }
    const target = state.currentTrack ?? musicEngine.getFilteredTracks()[0] ?? MUSIC_CATALOG[0];
    if (target) {
      void musicEngine.togglePreview(target);
    }
  };

  const handleTogglePlayOrPreview = () => {
    if (isPreviewMode) {
      musicEngine.pausePreview();
      return;
    }
    musicEngine.togglePlayPause();
  };

  const handleToggleShuffle = () => {
    if (state.currentTrack) {
      musicEngine.toggleShuffle();
      return;
    }
    const fallbackToAll =
      (state.genreFilter === 'Favorites' && state.favoriteIds.length === 0) ||
      (state.genreFilter === 'Saved Genres' && state.savedGenres.length === 0);
    musicEngine.playShuffleMix(fallbackToAll ? 'All' : state.genreFilter);
  };

  if (variant === 'wall-round') {
    const volumePct = Math.round(Math.max(0, Math.min(1, state.volume)) * 100);

    return (
      <div
        role="region"
        aria-label="Music Library and Mix Player"
        title={
          state.currentTrack
            ? `${state.currentTrack.title} — ${state.currentTrack.artist}`
            : 'Music Library'
        }
        className="pointer-events-auto relative inline-flex flex-col items-stretch gap-2 sm:gap-2.5 bg-transparent px-1 py-1 text-[#211104] dark:text-[#f5ece0]"
      >
        {/* Top Row: Straight Horizontal Wood-Embroidered Controls (only text: "Library") */}
        <div className="relative z-10 flex items-center justify-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => musicEngine.previous()}
            aria-label="Previous song"
            title="Previous song"
            className="flex h-7 w-7 sm:h-9 sm:w-9 items-center justify-center rounded-lg border border-[#2c1807]/45 bg-[#3d230b]/18 text-[#1f1003] shadow-[inset_0_1px_0_rgba(255,244,226,0.32),0_2px_6px_rgba(24,12,2,0.18)] backdrop-blur-[1px] hover:bg-[#3d230b]/30 dark:border-[#ecdac2]/35 dark:bg-[#120b05]/45 dark:text-[#f6ede0] dark:shadow-[inset_0_1px_0_rgba(255,236,210,0.16),0_2px_8px_rgba(0,0,0,0.45)] dark:hover:bg-[#120b05]/65 cursor-pointer transition-colors"
          >
            <SkipBack className="h-3.5 w-3.5 sm:h-4 sm:w-4" strokeWidth={2.5} />
          </button>

          <button
            type="button"
            onClick={handleTogglePlayOrPreview}
            aria-label={isPreviewMode || state.isPlaying ? 'Pause music' : 'Play music'}
            title={
              displayTrack
                ? `${isPreviewMode || state.isPlaying ? 'Pause' : 'Play'}: ${displayTrack.title}`
                : 'Play music'
            }
            className="relative flex h-8 w-8 sm:h-10 sm:w-10 items-center justify-center rounded-lg bg-[#1a3b2b] text-[#fcfbf8] border border-[#122a1e]/60 shadow-[0_3px_10px_rgba(20,10,2,0.32)] hover:bg-[#122a1e] dark:bg-[#b8cfc0] dark:text-[#141f19] dark:border-[#d6e6dc]/60 dark:hover:bg-[#a6c2af] cursor-pointer transition-colors"
          >
            {state.isLoading || state.previewLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.5} />
            ) : isPreviewMode || state.isPlaying ? (
              <Pause className="h-4 w-4 fill-current" strokeWidth={2.4} />
            ) : (
              <Play className="h-4 w-4 fill-current translate-x-[1px]" strokeWidth={2.4} />
            )}
          </button>

          <button
            type="button"
            onClick={() => musicEngine.next()}
            aria-label="Next song"
            title="Next song"
            className="flex h-7 w-7 sm:h-9 sm:w-9 items-center justify-center rounded-lg border border-[#2c1807]/45 bg-[#3d230b]/18 text-[#1f1003] shadow-[inset_0_1px_0_rgba(255,244,226,0.32),0_2px_6px_rgba(24,12,2,0.18)] backdrop-blur-[1px] hover:bg-[#3d230b]/30 dark:border-[#ecdac2]/35 dark:bg-[#120b05]/45 dark:text-[#f6ede0] dark:shadow-[inset_0_1px_0_rgba(255,236,210,0.16),0_2px_8px_rgba(0,0,0,0.45)] dark:hover:bg-[#120b05]/65 cursor-pointer transition-colors"
          >
            <SkipForward className="h-3.5 w-3.5 sm:h-4 sm:w-4" strokeWidth={2.5} />
          </button>

          <button
            type="button"
            onClick={handleToggleShuffle}
            aria-label={state.shuffle ? 'Turn shuffle off' : 'Shuffle music mix'}
            aria-pressed={state.shuffle}
            title="Shuffle mix"
            className={`flex h-7 w-7 sm:h-9 sm:w-9 items-center justify-center rounded-lg border cursor-pointer transition-colors ${
              state.shuffle
                ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] shadow-sm dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                : 'border-[#2c1807]/45 bg-[#3d230b]/18 text-[#1f1003] shadow-[inset_0_1px_0_rgba(255,244,226,0.3)] hover:bg-[#3d230b]/30 dark:border-[#ecdac2]/35 dark:bg-[#120b05]/45 dark:text-[#f6ede0] dark:hover:bg-[#120b05]/65'
            }`}
          >
            <Shuffle className="h-3.5 w-3.5 sm:h-4 sm:w-4" strokeWidth={2.4} />
          </button>

          <button
            type="button"
            onClick={handleTogglePreviewHere}
            aria-label={isPreviewMode ? 'Pause song preview' : 'Preview current song'}
            aria-pressed={isPreviewMode}
            title={isPreviewMode ? 'Pause 22s preview' : 'Preview 22s clip'}
            className={`flex h-7 w-7 sm:h-9 sm:w-9 items-center justify-center rounded-lg border cursor-pointer transition-colors ${
              isPreviewMode
                ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] shadow-sm dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                : 'border-[#2c1807]/45 bg-[#3d230b]/18 text-[#1f1003] shadow-[inset_0_1px_0_rgba(255,244,226,0.3)] hover:bg-[#3d230b]/30 dark:border-[#ecdac2]/35 dark:bg-[#120b05]/45 dark:text-[#f6ede0] dark:hover:bg-[#120b05]/65'
            }`}
          >
            <Headphones className="h-3.5 w-3.5 sm:h-4 sm:w-4" strokeWidth={2.4} />
          </button>

          {state.currentTrack && (() => {
            const current = state.currentTrack;
            const isOffline = state.downloadedIds.includes(current.id);
            const dlPct = state.downloadingMap[current.id];
            const isDl = dlPct !== undefined;
            return (
              <button
                type="button"
                disabled={isDl}
                onClick={() => {
                  if (isOffline) {
                    void musicEngine.removeDownload(current.id);
                  } else {
                    void musicEngine.downloadTrack(current);
                  }
                }}
                aria-label={
                  isOffline
                    ? `Remove offline download for ${current.title}`
                    : `Download ${current.title}`
                }
                title={
                  isOffline
                    ? 'Saved offline — click to remove'
                    : 'Download song offline (0 data)'
                }
                className={`flex h-7 w-7 sm:h-9 sm:w-9 items-center justify-center rounded-lg border cursor-pointer transition-colors disabled:opacity-65 ${
                  isOffline
                    ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] shadow-sm dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                    : 'border-[#2c1807]/45 bg-[#3d230b]/18 text-[#1f1003] shadow-[inset_0_1px_0_rgba(255,244,226,0.32),0_2px_6px_rgba(24,12,2,0.18)] backdrop-blur-[1px] hover:bg-[#3d230b]/30 dark:border-[#ecdac2]/35 dark:bg-[#120b05]/45 dark:text-[#f6ede0] dark:shadow-[inset_0_1px_0_rgba(255,236,210,0.16),0_2px_8px_rgba(0,0,0,0.45)] dark:hover:bg-[#120b05]/65'
                }`}
              >
                {isDl ? (
                  <Loader2 className="h-3.5 w-3.5 sm:h-4 sm:w-4 animate-spin" strokeWidth={2.4} />
                ) : isOffline ? (
                  <Check className="h-3.5 w-3.5 sm:h-4 sm:w-4" strokeWidth={2.6} />
                ) : (
                  <Download className="h-3.5 w-3.5 sm:h-4 sm:w-4" strokeWidth={2.4} />
                )}
              </button>
            );
          })()}

          <button
            type="button"
            onClick={onGoToFullPlayer}
            aria-label="Open full music library"
            title="Open Full Music Library"
            className="inline-flex h-7 sm:h-9 items-center gap-1.5 rounded-lg border border-[#2c1807]/45 bg-[#3d230b]/18 px-2.5 sm:px-3.5 text-[11px] sm:text-xs font-display font-bold tracking-wide text-[#1f1003] shadow-[inset_0_1px_0_rgba(255,244,226,0.32),0_2px_6px_rgba(24,12,2,0.18)] backdrop-blur-[1px] hover:bg-[#3d230b]/30 dark:border-[#ecdac2]/35 dark:bg-[#120b05]/45 dark:text-[#f6ede0] dark:shadow-[inset_0_1px_0_rgba(255,236,210,0.16),0_2px_8px_rgba(0,0,0,0.45)] dark:hover:bg-[#120b05]/65 cursor-pointer whitespace-nowrap transition-colors"
          >
            <ListMusic className="h-3.5 w-3.5 shrink-0" strokeWidth={2.4} />
            <span>Library</span>
          </button>
        </div>

        {/* Bottom Row: Minimalist Open-Air Ascending Hairline Volume Control (zero icons, zero letters, zero box) */}
        <div
          role="group"
          aria-label="Music volume"
          className="flex h-5 sm:h-6 w-full items-center px-1"
        >
          {/* Sculptural ascending vertical hairline ticks directly on the oak wood */}
          <div className="relative flex h-4 sm:h-5 flex-1 items-end justify-between gap-[2px] sm:gap-[3px]">
            {Array.from({ length: 18 }, (_, i) => {
              const barCount = 18;
              const threshold = ((i + 1) / barCount) * 100;
              const isActive = volumePct > 0 && volumePct >= threshold - (100 / barCount) * 0.45;
              const isLead =
                isActive &&
                (i === barCount - 1 ||
                  volumePct < ((i + 2) / barCount) * 100 - (100 / barCount) * 0.45);
              const heightPct = Math.round(28 + (i / (barCount - 1)) * 72);

              return (
                <span
                  key={i}
                  aria-hidden="true"
                  className={`block w-[2px] sm:w-[2.5px] rounded-full transition-colors duration-100 ${
                    isLead
                      ? 'bg-[#f6385c] shadow-[0_0_5px_rgba(246,56,92,0.45)]'
                      : isActive
                      ? 'bg-[#1f1003]/85 dark:bg-[#f6ede0]/90'
                      : 'bg-[#2c1807]/22 dark:bg-[#f6ede0]/18'
                  }`}
                  style={{ height: `${heightPct}%` }}
                />
              );
            })}

            {/* Invisible accessible range overlay for smooth click, drag & touch scrubbing */}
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
        </div>
      </div>
    );
  }

  if (variant === 'library-card') {
    return (
      <div
        role="region"
        aria-label="Library music player controls"
        className="flex flex-col gap-3 rounded-2xl border border-[#d7d1c3] bg-[#f4f0e6] px-4 py-3 sm:flex-row sm:items-center sm:justify-between dark:border-[#2c322e] dark:bg-[#1e2320]"
      >
        <button
          type="button"
          onClick={onGoToFullPlayer}
          title="Jump to Full Music Library"
          className="flex min-w-0 flex-1 items-center gap-3 text-left transition-opacity hover:opacity-90 cursor-pointer"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#e8e1d3] text-[#2b241d] dark:bg-[#2a312c] dark:text-[#d7e6dc]">
            {state.isLoading ? (
              <Loader2 className="h-5 w-5 animate-spin" strokeWidth={2.3} />
            ) : (
              <Music className="h-5 w-5" strokeWidth={2.3} />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm sm:text-[15px] font-bold text-[#1c241e] dark:text-[#f2efe9]">
              {displayTrack ? displayTrack.title : 'Music Mix & Classical'}
            </p>
            <p className="truncate text-xs sm:text-sm font-medium text-[#59635b] dark:text-[#9ca59e]">
              {subtitle}
            </p>
          </div>
        </button>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleTogglePlayOrPreview}
            aria-label={isPreviewMode || state.isPlaying ? 'Pause music' : 'Play music'}
            className="folio-btn inline-flex min-h-[42px] items-center gap-2 rounded-xl border-[#cfc8b9] bg-[#fcfbf8] px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#1c241e] hover:bg-[#efebe1] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0] dark:hover:bg-[#252c28] cursor-pointer whitespace-nowrap"
          >
            {state.isLoading || state.previewLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.4} />
            ) : isPreviewMode || state.isPlaying ? (
              <Pause className="h-4 w-4 fill-current" strokeWidth={2.4} />
            ) : (
              <Play className="h-4 w-4 fill-current" strokeWidth={2.4} />
            )}
            <span>{isPreviewMode || state.isPlaying ? 'Pause' : 'Play'}</span>
          </button>

          <button
            type="button"
            onClick={handleTogglePreviewHere}
            aria-label={isPreviewMode ? 'Pause preview' : 'Preview 22s clip'}
            aria-pressed={isPreviewMode}
            title={isPreviewMode ? 'Pause preview' : 'Preview 22s clip'}
            className={`folio-btn inline-flex min-h-[42px] min-w-[42px] items-center justify-center rounded-xl px-2.5 py-2 cursor-pointer ${
              isPreviewMode
                ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                : 'border-[#cfc8b9] bg-[#fcfbf8] text-[#1c241e] hover:bg-[#efebe1] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0] dark:hover:bg-[#252c28]'
            }`}
          >
            <Headphones className="h-4 w-4" strokeWidth={2.35} />
          </button>

          {state.currentTrack && (() => {
            const current = state.currentTrack;
            const isOffline = state.downloadedIds.includes(current.id);
            const dlPct = state.downloadingMap[current.id];
            const isDl = dlPct !== undefined;
            return (
              <>
                <button
                  type="button"
                  disabled={isDl}
                  onClick={() => {
                    if (isOffline) {
                      void musicEngine.removeDownload(current.id);
                    } else {
                      void musicEngine.downloadTrack(current);
                    }
                  }}
                  aria-label={
                    isOffline
                      ? `Remove offline download for ${current.title}`
                      : `Download ${current.title}`
                  }
                  title={isOffline ? 'Saved offline — click to remove' : 'Download offline (0 data)'}
                  className={`folio-btn inline-flex min-h-[42px] min-w-[42px] items-center justify-center rounded-xl px-2.5 py-2 cursor-pointer disabled:opacity-65 ${
                    isOffline
                      ? 'border-[#8fae9a] bg-[#dce8df] text-[#163626] dark:border-[#3c5947] dark:bg-[#203026] dark:text-[#b8cfc0]'
                      : 'border-[#cfc8b9] bg-[#fcfbf8] text-[#1c241e] hover:bg-[#efebe1] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0] dark:hover:bg-[#252c28]'
                  }`}
                >
                  {isDl ? (
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.4} />
                  ) : isOffline ? (
                    <Check className="h-4 w-4" strokeWidth={2.5} />
                  ) : (
                    <Download className="h-4 w-4" strokeWidth={2.4} />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => musicEngine.next()}
                  aria-label="Next song"
                  title="Next song"
                  className="folio-btn inline-flex min-h-[42px] min-w-[42px] items-center justify-center rounded-xl border-[#cfc8b9] bg-[#fcfbf8] px-2.5 py-2 text-[#1c241e] hover:bg-[#efebe1] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0] dark:hover:bg-[#252c28] cursor-pointer"
                >
                  <SkipForward className="h-4 w-4" strokeWidth={2.4} />
                </button>
              </>
            );
          })()}

          <button
            type="button"
            data-active={state.shuffle && state.isPlaying}
            onClick={() => {
              const fallbackToAll =
                (state.genreFilter === 'Favorites' && state.favoriteIds.length === 0) ||
                (state.genreFilter === 'Saved Genres' && state.savedGenres.length === 0);
              musicEngine.playShuffleMix(fallbackToAll ? 'All' : state.genreFilter);
            }}
            aria-label="Shuffle music mix"
            className={`folio-btn inline-flex min-h-[42px] items-center gap-2 rounded-xl px-3.5 py-2 text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap ${
              state.shuffle && state.isPlaying
                ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                : 'border-[#cfc8b9] bg-[#fcfbf8] text-[#1c241e] hover:bg-[#efebe1] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0] dark:hover:bg-[#252c28]'
            }`}
          >
            <Shuffle className="h-4 w-4" strokeWidth={2.3} />
            <span>Shuffle</span>
          </button>

          <button
            type="button"
            onClick={onGoToFullPlayer}
            className="folio-btn inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border-[#cfc8b9] bg-[#fcfbf8] px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#1a3b2b] hover:bg-[#e8f0eb] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#b8cfc0] dark:hover:bg-[#1f2b24] cursor-pointer whitespace-nowrap"
          >
            <span>Full Player</span>
            <ArrowDownRight className="h-4 w-4" strokeWidth={2.3} />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      role="region"
      aria-label="Bookshelf music player controls"
      className="mx-auto flex max-w-4xl flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
    >
      <button
        type="button"
        onClick={onGoToFullPlayer}
        title="Jump to Full Music Library"
        className="folio-wood-search flex min-w-0 flex-1 items-center gap-3 rounded-xl px-3.5 py-2 text-left transition-opacity hover:opacity-95 cursor-pointer"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#2d1805]/14 text-[#2d1805] dark:bg-white/10 dark:text-[#efe7da]">
          {state.isLoading ? (
            <Loader2 className="h-5 w-5 animate-spin" strokeWidth={2.4} />
          ) : (
            <Music className="h-5 w-5" strokeWidth={2.4} />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm sm:text-base font-semibold text-[#241203] dark:text-[#f2eae0]">
            {displayTrack ? displayTrack.title : 'Music Mix & Classical'}
          </p>
          <p className="truncate text-xs sm:text-sm font-medium text-[#3b2007]/85 dark:text-[#cfc4b4]/85">
            {subtitle}
          </p>
        </div>
      </button>

      <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
        <button
          type="button"
          onClick={handleTogglePlayOrPreview}
          aria-label={isPreviewMode || state.isPlaying ? 'Pause music' : 'Play music'}
          className="folio-wood-btn inline-flex min-h-[42px] items-center gap-2 rounded-lg px-3.5 py-2 text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap"
        >
          {state.isLoading || state.previewLoading ? (
            <Loader2 className="h-[18px] w-[18px] animate-spin" strokeWidth={2.4} />
          ) : isPreviewMode || state.isPlaying ? (
            <Pause className="h-[18px] w-[18px] fill-current" strokeWidth={2.4} />
          ) : (
            <Play className="h-[18px] w-[18px] fill-current" strokeWidth={2.4} />
          )}
          <span>{isPreviewMode || state.isPlaying ? 'Pause' : 'Play'}</span>
        </button>

        <button
          type="button"
          onClick={handleTogglePreviewHere}
          aria-label={isPreviewMode ? 'Pause preview' : 'Preview 22s clip'}
          aria-pressed={isPreviewMode}
          data-active={isPreviewMode}
          title={isPreviewMode ? 'Pause preview' : 'Preview 22s clip'}
          className="folio-wood-btn inline-flex min-h-[42px] min-w-[42px] items-center justify-center rounded-lg px-2.5 py-2 text-xs sm:text-sm font-semibold cursor-pointer"
        >
          <Headphones className="h-[18px] w-[18px]" strokeWidth={2.4} />
        </button>

        {state.currentTrack && (() => {
          const current = state.currentTrack;
          const isOffline = state.downloadedIds.includes(current.id);
          const dlPct = state.downloadingMap[current.id];
          const isDl = dlPct !== undefined;
          return (
            <>
              <button
                type="button"
                disabled={isDl}
                onClick={() => {
                  if (isOffline) {
                    void musicEngine.removeDownload(current.id);
                  } else {
                    void musicEngine.downloadTrack(current);
                  }
                }}
                aria-label={
                  isOffline
                    ? `Remove offline download for ${current.title}`
                    : `Download ${current.title}`
                }
                title={isOffline ? 'Saved offline — click to remove' : 'Download offline (0 data)'}
                data-active={isOffline}
                className="folio-wood-btn inline-flex min-h-[42px] min-w-[42px] items-center justify-center rounded-lg px-2.5 py-2 text-xs sm:text-sm font-semibold cursor-pointer disabled:opacity-65"
              >
                {isDl ? (
                  <Loader2 className="h-[18px] w-[18px] animate-spin" strokeWidth={2.4} />
                ) : isOffline ? (
                  <Check className="h-[18px] w-[18px]" strokeWidth={2.6} />
                ) : (
                  <Download className="h-[18px] w-[18px]" strokeWidth={2.4} />
                )}
              </button>
              <button
                type="button"
                onClick={() => musicEngine.next()}
                aria-label="Next song"
                title="Next song"
                className="folio-wood-btn inline-flex min-h-[42px] min-w-[42px] items-center justify-center rounded-lg px-2.5 py-2 text-xs sm:text-sm font-semibold cursor-pointer"
              >
                <SkipForward className="h-[18px] w-[18px]" strokeWidth={2.4} />
              </button>
            </>
          );
        })()}

        <button
          type="button"
          data-active={state.shuffle && state.isPlaying}
          onClick={() => {
            const fallbackToAll =
              (state.genreFilter === 'Favorites' && state.favoriteIds.length === 0) ||
              (state.genreFilter === 'Saved Genres' && state.savedGenres.length === 0);
            musicEngine.playShuffleMix(fallbackToAll ? 'All' : state.genreFilter);
          }}
          aria-label="Shuffle music mix"
          className="folio-wood-btn inline-flex min-h-[42px] items-center gap-2 rounded-lg px-3.5 py-2 text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap"
        >
          <Shuffle className="h-[18px] w-[18px]" strokeWidth={2.4} />
          <span>Shuffle</span>
        </button>

        <button
          type="button"
          onClick={onGoToFullPlayer}
          className="folio-wood-btn inline-flex min-h-[42px] items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap"
        >
          <span>Full Player</span>
          <ArrowDownRight className="h-[18px] w-[18px]" strokeWidth={2.4} />
        </button>
      </div>
    </div>
  );
}
