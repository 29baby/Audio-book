import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark as BookmarkIcon,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  FileText,
  HardDrive,
  LayoutGrid,
  Link2,
  List,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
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
  RoomMood,
} from '../types/audiobook';
import {
  formatChapterDisplay,
  formatCleanBookTitle,
  formatDuration,
  formatFileSize,
  formatTotalLabel,
  todayIsoDate,
} from '../utils/textAndTime';
import { CoverArt } from './CoverArt';
import { BookCompanionPanel } from './BookCompanionPanel';
import { ModernFireplaceRoom } from './ModernFireplaceRoom';
import { ListeningRhythmCard } from './ListeningRhythmCard';
import { BookshelfMusicBranch } from './BookshelfMusicBranch';
import shelfTopArt from '../assets/images/shelf_top_roman_flowers_1798109993602.jpg';
import shelfEmptyBayArt from '../assets/images/shelf_empty_oak_bay_1798114776681.jpg';
import {
  buildOfflineChapterId,
  deleteOfflineBook,
  downloadBookWithFreeVoice,
  formatVoiceBytes,
  getBookOfflineStats,
  getOfflineVoiceSummary,
  subscribeFreeVoiceOffline,
  type OfflineVoiceSummary,
} from '../services/freeVoiceOfflineStore';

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
  audioVolume?: number;
  sleepRemainingSec?: number | null;
  bookmarkCount: number;
  voiceConfig?: CompanionVoiceConfig;
  dailyGoalMinutes: number;
  weeklyGoalDays: number;
  celebrateGoals: boolean;
  lastCelebratedDailyDate?: string;
  lastCelebratedWeeklyKey?: string;
  onUpdateGoals: (patch: {
    dailyGoalMinutes?: number;
    weeklyGoalDays?: number;
    celebrateGoals?: boolean;
    lastCelebratedDailyDate?: string;
    lastCelebratedWeeklyKey?: string;
  }) => void;
  onPlayBook: (book: Audiobook) => void;
  onOpenReader?: (book: Audiobook, chapterIndex?: number) => void;
  onTogglePlayInline: (book: Audiobook) => void;
  onPlayChapterInline: (book: Audiobook, chapterIndex: number) => void;
  onSkipBy: (seconds: number) => void;
  onCycleSpeed: () => void;
  onPauseBook?: () => void;
  onAddBookmark: (input: string | CreateBookmarkInput) => void;
  onUpdateBookmarkNote?: (id: string, note: string) => void;
  onJumpToBookmark: (bm: Bookmark) => void;
  onDeleteBookmark: (id: string) => void;
  onDeleteBook: (bookId: string) => void;
  onOpenImport: (tab?: 'file' | 'text' | 'link') => void;
  onOpenBookmarks: () => void;
  onOpenMusicPage?: (artistKey?: string) => void;
  onNotice?: (message: string) => void;
  roomMood?: RoomMood;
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
  audioVolume = 0.92,
  sleepRemainingSec = null,
  bookmarkCount,
  voiceConfig,
  dailyGoalMinutes,
  weeklyGoalDays,
  celebrateGoals,
  lastCelebratedDailyDate,
  lastCelebratedWeeklyKey,
  onUpdateGoals,
  onPlayBook,
  onOpenReader,
  onTogglePlayInline,
  onPlayChapterInline,
  onSkipBy,
  onCycleSpeed,
  onPauseBook,
  onAddBookmark,
  onUpdateBookmarkNote,
  onJumpToBookmark,
  onDeleteBookmark,
  onDeleteBook,
  onOpenImport,
  onOpenBookmarks,
  onOpenMusicPage,
  onNotice,
  roomMood = 'normal',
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
  const [editingDeskNoteId, setEditingDeskNoteId] = useState<string | null>(null);
  const [editingDeskNoteDraft, setEditingDeskNoteDraft] = useState('');
  const [noteSignal, setNoteSignal] = useState(0);
  const [goalSignal, setGoalSignal] = useState(0);
  const [shelfCapacity, setShelfCapacity] = useState<number>(5);
  const [offlineSummary, setOfflineSummary] = useState<OfflineVoiceSummary | null>(null);
  const [deskBookDlProgress, setDeskBookDlProgress] = useState<{
    bookId: string;
    chapterNumber: number;
    totalChapters: number;
    completedClips: number;
    totalClips: number;
  } | null>(null);
  const [deskBookDlError, setDeskBookDlError] = useState<string | null>(null);
  const deskBookAbortRef = useRef<AbortController | null>(null);
  const bookcaseRef = useRef<HTMLDivElement | null>(null);
  const [shelfRowOffset, setShelfRowOffset] = useState(0);
  const deskRef = useRef<HTMLElement | null>(null);
  const noteInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      void getOfflineVoiceSummary().then((summary) => {
        if (active) setOfflineSummary(summary);
      });
    };
    refresh();
    const unsub = subscribeFreeVoiceOffline(refresh);
    return () => {
      active = false;
      unsub();
    };
  }, []);

  useEffect(() => {
    return () => {
      deskBookAbortRef.current?.abort();
    };
  }, []);

  // Adapt books-per-shelf dynamically so every row sits squarely on a real plank across mobile & desktop
  useEffect(() => {
    const el = bookcaseRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const updateCapacity = (width: number) => {
      if (width < 540) setShelfCapacity(2);
      else if (width < 820) setShelfCapacity(3);
      else if (width < 1120) setShelfCapacity(4);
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
    setConfirmDeleteId(null);
    if (!deskBook) return;
    const savedIdx = progressByBookId[deskBook.id]?.chapterIndex ?? 0;
    const targetIdx = deskBook.id === activeBookId ? activeChapterIndex : savedIdx;
    const safeIdx = Math.max(0, Math.min(targetIdx, Math.max(0, deskBook.chapters.length - 1)));
    setPreviewChapterIdx(safeIdx);
  }, [activeBookId, activeChapterIndex, deskBook?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const filteredBooks = useMemo(() => {
    return [...books]
      .sort(
        (a, b) =>
          (progressByBookId[b.id]?.lastPlayedAt ?? b.addedAt) -
          (progressByBookId[a.id]?.lastPlayedAt ?? a.addedAt)
      )
      .filter((b) => genreFilter === 'All' || b.genre === genreFilter);
  }, [books, genreFilter, progressByBookId]);

  const shelfRows = useMemo(() => {
    const rows: Audiobook[][] = [];
    for (let i = 0; i < filteredBooks.length; i += shelfCapacity) {
      rows.push(filteredBooks.slice(i, i + shelfCapacity));
    }
    // Keep 3 book rows beneath the top decor bay = 4 vertical rows in the main shelf
    while (rows.length < 3) {
      rows.push([]);
    }
    return rows;
  }, [filteredBooks, shelfCapacity]);

  const hasShelfOverflow = layoutMode === 'shelf' && shelfRows.length > 3;
  const maxShelfOffset = hasShelfOverflow ? shelfRows.length - 3 : 0;
  const clampedShelfOffset = Math.min(shelfRowOffset, maxShelfOffset);
  const isAtShelfBottom = hasShelfOverflow && clampedShelfOffset >= maxShelfOffset;
  const isShelfScrolled = hasShelfOverflow && clampedShelfOffset > 0;

  // Reset shelf slide position whenever filters, layout, or capacity change
  useEffect(() => {
    setShelfRowOffset(0);
  }, [genreFilter, layoutMode, shelfCapacity]);

  // Clamp offset if books are deleted while shifted
  useEffect(() => {
    if (shelfRowOffset > maxShelfOffset) {
      setShelfRowOffset(maxShelfOffset);
    }
  }, [shelfRowOffset, maxShelfOffset]);

  // Automatically glide back to the main 4 rows 10 seconds after stepping down any row;
  // restarts whenever the user advances to another row.
  useEffect(() => {
    if (!isShelfScrolled) return;
    const timer = window.setTimeout(() => {
      setShelfRowOffset(0);
    }, 10_000);
    return () => window.clearTimeout(timer);
  }, [isShelfScrolled, clampedShelfOffset]);

  const handleShelfAction = () => {
    if (!hasShelfOverflow || isAtShelfBottom) return;
    setShelfRowOffset((prev) => Math.min(maxShelfOffset, prev + 1));
  };

  const handleShelfBackToTop = () => {
    setShelfRowOffset(0);
  };

  const shelfTrackTransform = !hasShelfOverflow || clampedShelfOffset === 0
    ? 'translate3d(0, 0, 0)'
    : isAtShelfBottom
    ? `translate3d(0, calc(-1 * (${maxShelfOffset} * (var(--bay-h) + var(--lip-h)) - var(--bay-h) * 0.28)), 0)`
    : `translate3d(0, calc(-1 * ${clampedShelfOffset} * (var(--bay-h) + var(--lip-h))), 0)`;

  const totalShelfSteps = maxShelfOffset + 1;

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
    setNoteSignal((s) => s + 1);
    setDeskTab('notes');
  };

  const handleOpenCompanionFromRoom = () => {
    if (books.length === 0) {
      onOpenImport('file');
      return;
    }
    if (!selectedBookId && deskBook) {
      setSelectedBookId(deskBook.id);
    }
    setDeskTab('companion');
    requestAnimationFrame(() => {
      deskRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const handleFocusNoteInputFromRoom = () => {
    if (!deskBook) return;
    setNoteComposerOpen(true);
    requestAnimationFrame(() => {
      noteInputRef.current?.focus();
    });
  };

  const todayMinutes = Math.round((listeningLog[todayIsoDate()] ?? 0) / 60);
  const activeBookObj = activeBookId
    ? books.find((b) => b.id === activeBookId) ?? null
    : null;
  const liveChapterTitle =
    activeBookObj?.chapters[activeChapterIndex]?.title ?? deskChapter?.title;
  const sleepTimerMinutesLeft =
    sleepRemainingSec != null ? Math.ceil(sleepRemainingSec / 60) : undefined;
  const isGoalReachedToday = dailyGoalMinutes > 0 && todayMinutes >= dailyGoalMinutes;

  return (
    <div className="w-full pb-10">
      {/* ====================================================================
          MODERN FIREPLACE LIVING ROOM (FULL-BLEED HERO AT VERY TOP)
         ==================================================================== */}
      <ModernFireplaceRoom
        books={books}
        progressByBookId={progressByBookId}
        activeBookId={activeBookId}
        activeChapterIndex={activeChapterIndex}
        activeChapterTitle={liveChapterTitle}
        activeSentenceIndex={activeSentenceIndex}
        activeCurrentTime={activeCurrentTime}
        isPlaying={isPlaying}
        audioVolume={audioVolume}
        sleepTimerMinutesLeft={sleepTimerMinutesLeft}
        dailyMinutes={todayMinutes}
        dailyGoalMinutes={dailyGoalMinutes}
        isGoalReached={isGoalReachedToday}
        noteActive={noteComposerOpen}
        noteSignal={noteSignal}
        goalSignal={goalSignal}
        onSelectBook={(book) => handleSelectBookForDesk(book, true)}
        onScrollToShelf={() => {
          bookcaseRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }}
        onOpenImport={() => onOpenImport('file')}
        onOpenCompanion={handleOpenCompanionFromRoom}
        onFocusNoteInput={handleFocusNoteInputFromRoom}
        roomMood={roomMood}
      />

      {/* ====================================================================
          1. UNIFIED WHITE-OAK BOOKCASE (FULL-WIDTH VERTICAL SIDES TO MARGINS)
         ==================================================================== */}
      <section
        id="bookshelf-section"
        ref={bookcaseRef}
        aria-label="Bookshelf"
        className="folio-bookcase"
      >
        {/* Top Wooden Cabinet Rail (Add, Collections, Title, Grid/List, Edit) */}
        <div className="folio-bookcase-rail px-2 py-2 min-[360px]:px-2.5 min-[360px]:py-2.5 sm:px-6 sm:py-3.5 lg:px-10">
          <div className="flex items-center justify-between gap-1.5 min-[360px]:gap-2 sm:gap-3">
            {/* Left: Import & Collections */}
            <div className="flex items-center gap-1 min-[360px]:gap-1.5 sm:gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => onOpenImport('file')}
                className="folio-wood-btn inline-flex h-8 min-[360px]:h-9 sm:h-10 items-center gap-1 sm:gap-1.5 rounded-lg px-2 min-[360px]:px-2.5 sm:px-3.5 text-[11px] min-[360px]:text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="h-[14px] w-[14px] min-[360px]:h-[16px] min-[360px]:w-[16px] sm:h-[18px] sm:w-[18px]" strokeWidth={2.5} />
                Add
              </button>

              <select
                value={genreFilter}
                onChange={(e) => setGenreFilter(e.target.value as Genre)}
                aria-label="Filter collection"
                className="folio-wood-btn h-8 min-[360px]:h-9 sm:h-10 max-w-[96px] min-[360px]:max-w-[126px] sm:max-w-none truncate rounded-lg px-1.5 min-[360px]:px-2 sm:px-3 text-[11px] min-[360px]:text-xs sm:text-sm font-semibold cursor-pointer"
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
            <span className="hidden md:block font-display text-lg font-bold tracking-tight text-[#2b1b0e] dark:text-[#ebe3d5]">
              {genreFilter === 'All' ? 'Bookshelf' : genreFilter}
            </span>

            {/* Right: Shelf / List Toggle + Edit */}
            <div className="flex items-center gap-1 min-[360px]:gap-1.5 sm:gap-2.5 shrink-0">
              <div
                role="group"
                aria-label="Library view mode"
                className="inline-flex overflow-hidden rounded-lg border border-[#624222]/45 dark:border-[#1c130c]"
              >
                <button
                  type="button"
                  data-active={layoutMode === 'shelf'}
                  onClick={() => setLayoutMode('shelf')}
                  aria-label="Bookshelf view"
                  title="Bookshelf view"
                  className="folio-wood-btn flex h-8 w-8 min-[360px]:h-9 min-[360px]:w-9 sm:h-10 sm:w-11 items-center justify-center border-0 rounded-none cursor-pointer"
                >
                  <LayoutGrid className="h-[15px] w-[15px] min-[360px]:h-[16px] min-[360px]:w-[16px] sm:h-[18px] sm:w-[18px]" strokeWidth={2.4} />
                </button>
                <button
                  type="button"
                  data-active={layoutMode === 'list'}
                  onClick={() => setLayoutMode('list')}
                  aria-label="List view"
                  title="List view"
                  className="folio-wood-btn flex h-8 w-8 min-[360px]:h-9 min-[360px]:w-9 sm:h-10 sm:w-11 items-center justify-center border-0 border-l border-[#624222]/38 dark:border-[#1c130c] rounded-none cursor-pointer"
                >
                  <List className="h-[15px] w-[15px] min-[360px]:h-[16px] min-[360px]:w-[16px] sm:h-[18px] sm:w-[18px]" strokeWidth={2.4} />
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
                  className="folio-wood-btn h-8 min-[360px]:h-9 sm:h-10 rounded-lg px-2 min-[360px]:px-2.5 sm:px-3.5 text-[11px] min-[360px]:text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap"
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
            <div
              className={hasShelfOverflow ? 'folio-main-shelf-viewport' : undefined}
              onScroll={(e) => {
                if (e.currentTarget.scrollTop !== 0) {
                  e.currentTarget.scrollTop = 0;
                }
              }}
            >
            <div
              className={hasShelfOverflow ? 'folio-main-shelf-track' : undefined}
              style={hasShelfOverflow ? { transform: shelfTrackTransform } : undefined}
            >
            {/* Flat wooden top shelf display with jars of flowers, stone Roman carvings, and centered Music strip */}
            <div className="relative overflow-hidden bg-[#ab8356] dark:bg-[#2a1f16]">
              <div className="relative h-[var(--bay-h)] w-full overflow-hidden">
                <img
                  src={shelfTopArt}
                  alt="Warm wooden top shelf holding glass and stoneware jars of flowers beside carved stone Roman sculptures"
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 h-full w-full scale-[1.12] sm:scale-[1.15] object-cover object-[49.5%_80%] select-none pointer-events-none transition-[filter] duration-300 dark:brightness-[0.44] dark:contrast-[1.08] dark:sepia-[0.12]"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 dark:opacity-100"
                  style={{
                    background:
                      'linear-gradient(180deg, rgba(16, 11, 7, 0.36) 0%, rgba(28, 19, 12, 0.16) 55%, rgba(20, 14, 9, 0.34) 100%)',
                  }}
                />
                {/* Straight embroidered Music Library strip positioned comfortably in the center oak wall clear of top wall and artifacts */}
                <div className="pointer-events-none absolute inset-0 z-10 flex items-start justify-center pt-3.5 sm:pt-8 lg:pt-11">
                  <BookshelfMusicBranch
                    variant="wall-round"
                    onGoToFullPlayer={() => {
                      onOpenMusicPage?.();
                    }}
                  />
                </div>
              </div>
              <div className="folio-shelf-lip" aria-hidden="true" />
            </div>

            {books.length === 0 ? (
              /* EMPTY LIBRARY — Exact replicated wooden shelf bays */
              <div>
                <div className="relative overflow-hidden bg-[#ab8356] dark:bg-[#2a1f16]">
                  <div className="relative h-[215px] w-full overflow-hidden sm:h-[295px] md:h-[345px] lg:h-[390px] xl:h-[420px]">
                    <img
                      src={shelfEmptyBayArt}
                      alt=""
                      aria-hidden="true"
                      referrerPolicy="no-referrer"
                      className="absolute inset-0 h-full w-full scale-[1.12] sm:scale-[1.15] object-cover object-[49.5%_80%] select-none pointer-events-none transition-[filter] duration-300 dark:brightness-[0.44] dark:contrast-[1.08] dark:sepia-[0.12]"
                    />
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 dark:opacity-100"
                      style={{
                        background:
                          'linear-gradient(180deg, rgba(16, 11, 7, 0.36) 0%, rgba(28, 19, 12, 0.16) 55%, rgba(20, 14, 9, 0.34) 100%)',
                      }}
                    />

                    <div className="relative z-10 flex h-full w-full flex-col items-center justify-center px-5 text-center">
                      <p className="font-display text-lg sm:text-2xl font-semibold text-[#2b1b0e] dark:text-[#ebe3d5]">
                        Your Bookshelf is Ready
                      </p>
                      <p className="mt-1.5 max-w-md text-xs sm:text-sm font-medium text-[#442810]/85 dark:text-[#d5c7b3]/85">
                        Import an EPUB, PDF, audio track, web article, or text to place your first volume on the shelf.
                      </p>
                      <button
                        type="button"
                        onClick={() => onOpenImport('file')}
                        className="folio-wood-btn mt-3.5 sm:mt-4 inline-flex items-center gap-2 rounded-xl px-4 py-2 sm:py-2.5 text-xs sm:text-sm font-semibold cursor-pointer shadow-md"
                      >
                        <Plus className="h-4 w-4" strokeWidth={2.5} />
                        <span>Add Your First Book</span>
                      </button>
                    </div>
                  </div>
                  <div className="folio-shelf-lip flex items-center justify-center px-3">
                    <span className="truncate text-[11px] sm:text-xs font-semibold tracking-wide text-[#2b1b0e] dark:text-[#ebe3d5]">
                      Empty oak bookcase · Ready for your reading collection
                    </span>
                  </div>
                </div>

                <div className="relative overflow-hidden bg-[#ab8356] dark:bg-[#2a1f16]">
                  <div className="relative h-[215px] w-full overflow-hidden sm:h-[295px] md:h-[345px] lg:h-[390px] xl:h-[420px]">
                    <img
                      src={shelfEmptyBayArt}
                      alt=""
                      aria-hidden="true"
                      referrerPolicy="no-referrer"
                      className="absolute inset-0 h-full w-full scale-[1.12] sm:scale-[1.15] object-cover object-[49.5%_80%] select-none pointer-events-none transition-[filter] duration-300 dark:brightness-[0.44] dark:contrast-[1.08] dark:sepia-[0.12]"
                    />
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 dark:opacity-100"
                      style={{
                        background:
                          'linear-gradient(180deg, rgba(16, 11, 7, 0.36) 0%, rgba(28, 19, 12, 0.16) 55%, rgba(20, 14, 9, 0.34) 100%)',
                      }}
                    />
                  </div>
                  <div className="folio-shelf-lip" aria-hidden="true" />
                </div>
              </div>
            ) : filteredBooks.length === 0 ? (
              /* NO MATCHING FILTER */
              <div className="relative overflow-hidden bg-[#ab8356] dark:bg-[#2a1f16]">
                <div className="relative h-[215px] w-full overflow-hidden sm:h-[295px] md:h-[345px] lg:h-[390px] xl:h-[420px]">
                  <img
                    src={shelfEmptyBayArt}
                    alt=""
                    aria-hidden="true"
                    referrerPolicy="no-referrer"
                    className="absolute inset-0 h-full w-full scale-[1.12] sm:scale-[1.15] object-cover object-[49.5%_80%] select-none pointer-events-none transition-[filter] duration-300 dark:brightness-[0.44] dark:contrast-[1.08] dark:sepia-[0.12]"
                  />
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 dark:opacity-100"
                    style={{
                      background:
                        'linear-gradient(180deg, rgba(16, 11, 7, 0.36) 0%, rgba(28, 19, 12, 0.16) 55%, rgba(20, 14, 9, 0.34) 100%)',
                    }}
                  />
                  <div className="relative z-10 flex h-full w-full flex-col items-center justify-center px-6 text-center">
                    <p className="font-display text-xl sm:text-2xl font-semibold text-[#2b1b0e] dark:text-[#ebe3d5]">
                      No matching items on this shelf
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setGenreFilter('All');
                      }}
                      className="folio-wood-btn mt-4 rounded-xl px-5 py-2.5 text-sm font-semibold cursor-pointer"
                    >
                      Reset Filters
                    </button>
                  </div>
                </div>
                <div className="folio-shelf-lip" aria-hidden="true" />
              </div>
            ) : layoutMode === 'shelf' ? (
              /* ================================================================
                 SHELF VIEW — Exact Replicated Photographic Oak Bays Top to Bottom
                 ================================================================ */
              <div>
                {shelfRows.map((row, rowIdx) => (
                  <div
                    key={`shelf-${rowIdx}`}
                    className="relative overflow-hidden bg-[#ab8356] dark:bg-[#2a1f16]"
                  >
                    <div className="relative h-[var(--bay-h)] w-full overflow-hidden">
                      <img
                        src={shelfEmptyBayArt}
                        alt=""
                        aria-hidden="true"
                        referrerPolicy="no-referrer"
                        className="absolute inset-0 h-full w-full scale-[1.12] sm:scale-[1.15] object-cover object-[49.5%_80%] select-none pointer-events-none transition-[filter] duration-300 dark:brightness-[0.44] dark:contrast-[1.08] dark:sepia-[0.12]"
                      />
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 dark:opacity-100"
                        style={{
                          background:
                            'linear-gradient(180deg, rgba(16, 11, 7, 0.36) 0%, rgba(28, 19, 12, 0.16) 55%, rgba(20, 14, 9, 0.34) 100%)',
                        }}
                      />

                      <div className="relative z-10 flex h-full w-full flex-col justify-end px-[16px] pb-[12px] sm:px-[44px] sm:pb-[20px] lg:px-[56px] lg:pb-[24px]">
                        <div
                          className="grid items-end justify-items-center gap-3 sm:gap-5 lg:gap-6"
                          style={{
                            gridTemplateColumns: `repeat(${shelfCapacity}, minmax(0, 1fr))`,
                          }}
                        >
                          {row.length === 0 ? (
                            <div className="col-span-full h-1" aria-hidden="true" />
                          ) : (
                            row.map((book) => {
                              const prog = progressByBookId[book.id];
                              const pct = prog ? Math.round(prog.completionRatio * 100) : 0;
                              const isThisPlaying = activeBookId === book.id && isPlaying;
                              const hasOriginalCover = Boolean(book.coverUrl?.trim());

                              return (
                                <div key={book.id} className="group relative flex w-full flex-col items-center max-w-full">
                                  <div className="relative flex w-full justify-center max-w-full">
                                    <div className="folio-book-contact-shadow" aria-hidden="true" />
                                    <div className="folio-shelf-book max-w-full">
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
                                        {hasOriginalCover ? (
                                          <CoverArt
                                            book={book}
                                            showTitleOnFallback={false}
                                            naturalSize={true}
                                            naturalMaxHeightClass="max-h-[160px] min-[370px]:max-h-[186px] sm:max-h-[238px] lg:max-h-[276px] xl:max-h-[292px]"
                                            aspectClass="aspect-[2/3]"
                                            disableZoom={true}
                                            className="block max-w-full"
                                          />
                                        ) : (
                                          <CoverArt
                                            book={book}
                                            showTitleOnFallback={false}
                                            aspectClass="aspect-[2/3]"
                                            objectFit="cover"
                                            className="w-[106px] min-[370px]:w-[124px] sm:w-[158px] lg:w-[184px] xl:w-[194px] max-w-full"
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
                                        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-1.5 rounded-[inherit] bg-black/58 p-2 backdrop-blur-[1px]">
                                          {confirmDeleteId === book.id ? (
                                            <div className="flex w-full max-w-[120px] flex-col gap-1.5">
                                              <button
                                                type="button"
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  onDeleteBook(book.id);
                                                  setConfirmDeleteId(null);
                                                }}
                                                className="w-full rounded-lg bg-[#9b3a3a] px-2 py-1.5 text-[11px] sm:text-xs font-semibold text-white hover:bg-[#b54444] cursor-pointer shadow-sm"
                                              >
                                                Delete
                                              </button>
                                              <button
                                                type="button"
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  setConfirmDeleteId(null);
                                                }}
                                                className="w-full rounded-lg bg-[#fcfbf8]/95 px-2 py-1.5 text-[11px] sm:text-xs font-semibold text-[#121614] hover:bg-white cursor-pointer shadow-sm"
                                              >
                                                Cancel
                                              </button>
                                            </div>
                                          ) : (
                                            <button
                                              type="button"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                setConfirmDeleteId(book.id);
                                              }}
                                              aria-label={`Remove ${book.title}`}
                                              className="flex h-11 w-11 items-center justify-center rounded-full bg-[#9b3a3a] text-white shadow-md hover:bg-[#b54444] cursor-pointer transition-transform hover:scale-105"
                                            >
                                              <Trash2 className="h-5 w-5" strokeWidth={2.4} />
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
                    </div>
                    <div className="folio-shelf-lip" aria-hidden="true" />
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

                          {onOpenReader && book.sourceType === 'tts' && (
                            <button
                              type="button"
                              onClick={() => onOpenReader(book)}
                              className="folio-btn inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[#b8b1a3] bg-[#f4f1ea] px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#121614] hover:bg-[#eae5da] dark:border-[#353c37] dark:bg-[#232825] dark:text-[#eae7e0] dark:hover:bg-[#2c332e] cursor-pointer whitespace-nowrap"
                            >
                              <BookOpen className="h-4 w-4" strokeWidth={2.3} />
                              Read
                            </button>
                          )}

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
            </div>

            {/* Teaser row actuator button — slides the next row up smoothly (manual scrolling has no effect) */}
            {hasShelfOverflow && !isAtShelfBottom && (
              <div className="folio-main-shelf-teaser-fade pointer-events-none absolute inset-x-0 bottom-0 z-20 flex h-[68px] sm:h-[86px] items-end justify-center pb-2.5 sm:pb-3.5">
                <button
                  type="button"
                  onClick={handleShelfAction}
                  aria-label="Slide shelf to reveal the next row of books"
                  className="folio-shelf-actuator-btn pointer-events-auto"
                >
                  <span className="folio-shelf-actuator-icon folio-shelf-actuator-icon--down" aria-hidden="true">
                    <ChevronDown className="h-3.5 w-3.5" strokeWidth={2.75} />
                  </span>
                  <span className="text-xs sm:text-[13px] font-semibold tracking-[0.02em]">
                    Show next row
                  </span>
                  {totalShelfSteps <= 7 && (
                    <span className="ml-0.5 flex items-center gap-1" aria-hidden="true">
                      {Array.from({ length: totalShelfSteps }).map((_, idx) => (
                        <span
                          key={idx}
                          className={`h-1.5 rounded-full transition-all duration-300 ${
                            idx === clampedShelfOffset
                              ? 'w-3.5 bg-[#fff2f4]'
                              : 'w-1.5 bg-[#fff2f4]/35'
                          }`}
                        />
                      ))}
                    </span>
                  )}
                  {isShelfScrolled && (
                    <span
                      key={`shelf-timer-${clampedShelfOffset}`}
                      aria-hidden="true"
                      className="folio-shelf-countdown-line pointer-events-none absolute inset-x-0 bottom-0 h-[2px]"
                    />
                  )}
                </button>
              </div>
            )}
          </div>
          <div className="folio-bookcase-stile-right" aria-hidden="true" />
        </div>

        {/* Integrated bottom oak plinth return bar only at the final row (never two buttons at once) */}
        {isAtShelfBottom ? (
          <div className="folio-shelf-plinth-bar">
            <button
              type="button"
              onClick={handleShelfBackToTop}
              aria-label="Return shelf to the main 4 rows"
              className="folio-shelf-actuator-btn"
            >
              <span className="folio-shelf-actuator-icon folio-shelf-actuator-icon--up" aria-hidden="true">
                <ChevronUp className="h-3.5 w-3.5" strokeWidth={2.75} />
              </span>
              <span className="text-xs sm:text-[13px] font-semibold tracking-[0.02em]">
                Back to top
              </span>
              {totalShelfSteps <= 7 && (
                <span className="ml-0.5 flex items-center gap-1" aria-hidden="true">
                  {Array.from({ length: totalShelfSteps }).map((_, idx) => (
                    <span
                      key={idx}
                      className={`h-1.5 rounded-full transition-all duration-300 ${
                        idx === clampedShelfOffset
                          ? 'w-3.5 bg-[#fff2f4]'
                          : 'w-1.5 bg-[#fff2f4]/35'
                      }`}
                    />
                  ))}
                </span>
              )}
              <span
                key={`shelf-timer-${clampedShelfOffset}`}
                aria-hidden="true"
                className="folio-shelf-countdown-line pointer-events-none absolute inset-x-0 bottom-0 h-[2px]"
              />
            </button>
          </div>
        ) : (
          <div className="folio-bookcase-bottom" aria-hidden="true" />
        )}
      </section>

      <div className="mx-auto w-full max-w-6xl overflow-x-hidden px-3.5 pt-6 sm:px-8 sm:pt-8 space-y-6 sm:space-y-8">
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
          <div className="grid grid-cols-1 min-w-0 lg:grid-cols-[1.05fr_1fr] divide-y lg:divide-y-0 lg:divide-x divide-[#dad4c6] dark:divide-[#2c322e]">
            {/* Left Side: Book Identity + Independent Inline Playback Controls */}
            <div className="min-w-0 p-4 sm:p-8 flex flex-col justify-between gap-5 sm:gap-6">
              <div className="flex gap-3.5 sm:gap-6 items-start">
                <div className="w-20 sm:w-28 shrink-0 overflow-hidden rounded-xl">
                  <CoverArt
                    book={deskBook}
                    showTitleOnFallback={false}
                    objectFit={deskBook.coverUrl?.trim() ? 'contain' : 'cover'}
                    aspectClass={deskBook.coverUrl?.trim() ? '' : 'aspect-[2/3]'}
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
                    onClick={() => {
                      setNoteComposerOpen((open) => !open);
                      setNoteSignal((s) => s + 1);
                    }}
                    className="folio-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl border-[#c7c0b2] bg-[#f4f1ea] px-3.5 py-2 text-sm font-semibold text-[#121614] hover:bg-[#eae5da] dark:border-[#353c37] dark:bg-[#232825] dark:text-[#eae7e0] dark:hover:bg-[#2c332e] cursor-pointer whitespace-nowrap"
                  >
                    <BookmarkIcon className="h-[18px] w-[18px]" strokeWidth={2.35} />
                    Note
                  </button>

                  {onOpenReader && deskBook.sourceType === 'tts' && (
                    <button
                      type="button"
                      onClick={() => onOpenReader(deskBook)}
                      className="folio-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl border-[#8fae9a] bg-[#e2ece5] px-4 py-2 text-sm font-semibold text-[#163626] hover:bg-[#d5e3d9] dark:border-[#2e3d33] dark:bg-[#1d2922] dark:text-[#b8cfc0] dark:hover:bg-[#24342a] cursor-pointer whitespace-nowrap"
                    >
                      <BookOpen className="h-[18px] w-[18px]" strokeWidth={2.35} />
                      Read Book
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onPlayBook(deskBook)}
                    className="inline-flex min-h-[44px] items-center gap-2 px-2.5 py-2 text-sm font-semibold text-[#1a3b2b] hover:underline underline-offset-4 dark:text-[#b8cfc0] cursor-pointer whitespace-nowrap sm:ml-auto"
                  >
                    Open Player
                  </button>

                  {confirmDeleteId === `desk-${deskBook.id}` ? (
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteBook(deskBook.id);
                          setConfirmDeleteId(null);
                        }}
                        className="inline-flex min-h-[40px] items-center rounded-xl bg-[#9b3a3a] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#b54444] cursor-pointer whitespace-nowrap"
                      >
                        Delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        aria-label="Cancel delete"
                        className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#b0a99b] bg-[#f1ede4] text-[#49524b] hover:bg-[#e6e0d3] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#a4aba5] cursor-pointer"
                      >
                        <X className="h-4 w-4" strokeWidth={2.4} />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(`desk-${deskBook.id}`)}
                      aria-label={`Delete ${deskDisplayTitle}`}
                      title="Delete book"
                      className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#c7c0b2] bg-[#f4f1ea] text-[#6d3838] hover:border-[#b57a7a] hover:bg-[#f9eded] hover:text-[#8f2e2e] dark:border-[#353c37] dark:bg-[#232825] dark:text-[#c79a9a] dark:hover:bg-[#332222] cursor-pointer transition-colors"
                    >
                      <Trash2 className="h-[18px] w-[18px]" strokeWidth={2.3} />
                    </button>
                  )}
                </div>

                {/* Inline Quick Note Composer */}
                {noteComposerOpen && (
                  <form onSubmit={handleSaveQuickNote} className="flex items-center gap-2.5 border-y border-[#c7c0b2] bg-[#f8f5ef] px-3.5 py-2.5 dark:border-[#353c37] dark:bg-[#141715]">
                    <input
                      ref={noteInputRef}
                      type="text"
                      value={noteDraft}
                      onChange={(e) => setNoteDraft(e.target.value)}
                      placeholder="Write a sharp margin note for this book..."
                      aria-label="Quick note"
                      className="flex-1 min-w-0 bg-transparent font-magazine text-[18px] font-extrabold tracking-[-0.025em] text-[#121614] placeholder:font-semibold placeholder:text-[#6f7770] focus:outline-none dark:text-[#eae7e0] dark:placeholder:text-[#7c857e]"
                      autoFocus
                    />
                    <button
                      type="submit"
                      disabled={!noteDraft.trim()}
                      className="inline-flex min-h-[38px] items-center rounded-xl bg-[#1a3b2b] px-4 py-1.5 text-xs font-semibold text-[#fcfbf8] disabled:opacity-45 dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer whitespace-nowrap"
                    >
                      Save Note
                    </button>
                  </form>
                )}
              </div>
            </div>

            {/* Right Side: Interactive Chapters / Passage Preview / Book Notes / Companion */}
            <div
              className={`flex min-w-0 flex-col ${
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
                    onSaveNote={
                      deskIsActive
                        ? (input) => {
                            onAddBookmark(input);
                            setNoteSignal((s) => s + 1);
                          }
                        : undefined
                    }
                    onNotice={onNotice}
                  />
                )}
                {deskTab === 'chapters' && (
                  <div className="space-y-2">
                    {deskBook.sourceType === 'tts' &&
                      voiceConfig?.voiceEngine === 'browser' &&
                      deskBook.chapters.length > 0 && (() => {
                        const freeVoiceId = voiceConfig.voiceProfileId || 'clara-us';
                        const freePitch = voiceConfig.voicePitch ?? 1;
                        const bookStats = getBookOfflineStats(
                          offlineSummary,
                          deskBook.id,
                          deskBook.chapters,
                          freeVoiceId,
                          freePitch
                        );
                        const isDownloadingThisBook =
                          deskBookDlProgress?.bookId === deskBook.id;
                        const pctDl =
                          isDownloadingThisBook && deskBookDlProgress.totalClips > 0
                            ? Math.round(
                                (deskBookDlProgress.completedClips /
                                  deskBookDlProgress.totalClips) *
                                  100
                              )
                            : 0;

                        const handleStartDeskBookDownload = async () => {
                          setDeskBookDlError(null);
                          deskBookAbortRef.current?.abort();
                          const controller = new AbortController();
                          deskBookAbortRef.current = controller;
                          setDeskBookDlProgress({
                            bookId: deskBook.id,
                            chapterNumber: 1,
                            totalChapters: deskBook.chapters.length,
                            completedClips: 0,
                            totalClips: 1,
                          });
                          try {
                            const res = await downloadBookWithFreeVoice({
                              bookId: deskBook.id,
                              chapters: deskBook.chapters,
                              voiceId: freeVoiceId,
                              pitch: freePitch,
                              signal: controller.signal,
                              onProgress: (info) => {
                                setDeskBookDlProgress({
                                  bookId: deskBook.id,
                                  chapterNumber: info.chapterNumber,
                                  totalChapters: info.totalChapters,
                                  completedClips: info.completedClips,
                                  totalClips: info.totalClips,
                                });
                              },
                            });
                            onNotice?.(
                              `Full book saved offline (${formatVoiceBytes(res.totalBytes)}) — 0 data to replay.`
                            );
                          } catch (err) {
                            if (!(err instanceof DOMException && err.name === 'AbortError')) {
                              setDeskBookDlError(
                                err instanceof Error
                                  ? err.message
                                  : 'Could not download this book right now.'
                              );
                            }
                          } finally {
                            if (deskBookAbortRef.current === controller) {
                              deskBookAbortRef.current = null;
                              setDeskBookDlProgress(null);
                            }
                          }
                        };

                        return (
                          <div className="mb-1 rounded-xl border border-[#d7d1c3] bg-[#f4f0e6] px-3 py-2.5 dark:border-[#2c322e] dark:bg-[#141715] space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#353d37] dark:text-[#b4bbb5] tabular-nums">
                                <HardDrive
                                  className={`h-3.5 w-3.5 shrink-0 ${
                                    bookStats.isFullBookSaved
                                      ? 'text-[#1a3b2b] dark:text-[#b8cfc0]'
                                      : 'text-[#59635b] dark:text-[#8d968f]'
                                  }`}
                                  strokeWidth={2.2}
                                />
                                {isDownloadingThisBook
                                  ? `Saving ch ${deskBookDlProgress.chapterNumber}/${deskBookDlProgress.totalChapters} · ${deskBookDlProgress.completedClips}/${deskBookDlProgress.totalClips} clips (${pctDl}%)`
                                  : bookStats.isFullBookSaved
                                  ? `Full book offline (${formatVoiceBytes(bookStats.totalBytes)})`
                                  : bookStats.savedCount > 0
                                  ? `${bookStats.savedCount}/${bookStats.totalCount} ch offline · ${formatVoiceBytes(bookStats.totalBytes)}`
                                  : `Save full book (${bookStats.totalCount} ch) offline`}
                              </span>

                              {isDownloadingThisBook ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    deskBookAbortRef.current?.abort();
                                    deskBookAbortRef.current = null;
                                    setDeskBookDlProgress(null);
                                  }}
                                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#c8a5ad] bg-[#f4e8eb] px-2.5 py-1 text-xs font-semibold text-[#5d2833] cursor-pointer whitespace-nowrap"
                                >
                                  <X className="h-3.5 w-3.5" strokeWidth={2.4} />
                                  Cancel
                                </button>
                              ) : bookStats.isFullBookSaved ? (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await deleteOfflineBook(deskBook.id, freeVoiceId, freePitch);
                                    onNotice?.('Removed offline book audio from this device.');
                                  }}
                                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#b8b1a3] bg-[#fcfbf8] px-2.5 py-1 text-xs font-semibold text-[#5d2833] dark:border-[#353c37] dark:bg-[#1c201d] dark:text-[#d4aeb4] cursor-pointer whitespace-nowrap"
                                >
                                  <Trash2 className="h-3.5 w-3.5" strokeWidth={2.2} />
                                  Remove Book
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => void handleStartDeskBookDownload()}
                                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[#1a3b2b] px-3 py-1 text-xs font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer whitespace-nowrap"
                                >
                                  <Download className="h-3.5 w-3.5" strokeWidth={2.3} />
                                  {bookStats.savedCount > 0 ? 'Download Rest' : 'Download Book'}
                                </button>
                              )}
                            </div>

                            {isDownloadingThisBook && (
                              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#d6d0c3] dark:bg-[#2a302c]">
                                <div
                                  className="h-full rounded-full bg-[#1a3b2b] transition-all duration-200 dark:bg-[#b8cfc0]"
                                  style={{ width: `${pctDl}%` }}
                                />
                              </div>
                            )}

                            {deskBookDlError && (
                              <p role="alert" className="text-xs font-medium text-[#8c2727] dark:text-[#e4aaaa]">
                                {deskBookDlError}
                              </p>
                            )}
                          </div>
                        );
                      })()}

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
                          const isChOffline =
                            deskBook.sourceType === 'tts' &&
                            voiceConfig?.voiceEngine === 'browser' &&
                            Boolean(
                              offlineSummary?.chaptersById.has(
                                buildOfflineChapterId(
                                  deskBook.id,
                                  idx,
                                  voiceConfig.voiceProfileId || 'clara-us',
                                  voiceConfig.voicePitch ?? 1
                                )
                              )
                            );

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
                                {isChOffline && (
                                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#1a3b2b] dark:text-[#b8cfc0]">
                                    <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                                    Offline
                                  </span>
                                )}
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
                  </div>
                )}

                {deskTab === 'preview' && (
                  <div className="py-3 space-y-3.5 max-w-[65ch]">
                    {deskChapterDisplay && (
                      <div className="flex flex-wrap items-baseline justify-between gap-2 pb-1.5 border-b border-[#e4dfd3] dark:border-[#262c28]">
                        <p className="text-sm font-semibold text-[#5d2833] dark:text-[#d4aeb4]">
                          {deskChapterDisplay.kicker}
                          {deskChapterDisplay.hasCustomTitle &&
                            ` · ${deskChapterDisplay.cleanTitle}`}
                        </p>
                        {deskBook.chapters.length > 0 && (
                          <div className="flex items-center gap-3">
                            {onOpenReader && deskBook.sourceType === 'tts' && (
                              <button
                                type="button"
                                onClick={() => onOpenReader(deskBook, previewChapterIdx)}
                                className="text-xs sm:text-sm font-semibold text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer whitespace-nowrap"
                              >
                                Open in Reader
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                onPlayChapterInline(deskBook, previewChapterIdx)
                              }
                              className="text-xs sm:text-sm font-semibold text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer whitespace-nowrap"
                            >
                              Listen from here
                            </button>
                          </div>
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
                  <div className="py-2 space-y-1">
                    {deskBookmarks.length === 0 ? (
                      <div className="py-8 text-center space-y-3">
                        <p className="font-magazine text-2xl font-extrabold tracking-[-0.03em] text-[#121614] dark:text-[#eae7e0]">
                          Blank margins
                        </p>
                        <p className="text-sm text-[#4f5851] dark:text-[#9ca59e]">
                          Capture a line or thought while you listen.
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setNoteComposerOpen(true);
                            setNoteSignal((s) => s + 1);
                          }}
                          className="text-sm font-semibold text-[#1a3b2b] hover:underline underline-offset-4 dark:text-[#b8cfc0] cursor-pointer"
                        >
                          Write your first note →
                        </button>
                      </div>
                    ) : (
                      <div className="divide-y divide-[#dad4c6] dark:divide-[#262c28]">
                        {deskBookmarks.map((bm, idx) => {
                          const entryNum = String(idx + 1).padStart(2, '0');
                          const isEditing = editingDeskNoteId === bm.id;
                          const hasCustomNote = Boolean(bm.note.trim());

                          return (
                            <article key={bm.id} className="py-4 first:pt-2 space-y-2">
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-baseline gap-2 min-w-0">
                                  <span className="font-magazine text-base font-extrabold tracking-[-0.02em] text-[#8a928b] dark:text-[#737c75] tabular-nums leading-none">
                                    {entryNum}
                                  </span>
                                  <span className="truncate text-[11px] font-semibold uppercase tracking-[0.11em] text-[#5d2833] dark:text-[#d4aeb4] tabular-nums">
                                    {bm.chapterTitle} · {formatDuration(bm.timeSeconds)}
                                  </span>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => onJumpToBookmark(bm)}
                                    className="text-xs font-semibold text-[#1a3b2b] hover:underline underline-offset-4 dark:text-[#b8cfc0] cursor-pointer"
                                  >
                                    Jump
                                  </button>
                                  {onUpdateBookmarkNote && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingDeskNoteId(bm.id);
                                        setEditingDeskNoteDraft(bm.note);
                                      }}
                                      aria-label="Edit note"
                                      className="text-[#4f5851] hover:text-[#121614] dark:text-[#9ca59e] dark:hover:text-[#eae7e0] cursor-pointer"
                                    >
                                      <Pencil className="h-3.5 w-3.5" strokeWidth={2.2} />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => onDeleteBookmark(bm.id)}
                                    aria-label="Delete note"
                                    className="text-[#6c746d] hover:text-[#9b3a3a] dark:text-[#8d968f] cursor-pointer"
                                  >
                                    <Trash2 className="h-4 w-4" strokeWidth={2.25} />
                                  </button>
                                </div>
                              </div>

                              {isEditing ? (
                                <div className="space-y-2 pt-1">
                                  <textarea
                                    rows={2}
                                    value={editingDeskNoteDraft}
                                    onChange={(e) => setEditingDeskNoteDraft(e.target.value)}
                                    autoFocus
                                    className="w-full rounded-xl border border-[#cfc9bb] bg-[#f7f4ec] px-3 py-2 font-magazine text-[18px] font-extrabold tracking-[-0.025em] leading-snug text-[#121614] focus:border-[#1a3b2b] focus:outline-none dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0]"
                                  />
                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        onUpdateBookmarkNote?.(bm.id, editingDeskNoteDraft.trim());
                                        setEditingDeskNoteId(null);
                                        onNotice?.('Note updated');
                                      }}
                                      className="rounded-lg bg-[#1a3b2b] px-3 py-1 text-xs font-semibold text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer"
                                    >
                                      Save
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingDeskNoteId(null)}
                                      className="rounded-lg border border-[#cfc9bb] px-2.5 py-1 text-xs font-semibold text-[#4f5851] dark:border-[#353c37] dark:text-[#9ca59e] cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <>
                                  {hasCustomNote ? (
                                    <h4 className="whitespace-pre-line font-magazine text-[20px] sm:text-[23px] font-extrabold leading-[1.15] tracking-[-0.032em] text-[#121614] dark:text-[#eae7e0]">
                                      {bm.note}
                                    </h4>
                                  ) : bm.excerpt ? (
                                    <blockquote className="font-magazine text-[19px] sm:text-[22px] font-extrabold leading-[1.18] tracking-[-0.03em] text-[#121614] dark:text-[#eae7e0] line-clamp-3">
                                      “{bm.excerpt}”
                                    </blockquote>
                                  ) : null}

                                  {hasCustomNote && bm.excerpt && (
                                    <p className="font-editorial text-[13.5px] italic leading-relaxed text-[#434c45] dark:text-[#b2b9b3] line-clamp-2">
                                      “{bm.excerpt}”
                                    </p>
                                  )}
                                </>
                              )}
                            </article>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Compact Quick Import Strip */}
      <div className="grid grid-cols-3 gap-2 sm:flex sm:flex-wrap sm:items-center sm:gap-3">
        <button
          type="button"
          onClick={() => onOpenImport('file')}
          className="folio-btn inline-flex min-h-[46px] items-center justify-center gap-1.5 sm:gap-2 rounded-xl border-[#b0a99b] bg-[#fcfbf8] px-2 py-2.5 text-[11px] sm:text-sm font-semibold text-[#121614] hover:bg-[#f0ece3] dark:border-[#353c37] dark:bg-[#1c201d] dark:text-[#eae7e0] dark:hover:bg-[#252b27] sm:px-4 cursor-pointer whitespace-nowrap"
        >
          <Upload className="h-[16px] w-[16px] sm:h-[18px] sm:w-[18px] shrink-0 text-[#1a3b2b] dark:text-[#b8cfc0]" strokeWidth={2.4} />
          <span className="sm:hidden truncate">Upload File</span>
          <span className="hidden sm:inline">Upload EPUB / PDF / Audio</span>
        </button>
        <button
          type="button"
          onClick={() => onOpenImport('text')}
          className="folio-btn inline-flex min-h-[46px] items-center justify-center gap-1.5 sm:gap-2 rounded-xl border-[#b0a99b] bg-[#fcfbf8] px-2 py-2.5 text-[11px] sm:text-sm font-semibold text-[#121614] hover:bg-[#f0ece3] dark:border-[#353c37] dark:bg-[#1c201d] dark:text-[#eae7e0] dark:hover:bg-[#252b27] sm:px-4 cursor-pointer whitespace-nowrap"
        >
          <FileText className="h-[16px] w-[16px] sm:h-[18px] sm:w-[18px] shrink-0 text-[#1a3b2b] dark:text-[#b8cfc0]" strokeWidth={2.4} />
          <span className="truncate">Paste Text</span>
        </button>
        <button
          type="button"
          onClick={() => onOpenImport('link')}
          className="folio-btn inline-flex min-h-[46px] items-center justify-center gap-1.5 sm:gap-2 rounded-xl border-[#b0a99b] bg-[#fcfbf8] px-2 py-2.5 text-[11px] sm:text-sm font-semibold text-[#121614] hover:bg-[#f0ece3] dark:border-[#353c37] dark:bg-[#1c201d] dark:text-[#eae7e0] dark:hover:bg-[#252b27] sm:px-4 cursor-pointer whitespace-nowrap"
        >
          <Link2 className="h-[16px] w-[16px] sm:h-[18px] sm:w-[18px] shrink-0 text-[#5d2833] dark:text-[#c9a4aa]" strokeWidth={2.4} />
          <span className="truncate">Add Link</span>
        </button>
      </div>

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
        onGoalCelebrated={() => setGoalSignal((s) => s + 1)}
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
              <h3 className="font-magazine text-[34px] sm:text-[46px] font-extrabold leading-[1.0] tracking-[-0.038em] text-[#121614] dark:text-[#eae7e0]">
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

          {/* Column 3: Recent Margin Notes — Editorial Dispatch */}
          <div className="space-y-3.5">
            <div className="flex items-baseline justify-between gap-2 border-t-2 border-[#121614] pt-3 dark:border-[#eae7e0]">
              <div>
                <h3 className="font-magazine text-[26px] sm:text-[30px] font-extrabold leading-[1.05] tracking-[-0.035em] text-[#121614] dark:text-[#eae7e0]">
                  Recent Notes
                </h3>
                <p className="mt-0.5 text-xs font-medium uppercase tracking-[0.11em] text-[#5d2833] dark:text-[#d4aeb4]">
                  Passages &amp; reflections
                </p>
              </div>
              {bookmarkCount > 0 && (
                <button
                  type="button"
                  onClick={onOpenBookmarks}
                  className="text-xs font-semibold text-[#1a3b2b] hover:underline underline-offset-4 dark:text-[#b8cfc0] cursor-pointer whitespace-nowrap"
                >
                  Open archive →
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
                {recentBookmarks.map((bm, idx) => {
                  const hasNote = Boolean(bm.note.trim());
                  return (
                    <div key={bm.id} className="py-3.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-[0.1em] text-[#5d2833] dark:text-[#c9a4aa] tabular-nums">
                        <span className="truncate">
                          <span className="mr-1.5 font-magazine text-sm font-extrabold tracking-[-0.02em] text-[#8a928b] dark:text-[#737c75]">
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          {bm.bookTitle ? formatCleanBookTitle(bm.bookTitle, bm.bookAuthor || '') : 'Saved note'}
                          {' · '}
                          {formatDuration(bm.timeSeconds)}
                        </span>
                        <button
                          type="button"
                          onClick={() => onJumpToBookmark(bm)}
                          className="shrink-0 font-semibold text-[#1a3b2b] hover:underline underline-offset-2 dark:text-[#b8cfc0] cursor-pointer"
                        >
                          Jump
                        </button>
                      </div>
                      {hasNote ? (
                        <p className="font-magazine text-[19px] font-extrabold leading-[1.16] tracking-[-0.028em] text-[#121614] dark:text-[#eae7e0] line-clamp-2">
                          {bm.note}
                        </p>
                      ) : bm.excerpt ? (
                        <p className="font-magazine text-[18px] font-extrabold leading-[1.2] tracking-[-0.025em] text-[#121614] dark:text-[#eae7e0] line-clamp-2">
                          “{bm.excerpt}”
                        </p>
                      ) : null}
                      {hasNote && bm.excerpt && (
                        <p className="font-editorial text-[13px] italic leading-relaxed text-[#49524b] dark:text-[#b8bfb9] line-clamp-1">
                          “{bm.excerpt}”
                        </p>
                      )}
                    </div>
                  );
                })}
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
    </div>
  );
}
