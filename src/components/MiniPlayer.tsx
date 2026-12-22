import { BookmarkPlus, Pause, Play, RotateCcw, RotateCw } from 'lucide-react';
import type { Audiobook } from '../types/audiobook';
import { formatDuration } from '../utils/textAndTime';
import { CoverArt } from './CoverArt';

interface MiniPlayerProps {
  book: Audiobook;
  chapterTitle: string;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  playbackRate: number;
  onTogglePlay: () => void;
  onSkipBack: () => void;
  onSkipForward: () => void;
  onCycleSpeed: () => void;
  onQuickBookmark: () => void;
  onOpenPlayer: () => void;
}

export function MiniPlayer({
  book,
  chapterTitle,
  isPlaying,
  currentTime,
  duration,
  playbackRate,
  onTogglePlay,
  onSkipBack,
  onSkipForward,
  onCycleSpeed,
  onQuickBookmark,
  onOpenPlayer,
}: MiniPlayerProps) {
  const pct =
    duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;

  return (
    <div
      role="region"
      aria-label="Audio playback controls"
      className="fixed right-0 bottom-16 left-0 z-30 border-t-2 border-[#141518] bg-white md:bottom-0 dark:border-[#e7e5df] dark:bg-[#171b22]"
    >
      {/* Crisp progress strip */}
      <div className="h-1.5 w-full border-b-2 border-[#141518] bg-stone-200 dark:border-[#e7e5df] dark:bg-stone-800">
        <div
          className="h-full bg-[#f59e0b] transition-[width] duration-200 dark:bg-[#fbbf24]"
          style={{ width: `${pct}%` }}
        />
      </div>

      <div className="mx-auto flex h-[64px] max-w-6xl items-center justify-between gap-3 px-4 sm:px-8">
        <button
          type="button"
          onClick={onOpenPlayer}
          className="flex min-w-0 flex-1 items-center gap-3 text-left cursor-pointer group"
        >
          <CoverArt
            book={book}
            aspectClass="aspect-[3/4]"
            showTitleOnFallback={false}
            className="h-11 w-9 shrink-0 rounded-md border-2 border-[#141518] dark:border-[#e7e5df]"
          />
          <div className="min-w-0">
            <p className="truncate font-display text-sm font-bold text-[#141518] group-hover:text-[#1d4ed8] dark:text-[#f3f2ed] dark:group-hover:text-[#60a5fa]">
              {book.title}
            </p>
            <p className="truncate text-xs font-medium text-stone-600 dark:text-stone-400">
              {chapterTitle}
            </p>
          </div>
        </button>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onSkipBack}
            aria-label="Skip back 15 seconds"
            className="hidden sm:flex h-10 w-10 items-center justify-center rounded-lg border-2 border-[#141518] bg-white text-[#141518] hover:bg-stone-100 dark:border-[#e7e5df] dark:bg-[#1f242e] dark:text-white cursor-pointer"
          >
            <RotateCcw className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause audiobook' : 'Play audiobook'}
            className="folio-btn flex h-11 w-11 items-center justify-center rounded-lg bg-[#1d4ed8] text-white dark:bg-[#fbbf24] dark:text-[#141518] cursor-pointer"
          >
            {isPlaying ? (
              <Pause className="h-5 w-5 fill-current" />
            ) : (
              <Play className="h-5 w-5 fill-current ml-0.5" />
            )}
          </button>

          <button
            type="button"
            onClick={onSkipForward}
            aria-label="Skip forward 15 seconds"
            className="hidden sm:flex h-10 w-10 items-center justify-center rounded-lg border-2 border-[#141518] bg-white text-[#141518] hover:bg-stone-100 dark:border-[#e7e5df] dark:bg-[#1f242e] dark:text-white cursor-pointer"
          >
            <RotateCw className="h-4 w-4" />
          </button>
        </div>

        <div className="hidden md:flex items-center gap-3 shrink-0">
          <span className="text-xs font-bold text-stone-700 dark:text-stone-300 tabular-nums whitespace-nowrap">
            {formatDuration(currentTime)} / {formatDuration(duration)}
          </span>
          <button
            type="button"
            onClick={onCycleSpeed}
            aria-label={`Playback speed ${playbackRate}x`}
            className="rounded-lg border-2 border-[#141518] bg-[#fef3c7] px-2.5 py-1.5 text-xs font-bold text-[#141518] hover:bg-[#fde68a] dark:border-[#e7e5df] dark:bg-[#2a2f3a] dark:text-[#fbbf24] tabular-nums cursor-pointer"
          >
            {playbackRate.toFixed(playbackRate % 1 === 0 ? 0 : 2).replace(/0$/, '')}×
          </button>
          <button
            type="button"
            onClick={onQuickBookmark}
            aria-label="Save bookmark"
            className="flex h-10 w-10 items-center justify-center rounded-lg border-2 border-[#141518] bg-white text-[#141518] hover:bg-stone-100 dark:border-[#e7e5df] dark:bg-[#1f242e] dark:text-white cursor-pointer"
          >
            <BookmarkPlus className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
