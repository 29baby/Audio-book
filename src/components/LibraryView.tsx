import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark as BookmarkIcon,
  BookOpen,
  FileText,
  LayoutGrid,
  Link2,
  List,
  Moon,
  Pause,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
  Search,
  Sliders,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  Audiobook,
  Bookmark,
  BookProgress,
  CompanionVoiceConfig,
  CreateBookmarkInput,
  DailyListeningLog,
  Genre,
} from '../types/audiobook';
import {
  formatChapterDisplay,
  formatCleanBookTitle,
  formatDuration,
  formatFileSize,
  formatTotalLabel,
} from '../utils/textAndTime';
import { CoverArt } from './CoverArt';
import { BookCompanionPanel } from './BookCompanionPanel';
import { ListeningRhythmCard } from './ListeningRhythmCard';
import { MusicLibrarySection } from './MusicLibrarySection';

interface LibraryViewProps {
  books: Audiobook[];
  progressByBookId: Record<string, BookProgress>;
  bookmarks: Bookmark[];
  listeningLog: DailyListeningLog;
  activeBookId: string | null;
  activeChapterIndex: number;
  activeSentenceIndex?: number;
  activeCurrentTime: number;
  playbackRate: number;
  isPlaying: boolean;
  minutesToday: number;
  bookmarkCount: number;
  activeVoiceLabel: string;
  voiceConfig?: CompanionVoiceConfig;
  dailyGoalMinutes: number;
  weeklyGoalDays: number;
  celebrateGoals: boolean;
  lastCelebratedDailyDate?: string;
  lastCelebratedWeeklyKey?: string;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onUpdateGoals: (patch: {
    dailyGoalMinutes?: number;
    weeklyGoalDays?: number;
    celebrateGoals?: boolean;
    lastCelebratedDailyDate?: string;
    lastCelebratedWeeklyKey?: string;
  }) => void;
  onPlayBook: (book: Audiobook) => void;
  onTogglePlayInline: (book: Audiobook) => void;
  onPlayChapterInline: (book: Audiobook, chapterIndex: number) => void;
  onSkipBy: (seconds: number) => void;
  onCycleSpeed: () => void;
  onPauseBook?: () => void;
  onAddBookmark: (input: string | CreateBookmarkInput) => void;
  onJumpToBookmark: (bm: Bookmark) => void;
  onDeleteBookmark: (id: string) => void;
  onDeleteBook: (bookId: string) => void;
  onOpenImport: (tab?: 'file' | 'text' | 'link') => void;
  onOpenVoices: () => void;
  onOpenBookmarks: () => void;
  onNotice?: (message: string) => void;
}

const GENRE_FILTERS: Genre[] = [
  'All',
  'Books',
  'Articles',
  'Study & Notes',
  'Audio Files',
];

type LibraryLayoutMode = 'shelf' | 'list';
type DeskTab = 'chapters' | 'preview' | 'notes' | 'companion';

