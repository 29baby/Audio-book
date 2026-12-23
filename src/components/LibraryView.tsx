import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioWaveform,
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
import { BookshelfMusicBranch } from './BookshelfMusicBranch';
import { ModernFireplaceRoom } from './ModernFireplaceRoom';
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
  const [isFinderOpen, setIsFinderOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const finderInputRef = useRef<HTMLInputElement | null>(null);
  const bookcaseRef = useRef<HTMLDivElement | null>(null);
  const deskRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !inEditable) {
        e.preventDefault();
        setIsFinderOpen(true);
        requestAnimationFrame(() => finderInputRef.current?.focus());
      } else if (e.key === 'Escape' && (isFinderOpen || searchQuery)) {
        setSearchQuery('');
        setIsFinderOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFinderOpen, searchQuery]);

  const handleGoToFullPlayer = () => {
    const el = document.getElementById('music-library-section');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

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
    const q = searchQuery.trim().toLowerCase();
    return [...books]
      .sort(
        (a, b) =>
          (progressByBookId[b.id]?.lastPlayedAt ?? b.addedAt) -
          (progressByBookId[a.id]?.lastPlayedAt ?? a.addedAt)
      )
      .filter((b) => {
        if (genreFilter !== 'All' && b.genre !== genreFilter) return false;
        if (q) {
          const hay = `${b.title} ${b.author} ${b.genre} ${b.importFormat}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
  }, [books, genreFilter, progressByBookId, searchQuery]);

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
      {/* ====================================================================
          MODERN FIREPLACE LIVING ROOM (BEFORE YOUR LIBRARY)
         ==================================================================== */}
      <ModernFireplaceRoom />

      {/* ====================================================================
          0. PRECISION ACOUSTIC STUDIO HEADER
         ==================================================================== */}
      <section
        id="library"
        aria-label="Library studio header"
        className="folio-card relative overflow-hidden rounded-2xl bg-[#f7f4ec] dark:bg-[#171b18]"
      >
        {/* Subtle engineered precision grid backdrop */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-[0.42] dark:opacity-[0.22]"
          style={{
            backgroundImage:
              'radial-gradient(circle, rgba(26, 59, 43, 0.22) 1px, transparent 1px)',
            backgroundSize: '18px 18px',
          }}
        />

        <div className="relative z-10 flex flex-col gap-5 p-5 sm:px-7 sm:py-6 lg:flex-row lg:items-center lg:justify-between lg:gap-8">
          {/* Left Wing: Title + Live Acoustic Spectrum + Tabular Telemetry */}
          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center gap-4">
              <h1 className="font-display text-3xl sm:text-[38px] font-semibold tracking-tight leading-none text-[#121614] dark:text-[#f2efe9]">
                Your Library
              </h1>

              {/* Precision Harmonic Signal Array */}
              <div
                aria-hidden="true"
                className="flex h-6 items-end gap-[3px] px-1"
                title={isPlaying ? 'Audio active' : 'Audio idle'}
              >
                {[0.3, 0.58, 0.85, 0.48, 1, 0.72, 0.42, 0.88, 0.6, 0.35, 0.76, 0.46].map(
                  (ratio, idx) => (
                    <span
                      key={idx}
                      className={`w-[2.5px] rounded-full transition-colors ${
                        isPlaying
                          ? 'folio-wave-bar bg-[#1a3b2b] dark:bg-[#b8cfc0]'
                          : 'bg-[#a8a193] opacity-75 dark:bg-[#3f4842]'
                      }`}
                      style={{
                        height: `${Math.round(ratio * 22)}px`,
                        animationDelay: isPlaying ? `${(idx % 6) * 115}ms` : undefined,
                      }}
                    />
                  )
                )}
              </div>
            </div>

            {/* Calibrated Unboxed Telemetry Strip */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 tabular-nums">
              <div className="flex items-baseline gap-1.5">
                <span className="font-mono text-base sm:text-lg font-bold tracking-tight text-[#121614] dark:text-[#f2efe9]">
                  {books.length}
                </span>
                <span className="text-xs sm:text-sm font-medium text-[#49524b] dark:text-[#9ca59e]">
                  {books.length === 1 ? 'volume' : 'volumes'}
                </span>
              </div>

              <span aria-hidden="true" className="h-4 w-px bg-[#c2bbb0] dark:bg-[#2f3631]" />

              <div className="flex items-baseline gap-1.5">
                <span className="font-mono text-base sm:text-lg font-bold tracking-tight text-[#1a3b2b] dark:text-[#b8cfc0]">
                  {minutesToday}m
                </span>
                <span className="text-xs sm:text-sm font-medium text-[#49524b] dark:text-[#9ca59e]">
                  today
                </span>
              </div>

              <span aria-hidden="true" className="h-4 w-px bg-[#c2bbb0] dark:bg-[#2f3631]" />

              <button
                type="button"
                onClick={onOpenBookmarks}
                className="group inline-flex items-baseline gap-1.5 cursor-pointer rounded-md focus-visible:outline-none"
                title="Open bookmarks & notes"
              >
                <span className="font-mono text-base sm:text-lg font-bold tracking-tight text-[#121614] group-hover:text-[#1a3b2b] dark:text-[#f2efe9] dark:group-hover:text-[#b8cfc0] transition-colors">
                  {bookmarkCount}
                </span>
                <span className="text-xs sm:text-sm font-medium text-[#49524b] group-hover:text-[#121614] dark:text-[#9ca59e] dark:group-hover:text-[#eae7e0] group-hover:underline underline-offset-4 transition-colors">
                  {bookmarkCount === 1 ? 'note' : 'notes'}
                </span>
              </button>
            </div>
          </div>

          {/* Right Wing: Engineered Hardware Dock */}
          <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 shrink-0">
            {/* Shelf Quick-Find Trigger (/ shortcut) */}
            {books.length > 0 && (
              <button
                type="button"
                aria-expanded={isFinderOpen}
                onClick={() => {
                  if (isFinderOpen) {
                    setSearchQuery('');
                    setIsFinderOpen(false);
                  } else {
                    setIsFinderOpen(true);
                    requestAnimationFrame(() => finderInputRef.current?.focus());
                  }
                }}
                className={`folio-btn inline-flex min-h-[46px] items-center gap-2 rounded-xl px-3.5 py-2 text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                  isFinderOpen || searchQuery
                    ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                    : 'border-[#b8b1a3] bg-[#fcfbf8] text-[#121614] hover:bg-[#efebe1] dark:border-[#353c37] dark:bg-[#1e2320] dark:text-[#eae7e0] dark:hover:bg-[#262d29]'
                }`}
              >
                <Search className="h-[18px] w-[18px]" strokeWidth={2.4} />
                <span>Find</span>
                <kbd
                  className={`hidden sm:inline-flex items-center justify-center rounded border px-1.5 py-0.5 font-mono text-[11px] leading-none font-semibold ${
                    isFinderOpen || searchQuery
                      ? 'border-current/30 opacity-85'
                      : 'border-[#c7c0b2] bg-[#f1ede4] text-[#49524b] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#9ca59e]'
                  }`}
                >
                  /
                </kbd>
              </button>
            )}

            {/* Narrator Engine Module */}
            <button
              type="button"
              onClick={onOpenVoices}
              aria-label={`Open Voice Studio, active voice ${activeVoiceLabel}`}
              className="folio-btn inline-flex min-h-[46px] items-center gap-2.5 rounded-xl border-[#8fae9a] bg-[#e1ebe4] px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#163626] hover:bg-[#d2e2d7] dark:border-[#34493c] dark:bg-[#1d2922] dark:text-[#b8cfc0] dark:hover:bg-[#25352b] cursor-pointer whitespace-nowrap shrink-0"
            >
              <AudioWaveform className="h-5 w-5 shrink-0" strokeWidth={2.35} />
              <span className="truncate max-w-[160px] sm:max-w-none">{activeVoiceLabel}</span>
              <Sliders className="h-4 w-4 opacity-75 shrink-0" strokeWidth={2.35} />
            </button>

            {/* Sliding Hardware Theme Rocker */}
            <div
              role="group"
              aria-label="Appearance theme"
              className="relative inline-grid grid-cols-2 rounded-xl border border-[#b8b1a3] bg-[#eae5da] p-1 dark:border-[#353c37] dark:bg-[#111512] shrink-0"
            >
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-lg bg-[#1a3b2b] shadow-sm transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] dark:bg-[#b8cfc0] ${
                  theme === 'dark' ? 'translate-x-full' : 'translate-x-0'
                }`}
              />
              <button
                type="button"
                aria-pressed={theme === 'light'}
                onClick={() => {
                  if (theme !== 'light') onToggleTheme();
                }}
                className={`relative z-10 inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  theme === 'light'
                    ? 'text-[#fcfbf8]'
                    : 'text-[#9ca59e] hover:text-[#eae7e0]'
                }`}
              >
                <Sun className="h-[18px] w-[18px]" strokeWidth={2.4} />
                <span>Light</span>
              </button>
              <button
                type="button"
                aria-pressed={theme === 'dark'}
                onClick={() => {
                  if (theme !== 'dark') onToggleTheme();
                }}
                className={`relative z-10 inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  theme === 'dark'
                    ? 'text-[#141f19]'
                    : 'text-[#49524b] hover:text-[#121614]'
                }`}
              >
                <Moon className="h-[18px] w-[18px]" strokeWidth={2.4} />
                <span>Dark</span>
              </button>
            </div>
          </div>
        </div>

        {/* Expandable Live Shelf Filter Strip (Activated via Find button or '/' key) */}
        {(isFinderOpen || searchQuery.length > 0) && (
          <div className="relative z-10 flex items-center gap-3 border-t border-[#d8d2c5] bg-[#fcfbf8]/95 px-5 py-3 sm:px-7 dark:border-[#2c322e] dark:bg-[#121614]/95">
            <Search
              className="h-5 w-5 shrink-0 text-[#1a3b2b] dark:text-[#b8cfc0]"
              strokeWidth={2.4}
            />
            <input
              ref={finderInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter shelf by title, author, genre, or format..."
              aria-label="Filter library shelf"
              className="min-w-0 flex-1 bg-transparent text-sm sm:text-base font-medium text-[#121614] placeholder:text-[#6c746d] focus:outline-none dark:text-[#eae7e0] dark:placeholder:text-[#7c857e]"
            />
            <span className="shrink-0 font-mono text-xs font-semibold text-[#49524b] dark:text-[#8d968f] tabular-nums">
              {filteredBooks.length}/{books.length}
            </span>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setIsFinderOpen(false);
              }}
              aria-label="Close shelf finder"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#c7c0b2] bg-[#f1ede4] text-[#49524b] hover:text-[#121614] dark:border-[#353c37] dark:bg-[#1e2320] dark:text-[#a4aba5] dark:hover:text-[#eae7e0] cursor-pointer"
            >
              <X className="h-[18px] w-[18px]" strokeWidth={2.4} />
            </button>
          </div>
        )}
      </section>

      {/* ====================================================================
          1. DEEP HONEY-PINE SKEUOMORPHIC WOODEN BOOKCASE (FRONT & CENTER)
         ==================================================================== */}
      <section
        ref={bookcaseRef}
        aria-label="Bookshelf"
        className="folio-bookcase"
      >
        {/* Top Wooden Cabinet Rail (Add, Collections, Title, Grid/List, Edit) */}
        <div className="folio-bookcase-rail px-3.5 py-3 sm:px-6 sm:py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Left: Import & Collections */}
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => onOpenImport('file')}
                className="folio-wood-btn inline-flex h-10 items-center gap-1.5 rounded-lg px-3.5 text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap"
              >
                <Plus className="h-[18px] w-[18px]" strokeWidth={2.5} />
                Add
              </button>

              <select
                value={genreFilter}
                onChange={(e) => setGenreFilter(e.target.value as Genre)}
                aria-label="Filter collection"
                className="folio-wood-btn h-10 rounded-lg px-3 text-xs sm:text-sm font-semibold cursor-pointer"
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
            <span className="hidden md:block font-display text-lg font-bold tracking-tight text-[#2d1805] dark:text-[#e8dfd2]">
              {genreFilter === 'All' ? 'Bookshelf' : genreFilter}
            </span>

            {/* Right: Shelf / List Toggle + Edit */}
            <div className="flex items-center gap-2.5">
              <div
                role="group"
                aria-label="Library view mode"
                className="inline-flex overflow-hidden rounded-lg border border-[#4c2b07]/60 dark:border-white/15"
              >
                <button
                  type="button"
                  data-active={layoutMode === 'shelf'}
                  onClick={() => setLayoutMode('shelf')}
                  aria-label="Bookshelf view"
                  title="Bookshelf view"
                  className="folio-wood-btn flex h-10 w-11 items-center justify-center border-0 rounded-none cursor-pointer"
                >
                  <LayoutGrid className="h-[18px] w-[18px]" strokeWidth={2.4} />
                </button>
                <button
                  type="button"
                  data-active={layoutMode === 'list'}
                  onClick={() => setLayoutMode('list')}
                  aria-label="List view"
                  title="List view"
                  className="folio-wood-btn flex h-10 w-11 items-center justify-center border-0 border-l border-[#4c2b07]/45 dark:border-white/10 rounded-none cursor-pointer"
                >
                  <List className="h-[18px] w-[18px]" strokeWidth={2.4} />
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
                  className="folio-wood-btn h-10 rounded-lg px-3.5 text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap"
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
            {/* Compact Music Player Extension Header (replaces Search Bookshelf) */}
            <div className="folio-search-beam">
              <BookshelfMusicBranch onGoToFullPlayer={handleGoToFullPlayer} />
            </div>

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
                        <div className="folio-shelf-book flex aspect-[3/4] w-40 sm:w-48 flex-col justify-between bg-[#254636] p-4 sm:p-5 text-left text-[#f6f4ef] cursor-pointer">
                          <div className="flex items-center justify-between text-[#b8cfc0]">
                            <Upload className="h-6 w-6" strokeWidth={2.4} />
                            <span className="text-xs font-semibold uppercase tracking-widest">
                              File
                            </span>
                          </div>
                          <div>
                            <p className="font-display text-xl font-semibold leading-tight">
                              Upload File
                            </p>
                            <p className="mt-1.5 text-xs sm:text-sm text-[#cfe0d5] leading-snug">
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
                        <div className="folio-shelf-book flex aspect-[3/4] w-40 sm:w-48 flex-col justify-between bg-[#6d434b] p-4 sm:p-5 text-left text-[#f6f4ef] cursor-pointer">
                          <div className="flex items-center justify-between text-[#eed6da]">
                            <FileText className="h-6 w-6" strokeWidth={2.4} />
                            <span className="text-xs font-semibold uppercase tracking-widest">
                              Text
                            </span>
                          </div>
                          <div>
                            <p className="font-display text-xl font-semibold leading-tight">
                              Paste Text
                            </p>
                            <p className="mt-1.5 text-xs sm:text-sm text-[#eed6da] leading-snug">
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
                        <div className="folio-shelf-book flex aspect-[3/4] w-40 sm:w-48 flex-col justify-between bg-[#2e3531] p-4 sm:p-5 text-left text-[#f6f4ef] cursor-pointer">
                          <div className="flex items-center justify-between text-[#c8d4cc]">
                            <Link2 className="h-6 w-6" strokeWidth={2.4} />
                            <span className="text-xs font-semibold uppercase tracking-widest">
                              Web
                            </span>
                          </div>
                          <div>
                            <p className="font-display text-xl font-semibold leading-tight">
                              Add Link
                            </p>
                            <p className="mt-1.5 text-xs sm:text-sm text-[#c8d4cc] leading-snug">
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
                      <span className="truncate text-xs font-semibold tracking-wide text-[#2d1805] dark:text-[#d1c5b6]">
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
                  <p className="font-display text-2xl font-semibold text-[#2d1805] dark:text-[#eae4da]">
                    No matching items on this shelf
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setGenreFilter('All');
                      setSearchQuery('');
                    }}
                    className="folio-wood-btn mt-4 rounded-xl px-5 py-2.5 text-sm font-semibold cursor-pointer"
                  >
                    Reset Filters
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
                                      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/52 p-2.5 backdrop-blur-[1px]">
                                        {confirmDeleteId === book.id ? (
                                          <div className="flex flex-col gap-2 w-full">
                                            <button
                                              type="button"
                                              onClick={() => {
                                                onDeleteBook(book.id);
                                                setConfirmDeleteId(null);
                                              }}
                                              className="w-full rounded-lg bg-[#9b3a3a] px-3 py-2 text-xs font-semibold text-white cursor-pointer"
                                            >
                                              Delete
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => setConfirmDeleteId(null)}
                                              className="w-full rounded-lg bg-[#fcfbf8]/95 px-3 py-1.5 text-xs font-semibold text-[#121614] cursor-pointer"
                                            >
                                              Cancel
                                            </button>
                                          </div>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() => setConfirmDeleteId(book.id)}
                                            aria-label={`Remove ${book.title}`}
                                            className="flex h-12 w-12 items-center justify-center rounded-full bg-[#9b3a3a] text-white shadow-md hover:bg-[#b54444] cursor-pointer"
                                          >
                                            <Trash2 className="h-6 w-6" strokeWidth={2.4} />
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
                            className="w-14 shrink-0 cursor-pointer"
                          >
                            <CoverArt
                              book={book}
                              showTitleOnFallback={false}
                              className="h-20 w-14 rounded-lg border border-[#b0a99b] dark:border-[#353c37]"
                            />
                          </button>

                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold text-[#5d2833] dark:text-[#c9a4aa]">
                              {book.importFormat.toUpperCase()} · {book.genre}
                            </p>
                            <button
                              type="button"
                              onClick={() => handleSelectBookForDesk(book, true)}
                              className="mt-0.5 text-left cursor-pointer block w-full"
                            >
                              <h3 className="font-display text-lg sm:text-xl font-semibold text-[#121614] dark:text-[#eae7e0] truncate">
                                {formatCleanBookTitle(book.title, book.author)}
                              </h3>
                            </button>
                            <p className="text-sm font-medium text-[#49524b] dark:text-[#a4aba5] truncate tabular-nums">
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

                        <div className="flex items-center gap-3 shrink-0">
                          <div className="w-28 hidden sm:block">
                            <div className="h-2 w-full overflow-hidden rounded-full bg-[#d6d0c3] dark:bg-[#2a302c]">
                              <div
                                className="h-full rounded-full bg-[#1a3b2b] dark:bg-[#b8cfc0]"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <p className="mt-1 text-right text-xs font-semibold text-[#49524b] dark:text-[#a4aba5] tabular-nums">
                              {prog?.finished ? 'Finished' : `${pct}%`}
                            </p>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              setSelectedBookId(book.id);
                              onTogglePlayInline(book);
                            }}
                            className="folio-btn inline-flex min-h-[42px] items-center gap-2 rounded-xl border-transparent bg-[#1a3b2b] px-4 py-2 text-xs sm:text-sm font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:border-transparent dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer whitespace-nowrap"
                          >
                            {playing ? (
                              <>
                                <Pause className="h-[18px] w-[18px] fill-current" strokeWidth={2.4} />
                                Pause
                              </>
                            ) : (
                              <>
                                <Play className="h-[18px] w-[18px] fill-current" strokeWidth={2.4} />
                                {pct > 0 && !prog?.finished ? 'Resume' : 'Play'}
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
                                className="min-h-[42px] rounded-xl bg-[#9b3a3a] px-3 text-xs sm:text-sm font-semibold text-white cursor-pointer"
                              >
                                Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                aria-label="Cancel delete"
                                className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#b0a99b] bg-[#f1ede4] text-[#49524b] dark:border-[#353c37] dark:bg-[#242926] cursor-pointer"
                              >
                                <X className="h-[18px] w-[18px]" strokeWidth={2.4} />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(book.id)}
                              aria-label={`Remove ${book.title}`}
                              className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#b0a99b] bg-[#f1ede4] text-[#49524b] hover:border-[#b57a7a] hover:bg-[#f9eded] hover:text-[#8f2e2e] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#a4aba5] cursor-pointer"
                            >
                              <Trash2 className="h-5 w-5" strokeWidth={2.35} />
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
            <div className="p-6 sm:p-8 flex flex-col justify-between gap-6">
              <div className="flex gap-4 sm:gap-6 items-start">
                <div className="w-24 sm:w-28 shrink-0 overflow-hidden rounded-xl">
                  <CoverArt
                    book={deskBook}
                    showTitleOnFallback={false}
                    objectFit="contain"
                    aspectClass=""
                    disableZoom={true}
                    className="w-full rounded-xl border border-[#c7c0b2] dark:border-[#313833] shadow-sm"
                  />
                </div>

                <div className="min-w-0 flex-1 space-y-2">
                  <p className="text-xs sm:text-sm font-medium text-[#5d2833] dark:text-[#d4aeb4] tabular-nums">
                    {deskBook.importFormat.toUpperCase()} · {deskBook.genre}
                    {deskBook.chapters.length > 0 &&
                      ` · ${deskBook.chapters.length} ${
                        deskBook.chapters.length === 1 ? 'chapter' : 'chapters'
                      }`}
                  </p>

                  <h2 className="font-display text-2xl sm:text-3xl font-semibold leading-tight tracking-tight text-[#121614] dark:text-[#f2efe9] line-clamp-2">
                    {deskDisplayTitle}
                  </h2>

                  <p className="text-sm sm:text-base font-medium text-[#49524b] dark:text-[#a4aba5] truncate tabular-nums">
                    {deskBook.author}
                    {deskBook.totalDurationSeconds > 0 &&
                      ` · ${formatTotalLabel(deskBook.totalDurationSeconds)}`}
                  </p>

                  {/* Progress readout */}
                  <div className="pt-2 space-y-2">
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[#ded8ca] dark:bg-[#2a312c]">
                      <div
                        className="h-full rounded-full bg-[#1a3b2b] dark:bg-[#b8cfc0] transition-all duration-300"
                        style={{ width: `${deskPct}%` }}
                      />
                    </div>
                    <p className="text-xs sm:text-sm font-medium text-[#49524b] dark:text-[#a4aba5] tabular-nums">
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
              <div className="space-y-3.5">
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => onTogglePlayInline(deskBook)}
                    className="folio-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl border-transparent bg-[#1a3b2b] px-5 py-2.5 text-sm font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:border-transparent dark:bg-[#b8cfc0] dark:text-[#141f19] dark:hover:bg-[#a6c2af] cursor-pointer whitespace-nowrap"
                  >
                    {deskPlaying ? (
                      <>
                        <Pause className="h-5 w-5 fill-current" strokeWidth={2.4} />
                        Pause
                      </>
                    ) : (
                      <>
                        <Play className="h-5 w-5 fill-current" strokeWidth={2.4} />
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
                        className="folio-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border-[#c7c0b2] bg-[#f4f1ea] px-3.5 py-2 text-sm font-semibold text-[#121614] hover:bg-[#eae5da] dark:border-[#353c37] dark:bg-[#232825] dark:text-[#eae7e0] dark:hover:bg-[#2c332e] cursor-pointer whitespace-nowrap tabular-nums"
                      >
                        <RotateCcw className="h-[18px] w-[18px]" strokeWidth={2.4} />
                        15s
                      </button>
                      <button
                        type="button"
                        onClick={() => onSkipBy(15)}
                        aria-label="Skip forward 15 seconds"
                        className="folio-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border-[#c7c0b2] bg-[#f4f1ea] px-3.5 py-2 text-sm font-semibold text-[#121614] hover:bg-[#eae5da] dark:border-[#353c37] dark:bg-[#232825] dark:text-[#eae7e0] dark:hover:bg-[#2c332e] cursor-pointer whitespace-nowrap tabular-nums"
                      >
                        15s
                        <RotateCw className="h-[18px] w-[18px]" strokeWidth={2.4} />
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={onCycleSpeed}
                    aria-label="Change playback speed"
                    className="folio-btn inline-flex min-h-[44px] items-center rounded-xl border-[#c7c0b2] bg-[#f4f1ea] px-3.5 py-2 text-sm font-semibold text-[#121614] hover:bg-[#eae5da] dark:border-[#353c37] dark:bg-[#232825] dark:text-[#eae7e0] dark:hover:bg-[#2c332e] cursor-pointer whitespace-nowrap tabular-nums"
                  >
                    {playbackRate}×
                  </button>

                  <button
                    type="button"
                    onClick={() => setNoteComposerOpen((open) => !open)}
                    className="folio-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl border-[#c7c0b2] bg-[#f4f1ea] px-3.5 py-2 text-sm font-semibold text-[#121614] hover:bg-[#eae5da] dark:border-[#353c37] dark:bg-[#232825] dark:text-[#eae7e0] dark:hover:bg-[#2c332e] cursor-pointer whitespace-nowrap"
                  >
                    <BookmarkIcon className="h-[18px] w-[18px]" strokeWidth={2.35} />
                    Note
                  </button>

                  <button
                    type="button"
                    onClick={() => onPlayBook(deskBook)}
                    className="inline-flex min-h-[44px] items-center gap-2 px-2.5 py-2 text-sm font-semibold text-[#1a3b2b] hover:underline underline-offset-4 dark:text-[#b8cfc0] cursor-pointer whitespace-nowrap sm:ml-auto"
                  >
                    <BookOpen className="h-[18px] w-[18px]" strokeWidth={2.35} />
                    Open Player
                  </button>
                </div>

                {/* Inline Quick Note Composer */}
                {noteComposerOpen && (
                  <form onSubmit={handleSaveQuickNote} className="flex items-center gap-2.5 pt-1">
                    <input
                      type="text"
                      value={noteDraft}
                      onChange={(e) => setNoteDraft(e.target.value)}
                      placeholder="Write a margin note for this book..."
                      aria-label="Quick note"
                      className="flex-1 min-w-0 rounded-xl border border-[#c7c0b2] bg-[#f8f5ef] px-3.5 py-2.5 text-sm text-[#121614] placeholder:text-[#6f7770] focus:border-[#1a3b2b] focus:outline-none dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0] dark:placeholder:text-[#7c857e]"
                      autoFocus
                    />
                    <button
                      type="submit"
                      disabled={!noteDraft.trim()}
                      className="inline-flex min-h-[42px] items-center rounded-xl bg-[#1a3b2b] px-5 py-2 text-sm font-semibold text-[#fcfbf8] disabled:opacity-45 dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer whitespace-nowrap"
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
                  ? 'min-h-[410px] max-h-[540px]'
                  : 'min-h-[290px] max-h-[380px]'
              }`}
            >
              <div
                role="tablist"
                aria-label="Book desk panels"
                className="flex items-center gap-1.5 overflow-x-auto border-b border-[#dad4c6] px-4 py-3 dark:border-[#2c322e]"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={deskTab === 'chapters'}
                  onClick={() => setDeskTab('chapters')}
                  className={`rounded-lg px-3.5 py-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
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
                  className={`rounded-lg px-3.5 py-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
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
                  className={`rounded-lg px-3.5 py-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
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
                  className={`rounded-lg px-3.5 py-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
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
                    ? 'flex-1 min-h-0 flex flex-col overflow-hidden p-3.5 sm:p-4'
                    : 'flex-1 overflow-y-auto px-4 py-2.5 sm:px-6'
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
                    sentenceIndex={
                      deskIsActive
                        ? activeSentenceIndex
                        : deskProgress?.sentenceIndex ?? 0
                    }
                    currentTimeSeconds={
                      deskIsActive
                        ? activeCurrentTime
                        : deskProgress?.currentTimeSeconds ?? 0
                    }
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
                      <p className="py-8 text-center text-sm text-[#4f5851] dark:text-[#9ca59e]">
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
                              className="flex min-w-0 flex-1 items-center gap-3 text-left cursor-pointer group"
                            >
                              <span
                                className={`text-xs sm:text-sm font-semibold tabular-nums shrink-0 ${
                                  isCurChapter
                                    ? 'text-[#1a3b2b] dark:text-[#b8cfc0]'
                                    : 'text-[#6c746d] dark:text-[#8d968f]'
                                }`}
                              >
                                {String(ch.number ?? idx + 1).padStart(2, '0')}.
                              </span>
                              <span
                                className={`truncate text-sm sm:text-base group-hover:underline underline-offset-2 ${
                                  isCurChapter
                                    ? 'font-semibold text-[#1a3b2b] dark:text-[#b8cfc0]'
                                    : 'font-medium text-[#121614] dark:text-[#eae7e0]'
                                }`}
                              >
                                {info.cleanTitle}
                              </span>
                            </button>

                            <div className="flex items-center gap-3 shrink-0">
                              {ch.durationSeconds > 0 && (
                                <span className="text-xs sm:text-sm font-medium text-[#6c746d] dark:text-[#8d968f] tabular-nums">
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
                                className="text-xs sm:text-sm font-semibold text-[#49524b] hover:text-[#1a3b2b] dark:text-[#9ca59e] dark:hover:text-[#b8cfc0] cursor-pointer whitespace-nowrap"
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
                  <div className="py-3 space-y-3.5 max-w-[65ch]">
                    {deskChapterDisplay && (
                      <div className="flex items-baseline justify-between gap-2 pb-1.5 border-b border-[#e4dfd3] dark:border-[#262c28]">
                        <p className="text-sm font-semibold text-[#5d2833] dark:text-[#d4aeb4]">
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
                            className="text-xs sm:text-sm font-semibold text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer whitespace-nowrap"
                          >
                            Listen from here
                          </button>
                        )}
                      </div>
                    )}

                    {previewParagraphs.length > 0 ? (
                      <div className="space-y-3.5 font-editorial text-base leading-[1.8] text-[#282f2a] dark:text-[#d3d7d3]">
                        {previewParagraphs.map((p, i) => (
                          <p key={i}>{p}</p>
                        ))}
                      </div>
                    ) : (
                      <p className="py-4 text-sm text-[#4f5851] dark:text-[#9ca59e]">
                        {deskBook.description ||
                          'No text transcript is attached to this audio file.'}
                      </p>
                    )}
                  </div>
                )}

                {deskTab === 'notes' && (
                  <div className="divide-y divide-[#e4dfd3] dark:divide-[#262c28]">
                    {deskBookmarks.length === 0 ? (
                      <div className="py-8 text-center space-y-3">
                        <p className="text-sm text-[#4f5851] dark:text-[#9ca59e]">
                          No margin notes saved for this book yet.
                        </p>
                        <button
                          type="button"
                          onClick={() => setNoteComposerOpen(true)}
                          className="text-sm font-semibold text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer"
                        >
                          Write your first note
                        </button>
                      </div>
                    ) : (
                      deskBookmarks.map((bm) => (
                        <div key={bm.id} className="py-3.5 space-y-1.5">
                          <div className="flex items-center justify-between gap-2 text-xs text-[#6c746d] dark:text-[#8d968f] tabular-nums">
                            <span className="truncate">
                              {bm.chapterTitle} · {formatDuration(bm.timeSeconds)}
                            </span>
                            <div className="flex items-center gap-2.5 shrink-0">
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
                                <Trash2 className="h-4 w-4" strokeWidth={2.35} />
                              </button>
                            </div>
                          </div>
                          {bm.excerpt && (
                            <p className="font-editorial text-sm italic leading-relaxed text-[#434c45] dark:text-[#b2b9b3] line-clamp-2">
                              “{bm.excerpt}”
                            </p>
                          )}
                          {bm.note && (
                            <p className="text-sm font-medium text-[#121614] dark:text-[#eae7e0]">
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
      <div className="grid grid-cols-3 gap-2.5 sm:flex sm:flex-wrap sm:items-center sm:gap-3">
        <button
          type="button"
          onClick={() => onOpenImport('file')}
          className="folio-btn inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl border-[#b0a99b] bg-[#fcfbf8] px-3 py-2.5 text-xs sm:text-sm font-semibold text-[#121614] hover:bg-[#f0ece3] dark:border-[#353c37] dark:bg-[#1c201d] dark:text-[#eae7e0] dark:hover:bg-[#252b27] sm:px-4 cursor-pointer whitespace-nowrap"
        >
          <Upload className="h-[18px] w-[18px] shrink-0 text-[#1a3b2b] dark:text-[#b8cfc0]" strokeWidth={2.4} />
          <span className="sm:hidden">Upload File</span>
          <span className="hidden sm:inline">Upload EPUB / PDF / Audio</span>
        </button>
        <button
          type="button"
          onClick={() => onOpenImport('text')}
          className="folio-btn inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl border-[#b0a99b] bg-[#fcfbf8] px-3 py-2.5 text-xs sm:text-sm font-semibold text-[#121614] hover:bg-[#f0ece3] dark:border-[#353c37] dark:bg-[#1c201d] dark:text-[#eae7e0] dark:hover:bg-[#252b27] sm:px-4 cursor-pointer whitespace-nowrap"
        >
          <FileText className="h-[18px] w-[18px] shrink-0 text-[#1a3b2b] dark:text-[#b8cfc0]" strokeWidth={2.4} />
          <span>Paste Text</span>
        </button>
        <button
          type="button"
          onClick={() => onOpenImport('link')}
          className="folio-btn inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl border-[#b0a99b] bg-[#fcfbf8] px-3 py-2.5 text-xs sm:text-sm font-semibold text-[#121614] hover:bg-[#f0ece3] dark:border-[#353c37] dark:bg-[#1c201d] dark:text-[#eae7e0] dark:hover:bg-[#252b27] sm:px-4 cursor-pointer whitespace-nowrap"
        >
          <Link2 className="h-[18px] w-[18px] shrink-0 text-[#5d2833] dark:text-[#c9a4aa]" strokeWidth={2.4} />
          <span>Add Link</span>
        </button>
      </div>

      {/* Music Library & Mix Player */}
      <MusicLibrarySection id="music-library-section" />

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
          <div className="space-y-3.5">
            <div>
              <h3 className="font-display text-xl sm:text-2xl font-semibold text-[#121614] dark:text-[#eae7e0]">
                Up Next
              </h3>
              <p className="mt-0.5 text-sm font-medium text-[#49524b] dark:text-[#a4aba5]">
                Pick another volume to inspect or play
              </p>
            </div>

            {upNextBooks.length === 0 ? (
              <p className="pt-2 text-sm text-[#6c746d] dark:text-[#8d968f]">
                Add another book, article, or audio file to build your listening queue.
              </p>
            ) : (
              <div className="divide-y divide-[#dad4c6] dark:divide-[#2c322e]">
                {upNextBooks.map((book) => {
                  const prog = progressByBookId[book.id];
                  const pct = prog ? Math.round(prog.completionRatio * 100) : 0;
                  const playing = activeBookId === book.id && isPlaying;
                  return (
                    <div key={book.id} className="flex items-center gap-3.5 py-3">
                      <button
                        type="button"
                        onClick={() => handleSelectBookForDesk(book, true)}
                        className="w-11 shrink-0 cursor-pointer"
                      >
                        <CoverArt
                          book={book}
                          showTitleOnFallback={false}
                          aspectClass="aspect-[2/3]"
                          className="w-full rounded-md border border-[#c7c0b2] dark:border-[#353c37]"
                        />
                      </button>

                      <button
                        type="button"
                        onClick={() => handleSelectBookForDesk(book, true)}
                        className="min-w-0 flex-1 text-left cursor-pointer group"
                      >
                        <p className="truncate text-sm sm:text-base font-semibold text-[#121614] group-hover:underline underline-offset-2 dark:text-[#eae7e0]">
                          {formatCleanBookTitle(book.title, book.author)}
                        </p>
                        <p className="truncate text-xs sm:text-sm font-medium text-[#49524b] dark:text-[#a4aba5] tabular-nums">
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
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#e9e4d8] text-[#1a3b2b] hover:bg-[#dce8df] dark:bg-[#232a25] dark:text-[#b8cfc0] dark:hover:bg-[#2d3830] cursor-pointer"
                      >
                        {playing ? (
                          <Pause className="h-[18px] w-[18px] fill-current" strokeWidth={2.4} />
                        ) : (
                          <Play className="h-[18px] w-[18px] fill-current translate-x-[0.5px]" strokeWidth={2.4} />
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Column 3: Recent Margin Notes */}
          <div className="space-y-3.5">
            <div className="flex items-baseline justify-between gap-2">
              <div>
                <h3 className="font-display text-xl sm:text-2xl font-semibold text-[#121614] dark:text-[#eae7e0]">
                  Recent Notes
                </h3>
                <p className="mt-0.5 text-sm font-medium text-[#49524b] dark:text-[#a4aba5]">
                  Saved passages and reflections
                </p>
              </div>
              {bookmarkCount > 0 && (
                <button
                  type="button"
                  onClick={onOpenBookmarks}
                  className="text-sm font-semibold text-[#1a3b2b] hover:underline underline-offset-4 dark:text-[#b8cfc0] cursor-pointer whitespace-nowrap"
                >
                  View all
                </button>
              )}
            </div>

            {recentBookmarks.length === 0 ? (
              <p className="pt-2 text-sm leading-relaxed text-[#6c746d] dark:text-[#8d968f]">
                Capture memorable lines or thoughts with the Note button on your reading
                desk or press B while listening.
              </p>
            ) : (
              <div className="divide-y divide-[#dad4c6] dark:divide-[#2c322e]">
                {recentBookmarks.map((bm) => (
                  <div key={bm.id} className="py-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs font-medium text-[#5d2833] dark:text-[#c9a4aa] tabular-nums">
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
                      <p className="font-editorial text-sm italic leading-relaxed text-[#353d37] dark:text-[#b8bfb9] line-clamp-2">
                        “{bm.excerpt}”
                      </p>
                    )}
                    {bm.note && (
                      <p className="text-sm font-medium text-[#121614] dark:text-[#eae7e0] line-clamp-1">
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
        <footer className="flex flex-col gap-2 border-t border-[#c7c0b2] pt-5 text-sm font-medium text-[#49524b] sm:flex-row sm:items-center sm:justify-between dark:border-[#2c322e] dark:text-[#a4aba5] tabular-nums">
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
