import { useEffect, useState } from 'react';
import {
  ArrowDownRight,
  Loader2,
  Music,
  Pause,
  Play,
  Shuffle,
  SkipForward,
} from 'lucide-react';
import { MUSIC_CATALOG, MUSIC_GENRES } from '../data/musicCatalog';
import { musicEngine, type MusicPlayerState } from '../services/musicEngine';

interface BookshelfMusicBranchProps {
  onGoToFullPlayer: () => void;
}

export function BookshelfMusicBranch({
  onGoToFullPlayer,
}: BookshelfMusicBranchProps) {
  const [state, setState] = useState<MusicPlayerState>(() => musicEngine.getState());

  useEffect(() => {
    return musicEngine.subscribe(setState);
  }, []);

  const subtitle = state.currentTrack
    ? `${state.currentTrack.artist} · ${state.currentTrack.genre}`
    : `${MUSIC_CATALOG.length} tracks · ${MUSIC_GENRES.length - 1} genres · Mix & Vocals`;

  return (
    <div
      role="region"
      aria-label="Bookshelf music player controls"
      className="mx-auto flex max-w-4xl flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between"
    >
      {/* Left: Recessed Track Readout (click opens full player) */}
      <button
        type="button"
        onClick={onGoToFullPlayer}
        title="Jump to Full Music Library"
        className="folio-wood-search flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-3 py-1.5 text-left transition-opacity hover:opacity-95 cursor-pointer"
      >
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[#2d1805]/12 text-[#2d1805] dark:bg-white/10 dark:text-[#efe7da]">
          {state.isLoading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Music className="h-3.5 w-3.5" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs sm:text-sm font-semibold text-[#241203] dark:text-[#f2eae0]">
            {state.currentTrack
              ? state.currentTrack.title
              : 'Music Mix & Classical'}
          </p>
          <p className="truncate text-[11px] font-medium text-[#3b2007]/85 dark:text-[#cfc4b4]/85">
            {subtitle}
          </p>
        </div>
      </button>

      {/* Right: Play/Pause, Next, Shuffle, Directory to Full Music Player */}
      <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => musicEngine.togglePlayPause()}
          aria-label={state.isPlaying ? 'Pause music' : 'Play music'}
          className="folio-wood-btn inline-flex min-h-[36px] items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold cursor-pointer whitespace-nowrap"
        >
          {state.isLoading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : state.isPlaying ? (
            <Pause className="h-3.5 w-3.5 fill-current" />
          ) : (
            <Play className="h-3.5 w-3.5 fill-current" />
          )}
          <span>{state.isPlaying ? 'Pause' : 'Play'}</span>
        </button>

        {state.currentTrack && (
          <button
            type="button"
            onClick={() => musicEngine.next()}
            aria-label="Next song"
            title="Next song"
            className="folio-wood-btn inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-md px-2 py-1.5 text-xs font-semibold cursor-pointer"
          >
            <SkipForward className="h-3.5 w-3.5" />
          </button>
        )}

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
          className="folio-wood-btn inline-flex min-h-[36px] items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold cursor-pointer whitespace-nowrap"
        >
          <Shuffle className="h-3.5 w-3.5" />
          <span>Shuffle</span>
        </button>

        <button
          type="button"
          onClick={onGoToFullPlayer}
          className="folio-wood-btn inline-flex min-h-[36px] items-center gap-1 rounded-md px-3 py-1.5 text-xs font-semibold cursor-pointer whitespace-nowrap"
        >
          <span>Full Player</span>
          <ArrowDownRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