export function LibraryView({
  books,
  progressByBookId,
  bookmarks,
  listeningLog,
  activeBookId,
  activeChapterIndex,
  activeSentenceIndex,
  activeCurrentTime,
  playbackRate,
  isPlaying,
  minutesToday,
  bookmarkCount,
  activeVoiceLabel,
  voiceConfig,
  dailyGoalMinutes,
  weeklyGoalDays,
  celebrateGoals,
  lastCelebratedDailyDate,
  lastCelebratedWeeklyKey,
  theme,
  onToggleTheme,
  onUpdateGoals,
  onPlayBook,
  onTogglePlayInline,
  onPlayChapterInline,
  onSkipBy,
  onCycleSpeed,
  onPauseBook,
  onAddBookmark,
  onJumpToBookmark,
  onDeleteBookmark,
  onDeleteBook,
  onOpenImport,
  onOpenVoices,
  onOpenBookmarks,
  onNotice,
}: LibraryViewProps) {
  const [query, setQuery] = useState('');
  const [genreFilter, setGenreFilter] = useState<Genre>('All');
  const [layoutMode, setLayoutMode] = useState<LibraryLayoutMode>('shelf');
  const [isEditMode, setIsEditMode] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [selectedBookId, setSelectedBookId] = useState<string | null>(activeBookId);
  const [deskTab, setDeskTab] = useState<DeskTab>('chapters');
  const [previewChapterIdx, setPreviewChapterIdx] = useState<number>(0);
  const [noteComposerOpen, setNoteComposerOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const [shelfCapacity, setShelfCapacity] = useState<number>(5);
  const bookcaseRef = useRef<HTMLDivElement | null>(null);
  const deskRef = useRef<HTMLElement | null>(null);

  // Adapt books-per-shelf dynamically so every row sits squarely on a real plank
  useEffect(() => {
    const el = bookcaseRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const updateCapacity = (width: number) => {
      if (width < 520) setShelfCapacity(2);
      else if (width < 760) setShelfCapacity(3);
      else if (width < 1040) setShelfCapacity(4);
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

  // Keep selected book valid when books change or active book switches
  const deskBook = useMemo(() => {
    if (books.length === 0) return null;
    if (selectedBookId) {
      const match = books.find((b) => b.id === selectedBookId);
      if (match) return match;
    }
    if (activeBookId) {
      const active = books.find((b) => b.id === activeBookId);
      if (active) return active;
    }
    return [...books].sort(
      (a, b) =>
        (progressByBookId[b.id]?.lastPlayedAt ?? b.addedAt) -
        (progressByBookId[a.id]?.lastPlayedAt ?? a.addedAt)
    )[0];
  }, [activeBookId, books, progressByBookId, selectedBookId]);

  useEffect(() => {
    if (!deskBook) return;
    const savedIdx = progressByBookId[deskBook.id]?.chapterIndex ?? 0;
    const targetIdx = deskBook.id === activeBookId ? activeChapterIndex : savedIdx;
    const safeIdx = Math.max(0, Math.min(targetIdx, Math.max(0, deskBook.chapters.length - 1)));
    setPreviewChapterIdx(safeIdx);
  }, [activeBookId, activeChapterIndex, deskBook?.id]); // eslint-disable-line react-hooks/exhaustive-deps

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
    while (rows.length < 2) {
      rows.push([]);
    }
    return rows;
  }, [filteredBooks, shelfCapacity]);

  const deskProgress = deskBook ? progressByBookId[deskBook.id] : undefined;
  const deskPct = deskProgress ? Math.round(deskProgress.completionRatio * 100) : 0;
  const deskIsActive = Boolean(deskBook && deskBook.id === activeBookId);
  const deskPlaying = deskIsActive && isPlaying;
  const deskDisplayTitle = deskBook
    ? formatCleanBookTitle(deskBook.title, deskBook.author)
    : '';
  const deskChapter = deskBook
    ? deskBook.chapters[previewChapterIdx] ?? deskBook.chapters[0]
    : undefined;
  const deskChapterDisplay = deskBook
    ? formatChapterDisplay(
        deskChapter?.number ?? previewChapterIdx + 1,
        deskChapter?.title,
        deskBook.chapters.length
      )
    : null;
  const deskMinutesLeft = useMemo(() => {
    if (!deskBook || deskBook.totalDurationSeconds <= 0) return null;
    const ratio = deskProgress?.completionRatio ?? 0;
    const remainingSec = Math.max(
      0,
      Math.round(deskBook.totalDurationSeconds * (1 - ratio))
    );
    return Math.max(1, Math.round(remainingSec / 60));
  }, [deskBook, deskProgress?.completionRatio]);

  const deskBookmarks = useMemo(() => {
    if (!deskBook) return [];
    return bookmarks
      .filter((bm) => bm.bookId === deskBook.id)
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [bookmarks, deskBook]);

  const recentBookmarks = useMemo(
    () => [...bookmarks].sort((a, b) => b.createdAt - a.createdAt).slice(0, 3),
    [bookmarks]
  );

  const upNextBooks = useMemo(() => {
    return [...books]
      .filter((b) => b.id !== deskBook?.id)
      .sort((a, b) => {
        const pa = progressByBookId[a.id];
        const pb = progressByBookId[b.id];
        const inProgA = pa && pa.completionRatio > 0 && !pa.finished ? 1 : 0;
        const inProgB = pb && pb.completionRatio > 0 && !pb.finished ? 1 : 0;
        if (inProgA !== inProgB) return inProgB - inProgA;
        return (pb?.lastPlayedAt ?? b.addedAt) - (pa?.lastPlayedAt ?? a.addedAt);
      })
      .slice(0, 3);
  }, [books, deskBook?.id, progressByBookId]);

  const totalLibraryMinutes = useMemo(
    () =>
      Math.round(
        books.reduce((sum, b) => sum + (b.totalDurationSeconds || 0), 0) / 60
      ),
    [books]
  );

  const previewParagraphs = useMemo(() => {
    if (!deskChapter?.paragraphs?.length) return [];
    return deskChapter.paragraphs.filter((p) => p.trim().length > 0).slice(0, 4);
  }, [deskChapter?.paragraphs]);

  const handleSelectBookForDesk = (book: Audiobook, shouldScroll = true) => {
    setSelectedBookId(book.id);
    if (shouldScroll) {
      requestAnimationFrame(() => {
        deskRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  };

  const handleSaveQuickNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!deskBook || !noteDraft.trim()) return;
    if (deskIsActive) {
      onAddBookmark({ note: noteDraft.trim() });
    } else {
      const chIdx = deskProgress?.chapterIndex ?? 0;
      const ch = deskBook.chapters[chIdx] ?? deskBook.chapters[0];
      const firstLine = ch?.paragraphs?.find((p) => p.trim().length > 0) ?? '';
      onAddBookmark({
        note: noteDraft.trim(),
        chapterIndex: chIdx,
        timeSeconds: deskProgress?.currentTimeSeconds ?? 0,
        excerpt: firstLine.slice(0, 140),
      });
    }
    setNoteDraft('');
    setNoteComposerOpen(false);
    setDeskTab('notes');
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:py-8 space-y-7 sm:space-y-8 pb-10">
      {/* Compact Header Strip */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between border-b border-[#c7c0b2] pb-3.5 dark:border-[#2c322e]">
        <div className="min-w-0">
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[#121614] dark:text-[#eae7e0]">
            Your Library
          </h1>
          <p className="mt-1 text-xs sm:text-sm font-medium text-[#49524b] dark:text-[#a4aba5] tabular-nums">
            {books.length} {books.length === 1 ? 'volume' : 'volumes'} · {minutesToday}{' '}
            min today · {bookmarkCount} {bookmarkCount === 1 ? 'note' : 'notes'}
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

      {/* ====================================================================
          1. DEEP HONEY-PINE SKEUOMORPHIC WOODEN BOOKCASE (FRONT & CENTER)
         ==================================================================== */}
      <section
        ref={bookcaseRef}
        aria-label="Bookshelf"
        className="folio-bookcase"
      >
        {/* Top Wooden Cabinet Rail (Add, Collections, Title, Grid/List, Edit) */}
        <div className="folio-bookcase-rail px-3 py-2.5 sm:px-5 sm:py-3">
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
                  <option
                    key={g}
                    value={g}
                    className="bg-[#fcfbf8] text-[#121614] dark:bg-[#1c201d] dark:text-[#eae7e0]"
                  >
                    {g === 'All' ? 'All Collections' : g}
                  </option>
                ))}
              </select>
            </div>

            {/* Center Label */}
            <span className="hidden md:block font-display text-base font-bold tracking-tight text-[#2d1805] dark:text-[#e8dfd2]">
              {genreFilter === 'All' ? 'Bookshelf' : genreFilter}
            </span>

            {/* Right: Shelf / List Toggle + Edit */}
            <div className="flex items-center gap-2">
              <div
                role="group"
                aria-label="Library view mode"
                className="inline-flex overflow-hidden rounded-md border border-[#4c2b07]/60 dark:border-white/15"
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
                  className="folio-wood-btn flex h-8 w-9 items-center justify-center border-0 border-l border-[#4c2b07]/45 dark:border-white/10 rounded-none cursor-pointer"
                >
                  <List className="h-3.5 w-3.5" />
                </button>
              </div>

              {books.length > 0 && (
                <button
                  type="button"
                  data-active={isEditMode}
                  onClick={() => {
                    setIsEditMode((prev) => !prev);
                    setConfirmDeleteId(null);
                  }}
                  className="folio-wood-btn h-8 rounded-md px-3 text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  {isEditMode ? 'Done' : 'Edit'}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Main 3D Cabinet Shell: Outer Vertical Stiles + Recessed Honey-Pine Interior */}
        <div className="folio-bookcase-frame">
          <div className="folio-bookcase-stile-left" aria-hidden="true" />

          <div className="folio-bookcase-interior">
            {/* Recessed Wooden Search Fascia Header */}
            {books.length > 0 && (
              <div className="folio-search-beam">
                <div className="relative mx-auto max-w-md">
                  <Search
                    className="pointer-events-none absolute top-1/2 left-3.5 h-3.5 w-3.5 -translate-y-1/2 text-[#2d1805]/75 dark:text-[#d5cabd]/60"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search bookshelf..."
                    aria-label="Search bookshelf"
                    className="folio-wood-search w-full rounded-full py-1.5 pr-4 pl-9 text-xs sm:text-sm font-medium focus:outline-none"
                  />
                </div>
              </div>
            )}

            {books.length === 0 ? (
              /* EMPTY LIBRARY — Real wooden shelves displaying three tactile import cards */
              <div>
                <div className="folio-shelf-bay">
                  <div className="folio-bay-wall-left" aria-hidden="true" />
                  <div className="folio-bay-wall-right" aria-hidden="true" />
                  <div className="folio-bay-top-shadow" aria-hidden="true" />

                  <div className="folio-shelf-books-wrap">
                    <div className="flex flex-wrap items-end justify-center gap-6 sm:gap-9">
                      <button
                        type="button"
                        onClick={() => onOpenImport('file')}
                        className="group relative"
                      >
                        <div className="folio-book-contact-shadow" aria-hidden="true" />
                        <div className="folio-shelf-book flex aspect-[3/4] w-36 sm:w-44 flex-col justify-between bg-[#254636] p-4 text-left text-[#f6f4ef] cursor-pointer">
                          <div className="flex items-center justify-between text-[#b8cfc0]">
                            <Upload className="h-5 w-5" />
                            <span className="text-[10px] font-semibold uppercase tracking-widest">
                              File
                            </span>
                          </div>
                          <div>
                            <p className="font-display text-lg font-semibold leading-tight">
                              Upload File
                            </p>
                            <p className="mt-1 text-[11px] text-[#cfe0d5] leading-snug">
                              EPUB, PDF, TXT, or audio
                            </p>
                          </div>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => onOpenImport('text')}
                        className="group relative"
                      >
                        <div className="folio-book-contact-shadow" aria-hidden="true" />
                        <div className="folio-shelf-book flex aspect-[3/4] w-36 sm:w-44 flex-col justify-between bg-[#6d434b] p-4 text-left text-[#f6f4ef] cursor-pointer">
                          <div className="flex items-center justify-between text-[#eed6da]">
                            <FileText className="h-5 w-5" />
                            <span className="text-[10px] font-semibold uppercase tracking-widest">
                              Text
                            </span>
                          </div>
                          <div>
                            <p className="font-display text-lg font-semibold leading-tight">
                              Paste Text
                            </p>
                            <p className="mt-1 text-[11px] text-[#eed6da] leading-snug">
                              Notes, drafts, or chapters
                            </p>
                          </div>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => onOpenImport('link')}
                        className="group relative"
                      >
                        <div className="folio-book-contact-shadow" aria-hidden="true" />
                        <div className="folio-shelf-book flex aspect-[3/4] w-36 sm:w-44 flex-col justify-between bg-[#2e3531] p-4 text-left text-[#f6f4ef] cursor-pointer">
                          <div className="flex items-center justify-between text-[#c8d4cc]">
                            <Link2 className="h-5 w-5" />
                            <span className="text-[10px] font-semibold uppercase tracking-widest">
                              Web
                            </span>
                          </div>
                          <div>
                            <p className="font-display text-lg font-semibold leading-tight">
                              Add Link
                            </p>
                            <p className="mt-1 text-[11px] text-[#c8d4cc] leading-snug">
                              Narrate any web article
                            </p>
                          </div>
                        </div>
                      </button>
                    </div>
                  </div>

                  <div className="folio-shelf-unit">
                    <div className="folio-shelf-deck" />
                    <div className="folio-shelf-lip flex items-center justify-center px-3">
                      <span className="truncate text-[10px] sm:text-[11px] font-semibold tracking-wide text-[#2d1805] dark:text-[#d1c5b6]">
                        Pick a volume above to place your first project on the shelf
                      </span>
                    </div>
                  </div>
                </div>

                <div className="folio-shelf-bay">
                  <div className="folio-bay-wall-left" aria-hidden="true" />
                  <div className="folio-bay-wall-right" aria-hidden="true" />
                  <div className="folio-bay-top-shadow" aria-hidden="true" />
                  <div className="h-20 sm:h-28" aria-hidden="true" />
                  <div className="folio-shelf-unit">
                    <div className="folio-shelf-deck" />
                    <div className="folio-shelf-lip" />
                  </div>
                </div>
              </div>
            ) : filteredBooks.length === 0 ? (
              /* NO MATCHING FILTER */
              <div className="folio-shelf-bay">
                <div className="folio-bay-wall-left" aria-hidden="true" />
                <div className="folio-bay-wall-right" aria-hidden="true" />
                <div className="folio-bay-top-shadow" aria-hidden="true" />
                <div className="relative z-10 py-14 px-8 text-center">
                  <p className="font-display text-xl font-semibold text-[#2d1805] dark:text-[#eae4da]">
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
                </div>
                <div className="folio-shelf-unit">
                  <div className="folio-shelf-deck" />
                  <div className="folio-shelf-lip" />
                </div>
              </div>
            ) : layoutMode === 'shelf' ? (
              /* ================================================================
                 SHELF VIEW — Real Deep Recessed Honey-Pine Bays
                 ================================================================ */
              <div>
                {shelfRows.map((row, rowIdx) => (
                  <div key={`shelf-${rowIdx}`} className="folio-shelf-bay">
                    <div className="folio-bay-wall-left" aria-hidden="true" />
                    <div className="folio-bay-wall-right" aria-hidden="true" />
                    <div className="folio-bay-top-shadow" aria-hidden="true" />

                    <div className="folio-shelf-books-wrap">
                      <div
                        className="grid items-end justify-items-center gap-5 sm:gap-7"
                        style={{
                          gridTemplateColumns: `repeat(${shelfCapacity}, minmax(0, 1fr))`,
                        }}
                      >
                        {row.length === 0 ? (
                          <div className="col-span-full h-32 sm:h-40" aria-hidden="true" />
                        ) : (
                          row.map((book) => {
                            const prog = progressByBookId[book.id];
                            const pct = prog ? Math.round(prog.completionRatio * 100) : 0;
                            const isThisPlaying = activeBookId === book.id && isPlaying;
                            const isNoteOrLink =
                              book.importFormat === 'text' || book.importFormat === 'link';
                            const useNaturalBookSize =
                              !isNoteOrLink && Boolean(book.coverUrl?.trim());

                            return (
                              <div key={book.id} className="group relative flex flex-col items-center max-w-full">
                                <div className="relative inline-block max-w-full">
                                  <div className="folio-book-contact-shadow" aria-hidden="true" />
                                  <div className="folio-shelf-book">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        isEditMode
                                          ? undefined
                                          : handleSelectBookForDesk(book, true)
                                      }
                                      aria-label={`Open ${book.title} below shelf`}
                                      className="relative block max-w-full cursor-pointer text-left focus-visible:outline-none"
                                    >
                                      {useNaturalBookSize ? (
                                        <CoverArt
                                          book={book}
                                          showTitleOnFallback={false}
                                          naturalSize={true}
                                          naturalMaxHeightClass="max-h-[235px] sm:max-h-[285px]"
                                          aspectClass="aspect-[2/3]"
                                          disableZoom={true}
                                          className="block max-w-full"
                                        />
                                      ) : (
                                        <CoverArt
                                          book={book}
                                          showTitleOnFallback={false}
                                          aspectClass="aspect-[2/3]"
                                          disableZoom={true}
                                          className="w-[148px] sm:w-[176px] max-w-full"
                                        />
                                      )}

                                      {/* Bookmark ribbon for in-progress / currently playing book */}
                                      {(pct > 0 || isThisPlaying) && !isEditMode && (
                                        <span
                                          aria-hidden="true"
                                          className="absolute top-0 right-2.5 h-5 w-2.5 bg-[#1a3b2b] shadow-sm"
                                          style={{
                                            clipPath: 'polygon(0 0, 100% 0, 100% 100%, 50% 74%, 0 100%)',
                                          }}
                                        />
                                      )}

                                      {/* Subtle bottom progress bar inset on the cover */}
                                      {pct > 0 && !isEditMode && (
                                        <div className="absolute inset-x-0 bottom-0 h-1 bg-black/45">
                                          <div
                                            className="h-full bg-[#dce8df]"
                                            style={{ width: `${pct}%` }}
                                          />
                                        </div>
                                      )}
                                    </button>

                                    {/* Edit / Delete Mode Overlay */}
                                    {isEditMode && (
                                      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/52 p-2 backdrop-blur-[1px]">
                                        {confirmDeleteId === book.id ? (
                                          <div className="flex flex-col gap-1.5 w-full">
                                            <button
                                              type="button"
                                              onClick={() => {
                                                onDeleteBook(book.id);
                                                setConfirmDeleteId(null);
                                              }}
                                              className="w-full rounded-md bg-[#9b3a3a] px-2.5 py-1.5 text-[11px] font-semibold text-white cursor-pointer"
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
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>

                    <div className="folio-shelf-unit">
                      <div className="folio-shelf-deck" />
                      <div className="folio-shelf-lip" />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              /* ================================================================
                 LIST VIEW — Clean Catalog Table inside Bookcase Frame
                 ================================================================ */
              <div className="relative p-3 sm:p-6">
                <div className="folio-bay-wall-left" aria-hidden="true" />
                <div className="folio-bay-wall-right" aria-hidden="true" />
                <div className="folio-bay-top-shadow" aria-hidden="true" />
                <div className="relative z-10 divide-y divide-[#cfc9bb] overflow-hidden rounded-xl border border-[#b8b1a3] bg-[#fcfbf8] dark:divide-[#2c322e] dark:border-[#3b2e24] dark:bg-[#1c201d]/95">
                  {filteredBooks.map((book) => {
                    const prog = progressByBookId[book.id];
                    const pct = prog ? Math.round(prog.completionRatio * 100) : 0;
                    const playing = activeBookId === book.id && isPlaying;
                    const isSelected = deskBook?.id === book.id;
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
                        className={`flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between transition-colors ${
                          isSelected
                            ? 'bg-[#efeadf] dark:bg-[#232a25]'
                            : 'hover:bg-[#f2eee5] dark:hover:bg-[#222723]'
                        }`}
                      >
                        <div className="flex items-center gap-4 min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={() => handleSelectBookForDesk(book, true)}
                            className="w-12 shrink-0 cursor-pointer"
                          >
                            <CoverArt
                              book={book}
                              showTitleOnFallback={false}
                              className="h-16 w-12 rounded border border-[#b0a99b] dark:border-[#353c37]"
                            />
                          </button>

                          <div className="min-w-0 flex-1">
                            <p className="text-[11px] font-medium text-[#5d2833] dark:text-[#c9a4aa]">
                              {book.importFormat.toUpperCase()} · {book.genre}
                            </p>
                            <button
                              type="button"
                              onClick={() => handleSelectBookForDesk(book, true)}
                              className="mt-0.5 text-left cursor-pointer block w-full"
                            >
                              <h3 className="font-display text-base sm:text-lg font-semibold text-[#121614] dark:text-[#eae7e0] truncate">
                                {formatCleanBookTitle(book.title, book.author)}
                              </h3>
                            </button>
                            <p className="text-xs font-medium text-[#49524b] dark:text-[#a4aba5] truncate tabular-nums">
                              {book.author}
                              {book.sourceType === 'tts' &&
                                book.chapters.length > 0 &&
                                ` · ${chLabel.compact}`}
                              {book.totalDurationSeconds > 0
                                ? ` · ${formatTotalLabel(book.totalDurationSeconds)}`
                                : book.fileSizeBytes
                                ? ` · ${formatFileSize(book.fileSizeBytes)}`
                                : ''}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2.5 shrink-0">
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
                            onClick={() => {
                              setSelectedBookId(book.id);
                              onTogglePlayInline(book);
                            }}
                            className="folio-btn inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border-transparent bg-[#1a3b2b] px-4 py-1.5 text-xs font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:border-transparent dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer whitespace-nowrap"
                          >
                            {playing ? (
                              <>
                                <Pause className="h-3.5 w-3.5 fill-current" />
                                Pause
                              </>
                            ) : (
                              <>
                                <Play className="h-3.5 w-3.5 fill-current" />
                                {pct > 0 && !prog?.finished ? 'Resume' : 'Play'}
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
          </div>
          <div className="folio-bookcase-stile-right" aria-hidden="true" />
        </div>
        <div className="folio-bookcase-bottom" aria-hidden="true" />
      </section>

      {/* ====================================================================
          2. INDEPENDENT READING DESK — Browse, Preview, Control & Annotate
             Directly Inside the Library Without Jumping to Player
         ==================================================================== */}
      {deskBook && (
        <section
          ref={deskRef}
          aria-label="Selected book desk"
          className="folio-card scroll-mt-20 rounded-2xl bg-[#fcfbf8] dark:bg-[#191e1b] overflow-hidden"
        >
          <div className="grid lg:grid-cols-[1.05fr_1fr] divide-y lg:divide-y-0 lg:divide-x divide-[#dad4c6] dark:divide-[#2c322e]">
            {/* Left Side: Book Identity + Independent Inline Playback Controls */}
            <div className="p-5 sm:p-7 flex flex-col justify-between gap-5">
              <div className="flex gap-4 sm:gap-5 items-start">
                <div className="w-20 sm:w-24 shrink-0 overflow-hidden rounded-lg">
                  <CoverArt
                    book={deskBook}
                    showTitleOnFallback={false}
                    objectFit="contain"
                    aspectClass=""
                    disableZoom={true}
                    className="w-full rounded-lg border border-[#c7c0b2] dark:border-[#313833] shadow-sm"
                  />
                </div>

                <div className="min-w-0 flex-1 space-y-1.5">
                  <p className="text-xs font-medium text-[#5d2833] dark:text-[#d4aeb4] tabular-nums">
                    {deskBook.importFormat.toUpperCase()} · {deskBook.genre}
                    {deskBook.chapters.length > 0 &&
                      ` · ${deskBook.chapters.length} ${
                        deskBook.chapters.length === 1 ? 'chapter' : 'chapters'
                      }`}
                  </p>

                  <h2 className="font-display text-xl sm:text-2xl font-semibold leading-tight tracking-tight text-[#121614] dark:text-[#f2efe9] line-clamp-2">
                    {deskDisplayTitle}
                  </h2>

                  <p className="text-xs sm:text-sm font-medium text-[#49524b] dark:text-[#a4aba5] truncate tabular-nums">
                    {deskBook.author}
                    {deskBook.totalDurationSeconds > 0 &&
                      ` · ${formatTotalLabel(deskBook.totalDurationSeconds)}`}
                  </p>

                  {/* Progress readout */}
                  <div className="pt-2 space-y-1.5">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#ded8ca] dark:bg-[#2a312c]">
                      <div
                        className="h-full rounded-full bg-[#1a3b2b] dark:bg-[#b8cfc0] transition-all duration-300"
                        style={{ width: `${deskPct}%` }}
                      />
                    </div>
                    <p className="text-[11px] font-medium text-[#49524b] dark:text-[#a4aba5] tabular-nums">
                      {deskProgress?.finished
                        ? 'Finished'
                        : deskPct > 0
                        ? `${deskPct}% complete${
                            deskMinutesLeft ? ` · ${deskMinutesLeft} min left` : ''
                          }`
                        : 'Not started yet'}
                      {deskIsActive &&
                        ` · Position ${formatDuration(activeCurrentTime)}`}
                    </p>
                  </div>
                </div>
              </div>

              {/* Independent Playback & Quick Note Toolbar */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onTogglePlayInline(deskBook)}
                    className="folio-btn inline-flex min-h-[40px] items-center gap-2 rounded-lg border-transparent bg-[#1a3b2b] px-5 py-2 text-xs sm:text-sm font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:border-transparent dark:bg-[#b8cfc0] dark:text-[#141f19] dark:hover:bg-[#a6c2af] cursor-pointer whitespace-nowrap"
                  >
                    {deskPlaying ? (
                      <>
                        <Pause className="h-4 w-4 fill-current" />
                        Pause
                      </>
                    ) : (
                      <>
                        <Play className="h-4 w-4 fill-current" />
                        {deskPct > 0 && !deskProgress?.finished
                          ? 'Resume Here'
                          : 'Play Here'}
                      </>
                    )}
                  </button>

                  {deskIsActive && (
                    <>
                      <button
                        type="button"
                        onClick={() => onSkipBy(-15)}
                        aria-label="Skip back 15 seconds"
                        className="folio-btn inline-flex min-h-[40px] items-center gap-1 rounded-lg border-[#c7c0b2] bg-[#f4f1ea] px-3 py-2 text-xs font-semibold text-[#121614] hover:bg-[#eae5da] dark:border-[#353c37] dark:bg-[#232825] dark:text-[#eae7e0] dark:hover:bg-[#2c332e] cursor-pointer whitespace-nowrap tabular-nums"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        15s
                      </button>
                      <button
                        type="button"
                        onClick={() => onSkipBy(15)}
                        aria-label="Skip forward 15 seconds"
                        className="folio-btn inline-flex min-h-[40px] items-center gap-1 rounded-lg border-[#c7c0b2] bg-[#f4f1ea] px-3 py-2 text-xs font-semibold text-[#121614] hover:bg-[#eae5da] dark:border-[#353c37] dark:bg-[#232825] dark:text-[#eae7e0] dark:hover:bg-[#2c332e] cursor-pointer whitespace-nowrap tabular-nums"
                      >
                        15s
                        <RotateCw className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={onCycleSpeed}
                    aria-label="Change playback speed"
                    className="folio-btn inline-flex min-h-[40px] items-center rounded-lg border-[#c7c0b2] bg-[#f4f1ea] px-3 py-2 text-xs font-semibold text-[#121614] hover:bg-[#eae5da] dark:border-[#353c37] dark:bg-[#232825] dark:text-[#eae7e0] dark:hover:bg-[#2c332e] cursor-pointer whitespace-nowrap tabular-nums"
                  >
                    {playbackRate}×
                  </button>

                  <button
                    type="button"
                    onClick={() => setNoteComposerOpen((open) => !open)}
                    className="folio-btn inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border-[#c7c0b2] bg-[#f4f1ea] px-3 py-2 text-xs font-semibold text-[#121614] hover:bg-[#eae5da] dark:border-[#353c37] dark:bg-[#232825] dark:text-[#eae7e0] dark:hover:bg-[#2c332e] cursor-pointer whitespace-nowrap"
                  >
                    <BookmarkIcon className="h-3.5 w-3.5" />
                    Note
                  </button>

                  <button
                    type="button"
                    onClick={() => onPlayBook(deskBook)}
                    className="inline-flex min-h-[40px] items-center gap-1.5 px-2 py-2 text-xs font-semibold text-[#1a3b2b] hover:underline underline-offset-4 dark:text-[#b8cfc0] cursor-pointer whitespace-nowrap sm:ml-auto"
                  >
                    <BookOpen className="h-3.5 w-3.5" />
                    Open Player
                  </button>
                </div>

                {/* Inline Quick Note Composer */}
                {noteComposerOpen && (
                  <form onSubmit={handleSaveQuickNote} className="flex items-center gap-2 pt-1">
                    <input
                      type="text"
                      value={noteDraft}
                      onChange={(e) => setNoteDraft(e.target.value)}
                      placeholder="Write a margin note for this book..."
                      aria-label="Quick note"
                      className="flex-1 min-w-0 rounded-lg border border-[#c7c0b2] bg-[#f8f5ef] px-3 py-2 text-xs sm:text-sm text-[#121614] placeholder:text-[#6f7770] focus:border-[#1a3b2b] focus:outline-none dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0] dark:placeholder:text-[#7c857e]"
                      autoFocus
                    />
                    <button
                      type="submit"
                      disabled={!noteDraft.trim()}
                      className="inline-flex min-h-[38px] items-center rounded-lg bg-[#1a3b2b] px-4 py-2 text-xs font-semibold text-[#fcfbf8] disabled:opacity-45 dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer whitespace-nowrap"
                    >
                      Save
                    </button>
                  </form>
                )}
              </div>
            </div>

            {/* Right Side: Interactive Chapters / Passage Preview / Book Notes / Companion */}
            <div
              className={`flex flex-col ${
                deskTab === 'companion'
                  ? 'min-h-[380px] max-h-[500px]'
                  : 'min-h-[260px] max-h-[340px]'
              }`}
            >
              <div
                role="tablist"
                aria-label="Book desk panels"
                className="flex items-center gap-1 overflow-x-auto border-b border-[#dad4c6] px-4 py-2.5 dark:border-[#2c322e]"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={deskTab === 'chapters'}
                  onClick={() => setDeskTab('chapters')}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    deskTab === 'chapters'
                      ? 'bg-[#e6e0d2] text-[#121614] dark:bg-[#2a332d] dark:text-[#f2efe9]'
                      : 'text-[#4f5851] hover:text-[#121614] dark:text-[#9ca59e] dark:hover:text-[#eae7e0]'
                  }`}
                >
                  Chapters
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={deskTab === 'preview'}
                  onClick={() => setDeskTab('preview')}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    deskTab === 'preview'
                      ? 'bg-[#e6e0d2] text-[#121614] dark:bg-[#2a332d] dark:text-[#f2efe9]'
                      : 'text-[#4f5851] hover:text-[#121614] dark:text-[#9ca59e] dark:hover:text-[#eae7e0]'
                  }`}
                >
                  Read Preview
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={deskTab === 'notes'}
                  onClick={() => setDeskTab('notes')}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                    deskTab === 'notes'
                      ? 'bg-[#e6e0d2] text-[#121614] dark:bg-[#2a332d] dark:text-[#f2efe9]'
                      : 'text-[#4f5851] hover:text-[#121614] dark:text-[#9ca59e] dark:hover:text-[#eae7e0]'
                  }`}
                >
                  Notes ({deskBookmarks.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={deskTab === 'companion'}
                  onClick={() => setDeskTab('companion')}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    deskTab === 'companion'
                      ? 'bg-[#e6e0d2] text-[#121614] dark:bg-[#2a332d] dark:text-[#f2efe9]'
                      : 'text-[#4f5851] hover:text-[#121614] dark:text-[#9ca59e] dark:hover:text-[#eae7e0]'
                  }`}
                >
                  Companion
                </button>
              </div>

              <div
                className={
                  deskTab === 'companion'
                    ? 'flex-1 min-h-0 flex flex-col overflow-hidden p-3 sm:p-4'
                    : 'flex-1 overflow-y-auto px-4 py-2 sm:px-5'
                }
              >
                {deskTab === 'companion' && (
                  <BookCompanionPanel
                    book={deskBook}
                    chapters={deskBook.chapters}
                    chapterIndex={
                      deskIsActive
                        ? activeChapterIndex
                        : deskProgress?.chapterIndex ?? 0
                    }
                    sentenceIndex={deskIsActive ? activeSentenceIndex : undefined}
                    isBookPlaying={deskPlaying}
                    playbackRate={playbackRate}
                    voiceConfig={voiceConfig}
                    compact={true}
                    onPauseBook={onPauseBook}
                    onSaveNote={deskIsActive ? onAddBookmark : undefined}
                    onNotice={onNotice}
                  />
                )}
                {deskTab === 'chapters' && (
                  <div className="divide-y divide-[#e4dfd3] dark:divide-[#262c28]">
                    {deskBook.chapters.length === 0 ? (
                      <p className="py-8 text-center text-xs text-[#4f5851] dark:text-[#9ca59e]">
                        Audio file ready for playback.
                      </p>
                    ) : (
                      deskBook.chapters.map((ch, idx) => {
                        const info = formatChapterDisplay(
                          ch.number ?? idx + 1,
                          ch.title,
                          deskBook.chapters.length
                        );
                        const isCurChapter =
                          deskIsActive && activeChapterIndex === idx;

                        return (
                          <div
                            key={ch.id}
                            className="flex items-center justify-between gap-3 py-2.5"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setPreviewChapterIdx(idx);
                                onPlayChapterInline(deskBook, idx);
                              }}
                              className="flex min-w-0 flex-1 items-center gap-2.5 text-left cursor-pointer group"
                            >
                              <span
                                className={`text-[11px] font-semibold tabular-nums shrink-0 ${
                                  isCurChapter
                                    ? 'text-[#1a3b2b] dark:text-[#b8cfc0]'
                                    : 'text-[#6c746d] dark:text-[#8d968f]'
                                }`}
                              >
                                {String(ch.number ?? idx + 1).padStart(2, '0')}.
                              </span>
                              <span
                                className={`truncate text-xs sm:text-sm group-hover:underline underline-offset-2 ${
                                  isCurChapter
                                    ? 'font-semibold text-[#1a3b2b] dark:text-[#b8cfc0]'
                                    : 'font-medium text-[#121614] dark:text-[#eae7e0]'
                                }`}
                              >
                                {info.cleanTitle}
                              </span>
                            </button>

                            <div className="flex items-center gap-2.5 shrink-0">
                              {ch.durationSeconds > 0 && (
                                <span className="text-[11px] font-medium text-[#6c746d] dark:text-[#8d968f] tabular-nums">
                                  {formatDuration(ch.durationSeconds)}
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setPreviewChapterIdx(idx);
                                  setDeskTab('preview');
                                }}
                                aria-label={`Preview ${info.cleanTitle}`}
                                className="text-[11px] font-semibold text-[#49524b] hover:text-[#1a3b2b] dark:text-[#9ca59e] dark:hover:text-[#b8cfc0] cursor-pointer whitespace-nowrap"
                              >
                                Read
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}

                {deskTab === 'preview' && (
                  <div className="py-3 space-y-3 max-w-[65ch]">
                    {deskChapterDisplay && (
                      <div className="flex items-baseline justify-between gap-2 pb-1 border-b border-[#e4dfd3] dark:border-[#262c28]">
                        <p className="text-xs font-semibold text-[#5d2833] dark:text-[#d4aeb4]">
                          {deskChapterDisplay.kicker}
                          {deskChapterDisplay.hasCustomTitle &&
                            ` · ${deskChapterDisplay.cleanTitle}`}
                        </p>
                        {deskBook.chapters.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              onPlayChapterInline(deskBook, previewChapterIdx)
                            }
                            className="text-[11px] font-semibold text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer whitespace-nowrap"
                          >
                            Listen from here
                          </button>
                        )}
                      </div>
                    )}

                    {previewParagraphs.length > 0 ? (
                      <div className="space-y-3 font-editorial text-sm leading-[1.75] text-[#282f2a] dark:text-[#d3d7d3]">
                        {previewParagraphs.map((p, i) => (
                          <p key={i}>{p}</p>
                        ))}
                      </div>
                    ) : (
                      <p className="py-4 text-xs text-[#4f5851] dark:text-[#9ca59e]">
                        {deskBook.description ||
                          'No text transcript is attached to this audio file.'}
                      </p>
                    )}
                  </div>
                )}

                {deskTab === 'notes' && (
                  <div className="divide-y divide-[#e4dfd3] dark:divide-[#262c28]">
                    {deskBookmarks.length === 0 ? (
                      <div className="py-8 text-center space-y-2.5">
                        <p className="text-xs text-[#4f5851] dark:text-[#9ca59e]">
                          No margin notes saved for this book yet.
                        </p>
                        <button
                          type="button"
                          onClick={() => setNoteComposerOpen(true)}
                          className="text-xs font-semibold text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer"
                        >
                          Write your first note
                        </button>
                      </div>
                    ) : (
                      deskBookmarks.map((bm) => (
                        <div key={bm.id} className="py-3 space-y-1.5">
                          <div className="flex items-center justify-between gap-2 text-[11px] text-[#6c746d] dark:text-[#8d968f] tabular-nums">
                            <span className="truncate">
                              {bm.chapterTitle} · {formatDuration(bm.timeSeconds)}
                            </span>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => onJumpToBookmark(bm)}
                                className="font-semibold text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer"
                              >
                                Jump
                              </button>
                              <button
                                type="button"
                                onClick={() => onDeleteBookmark(bm.id)}
                                aria-label="Delete note"
                                className="hover:text-[#9b3a3a] cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                          {bm.excerpt && (
                            <p className="font-editorial text-xs italic leading-relaxed text-[#434c45] dark:text-[#b2b9b3] line-clamp-2">
                              “{bm.excerpt}”
                            </p>
                          )}
                          {bm.note && (
                            <p className="text-xs font-medium text-[#121614] dark:text-[#eae7e0]">
                              {bm.note}
                            </p>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Compact Quick Import Strip */}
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

      {/* Music Library & Mix Player */}
      <MusicLibrarySection />

      {/* Listening Rhythm & Goals */}
      <ListeningRhythmCard
        listeningLog={listeningLog}
        dailyGoalMinutes={dailyGoalMinutes}
        weeklyGoalDays={weeklyGoalDays}
        celebrateGoals={celebrateGoals}
        lastCelebratedDailyDate={lastCelebratedDailyDate}
        lastCelebratedWeeklyKey={lastCelebratedWeeklyKey}
        onUpdateGoals={onUpdateGoals}
        onNotice={onNotice}
      />

      {/* ====================================================================
          3. READING ARCHIVE — Up Next Queue & Recent Margin Notes
             (100% Real Data, Open Editorial Dividers)
         ==================================================================== */}
      {books.length > 0 && (
        <section
          aria-label="Reading archive"
          className="grid gap-8 border-t border-[#c7c0b2] pt-7 md:grid-cols-2 dark:border-[#2c322e]"
        >
          {/* Column 1: Up Next Queue */}
          <div className="space-y-3">
            <div>
              <h3 className="font-display text-lg font-semibold text-[#121614] dark:text-[#eae7e0]">
                Up Next
              </h3>
              <p className="mt-0.5 text-xs font-medium text-[#49524b] dark:text-[#a4aba5]">
                Pick another volume to inspect or play
              </p>
            </div>

            {upNextBooks.length === 0 ? (
              <p className="pt-2 text-xs text-[#6c746d] dark:text-[#8d968f]">
                Add another book, article, or audio file to build your listening queue.
              </p>
            ) : (
              <div className="divide-y divide-[#dad4c6] dark:divide-[#2c322e]">
                {upNextBooks.map((book) => {
                  const prog = progressByBookId[book.id];
                  const pct = prog ? Math.round(prog.completionRatio * 100) : 0;
                  const playing = activeBookId === book.id && isPlaying;
                  return (
                    <div key={book.id} className="flex items-center gap-3 py-2.5">
                      <button
                        type="button"
                        onClick={() => handleSelectBookForDesk(book, true)}
                        className="w-9 shrink-0 cursor-pointer"
                      >
                        <CoverArt
                          book={book}
                          showTitleOnFallback={false}
                          aspectClass="aspect-[2/3]"
                          className="w-full rounded border border-[#c7c0b2] dark:border-[#353c37]"
                        />
                      </button>

                      <button
                        type="button"
                        onClick={() => handleSelectBookForDesk(book, true)}
                        className="min-w-0 flex-1 text-left cursor-pointer group"
                      >
                        <p className="truncate text-xs sm:text-sm font-semibold text-[#121614] group-hover:underline underline-offset-2 dark:text-[#eae7e0]">
                          {formatCleanBookTitle(book.title, book.author)}
                        </p>
                        <p className="truncate text-[11px] font-medium text-[#49524b] dark:text-[#a4aba5] tabular-nums">
                          {book.author}
                          {pct > 0 ? ` · ${pct}%` : ' · Unstarted'}
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setSelectedBookId(book.id);
                          onTogglePlayInline(book);
                        }}
                        aria-label={playing ? `Pause ${book.title}` : `Play ${book.title}`}
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#e9e4d8] text-[#1a3b2b] hover:bg-[#dce8df] dark:bg-[#232a25] dark:text-[#b8cfc0] dark:hover:bg-[#2d3830] cursor-pointer"
                      >
                        {playing ? (
                          <Pause className="h-3.5 w-3.5 fill-current" />
                        ) : (
                          <Play className="h-3.5 w-3.5 fill-current translate-x-[0.5px]" />
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Column 3: Recent Margin Notes */}
          <div className="space-y-3">
            <div className="flex items-baseline justify-between gap-2">
              <div>
                <h3 className="font-display text-lg font-semibold text-[#121614] dark:text-[#eae7e0]">
                  Recent Notes
                </h3>
                <p className="mt-0.5 text-xs font-medium text-[#49524b] dark:text-[#a4aba5]">
                  Saved passages and reflections
                </p>
              </div>
              {bookmarkCount > 0 && (
                <button
                  type="button"
                  onClick={onOpenBookmarks}
                  className="text-xs font-semibold text-[#1a3b2b] hover:underline underline-offset-4 dark:text-[#b8cfc0] cursor-pointer whitespace-nowrap"
                >
                  View all
                </button>
              )}
            </div>

            {recentBookmarks.length === 0 ? (
              <p className="pt-2 text-xs leading-relaxed text-[#6c746d] dark:text-[#8d968f]">
                Capture memorable lines or thoughts with the Note button on your reading
                desk or press B while listening.
              </p>
            ) : (
              <div className="divide-y divide-[#dad4c6] dark:divide-[#2c322e]">
                {recentBookmarks.map((bm) => (
                  <div key={bm.id} className="py-2.5 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-[#5d2833] dark:text-[#c9a4aa] tabular-nums">
                      <span className="truncate">
                        {bm.bookTitle ? formatCleanBookTitle(bm.bookTitle, bm.bookAuthor || '') : 'Saved note'}
                        {' · '}
                        {formatDuration(bm.timeSeconds)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onJumpToBookmark(bm)}
                        className="shrink-0 font-semibold text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer"
                      >
                        Jump
                      </button>
                    </div>
                    {bm.excerpt && (
                      <p className="font-editorial text-xs italic leading-relaxed text-[#353d37] dark:text-[#b8bfb9] line-clamp-2">
                        “{bm.excerpt}”
                      </p>
                    )}
                    {bm.note && (
                      <p className="text-xs font-medium text-[#121614] dark:text-[#eae7e0] line-clamp-1">
                        {bm.note}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Quiet Archival Library Summary Footer */}
      {books.length > 0 && (
        <footer className="flex flex-col gap-2 border-t border-[#c7c0b2] pt-5 text-xs font-medium text-[#49524b] sm:flex-row sm:items-center sm:justify-between dark:border-[#2c322e] dark:text-[#a4aba5] tabular-nums">
          <span>
            {books.length} {books.length === 1 ? 'volume' : 'volumes'} in your shelf
            {totalLibraryMinutes > 0 && ` · ${totalLibraryMinutes} min total listening`}
          </span>
          <span className="hidden sm:inline">
            Space play/pause · ←/→ skip 15s · B save note
          </span>
        </footer>
      )}
    </div>
  );
}
