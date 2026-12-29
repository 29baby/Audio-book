import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Download,
  Headphones,
  Heart,
  ListPlus,
  ListStart,
  Loader2,
  MoreHorizontal,
  Music,
  Pause,
  Play,
  Plus,
  Share,
  Shuffle,
} from 'lucide-react';
import { type MusicTrack } from '../data/musicCatalog';
import { musicEngine, type MusicPlayerState } from '../services/musicEngine';
import { shareOfflineTrackToFiles } from '../services/musicOfflineStore';
import {
  orderArtistTracksWithLikesFirst,
  type ArtistProfile,
} from '../utils/musicArtists';
import { SongCoverThumb } from './SongCoverThumb';
import { SongOptionsSheet } from './SongOptionsSheet';

interface ArtistMosaicThumbProps {
  profile: ArtistProfile;
  trackById: Map<string, MusicTrack>;
  className?: string;
}

/**
 * Displays up to 4 real song covers in a crisp 2×2 editorial mosaic,
 * or a single cover / quiet music-note frame if fewer covers exist.
 */
export function ArtistMosaicThumb({
  profile,
  trackById,
  className = 'h-16 w-16 rounded-xl',
}: ArtistMosaicThumbProps) {
  const coverTracks = useMemo(
    () =>
      profile.coverTrackIds
        .map((id) => trackById.get(id))
        .filter((t): t is MusicTrack => Boolean(t)),
    [profile.coverTrackIds, trackById]
  );

  if (coverTracks.length === 0) {
    return (
      <span
        className={`flex shrink-0 items-center justify-center bg-[#ebe6da] text-[#5e6760] dark:bg-[#222925] dark:text-[#96a099] ${className}`}
        aria-hidden="true"
      >
        <Music className="h-[40%] w-[40%]" strokeWidth={1.8} />
      </span>
    );
  }

  if (coverTracks.length < 4) {
    return (
      <SongCoverThumb
        track={coverTracks[0]}
        className={`${className} ring-1 ring-black/10 dark:ring-white/10`}
      />
    );
  }

  return (
    <span
      className={`grid shrink-0 grid-cols-2 grid-rows-2 overflow-hidden bg-[#ebe6da] ring-1 ring-black/10 dark:bg-[#222925] dark:ring-white/10 ${className}`}
      aria-hidden="true"
    >
      {coverTracks.slice(0, 4).map((track) => (
        <SongCoverThumb key={track.id} track={track} className="h-full w-full rounded-none" />
      ))}
    </span>
  );
}

interface ArtistProfileViewProps {
  profile: ArtistProfile;
  playerState: MusicPlayerState;
  trackById: Map<string, MusicTrack>;
  onBack?: () => void;
  backLabel?: string;
  compact?: boolean;
  onOpenLibraryArtists?: () => void;
}

