import { BookmarkPlus, Loader2, Pause, Play, RotateCcw, RotateCw } from 'lucide-react';
import type { Audiobook } from '../types/audiobook';
import { formatChapterDisplay, formatCleanBookTitle, formatDuration } from '../utils/textAndTime';
import { CoverArt } from './CoverArt';

interface MiniPlayerProps {
  book: Audiobook;
  chapterNumber?: number;
  totalChapters?: number;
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
  chapterNumber = 1,
  totalChapters,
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
  const chapterDisplay = formatChapterDisplay(
    chapterNumber,
    chapterTitle,
    totalChapters ?? book.chapters.length
  );

  return (
    <div
      role="region"
      aria-label="Audio playback controls"
      className="fixed right-0 bottom-[70px] left-0 z-30 border-t border-[#bfb8a8] bg-[#fcfbf8]/95 backdrop-blur-sm md:bottom-0 dark:border-[#2c322e] dark:bg-[#1c201d]/95"
    >
      {/* Subtle progress strip */}
      <div className="h-[3.5px] w-full bg-[#d6d0c3] dark:bg-[#2a302c]">
        <div
          className="h-full bg-[#1a3b2b] transition-[width] duration-200 dark:bg-[#b8cfc0]"
          style={{ width: `${pct}%` }}
        />
      </div>

      <div className="mx-auto flex h-[72px] max-w-6xl items-center justify-between gap-3.5 px-4 sm:px-8">
        <button
          type="button"
          onClick={onOpenPlayer}
          className="flex min-w-0 flex-1 items-center gap-3.5 text-left cursor-pointer group"
        >
          <CoverArt
            book={book}
            aspectClass="aspect-[3/4]"
            showTitleOnFallback={false}
            className="h-13 w-10 shrink-0 rounded-lg border border-[#b0a99b] dark:border-[#353c37]"
          />
          <div className="min-w-0">
            <p className="truncate font-display text-base font-semibold text-[#121614] group-hover:text-[#1a3b2b] dark:text-[#eae7e0] dark:group-hover:text-[#b8cfc0]">
              {formatCleanBookTitle(book.title, book.author)}
            </p>
            <p className="truncate text-sm font-medium text-[#49524b] dark:text-[#a4aba5] tabular-nums">
              {book.sourceType === 'audio'
                ? book.author
                : `${chapterDisplay.compact} · ${book.author}`}
            </p>
          </div>
        </button>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onSkipBack}
            aria-label="Skip back 15 seconds"
            className="hidden sm:flex h-10 w-10 items-center justify-center rounded-xl border border-[#b0a99b] bg-[#f1ede4] text-[#121614] hover:bg-[#e7e1d5] dark:border-[#353c37] dark:bg-[#232825] dark:text-[#eae7e0] dark:hover:bg-[#2d332f] cursor-pointer"
          >
            <RotateCcw className="h-5 w-5" strokeWidth={2.4} />
          </button>

          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={
              isBuffering ? 'Loading audio — tap to pause' : isPlaying ? 'Pause audiobook' : 'Play audiobook'
            }
            className="folio-btn flex h-12 w-12 items-center justify-center rounded-xl border-transparent bg-[#1a3b2b] text-[#fcfbf8] hover:bg-[#122a1e] dark:border-transparent dark:bg-[#b8cfc0] dark:text-[#141f19] dark:hover:bg-[#a6c2af] cursor-pointer"
          >
            {isBuffering ? (
              <Loader2 className="h-6 w-6 animate-spin" strokeWidth={2.5} />
            ) : isPlaying ? (
              <Pause className="h-6 w-6 fill-current" strokeWidth={2.4} />
            ) : (
              <Play className="h-6 w-6 fill-current ml-0.5" strokeWidth={2.4} />
            )}
          </button>

          <button
            type="button"
            onClick={onSkipForward}
            aria-label="Skip forward 15 seconds"
            className="hidden sm:flex h-10 w-10 items-center justify-center rounded-xl border border-[#b0a99b] bg-[#f1ede4] text-[#121614] hover:bg-[#e7e1d5] dark:border-[#353c37] dark:bg-[#232825] dark:text-[#eae7e0] dark:hover:bg-[#2d332f] cursor-pointer"
          >
            <RotateCw className="h-5 w-5" strokeWidth={2.4} />
          </button>
        </div>

        <div className="hidden md:flex items-center gap-3 shrink-0">
          <span className="text-sm font-medium text-[#49524b] dark:text-[#a4aba5] tabular-nums whitespace-nowrap">
            {formatDuration(currentTime)} / {formatDuration(duration)}
          </span>
          <button
            type="button"
            onClick={onCycleSpeed}
            aria-label={`Playback speed ${playbackRate}x`}
            className="min-h-[40px] rounded-xl border border-[#b0a99b] bg-[#f1ede4] px-3 py-1.5 text-sm font-semibold text-[#121614] hover:bg-[#e7e1d5] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#eae7e0] tabular-nums cursor-pointer"
          >
            {playbackRate.toFixed(playbackRate % 1 === 0 ? 0 : 2).replace(/0$/, '')}×
          </button>
          <button
            type="button"
            onClick={onQuickBookmark}
            aria-label="Save bookmark"
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#b0a99b] bg-[#f1ede4] text-[#121614] hover:bg-[#e7e1d5] dark:border-[#353c37] dark:bg-[#232825] dark:text-[#eae7e0] dark:hover:bg-[#2d332f] cursor-pointer"
          >
            <BookmarkPlus className="h-5 w-5" strokeWidth={2.35} />
          </button>
        </div>
      </div>
    </div>
  );
}
