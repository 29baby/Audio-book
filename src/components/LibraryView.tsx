import { useMemo, useState } from 'react';
import {
  FileText,
  Link2,
  Moon,
  Pause,
  Play,
  Search,
  Sliders,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import type { Audiobook, BookProgress, Genre } from '../types/audiobook';
import { formatFileSize, formatTotalLabel } from '../utils/textAndTime';
import { CoverArt } from './CoverArt';

interface LibraryViewProps {
  books: Audiobook[];
  progressByBookId: Record<string, BookProgress>;
  activeBookId: string | null;
  isPlaying: boolean;
  minutesToday: number;
  bookmarkCount: number;
  activeVoiceLabel: string;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onPlayBook: (book: Audiobook) => void;
  onDeleteBook: (bookId: string) => void;
  onOpenImport: (tab?: 'file' | 'text' | 'link') => void;
  onOpenVoices: () => void;
}

const GENRE_FILTERS: Genre[] = [
  'All',
  'Books',
  'Articles',
  'Study & Notes',
  'Audio Files',
];

export function LibraryView({
  books,
  progressByBookId,
  activeBookId,
  isPlaying,
  minutesToday,
  bookmarkCount,
  activeVoiceLabel,
  theme,
  onToggleTheme,
  onPlayBook,
  onDeleteBook,
  onOpenImport,
  onOpenVoices,
}: LibraryViewProps) {
  const [query, setQuery] = useState('');
  const [genreFilter, setGenreFilter] = useState<Genre>('All');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const featuredBook = useMemo(() => {
    if (books.length === 0) return null;
    if (activeBookId) {
      const match = books.find((b) => b.id === activeBookId);
      if (match) return match;
    }
    return [...books].sort(
      (a, b) =>
        (progressByBookId[b.id]?.lastPlayedAt ?? b.addedAt) -
        (progressByBookId[a.id]?.lastPlayedAt ?? a.addedAt)
    )[0];
  }, [activeBookId, books, progressByBookId]);

  const filteredBooks = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...books]
      .sort(
        (a, b) =>
          (progressByBookId[b.id]?.lastPlayedAt ?? b.addedAt) -
          (progressByBookId[a.id]?.lastPlayedAt ?? a.addedAt)
      )
      .filter((b) => {
        if (genreFilter !== 'All' && b.genre !== genreFilter) return false;
        if (!q) return true;
        return (
          b.title.toLowerCase().includes(q) ||
          b.author.toLowerCase().includes(q) ||
          b.importFormat.toLowerCase().includes(q)
        );
      });
  }, [books, genreFilter, progressByBookId, query]);

  const featuredProgress = featuredBook ? progressByBookId[featuredBook.id] : undefined;
  const featuredPct = featuredProgress
    ? Math.round(featuredProgress.completionRatio * 100)
    : 0;
  const featuredPlaying = featuredBook?.id === activeBookId && isPlaying;

  return (
    <div className="mx-auto max-w-6xl px-4 py-7 sm:px-8 sm:py-10 space-y-8">
      {/* Top Action Strip */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-[#e0dbd1] pb-6 dark:border-[#2c322e]">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight text-[#1f2421] dark:text-[#eae7e0] sm:text-4xl">
            Your Library
          </h1>
          <p className="mt-1.5 text-sm sm:text-base font-medium text-[#5e655f] dark:text-[#a4aba5] tabular-nums">
            {books.length} {books.length === 1 ? 'imported item' : 'imported items'} ·{' '}
            {minutesToday} min listened today · {bookmarkCount} notes
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onOpenVoices}
            className="folio-btn inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#e8eee9] px-3.5 py-2 text-xs font-semibold text-[#254636] hover:bg-[#dce5de] dark:border-[#2c322e] dark:bg-[#1f2b24] dark:text-[#b8cfc0] dark:hover:bg-[#26352c] cursor-pointer whitespace-nowrap"
          >
            <Sliders className="h-3.5 w-3.5" />
            {activeVoiceLabel}
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
            className="folio-btn inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-xs font-semibold text-[#1f2421] hover:bg-[#f0ece4] dark:bg-[#1c201d] dark:text-[#eae7e0] dark:hover:bg-[#252b27] cursor-pointer whitespace-nowrap"
          >
            {theme === 'light' ? (
              <>
                <Moon className="h-3.5 w-3.5" />
                Dark
              </>
            ) : (
              <>
                <Sun className="h-3.5 w-3.5" />
                Light
              </>
            )}
          </button>
        </div>
      </div>

      {/* QUICK IMPORT CARDS (Always accessible, extra prominent when empty) */}
      {books.length === 0 ? (
        <section aria-label="Import your first book" className="space-y-6">
          <div className="folio-card rounded-xl bg-[#e8eee9] p-6 sm:p-8 dark:bg-[#1f2b24]">
            <h2 className="font-display text-2xl font-semibold text-[#1f2421] dark:text-[#eae7e0] sm:text-3xl">
              Nothing imported yet — add anything to listen
            </h2>
            <p className="mt-2 max-w-2xl text-sm sm:text-base text-[#49544c] dark:text-[#b5bfb7]">
              Your shelf only contains books you bring in yourself. Upload an EPUB, PDF, text file, or audiobook, paste any text, or drop in a web link. Everything stays private on your device.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
            <button
              type="button"
              onClick={() => onOpenImport('file')}
              className="folio-card flex flex-col items-start rounded-xl bg-white p-6 text-left transition-transform hover:-translate-y-0.5 dark:bg-[#1c201d] cursor-pointer"
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-lg border border-[#d5cfc4] bg-[#eeebe4] text-[#254636] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#b8cfc0]">
                <Upload className="h-5 w-5" />
              </span>
              <h3 className="mt-4 font-display text-xl font-semibold text-[#1f2421] dark:text-[#eae7e0]">
                Upload File
              </h3>
              <p className="mt-1.5 text-sm text-[#5e655f] dark:text-[#a4aba5]">
                EPUB, PDF, TXT, Markdown, MP3, M4B, WAV, or OGG files.
              </p>
            </button>

            <button
              type="button"
              onClick={() => onOpenImport('text')}
              className="folio-card flex flex-col items-start rounded-xl bg-white p-6 text-left transition-transform hover:-translate-y-0.5 dark:bg-[#1c201d] cursor-pointer"
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-lg border border-[#d5cfc4] bg-[#e8eee9] text-[#254636] dark:border-[#353c37] dark:bg-[#1f2b24] dark:text-[#b8cfc0]">
                <FileText className="h-5 w-5" />
              </span>
              <h3 className="mt-4 font-display text-xl font-semibold text-[#1f2421] dark:text-[#eae7e0]">
                Paste Text
              </h3>
              <p className="mt-1.5 text-sm text-[#5e655f] dark:text-[#a4aba5]">
                Paste chapters, study notes, articles, or entire books.
              </p>
            </button>

            <button
              type="button"
              onClick={() => onOpenImport('link')}
              className="folio-card flex flex-col items-start rounded-xl bg-white p-6 text-left transition-transform hover:-translate-y-0.5 dark:bg-[#1c201d] cursor-pointer"
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-lg border border-[#d5cfc4] bg-[#f4ecee] text-[#6d434b] dark:border-[#353c37] dark:bg-[#2a2224] dark:text-[#d4b0b6]">
                <Link2 className="h-5 w-5" />
              </span>
              <h3 className="mt-4 font-display text-xl font-semibold text-[#1f2421] dark:text-[#eae7e0]">
                Web Link
              </h3>
              <p className="mt-1.5 text-sm text-[#5e655f] dark:text-[#a4aba5]">
                Read public articles or direct PDF and EPUB links aloud.
              </p>
            </button>
          </div>
        </section>
      ) : (
        <>
          {/* Continue Listening Hero */}
          {featuredBook && (
            <section
              aria-label="Continue listening"
              className="folio-card rounded-xl bg-white p-5 sm:p-7 dark:bg-[#1c201d]"
            >
              <div className="grid grid-cols-1 gap-6 sm:grid-cols-[160px_1fr] sm:items-center">
                <button
                  type="button"
                  onClick={() => onPlayBook(featuredBook)}
                  className="mx-auto w-36 sm:mx-0 sm:w-full cursor-pointer"
                >
                  <CoverArt
                    book={featuredBook}
                    className="rounded-lg border border-[#d5cfc4] dark:border-[#353c37]"
                  />
                </button>

                <div className="space-y-4">
                  <div>
                    <p className="text-xs font-semibold text-[#6d434b] dark:text-[#c9a4aa]">
                      {featuredPct > 0 ? 'Continue Listening' : 'Ready to Play'}
                    </p>
                    <h2 className="mt-1 font-display text-2xl font-semibold text-[#1f2421] dark:text-[#eae7e0] sm:text-3xl">
                      {featuredBook.title}
                    </h2>
                    <p className="mt-1 text-sm font-medium text-[#5e655f] dark:text-[#a4aba5]">
                      {featuredBook.author}
                      {featuredBook.totalDurationSeconds > 0 && (
                        <span className="tabular-nums">
                          {' '}
                          · {formatTotalLabel(featuredBook.totalDurationSeconds)}
                        </span>
                      )}
                    </p>
                  </div>

                  {featuredPct > 0 && (
                    <div className="max-w-md">
                      <div className="h-2 w-full overflow-hidden rounded-full bg-[#e8e3d9] dark:bg-[#2a302c]">
                        <div
                          className="h-full rounded-full bg-[#254636] dark:bg-[#b8cfc0]"
                          style={{ width: `${featuredPct}%` }}
                        />
                      </div>
                      <p className="mt-1.5 text-xs font-medium text-[#5e655f] dark:text-[#a4aba5] tabular-nums">
                        {featuredProgress?.finished ? 'Finished' : `${featuredPct}% complete`}
                      </p>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => onPlayBook(featuredBook)}
                      className="folio-btn inline-flex min-h-[44px] items-center gap-2 rounded-lg border-transparent bg-[#254636] px-6 py-2.5 text-sm font-semibold text-[#f6f4ef] hover:bg-[#1b3529] dark:border-transparent dark:bg-[#b8cfc0] dark:text-[#141f19] dark:hover:bg-[#a6c2af] cursor-pointer"
                    >
                      {featuredPlaying ? (
                        <>
                          <Pause className="h-4 w-4 fill-current" />
                          Pause
                        </>
                      ) : (
                        <>
                          <Play className="h-4 w-4 fill-current" />
                          {featuredPct > 0 ? 'Resume Listening' : 'Start Listening'}
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={onOpenVoices}
                      className="folio-btn inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#f6f4ef] px-4 py-2.5 text-sm font-semibold text-[#1f2421] hover:bg-[#eeebe4] dark:bg-[#242926] dark:text-[#eae7e0] dark:hover:bg-[#2d332f] cursor-pointer"
                    >
                      <Sliders className="h-4 w-4" />
                      Edit Voice &amp; Audio
                    </button>
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* Compact Quick-Add Strip */}
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => onOpenImport('file')}
              className="folio-btn inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-xs font-semibold text-[#1f2421] hover:bg-[#f0ece4] dark:bg-[#1c201d] dark:text-[#eae7e0] dark:hover:bg-[#252b27] cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5 text-[#254636] dark:text-[#b8cfc0]" />
              Upload EPUB / PDF / Audio
            </button>
            <button
              type="button"
              onClick={() => onOpenImport('text')}
              className="folio-btn inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-xs font-semibold text-[#1f2421] hover:bg-[#f0ece4] dark:bg-[#1c201d] dark:text-[#eae7e0] dark:hover:bg-[#252b27] cursor-pointer"
            >
              <FileText className="h-3.5 w-3.5 text-[#254636] dark:text-[#b8cfc0]" />
              Paste Text
            </button>
            <button
              type="button"
              onClick={() => onOpenImport('link')}
              className="folio-btn inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-xs font-semibold text-[#1f2421] hover:bg-[#f0ece4] dark:bg-[#1c201d] dark:text-[#eae7e0] dark:hover:bg-[#252b27] cursor-pointer"
            >
              <Link2 className="h-3.5 w-3.5 text-[#6d434b] dark:text-[#c9a4aa]" />
              Add Link
            </button>
          </div>

          {/* Search & Category Filter */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {GENRE_FILTERS.map((g) => {
                const active = genreFilter === g;
                return (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setGenreFilter(g)}
                    className={`rounded-lg border px-3.5 py-2 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      active
                        ? 'border-[#254636] bg-[#254636] text-[#f6f4ef] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                        : 'border-[#d5cfc4] bg-white text-[#49514b] hover:bg-[#f0ece4] dark:border-[#2c322e] dark:bg-[#1c201d] dark:text-[#a4aba5] dark:hover:bg-[#252b27]'
                    }`}
                  >
                    {g}
                  </button>
                );
              })}
            </div>

            <div className="relative w-full sm:w-64">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#767c76]"
                aria-hidden="true"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search your imports..."
                aria-label="Search imported books"
                className="w-full rounded-lg border border-[#d5cfc4] bg-white py-2 pr-3 pl-9 text-sm font-medium text-[#1f2421] placeholder:text-[#7a807a] dark:border-[#2c322e] dark:bg-[#1c201d] dark:text-[#eae7e0] dark:placeholder:text-[#7d857e]"
              />
            </div>
          </div>

          {/* Books Grid */}
          {filteredBooks.length === 0 ? (
            <div className="folio-card-sm rounded-xl bg-white p-8 text-center dark:bg-[#1c201d]">
              <p className="font-display text-lg font-semibold text-[#1f2421] dark:text-[#eae7e0]">
                No matching items found
              </p>
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setGenreFilter('All');
                }}
                className="folio-btn mt-4 rounded-lg bg-[#f6f4ef] px-4 py-2 text-xs font-semibold text-[#1f2421] dark:bg-[#242926] dark:text-[#eae7e0] cursor-pointer"
              >
                Clear Filters
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {filteredBooks.map((book) => {
                const prog = progressByBookId[book.id];
                const pct = prog ? Math.round(prog.completionRatio * 100) : 0;
                const playing = activeBookId === book.id && isPlaying;

                return (
                  <article
                    key={book.id}
                    className="folio-card flex flex-col justify-between rounded-xl bg-white p-5 dark:bg-[#1c201d]"
                  >
                    <div className="flex gap-4">
                      <button
                        type="button"
                        onClick={() => onPlayBook(book)}
                        className="w-20 shrink-0 cursor-pointer"
                      >
                        <CoverArt
                          book={book}
                          showTitleOnFallback={false}
                          className="h-28 w-20 rounded-lg border border-[#d5cfc4] dark:border-[#353c37]"
                        />
                      </button>

                      <div className="min-w-0 flex-1">
                        <p className="text-[11px] font-semibold text-[#6d434b] dark:text-[#c9a4aa]">
                          {book.importFormat.toUpperCase()} · {book.genre}
                        </p>
                        <button
                          type="button"
                          onClick={() => onPlayBook(book)}
                          className="mt-1 text-left cursor-pointer w-full"
                        >
                          <h3 className="font-display text-lg font-semibold leading-snug text-[#1f2421] dark:text-[#eae7e0] line-clamp-2">
                            {book.title}
                          </h3>
                        </button>
                        <p className="mt-0.5 text-xs font-medium text-[#5e655f] dark:text-[#a4aba5] truncate">
                          {book.author}
                        </p>
                        <p className="mt-2 text-xs font-medium text-[#767c76] dark:text-[#8d968f] tabular-nums">
                          {book.totalDurationSeconds > 0
                            ? formatTotalLabel(book.totalDurationSeconds)
                            : book.fileSizeBytes
                            ? formatFileSize(book.fileSizeBytes)
                            : 'Ready'}
                          {book.chapters.length > 1 && ` · ${book.chapters.length} ch.`}
                        </p>
                      </div>
                    </div>

                    <div className="mt-4">
                      <div className="flex items-center gap-2.5">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#e8e3d9] dark:bg-[#2a302c]">
                          <div
                            className="h-full rounded-full bg-[#254636] dark:bg-[#b8cfc0]"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <span className="text-xs font-medium text-[#5e655f] dark:text-[#a4aba5] tabular-nums">
                          {prog?.finished ? 'Done' : `${pct}%`}
                        </span>
                      </div>

                      <div className="mt-4 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onPlayBook(book)}
                          className="folio-btn flex-1 inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border-transparent bg-[#254636] px-3 py-2 text-xs font-semibold text-[#f6f4ef] hover:bg-[#1b3529] dark:border-transparent dark:bg-[#b8cfc0] dark:text-[#141f19] dark:hover:bg-[#a6c2af] cursor-pointer"
                        >
                          {playing ? (
                            <>
                              <Pause className="h-3.5 w-3.5 fill-current" />
                              Pause
                            </>
                          ) : (
                            <>
                              <Play className="h-3.5 w-3.5 fill-current" />
                              {pct > 0 && !prog?.finished ? 'Resume' : 'Listen'}
                            </>
                          )}
                        </button>

                        {confirmDeleteId === book.id ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                onDeleteBook(book.id);
                                setConfirmDeleteId(null);
                              }}
                              className="folio-btn min-h-[40px] rounded-lg border-transparent bg-[#9b3a3a] px-3 py-2 text-xs font-semibold text-white cursor-pointer"
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="min-h-[40px] rounded-lg px-2 text-xs font-semibold text-[#5e655f] dark:text-[#a4aba5] cursor-pointer"
                            >
                              No
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(book.id)}
                            aria-label={`Remove ${book.title}`}
                            className="flex h-[40px] w-[40px] items-center justify-center rounded-lg border border-[#d5cfc4] bg-[#f6f4ef] text-[#5e655f] hover:border-[#d5b3b3] hover:bg-[#f9eded] hover:text-[#9b3a3a] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#a4aba5] dark:hover:bg-[#2e1e1e] dark:hover:text-[#e4aaaa] cursor-pointer shrink-0"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
