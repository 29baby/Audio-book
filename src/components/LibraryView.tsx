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
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b-2 border-[#141518] pb-6 dark:border-[#e7e5df]">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-[#141518] dark:text-[#f3f2ed] sm:text-4xl">
            Your Library
          </h1>
          <p className="mt-1.5 text-sm sm:text-base font-medium text-stone-600 dark:text-stone-300 tabular-nums">
            {books.length} {books.length === 1 ? 'imported item' : 'imported items'} ·{' '}
            {minutesToday} min listened today · {bookmarkCount} notes
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onOpenVoices}
            className="folio-btn inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#fef3c7] px-3.5 py-2 text-xs font-bold text-[#141518] cursor-pointer whitespace-nowrap"
          >
            <Sliders className="h-4 w-4" />
            {activeVoiceLabel}
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
            className="folio-btn inline-flex min-h-[42px] items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-xs font-bold text-[#141518] dark:bg-[#171b22] dark:text-white cursor-pointer whitespace-nowrap"
          >
            {theme === 'light' ? (
              <>
                <Moon className="h-4 w-4" />
                Dark
              </>
            ) : (
              <>
                <Sun className="h-4 w-4" />
                Light
              </>
            )}
          </button>
        </div>
      </div>

      {/* QUICK IMPORT CARDS (Always accessible, extra prominent when empty) */}
      {books.length === 0 ? (
        <section aria-label="Import your first book" className="space-y-6">
          <div className="folio-card rounded-xl bg-[#dbeafe] p-6 sm:p-8 dark:bg-[#1b2944]">
            <h2 className="font-display text-2xl font-bold text-[#141518] dark:text-white sm:text-3xl">
              Nothing imported yet — add anything to listen
            </h2>
            <p className="mt-2 max-w-2xl text-sm sm:text-base font-medium text-stone-800 dark:text-stone-200">
              Your shelf only contains books you bring in yourself. Upload an EPUB, PDF, text file, or audiobook, paste any text, or drop in a web link. Everything stays private on your device.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
            <button
              type="button"
              onClick={() => onOpenImport('file')}
              className="folio-card flex flex-col items-start rounded-xl bg-white p-6 text-left transition-transform hover:-translate-y-1 dark:bg-[#171b22] cursor-pointer"
            >
              <span className="flex h-12 w-12 items-center justify-center rounded-xl border-2 border-[#141518] bg-[#fef3c7] text-[#141518]">
                <Upload className="h-6 w-6" />
              </span>
              <h3 className="mt-4 font-display text-xl font-bold text-[#141518] dark:text-white">
                Upload File
              </h3>
              <p className="mt-1.5 text-sm text-stone-600 dark:text-stone-300">
                EPUB, PDF, TXT, Markdown, MP3, M4B, WAV, or OGG files.
              </p>
            </button>

            <button
              type="button"
              onClick={() => onOpenImport('text')}
              className="folio-card flex flex-col items-start rounded-xl bg-white p-6 text-left transition-transform hover:-translate-y-1 dark:bg-[#171b22] cursor-pointer"
            >
              <span className="flex h-12 w-12 items-center justify-center rounded-xl border-2 border-[#141518] bg-[#d1fae5] text-[#141518]">
                <FileText className="h-6 w-6" />
              </span>
              <h3 className="mt-4 font-display text-xl font-bold text-[#141518] dark:text-white">
                Paste Text
              </h3>
              <p className="mt-1.5 text-sm text-stone-600 dark:text-stone-300">
                Paste chapters, study notes, articles, or entire books.
              </p>
            </button>

            <button
              type="button"
              onClick={() => onOpenImport('link')}
              className="folio-card flex flex-col items-start rounded-xl bg-white p-6 text-left transition-transform hover:-translate-y-1 dark:bg-[#171b22] cursor-pointer"
            >
              <span className="flex h-12 w-12 items-center justify-center rounded-xl border-2 border-[#141518] bg-[#e0e7ff] text-[#141518]">
                <Link2 className="h-6 w-6" />
              </span>
              <h3 className="mt-4 font-display text-xl font-bold text-[#141518] dark:text-white">
                Web Link
              </h3>
              <p className="mt-1.5 text-sm text-stone-600 dark:text-stone-300">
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
              className="folio-card rounded-xl bg-white p-5 sm:p-7 dark:bg-[#171b22]"
            >
              <div className="grid grid-cols-1 gap-6 sm:grid-cols-[160px_1fr] sm:items-center">
                <button
                  type="button"
                  onClick={() => onPlayBook(featuredBook)}
                  className="mx-auto w-36 sm:mx-0 sm:w-full cursor-pointer"
                >
                  <CoverArt
                    book={featuredBook}
                    className="rounded-lg border-2 border-[#141518] dark:border-[#e7e5df]"
                  />
                </button>

                <div className="space-y-4">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-[#1d4ed8] dark:text-[#60a5fa]">
                      {featuredPct > 0 ? 'Continue Listening' : 'Ready to Play'}
                    </p>
                    <h2 className="mt-1 font-display text-2xl font-bold text-[#141518] dark:text-white sm:text-3xl">
                      {featuredBook.title}
                    </h2>
                    <p className="mt-1 text-sm font-semibold text-stone-600 dark:text-stone-300">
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
                      <div className="h-2.5 w-full overflow-hidden rounded-full border-2 border-[#141518] bg-stone-200 dark:border-[#e7e5df] dark:bg-stone-800">
                        <div
                          className="h-full bg-[#f59e0b]"
                          style={{ width: `${featuredPct}%` }}
                        />
                      </div>
                      <p className="mt-1.5 text-xs font-bold text-stone-600 dark:text-stone-400 tabular-nums">
                        {featuredProgress?.finished ? 'Finished' : `${featuredPct}% complete`}
                      </p>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => onPlayBook(featuredBook)}
                      className="folio-btn inline-flex min-h-[46px] items-center gap-2 rounded-lg bg-[#1d4ed8] px-6 py-2.5 text-sm font-bold text-white dark:bg-[#fbbf24] dark:text-[#141518] cursor-pointer"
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
                      className="folio-btn inline-flex min-h-[46px] items-center gap-2 rounded-lg bg-white px-4 py-2.5 text-sm font-bold text-[#141518] dark:bg-[#232934] dark:text-white cursor-pointer"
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
              className="folio-btn inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-xs font-bold text-[#141518] dark:bg-[#171b22] dark:text-white cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" />
              Upload EPUB / PDF / Audio
            </button>
            <button
              type="button"
              onClick={() => onOpenImport('text')}
              className="folio-btn inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-xs font-bold text-[#141518] dark:bg-[#171b22] dark:text-white cursor-pointer"
            >
              <FileText className="h-3.5 w-3.5" />
              Paste Text
            </button>
            <button
              type="button"
              onClick={() => onOpenImport('link')}
              className="folio-btn inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-xs font-bold text-[#141518] dark:bg-[#171b22] dark:text-white cursor-pointer"
            >
              <Link2 className="h-3.5 w-3.5" />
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
                    className={`rounded-lg border-2 border-[#141518] px-3.5 py-2 text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer dark:border-[#e7e5df] ${
                      active
                        ? 'bg-[#141518] text-white dark:bg-[#fbbf24] dark:text-[#141518]'
                        : 'bg-white text-[#141518] hover:bg-stone-100 dark:bg-[#171b22] dark:text-stone-200'
                    }`}
                  >
                    {g}
                  </button>
                );
              })}
            </div>

            <div className="relative w-full sm:w-64">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-stone-500"
                aria-hidden="true"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search your imports..."
                aria-label="Search imported books"
                className="w-full rounded-lg border-2 border-[#141518] bg-white py-2 pr-3 pl-9 text-sm font-medium text-[#141518] placeholder:text-stone-500 dark:border-[#e7e5df] dark:bg-[#171b22] dark:text-white"
              />
            </div>
          </div>

          {/* Books Grid */}
          {filteredBooks.length === 0 ? (
            <div className="folio-card-sm rounded-xl bg-white p-8 text-center dark:bg-[#171b22]">
              <p className="font-display text-lg font-bold text-[#141518] dark:text-white">
                No matching items found
              </p>
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setGenreFilter('All');
                }}
                className="folio-btn mt-4 rounded-lg bg-white px-4 py-2 text-xs font-bold text-[#141518] cursor-pointer"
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
                    className="folio-card flex flex-col justify-between rounded-xl bg-white p-5 dark:bg-[#171b22]"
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
                          className="h-28 w-20 rounded-lg border-2 border-[#141518] dark:border-[#e7e5df]"
                        />
                      </button>

                      <div className="min-w-0 flex-1">
                        <p className="text-[11px] font-bold uppercase tracking-wider text-[#1d4ed8] dark:text-[#60a5fa]">
                          {book.importFormat.toUpperCase()} · {book.genre}
                        </p>
                        <button
                          type="button"
                          onClick={() => onPlayBook(book)}
                          className="mt-1 text-left cursor-pointer w-full"
                        >
                          <h3 className="font-display text-lg font-bold leading-snug text-[#141518] dark:text-white line-clamp-2">
                            {book.title}
                          </h3>
                        </button>
                        <p className="mt-0.5 text-xs font-semibold text-stone-600 dark:text-stone-400 truncate">
                          {book.author}
                        </p>
                        <p className="mt-2 text-xs font-medium text-stone-600 dark:text-stone-400 tabular-nums">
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
                        <div className="h-2 flex-1 overflow-hidden rounded-full border-2 border-[#141518] bg-stone-200 dark:border-[#e7e5df] dark:bg-stone-800">
                          <div
                            className="h-full bg-[#f59e0b]"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <span className="text-xs font-bold text-stone-700 dark:text-stone-300 tabular-nums">
                          {prog?.finished ? 'Done' : `${pct}%`}
                        </span>
                      </div>

                      <div className="mt-4 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onPlayBook(book)}
                          className="folio-btn flex-1 inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg bg-[#1d4ed8] px-3 py-2 text-xs font-bold text-white dark:bg-[#fbbf24] dark:text-[#141518] cursor-pointer"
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
                              className="folio-btn min-h-[42px] rounded-lg bg-red-600 px-3 py-2 text-xs font-bold text-white cursor-pointer"
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="min-h-[42px] rounded-lg px-2 text-xs font-bold text-stone-600 dark:text-stone-300 cursor-pointer"
                            >
                              No
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(book.id)}
                            aria-label={`Remove ${book.title}`}
                            className="flex h-[42px] w-[42px] items-center justify-center rounded-lg border-2 border-[#141518] bg-white text-stone-700 hover:bg-red-50 hover:text-red-700 dark:border-[#e7e5df] dark:bg-[#232934] dark:text-stone-200 cursor-pointer shrink-0"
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