export function ArtistProfileView({
  profile,
  playerState,
  trackById,
  onBack,
  backLabel = 'All artists',
  compact = false,
  onOpenLibraryArtists,
}: ArtistProfileViewProps) {
  const [sharingTrackId, setSharingTrackId] = useState<string | null>(null);
  const [queueNotice, setQueueNotice] = useState<string | null>(null);
  const [sheetTrack, setSheetTrack] = useState<MusicTrack | null>(null);

  const longPressTimerRef = useRef<number | null>(null);
  const pressOriginRef = useRef<{ x: number; y: number } | null>(null);
  const suppressClickUntilRef = useRef(0);

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
      }
    };
  }, []);

  const cancelLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    pressOriginRef.current = null;
  };

  const getSongLongPressProps = (track: MusicTrack) => ({
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest('[data-action-btn="true"], input, a')) return;
      cancelLongPress();
      pressOriginRef.current = { x: e.clientX, y: e.clientY };
      longPressTimerRef.current = window.setTimeout(() => {
        longPressTimerRef.current = null;
        pressOriginRef.current = null;
        suppressClickUntilRef.current = Date.now() + 600;
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate(14);
        }
        setSheetTrack(track);
      }, 420);
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      if (longPressTimerRef.current === null || !pressOriginRef.current) return;
      const dx = e.clientX - pressOriginRef.current.x;
      const dy = e.clientY - pressOriginRef.current.y;
      if (Math.hypot(dx, dy) > 10) {
        cancelLongPress();
      }
    },
    onPointerUp: cancelLongPress,
    onPointerCancel: cancelLongPress,
    onContextMenu: (e: React.MouseEvent<HTMLElement>) => {
      e.preventDefault();
      setSheetTrack(track);
    },
  });

  const showNotice = (msg: string) => {
    setQueueNotice(msg);
    window.setTimeout(() => {
      setQueueNotice((prev) => (prev === msg ? null : prev));
    }, 3000);
  };

  const favoriteIdSet = useMemo(
    () => new Set(playerState.favoriteIds),
    [playerState.favoriteIds]
  );
  const downloadedIdSet = useMemo(
    () => new Set(playerState.downloadedIds),
    [playerState.downloadedIds]
  );
  const isSaved = useMemo(
    () => playerState.savedArtists.includes(profile.key),
    [playerState.savedArtists, profile.key]
  );

  const { liked, rest, combined } = useMemo(
    () => orderArtistTracksWithLikesFirst(profile.tracks, playerState.favoriteIds),
    [profile.tracks, playerState.favoriteIds]
  );

  const isArtistPreviewActive = Boolean(
    playerState.previewTrack &&
      (playerState.previewPlaying || playerState.previewLoading) &&
      combined.some((t) => t.id === playerState.previewTrack?.id)
  );

  const handleTogglePreviewArtist = () => {
    if (isArtistPreviewActive) {
      musicEngine.pausePreview();
      return;
    }
    if (combined.length === 0) return;
    const candidates = combined.filter((t) => t.id !== playerState.previewTrack?.id);
    const pool = candidates.length > 0 ? candidates : combined;
    const picked = pool[Math.floor(Math.random() * pool.length)] ?? pool[0];
    if (picked) {
      void musicEngine.startPreview(picked);
    }
  };

  const handleShareOffline = async (track: MusicTrack) => {
    if (sharingTrackId) return;
    setSharingTrackId(track.id);
    try {
      await shareOfflineTrackToFiles(track);
    } finally {
      setSharingTrackId(null);
    }
  };

  const renderTrackRow = (track: MusicTrack, index: number, pinnedLiked: boolean) => {
    const isCurrent = playerState.currentTrack?.id === track.id;
    const isThisPlaying = isCurrent && playerState.isPlaying;
    const isRowPreviewTarget = playerState.previewTrack?.id === track.id;
    const isRowPreviewPlaying = isRowPreviewTarget && playerState.previewPlaying;
    const isRowPreviewLoading = isRowPreviewTarget && playerState.previewLoading;
    const isFav = favoriteIdSet.has(track.id);
    const isOffline = downloadedIdSet.has(track.id);
    const dlPct = playerState.downloadingMap[track.id];
    const isDl = dlPct !== undefined;

    return (
      <div
        key={`${pinnedLiked ? 'liked' : 'song'}-${track.id}`}
        {...getSongLongPressProps(track)}
        className={`group flex select-none items-center gap-2 transition-colors ${
          compact ? 'px-1' : 'px-4 sm:px-6'
        } ${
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
          onClick={(e) => {
            if (Date.now() < suppressClickUntilRef.current) {
              e.preventDefault();
              e.stopPropagation();
              return;
            }
            if (isCurrent) {
              musicEngine.togglePlayPause();
            } else {
              musicEngine.playArtistMix(profile.key, {
                shuffle: false,
                startTrackId: track.id,
              });
            }
          }}
          className="flex min-w-0 flex-1 items-center gap-3 py-2.5 text-left cursor-pointer"
        >
          <span
            className={`flex h-6 w-6 shrink-0 items-center justify-center text-xs tabular-nums ${
              isCurrent || isRowPreviewPlaying
                ? 'text-[#1a3b2b] dark:text-[#b8cfc0]'
                : 'text-[#838c85] dark:text-[#768079]'
            }`}
          >
            {isCurrent && playerState.isLoading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : isThisPlaying ? (
              <Pause className="h-3.5 w-3.5 fill-current" />
            ) : isCurrent ? (
              <Play className="h-3.5 w-3.5 fill-current translate-x-[0.5px]" />
            ) : (
              index + 1
            )}
          </span>

          <SongCoverThumb
            track={track}
            className={`${
              compact ? 'h-9 w-9' : 'h-10 w-10'
            } rounded-lg ring-1 ring-black/10 dark:ring-white/10`}
          />

          <div className="min-w-0 flex-1">
            <p
              className={`truncate text-base ${
                isCurrent || isRowPreviewPlaying
                  ? 'font-bold text-[#163626] dark:text-[#cde3d5]'
                  : 'font-semibold text-[#171c19] dark:text-[#eae7e0]'
              }`}
            >
              {track.title}
            </p>
            <p className="truncate text-sm text-[#616a63] dark:text-[#98a29b] tabular-nums">
              {track.artist}
              {isOffline && ' · Offline'}
            </p>
          </div>
        </button>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            data-action-btn="true"
            onClick={() => {
              musicEngine.playNext(track);
              showNotice(`Playing next: ${track.title}`);
            }}
            aria-label={`Play ${track.title} next`}
            title="Play Next"
            className="flex h-10 w-10 items-center justify-center rounded-xl text-[#5e6860] hover:bg-[#e5dfd3] hover:text-[#1a3b2b] dark:text-[#9aa49d] dark:hover:bg-[#2a322d] dark:hover:text-[#b8cfc0] cursor-pointer transition-colors"
          >
            <ListStart className="h-4 w-4" strokeWidth={2.2} />
          </button>

          <button
            type="button"
            data-action-btn="true"
            onClick={() => {
              musicEngine.addToQueue(track);
              showNotice(`Added to queue: ${track.title}`);
            }}
            aria-label={`Add ${track.title} to queue`}
            title="Add to Queue"
            className="flex h-10 w-10 items-center justify-center rounded-xl text-[#5e6860] hover:bg-[#e5dfd3] hover:text-[#1a3b2b] dark:text-[#9aa49d] dark:hover:bg-[#2a322d] dark:hover:text-[#b8cfc0] cursor-pointer transition-colors"
          >
            <ListPlus className="h-4 w-4" strokeWidth={2.2} />
          </button>

          {!track.youtubeId && (
            <>
              <button
                type="button"
                data-action-btn="true"
                onClick={() => void musicEngine.togglePreview(track)}
                aria-label={
                  isRowPreviewPlaying
                    ? `Pause preview for ${track.title}`
                    : `Preview ${track.title}`
                }
                aria-pressed={isRowPreviewPlaying}
                className={`hidden sm:flex h-10 w-10 items-center justify-center rounded-xl cursor-pointer transition-colors ${
                  isRowPreviewPlaying || isRowPreviewLoading
                    ? 'bg-[#dde8e0] text-[#1a3b2b] dark:bg-[#27382d] dark:text-[#b8cfc0]'
                    : 'text-[#6c756e] hover:bg-[#e5dfd3] hover:text-[#1a3b2b] dark:text-[#9aa49d] dark:hover:bg-[#2a322d] dark:hover:text-[#b8cfc0]'
                }`}
              >
                {isRowPreviewLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : isRowPreviewPlaying ? (
                  <Pause className="h-4 w-4 fill-current" />
                ) : (
                  <Headphones className="h-4 w-4" strokeWidth={2.1} />
                )}
              </button>

              <button
                type="button"
                data-action-btn="true"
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
                className={`flex h-10 min-w-[40px] items-center justify-center rounded-xl px-1.5 text-xs font-medium tabular-nums cursor-pointer transition-colors ${
                  isOffline
                    ? 'text-[#1a3b2b] dark:text-[#b8cfc0] hover:bg-[#efe0e0] hover:text-[#7c2828] dark:hover:bg-[#332020] dark:hover:text-[#efb8b8]'
                    : isDl
                    ? 'text-[#1a3b2b] dark:text-[#b8cfc0]'
                    : 'text-[#6c756e] hover:bg-[#e5dfd3] hover:text-[#1a3b2b] dark:text-[#9aa49d] dark:hover:bg-[#2a322d] dark:hover:text-[#b8cfc0]'
                }`}
              >
                {isDl ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : isOffline ? (
                  <Check className="h-4 w-4" strokeWidth={2.4} />
                ) : (
                  <Download className="h-4 w-4" strokeWidth={2.1} />
                )}
              </button>

              {isOffline && (
                <button
                  type="button"
                  data-action-btn="true"
                  disabled={sharingTrackId === track.id}
                  onClick={() => void handleShareOffline(track)}
                  aria-label={`Share ${track.title} to save in Files`}
                  className="flex h-10 w-10 items-center justify-center rounded-xl text-[#1a3b2b] hover:bg-[#e5dfd3] disabled:opacity-60 dark:text-[#b8cfc0] dark:hover:bg-[#2a322d] cursor-pointer transition-colors"
                >
                  {sharingTrackId === track.id ? (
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
            data-action-btn="true"
            onClick={() => musicEngine.toggleFavorite(track.id)}
            aria-label={
              isFav
                ? `Remove ${track.title} from favorites`
                : `Add ${track.title} to favorites`
            }
            aria-pressed={isFav}
            className={`flex h-10 w-10 items-center justify-center rounded-xl cursor-pointer transition-colors ${
              isFav
                ? 'text-[#6d2c3a] dark:text-[#e2b4bd]'
                : 'text-[#6c756e] hover:bg-[#e5dfd3] hover:text-[#6d2c3a] dark:text-[#9aa49d] dark:hover:bg-[#2a322d] dark:hover:text-[#e2b4bd]'
            }`}
          >
            <Heart
              className={`h-4 w-4 ${isFav ? 'fill-current' : ''}`}
              strokeWidth={2.1}
            />
          </button>

          <button
            type="button"
            data-action-btn="true"
            onClick={() => setSheetTrack(track)}
            aria-label={`More options for ${track.title}`}
            title="More options"
            className="flex h-10 w-10 items-center justify-center rounded-xl text-[#5e6860] hover:bg-[#e5dfd3] hover:text-[#121614] dark:text-[#9aa49d] dark:hover:bg-[#2a322d] dark:hover:text-[#f0ede6] cursor-pointer transition-colors"
          >
            <MoreHorizontal className="h-4 w-4" strokeWidth={2.2} />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="flex min-w-0 flex-col">
      {/* Header */}
      <div
        className={`space-y-4 border-b border-[#e5dfd3] dark:border-[#272e29] ${
          compact ? 'pb-4' : 'px-5 py-5 sm:px-7 sm:py-6'
        }`}
      >
        {(onBack || onOpenLibraryArtists) && (
          <div className="flex items-center justify-between gap-2">
            {onBack ? (
              <button
                type="button"
                onClick={onBack}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5c655e] hover:text-[#121614] dark:text-[#98a29b] dark:hover:text-[#eae7e0] cursor-pointer transition-colors"
              >
                <ArrowLeft className="h-3.5 w-3.5" strokeWidth={2.2} />
                {backLabel}
              </button>
            ) : (
              <span />
            )}
            {onOpenLibraryArtists && (
              <button
                type="button"
                onClick={onOpenLibraryArtists}
                className="text-xs font-medium text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer"
              >
                Browse all artists
              </button>
            )}
          </div>
        )}

        <div className="flex items-start gap-4">
          <ArtistMosaicThumb
            profile={profile}
            trackById={trackById}
            className={compact ? 'h-14 w-14 rounded-lg' : 'h-20 w-20 sm:h-24 sm:w-24 rounded-xl'}
          />

          <div className="min-w-0 flex-1 space-y-1.5">
            <h3
              className={`font-display font-semibold tracking-tight text-[#121614] dark:text-[#f2efe9] text-balance ${
                compact ? 'text-xl leading-tight' : 'text-2xl sm:text-3xl leading-tight'
              }`}
            >
              {profile.name}
            </h3>
            <p className="text-xs sm:text-sm text-[#616b63] dark:text-[#98a29b] tabular-nums">
              {profile.trackCount} {profile.trackCount === 1 ? 'song' : 'songs'}
              {liked.length > 0 && ` · ${liked.length} liked`}
              {profile.genres.length > 0 && ` · ${profile.genres.slice(0, 2).join(', ')}`}
            </p>
          </div>
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={() => musicEngine.playArtistMix(profile.key, { shuffle: false })}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#1a3b2b] px-5 py-2 text-sm font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:bg-[#b8cfc0] dark:text-[#141f19] dark:hover:bg-[#a6c2af] cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          >
            <Play className="h-4 w-4 fill-current" />
            Play
          </button>

          <button
            type="button"
            onClick={() => musicEngine.playArtistMix(profile.key, { shuffle: true })}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#e8efe9] px-4 py-2 text-sm font-semibold text-[#163626] hover:bg-[#dae6dc] dark:bg-[#233229] dark:text-[#c7dfd0] dark:hover:bg-[#2b3e32] cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          >
            <Shuffle className="h-4 w-4" strokeWidth={2.2} />
            Shuffle
          </button>

          <button
            type="button"
            onClick={() => {
              musicEngine.addManyToQueue(combined);
              showNotice(`Added ${profile.name} (${combined.length} songs) to queue`);
            }}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#c6bfb0] bg-transparent px-4 py-2 text-sm font-semibold text-[#2b342e] hover:bg-[#efebe2] dark:border-[#343c36] dark:text-[#d6dbd7] dark:hover:bg-[#252c28] cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          >
            <ListPlus className="h-4 w-4" strokeWidth={2.2} />
            Add to Queue
          </button>

          <button
            type="button"
            onClick={handleTogglePreviewArtist}
            aria-pressed={isArtistPreviewActive}
            className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
              isArtistPreviewActive
                ? 'bg-[#e6eee8] text-[#163626] dark:bg-[#233229] dark:text-[#c7dfd0]'
                : 'text-[#556058] hover:bg-[#efebe2] hover:text-[#121614] dark:text-[#9fa8a1] dark:hover:bg-[#262d28] dark:hover:text-[#eae7e0]'
            }`}
          >
            {isArtistPreviewActive ? (
              <Pause className="h-4 w-4 fill-current" />
            ) : (
              <Headphones className="h-4 w-4" strokeWidth={2.1} />
            )}
            {isArtistPreviewActive ? 'Pause' : 'Preview'}
          </button>

          <button
            type="button"
            onClick={() => musicEngine.toggleSavedArtist(profile.key)}
            aria-pressed={isSaved}
            title="Save this artist to mix and play together with other saved artists and genres"
            className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 py-2 text-sm font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
              isSaved
                ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] hover:bg-[#122a1e] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                : 'border-[#c6bfb0] bg-transparent text-[#2b342e] hover:bg-[#efebe2] dark:border-[#343c36] dark:text-[#d6dbd7] dark:hover:bg-[#252c28]'
            }`}
          >
            {isSaved ? (
              <Check className="h-4 w-4" strokeWidth={2.4} />
            ) : (
              <Plus className="h-4 w-4" strokeWidth={2.4} />
            )}
            {isSaved ? 'Saved' : 'Save artist'}
          </button>
        </div>

        {queueNotice && (
          <p
            role="status"
            className="text-sm font-semibold text-[#1a3b2b] dark:text-[#b8cfc0]"
          >
            {queueNotice}
          </p>
        )}
      </div>

      {/* Tracklist with liked songs pinned on top */}
      <div
        className={
          compact
            ? 'divide-y divide-[#ece7dc] dark:divide-[#242b26]'
            : 'divide-y divide-[#ece7dc] dark:divide-[#242b26]'
        }
      >
        {liked.length > 0 && (
          <>
            <div
              className={`flex items-center justify-between pt-3.5 pb-1.5 ${
                compact ? 'px-1' : 'px-5 sm:px-7'
              }`}
            >
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#6d2c3a] dark:text-[#e2b4bd]">
                <Heart className="h-3 w-3 fill-current" />
                Liked by you · {liked.length}
              </span>
            </div>
            {liked.map((track, idx) => renderTrackRow(track, idx, true))}
          </>
        )}

        {rest.length > 0 && (
          <>
            <div
              className={`flex items-center justify-between pt-4 pb-1.5 ${
                compact ? 'px-1' : 'px-5 sm:px-7'
              }`}
            >
              <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#6b746d] dark:text-[#869089]">
                {liked.length > 0 ? `More songs · ${rest.length}` : `All songs · ${rest.length}`}
              </span>
            </div>
            {rest.map((track, idx) => renderTrackRow(track, idx, false))}
          </>
        )}
      </div>

      <SongOptionsSheet
        track={sheetTrack}
        playerState={playerState}
        sharingTrackId={sharingTrackId}
        onClose={() => setSheetTrack(null)}
        onPlayNow={(t) => {
          if (playerState.currentTrack?.id === t.id) {
            musicEngine.togglePlayPause();
          } else {
            musicEngine.playArtistMix(profile.key, {
              shuffle: false,
              startTrackId: t.id,
            });
          }
        }}
        onPlayNext={(t) => {
          musicEngine.playNext(t);
          showNotice(`Playing next: ${t.title}`);
        }}
        onAddToQueue={(t) => {
          musicEngine.addToQueue(t);
          showNotice(`Added to queue: ${t.title}`);
        }}
        onToggleFavorite={(t) => musicEngine.toggleFavorite(t.id)}
        onTogglePreview={(t) => void musicEngine.togglePreview(t)}
        onToggleDownload={(t) => {
          if (downloadedIdSet.has(t.id)) void musicEngine.removeDownload(t.id);
          else void musicEngine.downloadTrack(t);
        }}
        onShareOffline={(t) => void handleShareOffline(t)}
      />
    </div>
  );
}
