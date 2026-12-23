import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FileText,
  LayoutGrid,
  Link2,
  List,
  Moon,
  Pause,
  Play,
  Plus,
  Search,
  Sliders,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { Audiobook, BookProgress, Genre } from '../types/audiobook';
import {
  formatChapterDisplay,
  formatCleanBookTitle,
  formatFileSize,
  formatTotalLabel,
} from '../utils/textAndTime';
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

type LibraryLayoutMode = 'shelf' | 'list';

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
  const [layoutMode, setLayoutMode] = useState<LibraryLayoutMode>('shelf');
  const [isEditMode, setIsEditMode] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [shelfCapacity, setShelfCapacity] = useState<number>(5);
  const bookcaseRef = useRef<HTMLDivElement | null>(null);

  // Adapt books-per-shelf dynamically so every row sits squarely on a real plank
  useEffect(() => {
    const el = bookcaseRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const updateCapacity = (width: number) => {
      if (width < 480) setShelfCapacity(2);
      else if (width < 700) setShelfCapacity(3);
      else if (width < 940) setShelfCapacity(4);
      else setShelfCapacity(5);
    };
    updateCapacity(el.clientWidth);
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        updateCapacity(entry.contentRect.width);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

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

  const shelfRows = useMemo(() => {
    const rows: Audiobook[][] = [];
    for (let i = 0; i < filteredBooks.length; i += shelfCapacity) {
      rows.push(filteredBooks.slice(i, i + shelfCapacity));
    }
    // Always maintain at least 2 realistic shelves for balanced bookcase geometry
    while (rows.length < 2) {
      rows.push([]);
    }
    return rows;
  }, [filteredBooks, shelfCapacity]);

  const featuredProgress = featuredBook ? progressByBookId[featuredBook.id] : undefined;
  const featuredPct = featuredProgress
    ? Math.round(featuredProgress.completionRatio * 100)
    : 0;
  const featuredPlaying = featuredBook?.id === activeBookId && isPlaying;
  const featuredChapterIdx = featuredProgress?.chapterIndex ?? 0;
  const featuredChapter = featuredBook
    ? featuredBook.chapters[featuredChapterIdx] ?? featuredBook.chapters[0]
    : undefined;
  const featuredDisplayTitle = featuredBook
    ? formatCleanBookTitle(featuredBook.title, featuredBook.author)
    : '';
  const featuredChapterDisplay = featuredBook
    ? formatChapterDisplay(
        featuredChapter?.number ?? featuredChapterIdx + 1,
        featuredChapter?.title,
        featuredBook.chapters.length
      )
    : null;
  const featuredSnippet = useMemo(() => {
    const firstPara = featuredChapter?.paragraphs?.find((p) => p.trim().length > 0) || '';
    const fallback = featuredBook?.description || '';
    const raw = (firstPara || fallback).replace(/\s+/g, ' ').trim();
    if (!raw) return '';
    return raw.length > 170 ? `${raw.slice(0, 167).trimEnd()}…` : raw;
  }, [featuredBook?.description, featuredChapter?.paragraphs]);
  const featuredMinutesLeft = useMemo(() => {
    if (!featuredBook || featuredBook.totalDurationSeconds <= 0) return null;
    const ratio = featuredProgress?.completionRatio ?? 0;
    const remainingSec = Math.max(0, Math.round(featuredBook.totalDurationSeconds * (1 - ratio)));
    return Math.max(1, Math.round(remainingSec / 60));
  }, [featuredBook, featuredProgress?.completionRatio]);
  const totalLibraryMinutes = useMemo(
    () =>
      Math.round(
        books.reduce((sum, b) => sum + (b.totalDurationSeconds || 0), 0) / 60
      ),
    [books]
  );

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:py-10 space-y-7 sm:space-y-9 pb-10">
      {/* Top Action Strip */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between border-b border-[#c7c0b2] pb-4 dark:border-[#2c322e]">
        <div className="min-w-0">
          <h1 className="font-display text-2xl sm:text-4xl font-semibold tracking-tight text-[#121614] dark:text-[#eae7e0]">
            Your Library
          </h1>
          <p className="mt-1 text-xs sm:text-sm font-medium text-[#49524b] dark:text-[#a4aba5] tabular-nums">
            {books.length} {books.length === 1 ? 'imported item' : 'imported items'} ·{' '}
            {minutesToday} min today · {bookmarkCount} notes
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenVoices}
            className="folio-btn inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border-[#8fae9a] bg-[#dce8df] px-3 py-1.5 text-xs font-semibold text-[#163626] hover:bg-[#cfe0d4] dark:border-[#2c322e] dark:bg-[#1f2b24] dark:text-[#b8cfc0] dark:hover:bg-[#26352c] cursor-pointer whitespace-nowrap"
          >
            <Sliders className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate max-w-[160px] sm:max-w-none">{activeVoiceLabel}</span>
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
            className="folio-btn inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border-[#b0a99b] bg-[#fcfbf8] px-3 py-1.5 text-xs font-semibold text-[#121614] hover:bg-[#f0ece3] dark:border-[#353c37] dark:bg-[#1c201d] dark:text-[#eae7e0] dark:hover:bg-[#252b27] cursor-pointer whitespace-nowrap"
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

      {/* Continue Listening Spotlight — Spacious Full-Proportion Editorial Showcase */}
      {featuredBook && (
        <section
          aria-label="Continue listening"
          className="folio-card group relative overflow-hidden rounded-2xl bg-[#fcfbf8] dark:bg-[#191e1b]"
        >
          {/* MOBILE: Full-Width Tall Cover Top Canvas Blending Seamlessly Into Spacious Bottom Info */}
          <div className="relative md:hidden">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-[430px] sm:h-[460px] overflow-hidden"
            >
              <CoverArt
                book={featuredBook}
                showTitleOnFallback={false}
                aspectClass=""
                objectFit="cover"
                disableZoom={true}
                imgClassName="object-[50%_18%] transition-transform duration-500 group-hover:scale-[1.02]"
                className="h-full w-full"
              />
            </div>

            <div
              aria-hidden="true"
              className="folio-spotlight-scrim pointer-events-none absolute inset-0"
            />

            <button
              type="button"
              onClick={() => onPlayBook(featuredBook)}
              aria-label={`${featuredPlaying ? 'Pause' : 'Listen to'} ${featuredBook.title}`}
              className="absolute inset-0 z-0 cursor-pointer focus-visible:outline-none"
            />

            <div className="pointer-events-none relative z-10 flex min-h-[560px] sm:min-h-[600px] flex-col justify-end px-5 pb-6 pt-[325px] sm:px-7 sm:pb-7 sm:pt-[355px]">
              <div className="pointer-events-auto space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#5d2833] dark:text-[#d4aeb4] tabular-nums">
                  {featuredPct > 0 ? 'Continue Listening' : 'Ready to Play'}
                  {featuredBook.sourceType === 'tts' &&
                    featuredChapterDisplay &&
                    ` · ${featuredChapterDisplay.kicker}`}
                </p>

                <button
                  type="button"
                  onClick={() => onPlayBook(featuredBook)}
                  className="block w-full text-left cursor-pointer focus-visible:outline-none"
                >
                  <h2 className="font-display text-[28px] sm:text-4xl font-semibold leading-[1.12] tracking-tight text-[#121614] dark:text-[#f2efe9] line-clamp-2">
                    {featuredDisplayTitle}
                  </h2>
                </button>

                <p className="text-xs sm:text-sm font-medium text-[#353d37] dark:text-[#bcc3bd] truncate">
                  <span>{featuredBook.author}</span>
                  {featuredBook.sourceType === 'tts' &&
                    featuredChapterDisplay &&
                    featuredChapterDisplay.hasCustomTitle &&
                    featuredChapterDisplay.cleanTitle.toLowerCase() !==
                      featuredDisplayTitle.toLowerCase() && (
                      <span> · {featuredChapterDisplay.cleanTitle}</span>
                    )}
                  {featuredBook.totalDurationSeconds > 0 && (
                    <span className="tabular-nums">
                      {' '}
                      · {formatTotalLabel(featuredBook.totalDurationSeconds)}
                    </span>
                  )}
                </p>

                {featuredSnippet && (
                  <p className="pt-1 font-editorial text-sm italic leading-relaxed text-[#353d37] dark:text-[#b2b9b3] line-clamp-2">
                    “{featuredSnippet}”
                  </p>
                )}
              </div>

              <div className="pointer-events-auto mt-5 space-y-3">
                {featuredPct > 0 ? (
                  <div className="flex items-center gap-3">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#d6d0c3] dark:bg-[#2c332f]">
                      <div
                        className="h-full rounded-full bg-[#1a3b2b] dark:bg-[#b8cfc0] transition-all duration-300"
                        style={{ width: `${featuredPct}%` }}
                      />
                    </div>
                    <span className="shrink-0 text-xs font-semibold text-[#353d37] dark:text-[#bcc3bd] tabular-nums">
                      {featuredProgress?.finished
                        ? 'Finished'
                        : featuredMinutesLeft
                        ? `${featuredPct}% · ${featuredMinutesLeft}m left`
                        : `${featuredPct}%`}
                    </span>
                  </div>
                ) : null}

                <button
                  type="button"
                  onClick={() => onPlayBook(featuredBook)}
                  className="folio-btn inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border-transparent bg-[#1a3b2b] px-6 py-2.5 text-sm font-semibold text-[#fcfbf8] shadow-sm hover:bg-[#122a1e] dark:border-transparent dark:bg-[#b8cfc0] dark:text-[#141f19] dark:hover:bg-[#a6c2af] cursor-pointer"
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
              </div>
            </div>
          </div>

          {/* DESKTOP: Balanced Two-Column Editorial Spread (Natural Unzoomed Right Portrait Stage) */}
          <div className="hidden md:grid md:grid-cols-[1.18fr_0.82fr] md:min-h-[470px] lg:min-h-[510px]">
            <div className="flex flex-col justify-between p-8 lg:p-11">
              <div className="space-y-3">
                <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#5d2833] dark:text-[#d4aeb4] tabular-nums">
                  {featuredPct > 0 ? 'Continue Listening' : 'Ready to Play'}
                  {featuredBook.sourceType === 'tts' &&
                    featuredChapterDisplay &&
                    ` · ${featuredChapterDisplay.kicker}`}
                </p>

                <button
                  type="button"
                  onClick={() => onPlayBook(featuredBook)}
                  className="block text-left cursor-pointer focus-visible:outline-none"
                >
                  <h2 className="font-display text-3xl lg:text-[42px] font-semibold leading-[1.09] tracking-tight text-[#121614] dark:text-[#f2efe9] line-clamp-3 hover:underline decoration-[#1a3b2b]/40 dark:decoration-[#b8cfc0]/40 underline-offset-4">
                    {featuredDisplayTitle}
                  </h2>
                </button>

                <p className="text-sm lg:text-base font-medium text-[#353d37] dark:text-[#bcc3bd]">
                  <span>{featuredBook.author}</span>
                  {featuredBook.sourceType === 'tts' &&
                    featuredChapterDisplay &&
                    featuredChapterDisplay.hasCustomTitle &&
                    featuredChapterDisplay.cleanTitle.toLowerCase() !==
                      featuredDisplayTitle.toLowerCase() && (
                      <span> · {featuredChapterDisplay.cleanTitle}</span>
                    )}
                  {featuredBook.totalDurationSeconds > 0 && (
                    <span className="tabular-nums">
                      {' '}
                      · {formatTotalLabel(featuredBook.totalDurationSeconds)}
                    </span>
                  )}
                </p>

                {featuredSnippet && (
                  <p className="pt-3 max-w-xl font-editorial text-base italic leading-[1.7] text-[#353d37] dark:text-[#b2b9b3] line-clamp-3">
                    “{featuredSnippet}”
                  </p>
                )}
              </div>

              <div className="mt-8 space-y-4">
                {featuredPct > 0 ? (
                  <div className="flex items-center gap-3.5 max-w-md">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#d6d0c3] dark:bg-[#2c332f]">
                      <div
                        className="h-full rounded-full bg-[#1a3b2b] dark:bg-[#b8cfc0] transition-all duration-300"
                        style={{ width: `${featuredPct}%` }}
                      />
                    </div>
                    <span className="shrink-0 text-xs font-semibold text-[#353d37] dark:text-[#bcc3bd] tabular-nums">
                      {featuredProgress?.finished
                        ? 'Finished'
                        : featuredMinutesLeft
                        ? `${featuredPct}% · ${featuredMinutesLeft} min left`
                        : `${featuredPct}%`}
                    </span>
                  </div>
                ) : (
                  <p className="text-xs font-medium text-[#49524b] dark:text-[#a4aba5]">
                    {featuredBook.chapters.length}{' '}
                    {featuredBook.chapters.length === 1 ? 'part' : 'parts'} ready to listen
                  </p>
                )}

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => onPlayBook(featuredBook)}
                    className="folio-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl border-transparent bg-[#1a3b2b] px-7 py-2.5 text-sm font-semibold text-[#fcfbf8] shadow-sm hover:bg-[#122a1e] dark:border-transparent dark:bg-[#b8cfc0] dark:text-[#141f19] dark:hover:bg-[#a6c2af] cursor-pointer"
                  >
                    {featuredPlaying ? (
                      <>
                        <Pause className="h-4 w-4 fill-current" />
                        Pause Listening
                      </>
                    ) : (
                      <>
                        <Play className="h-4 w-4 fill-current" />
                        {featuredPct > 0 ? 'Resume Listening' : 'Start Listening'}
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onPlayBook(featuredBook)}
              aria-label={`${featuredPlaying ? 'Pause' : 'Listen to'} ${featuredBook.title}`}
              className="relative overflow-hidden cursor-pointer focus-visible:outline-none"
            >
              <CoverArt
                book={featuredBook}
                showTitleOnFallback={false}
                aspectClass=""
                objectFit="cover"
                disableZoom={true}
                imgClassName="object-[50%_18%] transition-transform duration-500 group-hover:scale-[1.02]"
                className="h-full w-full"
              />
              <span
                aria-hidden="true"
                className="folio-spotlight-desktop-edge pointer-events-none absolute inset-y-0 left-0 w-24"
              />
            </button>
          </div>
        </section>
      )}

      {/* Quick Import Strip — Single Row on Mobile & Desktop */}
      <div className="grid grid-cols-3 gap-2 sm:flex sm:flex-wrap sm:items-center sm:gap-2.5">
        <button
          type="button"
          onClick={() => onOpenImport('file')}
          className="folio-btn inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border-[#b0a99b] bg-[#fcfbf8] px-2.5 py-2 text-xs font-semibold text-[#121614] hover:bg-[#f0ece3] dark:border-[#353c37] dark:bg-[#1c201d] dark:text-[#eae7e0] dark:hover:bg-[#252b27] sm:px-3.5 cursor-pointer whitespace-nowrap"
        >
          <Upload className="h-3.5 w-3.5 shrink-0 text-[#1a3b2b] dark:text-[#b8cfc0]" />
          <span className="sm:hidden">Upload File</span>
          <span className="hidden sm:inline">Upload EPUB / PDF / Audio</span>
        </button>
        <button
          type="button"
          onClick={() => onOpenImport('text')}
          className="folio-btn inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border-[#b0a99b] bg-[#fcfbf8] px-2.5 py-2 text-xs font-semibold text-[#121614] hover:bg-[#f0ece3] dark:border-[#353c37] dark:bg-[#1c201d] dark:text-[#eae7e0] dark:hover:bg-[#252b27] sm:px-3.5 cursor-pointer whitespace-nowrap"
        >
          <FileText className="h-3.5 w-3.5 shrink-0 text-[#1a3b2b] dark:text-[#b8cfc0]" />
          <span>Paste Text</span>
        </button>
        <button
          type="button"
          onClick={() => onOpenImport('link')}
          className="folio-btn inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border-[#b0a99b] bg-[#fcfbf8] px-2.5 py-2 text-xs font-semibold text-[#121614] hover:bg-[#f0ece3] dark:border-[#353c37] dark:bg-[#1c201d] dark:text-[#eae7e0] dark:hover:bg-[#252b27] sm:px-3.5 cursor-pointer whitespace-nowrap"
        >
          <Link2 className="h-3.5 w-3.5 shrink-0 text-[#5d2833] dark:text-[#c9a4aa]" />
          <span>Add Link</span>
        </button>
      </div>

      {/* ====================================================================
          CRAFTED WOODEN BOOKCASE SHELF
         ==================================================================== */}
      <section
        ref={bookcaseRef}
        aria-label="Bookshelf"
        className="folio-bookcase"
      >
        {/* Top Wooden Cabinet Rail (Collections, Title, Grid/List, Edit) */}
        <div className="folio-bookcase-rail px-3.5 py-2.5 sm:px-5 sm:py-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            {/* Left: Import & Collections */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onOpenImport('file')}
                className="folio-wood-btn inline-flex h-8 items-center gap-1 rounded-md px-3 text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                Add
              </button>

              <select
                value={genreFilter}
                onChange={(e) => setGenreFilter(e.target.value as Genre)}
                aria-label="Filter collection"
                className="folio-wood-btn h-8 rounded-md px-2.5 text-xs font-semibold cursor-pointer"
              >
                {GENRE_FILTERS.map((g) => (
                  <option key={g} value={g} className="bg-[#fcfbf8] text-[#121614] dark:bg-[#1c201d] dark:text-[#eae7e0]">
                    {g === 'All' ? 'All Collections' : g}
                  </option>
                ))}
              </select>
            </div>

            {/* Center Label */}
            <span className="hidden md:block font-display text-base font-bold tracking-tight text-[#3a2410] dark:text-[#e8dfd2]">
              {genreFilter === 'All' ? 'Bookshelf' : genreFilter}
            </span>

            {/* Right: Shelf/List Toggle + Edit Toggle */}
            <div className="flex items-center gap-2">
              <div
                role="group"
                aria-label="Library view mode"
                className="inline-flex overflow-hidden rounded-md border border-[#5c3c18]/40 dark:border-white/15"
              >
                <button
                  type="button"
                  data-active={layoutMode === 'shelf'}
                  onClick={() => setLayoutMode('shelf')}
                  aria-label="Bookshelf view"
                  title="Bookshelf view"
                  className="folio-wood-btn flex h-8 w-9 items-center justify-center border-0 rounded-none cursor-pointer"
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  data-active={layoutMode === 'list'}
                  onClick={() => setLayoutMode('list')}
                  aria-label="List view"
                  title="List view"
                  className="folio-wood-btn flex h-8 w-9 items-center justify-center border-0 border-l border-[#5c3c18]/35 dark:border-white/10 rounded-none cursor-pointer"
                >
                  <List className="h-3.5 w-3.5" />
                </button>
              </div>

              {books.length > 0 && (
                <button
                  type="button"
                  data-active={isEditMode}
                  onClick={() => {
                    setIsEditMode((v) => !v);
                    setConfirmDeleteId(null);
                  }}
                  className="folio-wood-btn h-8 rounded-md px-3 text-xs font-semibold cursor-pointer"
                >
                  {isEditMode ? 'Done' : 'Edit'}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Recessed Wooden Search Bar */}
        {books.length > 0 && (
          <div className="relative z-10 px-4 pt-4 pb-1 sm:px-8">
            <div className="relative mx-auto max-w-sm">
              <Search
                className="pointer-events-none absolute top-1/2 left-3.5 h-3.5 w-3.5 -translate-y-1/2 text-[#4b3118]/70 dark:text-[#d5cabd]/60"
                aria-hidden="true"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search bookshelf..."
                aria-label="Search imported books"
                className="folio-wood-search w-full rounded-full py-1.5 pr-4 pl-9 text-xs sm:text-sm font-medium focus:outline-none"
              />
            </div>
          </div>
        )}

        {/* EMPTY LIBRARY SHELF INVITATION */}
        {books.length === 0 ? (
          <div className="pt-6">
            <div className="px-5 sm:px-10 pt-4">
              <div className="grid grid-cols-1 gap-6 sm:grid-cols-3 items-end justify-items-center">
                <button
                  type="button"
                  onClick={() => onOpenImport('file')}
                  className="folio-shelf-book group flex aspect-[3/4] w-40 sm:w-44 flex-col justify-between bg-[#254636] p-4 text-left text-[#f6f4ef] cursor-pointer"
                >
                  <div className="flex items-center justify-between text-[#b8cfc0]">
                    <span className="text-[10px] font-bold uppercase tracking-[0.14em]">
                      Vol. I
                    </span>
                    <Upload className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="font-display text-lg font-semibold leading-snug">
                      Upload Book or Audio
                    </p>
                    <p className="mt-1 text-[11px] text-[#cfe0d5] leading-snug">
                      EPUB, PDF, TXT, Markdown, MP3, M4B
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => onOpenImport('text')}
                  className="folio-shelf-book group flex aspect-[3/4] w-40 sm:w-44 flex-col justify-between bg-[#6d434b] p-4 text-left text-[#f6f4ef] cursor-pointer"
                >
                  <div className="flex items-center justify-between text-[#eed6da]">
                    <span className="text-[10px] font-bold uppercase tracking-[0.14em]">
                      Vol. II
                    </span>
                    <FileText className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="font-display text-lg font-semibold leading-snug">
                      Paste Text or Notes
                    </p>
                    <p className="mt-1 text-[11px] text-[#eed6da] leading-snug">
                      Essays, study notes, or pasted chapters
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => onOpenImport('link')}
                  className="folio-shelf-book group flex aspect-[3/4] w-40 sm:w-44 flex-col justify-between bg-[#2e3531] p-4 text-left text-[#f6f4ef] cursor-pointer"
                >
                  <div className="flex items-center justify-between text-[#c8d4cc]">
                    <span className="text-[10px] font-bold uppercase tracking-[0.14em]">
                      Vol. III
                    </span>
                    <Link2 className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="font-display text-lg font-semibold leading-snug">
                      Read Any Web Link
                    </p>
                    <p className="mt-1 text-[11px] text-[#c8d4cc] leading-snug">
                      Articles, docs, Medium, Substack, PDFs
                    </p>
                  </div>
                </button>
              </div>
            </div>
            <div className="folio-shelf-ledge-wrap">
              <div className="folio-shelf-surface" />
              <div className="folio-shelf-front flex items-center justify-center px-4 py-1">
                <span className="text-[11px] font-semibold tracking-wide text-[#4a3016] dark:text-[#cabdab]">
                  Pick a volume above to place your first project on the shelf
                </span>
              </div>
            </div>
            <div className="h-24" />
            <div className="folio-shelf-ledge-wrap">
              <div className="folio-shelf-surface" />
              <div className="folio-shelf-front" />
            </div>
          </div>
        ) : filteredBooks.length === 0 ? (
          /* NO MATCHING FILTER */
          <div className="py-12 px-6 text-center">
            <p className="font-display text-xl font-semibold text-[#2d1c0c] dark:text-[#eae4da]">
              No matching items on this shelf
            </p>
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setGenreFilter('All');
              }}
              className="folio-wood-btn mt-4 rounded-lg px-4 py-2 text-xs font-semibold cursor-pointer"
            >
              Show All Projects
            </button>
            <div className="mt-8 folio-shelf-ledge-wrap -mx-6 -mb-12">
              <div className="folio-shelf-surface" />
              <div className="folio-shelf-front" />
            </div>
          </div>
        ) : layoutMode === 'shelf' ? (
          /* ================================================================
             SHELF VIEW — Physical Book Objects Sitting Squarely on Wooden Planks
             ================================================================ */
          <div className="pt-4">
            {shelfRows.map((row, rowIdx) => (
              <div key={`shelf-${rowIdx}`}>
                <div className="px-5 sm:px-9 pt-6">
                  <div
                    className="grid items-end gap-5 sm:gap-7"
                    style={{
                      gridTemplateColumns: `repeat(${shelfCapacity}, minmax(0, 1fr))`,
                    }}
                  >
                    {row.length === 0 ? (
                      <div className="col-span-full h-28 sm:h-40" aria-hidden="true" />
                    ) : (
                      row.map((book) => {
                        const prog = progressByBookId[book.id];
                        const pct = prog ? Math.round(prog.completionRatio * 100) : 0;
                        const playing = activeBookId === book.id && isPlaying;
                        const isActive = activeBookId === book.id;
                        const confirmingDelete = confirmDeleteId === book.id;

                        return (
                          <div
                            key={book.id}
                            className="relative flex flex-col items-center group"
                          >
                            {/* Physical Book Standing Upright on Shelf */}
                            <div className="folio-shelf-book relative w-full max-w-[162px] overflow-hidden bg-[#1e2620]">
                              <button
                                type="button"
                                onClick={() => {
                                  if (isEditMode) {
                                    setConfirmDeleteId(confirmingDelete ? null : book.id);
                                  } else {
                                    onPlayBook(book);
                                  }
                                }}
                                aria-label={
                                  isEditMode
                                    ? `Manage ${book.title}`
                                    : `${playing ? 'Pause' : 'Listen to'} ${book.title}`
                                }
                                className="block w-full text-left cursor-pointer focus-visible:outline-none"
                              >
                                <CoverArt
                                  book={book}
                                  showTitleOnFallback={true}
                                  className="w-full"
                                />

                                {/* Subtle silk bookmark ribbon on active/playing book */}
                                {isActive && (
                                  <span
                                    aria-hidden="true"
                                    className="pointer-events-none absolute top-0 right-3 z-20 h-6 w-3 bg-[#254636] shadow-sm dark:bg-[#b8cfc0]"
                                    style={{
                                      clipPath: 'polygon(0 0, 100% 0, 100% 100%, 50% 74%, 0 100%)',
                                    }}
                                  />
                                )}

                                {/* Quiet hover/focus overlay scrim with Play/Resume */}
                                {!isEditMode && (
                                  <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex items-center justify-between gap-1.5 bg-gradient-to-t from-black/80 via-black/40 to-transparent px-2.5 pt-6 pb-2.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
                                    <span className="min-w-0 truncate text-[10px] font-semibold text-white/90">
                                      {book.author}
                                    </span>
                                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#fcfbf8] text-[#1a3b2b] shadow">
                                      {playing ? (
                                        <Pause className="h-3 w-3 fill-current" />
                                      ) : (
                                        <Play className="h-3 w-3 fill-current ml-0.5" />
                                      )}
                                    </span>
                                  </div>
                                )}

                                {/* Ultra-thin resting progress line along bottom edge */}
                                {pct > 0 && (
                                  <div className="pointer-events-none absolute right-0 bottom-0 left-0 z-20 h-[3px] bg-black/30">
                                    <div
                                      className="h-full bg-[#b8cfc0]"
                                      style={{ width: `${pct}%` }}
                                    />
                                  </div>
                                )}
                              </button>

                              {/* Edit Mode Delete Action */}
                              {isEditMode && (
                                <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-black/55 p-2 text-center backdrop-blur-[1px]">
                                  {confirmingDelete ? (
                                    <div className="space-y-1.5 w-full">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          onDeleteBook(book.id);
                                          setConfirmDeleteId(null);
                                        }}
                                        className="w-full rounded-md bg-[#9b3a3a] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#822e2e] cursor-pointer"
                                      >
                                        Delete
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteId(null)}
                                        className="w-full rounded-md bg-[#fcfbf8]/95 px-2.5 py-1 text-[11px] font-semibold text-[#121614] cursor-pointer"
                                      >
                                        Cancel
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteId(book.id)}
                                      aria-label={`Remove ${book.title}`}
                                      className="flex h-10 w-10 items-center justify-center rounded-full bg-[#9b3a3a] text-white shadow-md hover:bg-[#b54444] cursor-pointer"
                                    >
                                      <Trash2 className="h-4 w-4" />
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* Beveled Wooden Shelf Plank */}
                <div className="folio-shelf-ledge-wrap">
                  <div className="folio-shelf-surface" />
                  <div className="folio-shelf-front" />
                </div>
              </div>
            ))}
          </div>
        ) : (
          /* ================================================================
             LIST VIEW — Clean Catalog Table inside Bookcase Frame
             ================================================================ */
          <div className="p-4 sm:p-6">
            <div className="divide-y divide-[#cfc9bb] overflow-hidden rounded-xl border border-[#b8b1a3] bg-[#fcfbf8] dark:divide-[#2c322e] dark:border-[#3b2e24] dark:bg-[#1c201d]/95">
              {filteredBooks.map((book) => {
                const prog = progressByBookId[book.id];
                const pct = prog ? Math.round(prog.completionRatio * 100) : 0;
                const playing = activeBookId === book.id && isPlaying;
                const curChIdx = prog?.chapterIndex ?? 0;
                const curCh = book.chapters[curChIdx] ?? book.chapters[0];
                const chLabel = formatChapterDisplay(
                  curCh?.number ?? curChIdx + 1,
                  curCh?.title,
                  book.chapters.length
                );

                return (
                  <div
                    key={book.id}
                    className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between hover:bg-[#f2eee5] dark:hover:bg-[#222723] transition-colors"
                  >
                    <div className="flex items-center gap-4 min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => onPlayBook(book)}
                        className="w-12 shrink-0 cursor-pointer"
                      >
                        <CoverArt
                          book={book}
                          showTitleOnFallback={false}
                          className="h-16 w-12 rounded border border-[#b0a99b] dark:border-[#353c37]"
                        />
                      </button>

                      <div className="min-w-0 flex-1">
                        <p className="text-[10px] font-semibold uppercase tracking-[0.11em] text-[#5d2833] dark:text-[#c9a4aa]">
                          {book.importFormat.toUpperCase()} · {book.genre}
                        </p>
                        <button
                          type="button"
                          onClick={() => onPlayBook(book)}
                          className="mt-0.5 text-left cursor-pointer block w-full"
                        >
                          <h3 className="font-display text-base sm:text-lg font-semibold text-[#121614] dark:text-[#eae7e0] truncate">
                            {formatCleanBookTitle(book.title, book.author)}
                          </h3>
                        </button>
                        <p className="text-xs font-medium text-[#49524b] dark:text-[#a4aba5] truncate tabular-nums">
                          {book.author}
                          {book.sourceType === 'tts' && book.chapters.length > 0 && ` · ${chLabel.compact}`}
                          {book.totalDurationSeconds > 0
                            ? ` · ${formatTotalLabel(book.totalDurationSeconds)}`
                            : book.fileSizeBytes
                            ? ` · ${formatFileSize(book.fileSizeBytes)}`
                            : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <div className="w-24 hidden sm:block">
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#d6d0c3] dark:bg-[#2a302c]">
                          <div
                            className="h-full rounded-full bg-[#1a3b2b] dark:bg-[#b8cfc0]"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <p className="mt-1 text-right text-[10px] font-semibold text-[#49524b] dark:text-[#a4aba5] tabular-nums">
                          {prog?.finished ? 'Finished' : `${pct}%`}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => onPlayBook(book)}
                        className="folio-btn inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border-transparent bg-[#1a3b2b] px-4 py-1.5 text-xs font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:border-transparent dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer"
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
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              onDeleteBook(book.id);
                              setConfirmDeleteId(null);
                            }}
                            className="min-h-[38px] rounded-lg bg-[#9b3a3a] px-2.5 text-xs font-semibold text-white cursor-pointer"
                          >
                            Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            aria-label="Cancel delete"
                            className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#b0a99b] bg-[#f1ede4] text-[#49524b] dark:border-[#353c37] dark:bg-[#242926] cursor-pointer"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(book.id)}
                          aria-label={`Remove ${book.title}`}
                          className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#b0a99b] bg-[#f1ede4] text-[#49524b] hover:border-[#b57a7a] hover:bg-[#f9eded] hover:text-[#8f2e2e] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#a4aba5] cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Quiet Archival Library Summary Footer */}
      {books.length > 0 && (
        <footer className="flex flex-col gap-2 border-t border-[#c7c0b2] pt-5 text-xs font-medium text-[#49524b] sm:flex-row sm:items-center sm:justify-between dark:border-[#2c322e] dark:text-[#a4aba5] tabular-nums">
          <span>
            {books.length} {books.length === 1 ? 'volume' : 'volumes'} in your shelf
            {totalLibraryMinutes > 0 && ` · ${totalLibraryMinutes} min total listening`}
          </span>
          <span>
            {minutesToday} min listened today · {bookmarkCount}{' '}
            {bookmarkCount === 1 ? 'saved note' : 'saved notes'}
          </span>
        </footer>
      )}
    </div>
  );
}
