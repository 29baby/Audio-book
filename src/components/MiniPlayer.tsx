import { BookmarkPlus, Loader2, Pause, Play, RotateCcw, RotateCw } from 'lucide-react';
import type { Audiobook } from '../types/audiobook';
import { formatDuration } from '../utils/textAndTime';
import { CoverArt } from './CoverArt';

interface MiniPlayerProps {
  book: Audiobook;
  chapterTitle: string;
  isPlaying: boolean;
  isBuffering?: boolean;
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
  isBuffering = false,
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
      className="fixed right-0 bottom-16 left-0 z-30 border-t border-[#e0dbd1] bg-[#ffffff]/95 backdrop-blur-sm md:bottom-0 dark:border-[#2c322e] dark:bg-[#1c201d]/95"
    >
      {/* Subtle progress strip */}
      <div className="h-[3px] w-full bg-[#e8e3d9] dark:bg-[#2a302c]">
        <div
          className="h-full bg-[#254636] transition-[width] duration-200 dark:bg-[#b8cfc0]"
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
            className="h-11 w-9 shrink-0 rounded-md border border-[#d5cfc4] dark:border-[#353c37]"
          />
          <div className="min-w-0">
            <p className="truncate font-display text-sm font-semibold text-[#1f2421] group-hover:text-[#254636] dark:text-[#eae7e0] dark:group-hover:text-[#b8cfc0]">
              {book.title}
            </p>
            <p className="truncate text-xs font-medium text-[#5e655f] dark:text-[#a4aba5]">
              {chapterTitle}
            </p>
          </div>
        </button>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onSkipBack}
            aria-label="Skip back 15 seconds"
            className="hidden sm:flex h-9 w-9 items-center justify-center rounded-lg border border-[#d5cfc4] bg-[#f6f4ef] text-[#1f2421] hover:bg-[#eae5dc] dark:border-[#353c37] dark:bg-[#232825] dark:text-[#eae7e0] dark:hover:bg-[#2d332f] cursor-pointer"
          >
            <RotateCcw className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={
              isBuffering ? 'Loading audio — tap to pause' : isPlaying ? 'Pause audiobook' : 'Play audiobook'
            }
            className="folio-btn flex h-10 w-10 items-center justify-center rounded-lg border-transparent bg-[#254636] text-[#f6f4ef] hover:bg-[#1b3529] dark:border-transparent dark:bg-[#b8cfc0] dark:text-[#141f19] dark:hover:bg-[#a6c2af] cursor-pointer"
          >
            {isBuffering ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : isPlaying ? (
              <Pause className="h-4 w-4 fill-current" />
            ) : (
              <Play className="h-4 w-4 fill-current ml-0.5" />
            )}
          </button>

          <button
            type="button"
            onClick={onSkipForward}
            aria-label="Skip forward 15 seconds"
            className="hidden sm:flex h-9 w-9 items-center justify-center rounded-lg border border-[#d5cfc4] bg-[#f6f4ef] text-[#1f2421] hover:bg-[#eae5dc] dark:border-[#353c37] dark:bg-[#232825] dark:text-[#eae7e0] dark:hover:bg-[#2d332f] cursor-pointer"
          >
            <RotateCw className="h-4 w-4" />
          </button>
        </div>

        <div className="hidden md:flex items-center gap-2.5 shrink-0">
          <span className="text-xs font-medium text-[#5e655f] dark:text-[#a4aba5] tabular-nums whitespace-nowrap">
            {formatDuration(currentTime)} / {formatDuration(duration)}
          </span>
          <button
            type="button"
            onClick={onCycleSpeed}
            aria-label={`Playback speed ${playbackRate}x`}
            className="rounded-lg border border-[#d5cfc4] bg-[#eeebe4] px-2.5 py-1.5 text-xs font-semibold text-[#1f2421] hover:bg-[#e5e0d7] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#eae7e0] tabular-nums cursor-pointer"
          >
            {playbackRate.toFixed(playbackRate % 1 === 0 ? 0 : 2).replace(/0$/, '')}×
          </button>
          <button
            type="button"
            onClick={onQuickBookmark}
            aria-label="Save bookmark"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#d5cfc4] bg-[#f6f4ef] text-[#1f2421] hover:bg-[#eae5dc] dark:border-[#353c37] dark:bg-[#232825] dark:text-[#eae7e0] dark:hover:bg-[#2d332f] cursor-pointer"
          >
            <BookmarkPlus className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
