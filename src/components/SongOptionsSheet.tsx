import { useEffect } from 'react';
import {
  Check,
  Download,
  Headphones,
  Heart,
  ListPlus,
  ListStart,
  Loader2,
  Pause,
  Play,
  Plus,
  Share,
  UserRound,
  X,
} from 'lucide-react';
import type { MusicTrack } from '../data/musicCatalog';
import type { MusicPlayerState } from '../services/musicEngine';
import { getPrimaryArtistProfileForTrack } from '../utils/musicArtists';
import { SongCoverThumb } from './SongCoverThumb';

interface SongOptionsSheetProps {
  track: MusicTrack | null;
  playerState: MusicPlayerState;
  sharingTrackId: string | null;
  onClose: () => void;
  onPlayNow: (track: MusicTrack) => void;
  onPlayNext: (track: MusicTrack) => void;
  onAddToQueue: (track: MusicTrack) => void;
  onToggleFavorite: (track: MusicTrack) => void;
  onTogglePreview: (track: MusicTrack) => void;
  onToggleDownload: (track: MusicTrack) => void;
  onShareOffline: (track: MusicTrack) => void;
  onOpenArtist?: (artistKey: string) => void;
  onToggleSaveArtistOrGenre?: (track: MusicTrack) => void;
}

export function SongOptionsSheet({
  track,
  playerState,
  sharingTrackId,
  onClose,
  onPlayNow,
  onPlayNext,
  onAddToQueue,
  onToggleFavorite,
  onTogglePreview,
  onToggleDownload,
  onShareOffline,
  onOpenArtist,
  onToggleSaveArtistOrGenre,
}: SongOptionsSheetProps) {
  useEffect(() => {
    if (!track) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [track, onClose]);

  if (!track) return null;

  const isCurrent = playerState.currentTrack?.id === track.id;
  const isPlaying = isCurrent && playerState.isPlaying;
  const isFav = playerState.favoriteIds.includes(track.id);
  const isOffline = playerState.downloadedIds.includes(track.id);
  const dlPct = playerState.downloadingMap[track.id];
  const isDl = dlPct !== undefined;
  const isPreviewTarget = playerState.previewTrack?.id === track.id;
  const isPreviewPlaying = isPreviewTarget && playerState.previewPlaying;
  const isPreviewLoading = isPreviewTarget && playerState.previewLoading;
  const artistProfile = getPrimaryArtistProfileForTrack(track);
  const isSavedMix = artistProfile
    ? playerState.savedArtists.includes(artistProfile.key)
    : playerState.savedGenres.includes(track.genre);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Song options for ${track.title}`}
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 backdrop-blur-[2px] sm:items-center sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-t-3xl border border-[#d6cfc0] bg-[#fcfbf8] p-4 pb-7 shadow-[0_24px_60px_rgba(0,0,0,0.35)] sm:rounded-3xl sm:pb-5 dark:border-[#323a34] dark:bg-[#171c19]"
      >
        {/* Drag affordance handle on mobile */}
        <div
          aria-hidden="true"
          className="mx-auto mb-3 h-1.5 w-11 rounded-full bg-[#d3ccbd] sm:hidden dark:bg-[#343d37]"
        />

        {/* Track Header */}
        <div className="flex items-center gap-3.5 border-b border-[#e8e2d5] pb-4 dark:border-[#272e29]">
          <SongCoverThumb
            track={track}
            className="h-14 w-14 shrink-0 rounded-xl ring-1 ring-black/10 dark:ring-white/10"
          />
          <div className="min-w-0 flex-1">
            <h3 className="truncate font-magazine text-xl sm:text-2xl font-extrabold tracking-[-0.028em] text-[#121614] dark:text-[#f2efe9]">
              {track.title}
            </h3>
            <p className="truncate text-sm sm:text-base font-medium text-[#525c55] dark:text-[#a2aba4]">
              {track.artist}
            </p>
            <p className="truncate text-xs font-medium text-[#758078] dark:text-[#869089]">
              {track.genre}
              {isOffline && ' · Saved Offline'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close options"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[#5c665f] hover:bg-[#efeae0] dark:text-[#98a29b] dark:hover:bg-[#252d28] cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Actions */}
        <div className="mt-2 max-h-[65vh] overflow-y-auto space-y-1">
          <button
            type="button"
            onClick={() => {
              onPlayNow(track);
              onClose();
            }}
            className="flex w-full min-h-[48px] items-center gap-3.5 rounded-2xl px-3.5 py-2.5 text-left text-base font-semibold text-[#121614] hover:bg-[#efeae0] dark:text-[#f0ede6] dark:hover:bg-[#232b26] cursor-pointer"
          >
            {isPlaying ? (
              <Pause className="h-5 w-5 text-[#1a3b2b] dark:text-[#b8cfc0]" />
            ) : (
              <Play className="h-5 w-5 text-[#1a3b2b] dark:text-[#b8cfc0]" />
            )}
            <span>{isPlaying ? 'Pause Song' : 'Play Now'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onPlayNext(track);
              onClose();
            }}
            className="flex w-full min-h-[48px] items-center gap-3.5 rounded-2xl px-3.5 py-2.5 text-left text-base font-semibold text-[#121614] hover:bg-[#efeae0] dark:text-[#f0ede6] dark:hover:bg-[#232b26] cursor-pointer"
          >
            <ListStart className="h-5 w-5 text-[#1a3b2b] dark:text-[#b8cfc0]" />
            <span>Play Next</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onAddToQueue(track);
              onClose();
            }}
            className="flex w-full min-h-[48px] items-center gap-3.5 rounded-2xl px-3.5 py-2.5 text-left text-base font-semibold text-[#121614] hover:bg-[#efeae0] dark:text-[#f0ede6] dark:hover:bg-[#232b26] cursor-pointer"
          >
            <ListPlus className="h-5 w-5 text-[#1a3b2b] dark:text-[#b8cfc0]" />
            <span>Add to Queue</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onToggleFavorite(track);
              onClose();
            }}
            className="flex w-full min-h-[48px] items-center gap-3.5 rounded-2xl px-3.5 py-2.5 text-left text-base font-semibold text-[#121614] hover:bg-[#efeae0] dark:text-[#f0ede6] dark:hover:bg-[#232b26] cursor-pointer"
          >
            <Heart
              className={`h-5 w-5 ${
                isFav
                  ? 'fill-current text-[#7c2939] dark:text-[#eab7c0]'
                  : 'text-[#5c665f] dark:text-[#98a29b]'
              }`}
            />
            <span>{isFav ? 'Remove from Favorites' : 'Like / Add to Favorites'}</span>
          </button>

          {!track.youtubeId && (
            <>
              <button
                type="button"
                onClick={() => {
                  onTogglePreview(track);
                  onClose();
                }}
                className="flex w-full min-h-[48px] items-center gap-3.5 rounded-2xl px-3.5 py-2.5 text-left text-base font-semibold text-[#121614] hover:bg-[#efeae0] dark:text-[#f0ede6] dark:hover:bg-[#232b26] cursor-pointer"
              >
                {isPreviewLoading ? (
                  <Loader2 className="h-5 w-5 animate-spin text-[#1a3b2b] dark:text-[#b8cfc0]" />
                ) : isPreviewPlaying ? (
                  <Pause className="h-5 w-5 text-[#1a3b2b] dark:text-[#b8cfc0]" />
                ) : (
                  <Headphones className="h-5 w-5 text-[#5c665f] dark:text-[#98a29b]" />
                )}
                <span>{isPreviewPlaying ? 'Pause 22s Preview' : 'Play 22s Preview'}</span>
              </button>

              <button
                type="button"
                disabled={isDl}
                onClick={() => {
                  onToggleDownload(track);
                  onClose();
                }}
                className="flex w-full min-h-[48px] items-center gap-3.5 rounded-2xl px-3.5 py-2.5 text-left text-base font-semibold text-[#121614] hover:bg-[#efeae0] disabled:opacity-60 dark:text-[#f0ede6] dark:hover:bg-[#232b26] cursor-pointer"
              >
                {isDl ? (
                  <Loader2 className="h-5 w-5 animate-spin text-[#1a3b2b] dark:text-[#b8cfc0]" />
                ) : isOffline ? (
                  <Check className="h-5 w-5 text-[#1a3b2b] dark:text-[#b8cfc0]" />
                ) : (
                  <Download className="h-5 w-5 text-[#5c665f] dark:text-[#98a29b]" />
                )}
                <span>
                  {isDl
                    ? `Downloading${dlPct >= 0 ? ` ${dlPct}%` : '...'}`
                    : isOffline
                    ? 'Remove Offline Copy'
                    : 'Download Offline'}
                </span>
              </button>

              {isOffline && (
                <button
                  type="button"
                  disabled={sharingTrackId === track.id}
                  onClick={() => {
                    onShareOffline(track);
                    onClose();
                  }}
                  className="flex w-full min-h-[48px] items-center gap-3.5 rounded-2xl px-3.5 py-2.5 text-left text-base font-semibold text-[#121614] hover:bg-[#efeae0] disabled:opacity-60 dark:text-[#f0ede6] dark:hover:bg-[#232b26] cursor-pointer"
                >
                  <Share className="h-5 w-5 text-[#5c665f] dark:text-[#98a29b]" />
                  <span>Save / Share Audio File</span>
                </button>
              )}
            </>
          )}

          {onToggleSaveArtistOrGenre && (
            <button
              type="button"
              onClick={() => {
                onToggleSaveArtistOrGenre(track);
                onClose();
              }}
              className="flex w-full min-h-[48px] items-center gap-3.5 rounded-2xl px-3.5 py-2.5 text-left text-base font-semibold text-[#121614] hover:bg-[#efeae0] dark:text-[#f0ede6] dark:hover:bg-[#232b26] cursor-pointer"
            >
              {isSavedMix ? (
                <Check className="h-5 w-5 text-[#1a3b2b] dark:text-[#b8cfc0]" />
              ) : (
                <Plus className="h-5 w-5 text-[#5c665f] dark:text-[#98a29b]" />
              )}
              <span>
                {artistProfile
                  ? isSavedMix
                    ? `Remove ${artistProfile.name} from Saved Mix`
                    : `Save ${artistProfile.name} to Mix`
                  : isSavedMix
                  ? `Remove ${track.genre} from Saved Mix`
                  : `Save ${track.genre} to Mix`}
              </span>
            </button>
          )}

          {artistProfile && onOpenArtist && (
            <button
              type="button"
              onClick={() => {
                onOpenArtist(artistProfile.key);
                onClose();
              }}
              className="flex w-full min-h-[48px] items-center gap-3.5 rounded-2xl px-3.5 py-2.5 text-left text-base font-semibold text-[#121614] hover:bg-[#efeae0] dark:text-[#f0ede6] dark:hover:bg-[#232b26] cursor-pointer"
            >
              <UserRound className="h-5 w-5 text-[#5c665f] dark:text-[#98a29b]" />
              <span>Go to {artistProfile.name}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
