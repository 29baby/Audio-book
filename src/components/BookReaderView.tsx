import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  AlignJustify,
  AlignLeft,
  ArrowLeft,
  Bookmark as BookmarkIcon,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Headphones,
  Highlighter,
  List,
  MessageSquarePlus,
  Minus,
  Plus,
  Search,
  Sparkles,
  Sun,
  Trash2,
  Type,
  Undo2,
  X,
} from 'lucide-react';
import type {
  Audiobook,
  Bookmark,
  BookProgress,
  Chapter,
  CreateBookmarkInput,
} from '../types/audiobook';
import {
  countWords,
  formatChapterDisplay,
  formatCleanBookTitle,
} from '../utils/textAndTime';
import { loadBookChapters } from '../services/storage';
import { fetchBookChaptersFromCloud } from '../services/accountSyncService';
import {
  loadReaderHighlights,
  loadReaderLocations,
  loadReaderPrefs,
  READER_FONTS,
  READER_HIGHLIGHT_SWATCHES,
  READER_THEMES,
  saveReaderHighlights,
  saveReaderLocations,
  saveReaderPrefs,
  type ReaderFontId,
  type ReaderHighlight,
  type ReaderHighlightColor,
  type ReaderLocation,
  type ReaderMarginWidth,
  type ReaderPreferences,
  type ReaderThemeId,
} from '../services/readerStore';
import { CoverArt } from './CoverArt';

interface BookReaderViewProps {
  uid: string;
  books: Audiobook[];
  book: Audiobook | null;
  progressByBookId: Record<string, BookProgress>;
  bookmarks: Bookmark[];
  appTheme: 'light' | 'dark';
  initialChapterIndex?: number | null;
  isAudioPlaying?: boolean;
  onSelectBook: (book: Audiobook) => void;
  onBackToLibrary: () => void;
  onOpenAudioPlayer: (book: Audiobook, chapterIndex?: number, sentenceOffset?: number) => void;
  onOpenImport: () => void;
  onMarkBookCompleted: (bookId: string) => void;
  onAddBookmark: (input: CreateBookmarkInput) => void;
  onDeleteBookmark: (id: string) => void;
  onNotice?: (message: string) => void;
}

type DrawerTab = 'chapters' | 'bookmarks' | 'highlights';

interface SelectionSegment {
  paragraphIndex: number;
  startOffset: number;
  endOffset: number;
  text: string;
}

interface TextSelectionDraft {
  chapterIndex: number;
  paragraphIndex: number;
  text: string;
  segments: SelectionSegment[];
}

interface WordAnchor {
  paragraphIndex: number;
  startOffset: number;
  endOffset: number;
}

interface JumpHistoryEntry {
  chapterIndex: number;
  pageIndex: number;
  paragraphIndex: number;
  label: string;
}

interface SearchHit {
  chapterIndex: number;
  chapterTitle: string;
  paragraphIndex: number;
  snippet: string;
  matchStart: number;
  matchLength: number;
}

function resolveHighlightRangeInParagraph(
  text: string,
  hl: ReaderHighlight
): { start: number; end: number } | null {
  if (
    typeof hl.startOffset === 'number' &&
    typeof hl.endOffset === 'number' &&
    hl.startOffset >= 0 &&
    hl.endOffset > hl.startOffset &&
    hl.endOffset <= text.length
  ) {
    return { start: hl.startOffset, end: hl.endOffset };
  }
  const snippet = hl.text.trim();
  if (!snippet) return null;
  let idx = text.indexOf(snippet);
  if (idx < 0) {
    idx = text.toLowerCase().indexOf(snippet.toLowerCase());
  }
  if (idx < 0) return null;
  return { start: idx, end: idx + snippet.length };
}

function renderParagraphWithHighlights(
  text: string,
  highlights: ReaderHighlight[],
  isDarkTheme: boolean,
  onClickHighlight: (hl: ReaderHighlight) => void,
  pendingAnchorRange?: { start: number; end: number } | null,
  customTapMode?: boolean,
  onTapWord?: (startOffset: number, endOffset: number) => void,
  accentBg?: string,
  accentInk?: string
): ReactNode {
  type RangeMark = {
    start: number;
    end: number;
    hl?: ReaderHighlight;
    isPendingAnchor?: boolean;
  };
  const marks: RangeMark[] = [];

  for (const hl of highlights) {
    const resolved = resolveHighlightRangeInParagraph(text, hl);
    if (resolved) {
      marks.push({ start: resolved.start, end: resolved.end, hl });
    }
  }

  if (
    pendingAnchorRange &&
    pendingAnchorRange.end > pendingAnchorRange.start &&
    pendingAnchorRange.start >= 0 &&
    pendingAnchorRange.end <= text.length
  ) {
    marks.push({
      start: pendingAnchorRange.start,
      end: pendingAnchorRange.end,
      isPendingAnchor: true,
    });
  }

  marks.sort((a, b) => a.start - b.start || a.end - b.end);
  const nonOverlapping: RangeMark[] = [];
  let cursor = 0;
  for (const m of marks) {
    const clippedStart = Math.max(cursor, m.start);
    if (clippedStart < m.end) {
      nonOverlapping.push({ ...m, start: clippedStart });
      cursor = m.end;
    }
  }

  const renderInteractiveSlice = (slice: string, baseOffset: number, keyPrefix: string): ReactNode => {
    if (!customTapMode || !onTapWord) return slice;
    const nodes: ReactNode[] = [];
    const wordRegex = /\S+/g;
    let lastIdx = 0;
    let match: RegExpExecArray | null;
    while ((match = wordRegex.exec(slice)) !== null) {
      if (match.index > lastIdx) {
        nodes.push(slice.slice(lastIdx, match.index));
      }
      const wordText = match[0];
      const absStart = baseOffset + match.index;
      const absEnd = absStart + wordText.length;
      nodes.push(
        <span
          key={`${keyPrefix}-w-${absStart}`}
          onClick={(e) => {
            e.stopPropagation();
            onTapWord(absStart, absEnd);
          }}
          className="cursor-pointer rounded-sm hover:underline decoration-dotted underline-offset-2"
        >
          {wordText}
        </span>
      );
      lastIdx = match.index + wordText.length;
    }
    if (lastIdx < slice.length) {
      nodes.push(slice.slice(lastIdx));
    }
    return nodes;
  };

  if (nonOverlapping.length === 0) {
    return customTapMode ? renderInteractiveSlice(text, 0, 'plain') : text;
  }

  const nodes: ReactNode[] = [];
  let pos = 0;
  for (let i = 0; i < nonOverlapping.length; i += 1) {
    const m = nonOverlapping[i];
    if (m.start > pos) {
      nodes.push(
        <span key={`gap-${i}`}>
          {renderInteractiveSlice(text.slice(pos, m.start), pos, `gap-${i}`)}
        </span>
      );
    }
    if (m.isPendingAnchor) {
      nodes.push(
        <mark
          key={`pending-${i}`}
          style={{
            backgroundColor: accentBg ?? 'rgba(26, 59, 43, 0.22)',
            color: accentInk ?? 'inherit',
            borderRadius: '4px',
            padding: '1px 2px',
          }}
        >
          {renderInteractiveSlice(text.slice(m.start, m.end), m.start, `pend-${i}`)}
        </mark>
      );
    } else if (m.hl) {
      const hl = m.hl;
      const swatch =
        READER_HIGHLIGHT_SWATCHES.find((s) => s.id === hl.color) ??
        READER_HIGHLIGHT_SWATCHES[0];
      const isUnderline = hl.color === 'underline';
      nodes.push(
        <mark
          key={`${hl.id}-${i}`}
          onClick={(e) => {
            e.stopPropagation();
            onClickHighlight(hl);
          }}
          title={hl.note ? `Note: ${hl.note}` : 'Tap to edit highlight'}
          style={{
            backgroundColor: isUnderline
              ? 'transparent'
              : isDarkTheme
              ? swatch.darkBg
              : swatch.lightBg,
            borderBottom: isUnderline ? `2px solid ${swatch.swatch}` : undefined,
            color: 'inherit',
            borderRadius: isUnderline ? '0px' : '4px',
            padding: isUnderline ? '0px' : '1px 2px',
          }}
          className="cursor-pointer transition-opacity hover:opacity-85"
        >
          {text.slice(m.start, m.end)}
        </mark>
      );
    }
    pos = m.end;
  }
  if (pos < text.length) {
    nodes.push(
      <span key="tail">
        {renderInteractiveSlice(text.slice(pos), pos, 'tail')}
      </span>
    );
  }
  return nodes;
}

export function BookReaderView({
  uid,
  books,
  book,
  progressByBookId,
  bookmarks,
  appTheme,
  initialChapterIndex,
  isAudioPlaying = false,
  onSelectBook,
  onBackToLibrary,
  onOpenAudioPlayer,
  onOpenImport,
  onMarkBookCompleted,
  onAddBookmark,
  onDeleteBookmark,
  onNotice,
}: BookReaderViewProps) {
  const [prefs, setPrefs] = useState<ReaderPreferences>(() =>
    loadReaderPrefs(appTheme, uid)
  );
  const [highlights, setHighlights] = useState<ReaderHighlight[]>(() =>
    loadReaderHighlights(uid)
  );
  const [locations, setLocations] = useState<Record<string, ReaderLocation>>(() =>
    loadReaderLocations(uid)
  );

  useEffect(() => {
    setPrefs(loadReaderPrefs(appTheme, uid));
    setHighlights(loadReaderHighlights(uid));
    setLocations(loadReaderLocations(uid));
  }, [uid]); // eslint-disable-line react-hooks/exhaustive-deps

  const updatePrefs = useCallback(
    (patch: Partial<ReaderPreferences>) => {
      setPrefs((prev) => {
        const next = { ...prev, ...patch };
        saveReaderPrefs(next, uid);
        return next;
      });
    },
    [uid]
  );

  const theme = READER_THEMES[prefs.theme] ?? READER_THEMES.paper;
  const font = READER_FONTS[prefs.fontFamily] ?? READER_FONTS.serif;

  // Chapter hydration (handles large IndexedDB & cloud-synced books)
  const [resolvedChapters, setResolvedChapters] = useState<Chapter[]>(
    () => book?.chapters ?? []
  );
  const [loadingChapters, setLoadingChapters] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (!book) {
      setResolvedChapters([]);
      setLoadingChapters(false);
      return;
    }

    const hasInlineText = book.chapters.some(
      (c) => Array.isArray(c.paragraphs) && c.paragraphs.length > 0
    );
    if (hasInlineText || book.sourceType === 'audio') {
      setResolvedChapters(book.chapters);
      setLoadingChapters(false);
      return;
    }

    setLoadingChapters(true);
    setResolvedChapters(book.chapters);

    void (async () => {
      let loaded: Chapter[] | null = null;
      if (book.chaptersInIndexedDB) {
        loaded = await loadBookChapters(book.id).catch(() => null);
      }
      if ((!loaded || loaded.length === 0) && uid) {
        loaded = await fetchBookChaptersFromCloud(uid, book.id).catch(() => null);
      }
      if (cancelled) return;
      if (loaded && loaded.length > 0) {
        setResolvedChapters(loaded);
      }
      setLoadingChapters(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [book, uid]);

  const readableBooks = useMemo(
    () => books.filter((b) => b.sourceType === 'tts' && b.chapters.length > 0),
    [books]
  );

  const savedLoc = book ? locations[book.id] : undefined;
  const bookProg = book ? progressByBookId[book.id] : undefined;
  const isBookCompleted = Boolean(bookProg?.finished || savedLoc?.finished);

  const [chapterIndex, setChapterIndex] = useState<number>(() => {
    if (typeof initialChapterIndex === 'number' && initialChapterIndex >= 0) {
      return initialChapterIndex;
    }
    return savedLoc?.chapterIndex ?? 0;
  });
  const [pageIndex, setPageIndex] = useState<number>(() => {
    if (typeof initialChapterIndex === 'number') return 0;
    return savedLoc?.pageIndex ?? 0;
  });
  const [activeParaIndex, setActiveParaIndex] = useState<number>(() => {
    if (typeof initialChapterIndex === 'number') return 0;
    return savedLoc?.paragraphIndex ?? 0;
  });
  const [totalPagesInChapter, setTotalPagesInChapter] = useState<number>(1);
  const [chromeVisible, setChromeVisible] = useState<boolean>(true);
  const [appearanceOpen, setAppearanceOpen] = useState<boolean>(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab | null>(null);
  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [bookPickerOpen, setBookPickerOpen] = useState<boolean>(false);
  const [customTapMode, setCustomTapMode] = useState<boolean>(false);
  const [wordAnchor, setWordAnchor] = useState<WordAnchor | null>(null);
  const [selectionDraft, setSelectionDraft] = useState<TextSelectionDraft | null>(null);
  const [editingHighlight, setEditingHighlight] = useState<ReaderHighlight | null>(null);
  const [noteInput, setNoteInput] = useState<string>('');
  const [noteEditorOpen, setNoteEditorOpen] = useState<boolean>(false);
  const [jumpHistory, setJumpHistory] = useState<JumpHistoryEntry[]>([]);
  const [highlightColorFilter, setHighlightColorFilter] = useState<
    ReaderHighlightColor | 'all'
  >('all');

  // Pending target page when jumping backward into a chapter or jumping to paragraph
  const pendingPageEndRef = useRef<boolean>(false);
  const pendingParagraphTargetRef = useRef<number | null>(null);
  const layoutMeasuredRef = useRef<boolean>(false);
  const userInteractedRef = useRef<boolean>(false);
  const readerBodyRef = useRef<HTMLDivElement | null>(null);

  // Switch cleanly when book or initialChapterIndex prop changes (independent of audio player)
  const prevBookIdRef = useRef<string | null>(book?.id ?? null);
  useEffect(() => {
    if (!book) {
      prevBookIdRef.current = null;
      return;
    }
    const loc = locations[book.id];
    if (typeof initialChapterIndex === 'number' && initialChapterIndex >= 0) {
      layoutMeasuredRef.current = false;
      userInteractedRef.current = false;
      setChapterIndex(initialChapterIndex);
      setPageIndex(0);
      setActiveParaIndex(0);
      prevBookIdRef.current = book.id;
      return;
    }
    if (prevBookIdRef.current !== book.id) {
      prevBookIdRef.current = book.id;
      layoutMeasuredRef.current = false;
      userInteractedRef.current = false;
      setChapterIndex(loc?.chapterIndex ?? 0);
      setPageIndex(loc?.pageIndex ?? 0);
      setActiveParaIndex(loc?.paragraphIndex ?? 0);
      setJumpHistory([]);
      setSelectionDraft(null);
      setEditingHighlight(null);
      setWordAnchor(null);
    }
  }, [book, initialChapterIndex]); // eslint-disable-line react-hooks/exhaustive-deps

  const safeChapterIndex = Math.max(
    0,
    Math.min(chapterIndex, Math.max(0, resolvedChapters.length - 1))
  );
  const currentChapter = resolvedChapters[safeChapterIndex] ?? null;

  const chapterDisplay = useMemo(() => {
    if (!currentChapter) return null;
    return formatChapterDisplay(
      currentChapter.number ?? safeChapterIndex + 1,
      currentChapter.title,
      resolvedChapters.length
    );
  }, [currentChapter, resolvedChapters.length, safeChapterIndex]);

  // Pagination DOM refs & geometry measurement
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const columnsRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>({
    w: 760,
    h: 560,
  });

  useEffect(() => {
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setViewportSize({
          w: Math.floor(rect.width),
          h: Math.floor(rect.height),
        });
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [prefs.layoutMode, book?.id, resolvedChapters.length]);

  const isSpread =
    prefs.layoutMode === 'paginated' &&
    prefs.twoPageSpread &&
    viewportSize.w >= 960;

  const gutterPx = isSpread ? 56 : 32;
  const colWidthPx = isSpread
    ? Math.max(260, Math.floor((viewportSize.w - gutterPx) / 2))
    : Math.max(240, viewportSize.w);
  const colStridePx = colWidthPx + gutterPx;
  const turnStridePx = isSpread ? colStridePx * 2 : colStridePx;

  const marginPadPx = useMemo(() => {
    if (viewportSize.w < 460) {
      return prefs.marginWidth === 'narrow'
        ? 14
        : prefs.marginWidth === 'wide'
        ? 28
        : 20;
    }
    if (isSpread) {
      return prefs.marginWidth === 'narrow'
        ? 20
        : prefs.marginWidth === 'wide'
        ? 44
        : 32;
    }
    return prefs.marginWidth === 'narrow'
      ? 24
      : prefs.marginWidth === 'wide'
      ? 68
      : 42;
  }, [isSpread, prefs.marginWidth, viewportSize.w]);

  const currentBookHighlights = useMemo(
    () =>
      book
        ? highlights
            .filter((h) => h.bookId === book.id)
            .sort(
              (a, b) =>
                a.chapterIndex - b.chapterIndex ||
                a.paragraphIndex - b.paragraphIndex ||
                a.createdAt - b.createdAt
            )
        : [],
    [book, highlights]
  );

  const chapterHighlightsMap = useMemo(() => {
    const map = new Map<number, ReaderHighlight[]>();
    for (const h of currentBookHighlights) {
      if (h.chapterIndex !== safeChapterIndex) continue;
      const arr = map.get(h.paragraphIndex) ?? [];
      arr.push(h);
      map.set(h.paragraphIndex, arr);
    }
    return map;
  }, [currentBookHighlights, safeChapterIndex]);

  const bookBookmarks = useMemo(
    () =>
      book
        ? bookmarks
            .filter((b) => b.bookId === book.id)
            .sort((a, b) => b.createdAt - a.createdAt)
        : [],
    [book, bookmarks]
  );

  const isCurrentLocationBookmarked = useMemo(() => {
    if (!book) return false;
    return bookBookmarks.some((bm) => bm.chapterIndex === safeChapterIndex);
  }, [book, bookBookmarks, safeChapterIndex]);

  // Recalculate total pages after text/settings/size updates
  useLayoutEffect(() => {
    if (prefs.layoutMode !== 'paginated') return;
    const colsEl = columnsRef.current;
    if (!colsEl) return;

    const recalc = () => {
      const sw = colsEl.scrollWidth;
      const totalCols = Math.max(
        1,
        Math.round((sw + gutterPx) / Math.max(1, colStridePx))
      );
      const pages = isSpread ? Math.max(1, Math.ceil(totalCols / 2)) : totalCols;
      setTotalPagesInChapter(pages);

      if (pendingPageEndRef.current) {
        pendingPageEndRef.current = false;
        setPageIndex(Math.max(0, pages - 1));
      } else if (pendingParagraphTargetRef.current !== null) {
        const targetPara = pendingParagraphTargetRef.current;
        pendingParagraphTargetRef.current = null;
        const pEl = colsEl.querySelector<HTMLElement>(
          `[data-para-idx="${targetPara}"]`
        );
        if (pEl) {
          const offsetLeft = pEl.offsetLeft;
          const targetPage = Math.max(
            0,
            Math.min(pages - 1, Math.floor(offsetLeft / Math.max(1, turnStridePx)))
          );
          setPageIndex(targetPage);
          setActiveParaIndex(targetPara);
        } else {
          setPageIndex((p) => Math.max(0, Math.min(pages - 1, p)));
        }
      } else {
        setPageIndex((p) => Math.max(0, Math.min(pages - 1, p)));
      }
      layoutMeasuredRef.current = true;
    };

    recalc();
    const raf = window.requestAnimationFrame(recalc);
    return () => window.cancelAnimationFrame(raf);
  }, [
    colStridePx,
    gutterPx,
    isSpread,
    prefs.fontFamily,
    prefs.fontSizePx,
    prefs.layoutMode,
    prefs.lineHeight,
    prefs.marginWidth,
    prefs.textAlign,
    resolvedChapters,
    safeChapterIndex,
    turnStridePx,
    viewportSize.h,
    viewportSize.w,
  ]);

  // Word counts & time estimation per chapter
  const chapterWordCounts = useMemo(
    () =>
      resolvedChapters.map((ch) =>
        (ch.paragraphs ?? []).reduce((sum, p) => sum + countWords(p), 0)
      ),
    [resolvedChapters]
  );

  const totalBookWords = useMemo(
    () => chapterWordCounts.reduce((a, b) => a + b, 0),
    [chapterWordCounts]
  );

  const chapterProgressRatio = useMemo(() => {
    if (prefs.layoutMode === 'paginated') {
      if (totalPagesInChapter <= 1) return 1;
      return (pageIndex + 1) / totalPagesInChapter;
    }
    const paraCount = currentChapter?.paragraphs?.length ?? 1;
    return paraCount <= 1 ? 1 : Math.min(1, (activeParaIndex + 1) / paraCount);
  }, [
    activeParaIndex,
    currentChapter?.paragraphs?.length,
    pageIndex,
    prefs.layoutMode,
    totalPagesInChapter,
  ]);

  const overallCompletionRatio = useMemo(() => {
    if (!resolvedChapters.length) return 0;
    if (totalBookWords <= 0) {
      return (safeChapterIndex + chapterProgressRatio) / resolvedChapters.length;
    }
    let wordsBefore = 0;
    for (let i = 0; i < safeChapterIndex; i += 1) {
      wordsBefore += chapterWordCounts[i] ?? 0;
    }
    const currentChWords = chapterWordCounts[safeChapterIndex] ?? 0;
    const readWords = wordsBefore + currentChWords * chapterProgressRatio;
    return Math.max(0, Math.min(1, readWords / totalBookWords));
  }, [
    chapterProgressRatio,
    chapterWordCounts,
    resolvedChapters.length,
    safeChapterIndex,
    totalBookWords,
  ]);

  const minutesLeftInChapter = useMemo(() => {
    const chWords = chapterWordCounts[safeChapterIndex] ?? 0;
    const remaining = Math.max(0, chWords * (1 - chapterProgressRatio));
    return Math.max(0, Math.ceil(remaining / 225));
  }, [chapterProgressRatio, chapterWordCounts, safeChapterIndex]);

  // Persist reader location independently & share completion when finished reading
  useEffect(() => {
    if (!book || resolvedChapters.length === 0) return;
    const isAtEnd =
      safeChapterIndex === resolvedChapters.length - 1 &&
      (prefs.layoutMode === 'paginated'
        ? layoutMeasuredRef.current &&
          userInteractedRef.current &&
          pageIndex >= totalPagesInChapter - 1
        : userInteractedRef.current && chapterProgressRatio >= 0.96);

    const nextFinished = Boolean(bookProg?.finished || savedLoc?.finished || isAtEnd);
    const nextLoc: ReaderLocation = {
      bookId: book.id,
      chapterIndex: safeChapterIndex,
      paragraphIndex: activeParaIndex,
      pageIndex,
      completionRatio: nextFinished ? 1 : overallCompletionRatio,
      finished: nextFinished,
      updatedAt: Date.now(),
    };
    setLocations((prev) => {
      const updated = { ...prev, [book.id]: nextLoc };
      saveReaderLocations(updated, uid);
      return updated;
    });

    if (isAtEnd && !bookProg?.finished) {
      const timer = window.setTimeout(() => {
        onMarkBookCompleted(book.id);
      }, 350);
      return () => window.clearTimeout(timer);
    }
  }, [
    activeParaIndex,
    book,
    bookProg?.finished,
    chapterProgressRatio,
    onMarkBookCompleted,
    overallCompletionRatio,
    pageIndex,
    prefs.layoutMode,
    resolvedChapters.length,
    safeChapterIndex,
    savedLoc?.finished,
    totalPagesInChapter,
    uid,
  ]);

  // Scroll mode paragraph alignment when jumping from TOC/search
  useEffect(() => {
    if (prefs.layoutMode !== 'scroll') return;
    if (pendingParagraphTargetRef.current === null) return;
    const targetPara = pendingParagraphTargetRef.current;
    pendingParagraphTargetRef.current = null;
    requestAnimationFrame(() => {
      const container = scrollContainerRef.current;
      const el = container?.querySelector<HTMLElement>(
        `[data-para-idx="${targetPara}"]`
      );
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  }, [prefs.layoutMode, safeChapterIndex]);

  const goToPage = useCallback(
    (nextPage: number) => {
      userInteractedRef.current = true;
      if (nextPage < 0) {
        if (safeChapterIndex > 0) {
          layoutMeasuredRef.current = false;
          pendingPageEndRef.current = true;
          setChapterIndex(safeChapterIndex - 1);
          setActiveParaIndex(0);
        }
        return;
      }
      if (nextPage >= totalPagesInChapter) {
        if (safeChapterIndex < resolvedChapters.length - 1) {
          layoutMeasuredRef.current = false;
          pendingPageEndRef.current = false;
          setChapterIndex(safeChapterIndex + 1);
          setPageIndex(0);
          setActiveParaIndex(0);
        }
        return;
      }
      setPageIndex(nextPage);
    },
    [resolvedChapters.length, safeChapterIndex, totalPagesInChapter]
  );

  const jumpToLocation = useCallback(
    (
      targetChapterIdx: number,
      targetParaIdx = 0,
      recordReturnPoint = true
    ) => {
      if (recordReturnPoint) {
        const curTitle = chapterDisplay?.cleanTitle ?? `Ch. ${safeChapterIndex + 1}`;
        setJumpHistory((prev) => [
          ...prev.slice(-8),
          {
            chapterIndex: safeChapterIndex,
            pageIndex,
            paragraphIndex: activeParaIndex,
            label:
              prefs.layoutMode === 'paginated'
                ? `${curTitle} · p. ${pageIndex + 1}`
                : curTitle,
          },
        ]);
      }

      pendingParagraphTargetRef.current = targetParaIdx;
      setChapterIndex(targetChapterIdx);
      setActiveParaIndex(targetParaIdx);
      if (targetChapterIdx === safeChapterIndex && prefs.layoutMode === 'paginated') {
        const colsEl = columnsRef.current;
        const pEl = colsEl?.querySelector<HTMLElement>(
          `[data-para-idx="${targetParaIdx}"]`
        );
        if (pEl) {
          const targetPg = Math.max(
            0,
            Math.min(
              totalPagesInChapter - 1,
              Math.floor(pEl.offsetLeft / Math.max(1, turnStridePx))
            )
          );
          setPageIndex(targetPg);
          pendingParagraphTargetRef.current = null;
        }
      } else if (targetChapterIdx === safeChapterIndex && prefs.layoutMode === 'scroll') {
        const el = scrollContainerRef.current?.querySelector<HTMLElement>(
          `[data-para-idx="${targetParaIdx}"]`
        );
        el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        pendingParagraphTargetRef.current = null;
      }
    },
    [
      activeParaIndex,
      chapterDisplay?.cleanTitle,
      pageIndex,
      prefs.layoutMode,
      safeChapterIndex,
      totalPagesInChapter,
      turnStridePx,
    ]
  );

  const handleReturnToPreviousJump = () => {
    const last = jumpHistory[jumpHistory.length - 1];
    if (!last) return;
    setJumpHistory((prev) => prev.slice(0, -1));
    setChapterIndex(last.chapterIndex);
    setPageIndex(last.pageIndex);
    setActiveParaIndex(last.paragraphIndex);
  };

  // Keyboard navigation inside Apple Books Reader
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

      if (e.key === 'Escape') {
        setAppearanceOpen(false);
        setDrawerTab(null);
        setSearchOpen(false);
        setBookPickerOpen(false);
        setSelectionDraft(null);
        setEditingHighlight(null);
        return;
      }

      if (prefs.layoutMode === 'paginated') {
        if (e.key === 'ArrowRight' || e.key === 'PageDown') {
          e.preventDefault();
          e.stopPropagation();
          goToPage(pageIndex + 1);
        } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
          e.preventDefault();
          e.stopPropagation();
          goToPage(pageIndex - 1);
        } else if (e.code === 'Space') {
          e.preventDefault();
          e.stopPropagation();
          goToPage(e.shiftKey ? pageIndex - 1 : pageIndex + 1);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [goToPage, pageIndex, prefs.layoutMode]);

  // Touch swipe pagination
  const touchStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const handleTouchStart = (e: React.TouchEvent) => {
    if (prefs.layoutMode !== 'paginated' || e.touches.length !== 1) return;
    touchStartRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
      time: Date.now(),
    };
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (prefs.layoutMode !== 'paginated' || !touchStartRef.current) return;
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (e.changedTouches.length !== 1) return;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    const elapsed = Date.now() - start.time;
    if (elapsed > 650) return;
    const sel = window.getSelection()?.toString().trim();
    if (sel) return;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      if (dx < 0) goToPage(pageIndex + 1);
      else goToPage(pageIndex - 1);
    }
  };

  // Capture exact custom text selection (single word, phrase, or multi-paragraph range)
  const extractCustomSelection = useCallback((): TextSelectionDraft | null => {
    if (typeof window === 'undefined') return null;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
    const rootEl = readerBodyRef.current;
    if (!rootEl) return null;

    const range = sel.getRangeAt(0);
    if (!rootEl.contains(range.commonAncestorContainer)) return null;

    const paraEls = Array.from(rootEl.querySelectorAll<HTMLElement>('[data-para-idx]'));
    const segments: SelectionSegment[] = [];

    for (const paraEl of paraEls) {
      let intersects = false;
      try {
        intersects = range.intersectsNode(paraEl);
      } catch {
        intersects = false;
      }
      if (!intersects) continue;

      const pIdx = Number(paraEl.dataset.paraIdx ?? '-1');
      const fullPara = currentChapter?.paragraphs?.[pIdx] ?? paraEl.textContent ?? '';
      if (!Number.isFinite(pIdx) || pIdx < 0 || !fullPara) continue;

      let startOffset = 0;
      let endOffset = fullPara.length;

      if (paraEl.contains(range.startContainer)) {
        try {
          const pre = document.createRange();
          pre.setStart(paraEl, 0);
          pre.setEnd(range.startContainer, range.startOffset);
          startOffset = pre.toString().length;
        } catch {
          startOffset = 0;
        }
      }

      if (paraEl.contains(range.endContainer)) {
        try {
          const preEnd = document.createRange();
          preEnd.setStart(paraEl, 0);
          preEnd.setEnd(range.endContainer, range.endOffset);
          endOffset = preEnd.toString().length;
        } catch {
          endOffset = fullPara.length;
        }
      }

      startOffset = Math.max(0, Math.min(fullPara.length, startOffset));
      endOffset = Math.max(startOffset, Math.min(fullPara.length, endOffset));

      while (startOffset < endOffset && /\s/.test(fullPara[startOffset])) {
        startOffset += 1;
      }
      while (endOffset > startOffset && /\s/.test(fullPara[endOffset - 1])) {
        endOffset -= 1;
      }

      const segText = fullPara.slice(startOffset, endOffset);
      if (segText.trim().length > 0) {
        segments.push({
          paragraphIndex: pIdx,
          startOffset,
          endOffset,
          text: segText.slice(0, 1200),
        });
      }
    }

    const joined = (
      segments.length > 0
        ? segments.map((s) => s.text).join(' ')
        : sel.toString().replace(/\s+/g, ' ').trim()
    ).trim();

    if (joined.length < 2) return null;

    if (segments.length === 0) {
      const anchorEl =
        sel.anchorNode instanceof Element
          ? sel.anchorNode
          : sel.anchorNode?.parentElement;
      const paraEl = anchorEl?.closest<HTMLElement>('[data-para-idx]');
      const pIdx = paraEl ? Number(paraEl.dataset.paraIdx ?? '0') : activeParaIndex;
      const safeIdx = Number.isFinite(pIdx) && pIdx >= 0 ? pIdx : 0;
      const fullPara = currentChapter?.paragraphs?.[safeIdx] ?? '';
      const foundIdx = fullPara.indexOf(joined);
      if (foundIdx >= 0) {
        segments.push({
          paragraphIndex: safeIdx,
          startOffset: foundIdx,
          endOffset: foundIdx + joined.length,
          text: joined.slice(0, 1200),
        });
      } else {
        segments.push({
          paragraphIndex: safeIdx,
          startOffset: 0,
          endOffset: Math.min(fullPara.length, joined.length),
          text: joined.slice(0, 1200),
        });
      }
    }

    return {
      chapterIndex: safeChapterIndex,
      paragraphIndex: segments[0].paragraphIndex,
      text: joined.slice(0, 1200),
      segments,
    };
  }, [activeParaIndex, currentChapter?.paragraphs, safeChapterIndex]);

  const handleReadingSelectionEnd = useCallback(() => {
    const draft = extractCustomSelection();
    if (!draft) return;
    setWordAnchor(null);
    setEditingHighlight(null);
    setNoteEditorOpen(false);
    setNoteInput('');
    setSelectionDraft(draft);
  }, [extractCustomSelection]);

  // Also capture touch selection-handle adjustments on mobile browsers via debounced selectionchange
  useEffect(() => {
    if (typeof document === 'undefined' || customTapMode) return;
    let timer: number | null = null;
    const onSelChange = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        const draft = extractCustomSelection();
        if (draft) {
          setWordAnchor(null);
          setEditingHighlight(null);
          setSelectionDraft(draft);
        }
      }, 220);
    };
    document.addEventListener('selectionchange', onSelChange);
    return () => {
      document.removeEventListener('selectionchange', onSelChange);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [customTapMode, extractCustomSelection]);

  const handleWordTap = useCallback(
    (pIdx: number, wordStart: number, wordEnd: number) => {
      setActiveParaIndex(pIdx);
      const paras = currentChapter?.paragraphs ?? [];
      const paraText = paras[pIdx] ?? '';
      if (!paraText) return;

      if (!wordAnchor) {
        const anchor: WordAnchor = {
          paragraphIndex: pIdx,
          startOffset: wordStart,
          endOffset: wordEnd,
        };
        setWordAnchor(anchor);
        setEditingHighlight(null);
        setNoteEditorOpen(false);
        setNoteInput('');
        const wordSlice = paraText.slice(wordStart, wordEnd);
        setSelectionDraft({
          chapterIndex: safeChapterIndex,
          paragraphIndex: pIdx,
          text: wordSlice,
          segments: [
            {
              paragraphIndex: pIdx,
              startOffset: wordStart,
              endOffset: wordEnd,
              text: wordSlice,
            },
          ],
        });
        return;
      }

      // Build ordered range from anchor word to second tapped word (single or multi-paragraph)
      const isForward =
        wordAnchor.paragraphIndex < pIdx ||
        (wordAnchor.paragraphIndex === pIdx && wordAnchor.startOffset <= wordStart);
      const first = isForward
        ? wordAnchor
        : { paragraphIndex: pIdx, startOffset: wordStart, endOffset: wordEnd };
      const last = isForward
        ? { paragraphIndex: pIdx, startOffset: wordStart, endOffset: wordEnd }
        : wordAnchor;

      const segments: SelectionSegment[] = [];
      for (let pi = first.paragraphIndex; pi <= last.paragraphIndex; pi += 1) {
        const p = paras[pi] ?? '';
        if (!p) continue;
        const segStart = pi === first.paragraphIndex ? Math.max(0, first.startOffset) : 0;
        const segEnd = pi === last.paragraphIndex ? Math.min(p.length, last.endOffset) : p.length;
        if (segEnd > segStart) {
          const textSlice = p.slice(segStart, segEnd);
          if (textSlice.trim()) {
            segments.push({
              paragraphIndex: pi,
              startOffset: segStart,
              endOffset: segEnd,
              text: textSlice.slice(0, 1200),
            });
          }
        }
      }

      setWordAnchor(null);
      if (segments.length > 0) {
        setSelectionDraft({
          chapterIndex: safeChapterIndex,
          paragraphIndex: segments[0].paragraphIndex,
          text: segments.map((s) => s.text).join(' ').slice(0, 1200),
          segments,
        });
      }
    },
    [currentChapter?.paragraphs, safeChapterIndex, wordAnchor]
  );

  // Center tap vs left/right margin tap in paginated mode
  const handlePageZoneClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement)?.closest('mark, button, a, input, textarea')) {
      return;
    }
    const sel = window.getSelection()?.toString().trim();
    if (sel) return;
    if (selectionDraft || editingHighlight || wordAnchor) {
      setSelectionDraft(null);
      setEditingHighlight(null);
      setWordAnchor(null);
      return;
    }
    if (customTapMode) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = (e.clientX - rect.left) / Math.max(1, rect.width);

    if (prefs.layoutMode === 'paginated') {
      if (ratio < 0.22) {
        goToPage(pageIndex - 1);
        return;
      }
      if (ratio > 0.78) {
        goToPage(pageIndex + 1);
        return;
      }
    }
    setChromeVisible((v) => !v);
  };

  // Highlight CRUD
  const handleSaveHighlight = (color: ReaderHighlightColor, note = '') => {
    if (!book || !selectionDraft) return;
    const now = Date.now();
    const segments =
      selectionDraft.segments.length > 0
        ? selectionDraft.segments
        : [
            {
              paragraphIndex: selectionDraft.paragraphIndex,
              startOffset: 0,
              endOffset: selectionDraft.text.length,
              text: selectionDraft.text,
            },
          ];

    const createdItems: ReaderHighlight[] = segments.map((seg, idx) => ({
      id: `hl-${now.toString(36)}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      bookId: book.id,
      chapterIndex: selectionDraft.chapterIndex,
      paragraphIndex: seg.paragraphIndex,
      startOffset: seg.startOffset,
      endOffset: seg.endOffset,
      text: seg.text,
      note: idx === 0 ? note.trim() : '',
      color,
      createdAt: now + idx,
    }));

    setHighlights((prev) => {
      const next = [...createdItems, ...prev];
      saveReaderHighlights(next, uid);
      return next;
    });
    window.getSelection()?.removeAllRanges();
    setWordAnchor(null);
    setSelectionDraft(null);
    setNoteEditorOpen(false);
    setNoteInput('');
    onNotice?.(note.trim() ? 'Highlight & note saved' : 'Custom highlight saved');
  };

  const handleRecolorHighlight = (id: string, color: ReaderHighlightColor) => {
    setHighlights((prev) => {
      const next = prev.map((h) => (h.id === id ? { ...h, color } : h));
      saveReaderHighlights(next, uid);
      return next;
    });
    setEditingHighlight((prev) => (prev && prev.id === id ? { ...prev, color } : prev));
  };

  const handleUpdateHighlightNote = (id: string, note: string) => {
    setHighlights((prev) => {
      const next = prev.map((h) => (h.id === id ? { ...h, note: note.trim() } : h));
      saveReaderHighlights(next, uid);
      return next;
    });
    setEditingHighlight(null);
    setNoteEditorOpen(false);
    onNotice?.('Note updated');
  };

  const handleDeleteHighlight = (id: string) => {
    setHighlights((prev) => {
      const next = prev.filter((h) => h.id !== id);
      saveReaderHighlights(next, uid);
      return next;
    });
    setEditingHighlight(null);
    onNotice?.('Highlight removed');
  };

  // Toggle Apple Books style top-right bookmark ribbon
  const handleTogglePageBookmark = () => {
    if (!book || !currentChapter) return;
    const existing = bookBookmarks.find(
      (bm) => bm.chapterIndex === safeChapterIndex
    );
    if (existing) {
      onDeleteBookmark(existing.id);
      onNotice?.('Bookmark removed');
      return;
    }
    const samplePara =
      currentChapter.paragraphs?.[activeParaIndex] ??
      currentChapter.paragraphs?.[0] ??
      '';
    onAddBookmark({
      bookId: book.id,
      chapterIndex: safeChapterIndex,
      timeSeconds: 0,
      excerpt: samplePara.slice(0, 280),
      note:
        prefs.layoutMode === 'paginated'
          ? `Page ${pageIndex + 1} of ${totalPagesInChapter}`
          : '',
    });
  };

  const handleBookmarkHighlightToGallery = (text: string, note: string) => {
    if (!book) return;
    onAddBookmark({
      bookId: book.id,
      chapterIndex: safeChapterIndex,
      timeSeconds: 0,
      excerpt: text,
      note,
    });
  };

  // Full-book Search
  const searchResults = useMemo<SearchHit[]>(() => {
    const q = searchQuery.trim();
    if (q.length < 2) return [];
    const lowerQ = q.toLowerCase();
    const hits: SearchHit[] = [];

    for (let cIdx = 0; cIdx < resolvedChapters.length; cIdx += 1) {
      const ch = resolvedChapters[cIdx];
      const paras = ch.paragraphs ?? [];
      for (let pIdx = 0; pIdx < paras.length; pIdx += 1) {
        const para = paras[pIdx];
        const pos = para.toLowerCase().indexOf(lowerQ);
        if (pos >= 0) {
          const start = Math.max(0, pos - 48);
          const end = Math.min(para.length, pos + q.length + 86);
          const prefix = start > 0 ? '…' : '';
          const suffix = end < para.length ? '…' : '';
          const snippet = `${prefix}${para.slice(start, end)}${suffix}`;
          const matchStart = prefix.length + (pos - start);
          hits.push({
            chapterIndex: cIdx,
            chapterTitle: formatChapterDisplay(
              ch.number ?? cIdx + 1,
              ch.title,
              resolvedChapters.length
            ).cleanTitle,
            paragraphIndex: pIdx,
            snippet,
            matchStart,
            matchLength: q.length,
          });
          if (hits.length >= 60) return hits;
        }
      }
    }
    return hits;
  }, [resolvedChapters, searchQuery]);

  const filteredHighlights = useMemo(() => {
    if (highlightColorFilter === 'all') return currentBookHighlights;
    return currentBookHighlights.filter((h) => h.color === highlightColorFilter);
  }, [currentBookHighlights, highlightColorFilter]);

  // Empty / Choose a Book Screen when no readable book is open
  if (!book) {
    return (
      <div
        className="fixed inset-0 z-40 flex flex-col overflow-y-auto px-5 py-8 sm:px-10"
        style={{ backgroundColor: theme.pageBg, color: theme.ink }}
      >
        <div className="mx-auto w-full max-w-4xl space-y-8">
          <div className="flex items-center justify-between gap-4">
            <button
              type="button"
              onClick={onBackToLibrary}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold cursor-pointer transition-opacity hover:opacity-75"
              style={{ color: theme.ink, backgroundColor: theme.surfaceBg }}
            >
              <ArrowLeft className="h-4 w-4" strokeWidth={2.3} />
              Library
            </button>
            <button
              type="button"
              onClick={onOpenImport}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold cursor-pointer"
              style={{ backgroundColor: theme.accent, color: theme.accentInk }}
            >
              <Plus className="h-4 w-4" strokeWidth={2.4} />
              Import Book
            </button>
          </div>

          <div className="space-y-2 pt-4">
            <p className="text-xs font-medium" style={{ color: theme.mutedInk }}>
              Reading Room
            </p>
            <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight">
              Choose a book to read
            </h1>
            <p className="text-sm sm:text-base max-w-xl" style={{ color: theme.mutedInk }}>
              Enjoy page-turning or continuous scroll reading with custom Apple Books paper themes, typography controls, highlights, and margin notes.
            </p>
          </div>

          {readableBooks.length === 0 ? (
            <div
              className="rounded-2xl p-8 text-center space-y-4"
              style={{
                backgroundColor: theme.surfaceBg,
                border: `1px solid ${theme.border}`,
              }}
            >
              <BookOpen className="mx-auto h-8 w-8 opacity-60" strokeWidth={2} />
              <p className="font-display text-xl font-semibold">No readable books yet</p>
              <p className="text-sm max-w-md mx-auto" style={{ color: theme.mutedInk }}>
                Import an EPUB, PDF, text file, or web article to open it in the Reader.
              </p>
              <button
                type="button"
                onClick={onOpenImport}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold cursor-pointer"
                style={{ backgroundColor: theme.accent, color: theme.accentInk }}
              >
                Import a Book
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {readableBooks.map((item) => {
                const loc = locations[item.id];
                const prog = progressByBookId[item.id];
                const completed = Boolean(loc?.finished || prog?.finished);
                const pct = completed
                  ? 100
                  : typeof loc?.completionRatio === 'number'
                  ? Math.round(loc.completionRatio * 100)
                  : 0;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectBook(item)}
                    className="flex items-center gap-3.5 rounded-2xl p-3.5 text-left cursor-pointer transition-transform active:scale-[0.98]"
                    style={{
                      backgroundColor: theme.surfaceBg,
                      border: `1px solid ${theme.border}`,
                    }}
                  >
                    <CoverArt
                      book={item}
                      showTitleOnFallback={false}
                      className="h-20 w-14 shrink-0 rounded-lg"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="font-display text-base font-semibold truncate">
                        {formatCleanBookTitle(item.title, item.author)}
                      </p>
                      <p className="text-xs truncate" style={{ color: theme.mutedInk }}>
                        {item.author}
                      </p>
                      <p className="text-xs tabular-nums" style={{ color: theme.mutedInk }}>
                        {completed
                          ? 'Completed'
                          : pct > 0
                          ? `${pct}% read`
                          : 'Unread'}{' '}
                        · {item.chapters.length} ch
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  }

  const displayBookTitle = formatCleanBookTitle(book.title, book.author);
  const paragraphs = currentChapter?.paragraphs ?? [];
  const hasReadableText = book.sourceType === 'tts' && resolvedChapters.length > 0;
  const pageTurnOffsetPx = pageIndex * turnStridePx;

  const brightnessDimOpacity = Math.max(0, Math.min(0.45, 1 - prefs.brightness));

  return (
    <div
      className="fixed inset-0 z-40 flex flex-col select-text overflow-hidden transition-colors duration-200"
      style={{
        backgroundColor: theme.pageBg,
        color: theme.ink,
      }}
    >
      {/* Screen brightness / glare filter */}
      {brightnessDimOpacity > 0.01 && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-[60] bg-black transition-opacity duration-150"
          style={{ opacity: brightnessDimOpacity }}
        />
      )}

      {/* ================================================================
          APPLE BOOKS TOP NAVIGATION CHROME (auto-hides on center page tap)
         ================================================================ */}
      <header
        className={`relative z-30 flex h-[54px] shrink-0 items-center justify-between gap-2 px-3 sm:px-6 transition-all duration-200 ${
          chromeVisible
            ? 'translate-y-0 opacity-100'
            : '-translate-y-full opacity-0 pointer-events-none'
        }`}
        style={{
          backgroundColor: theme.chromeBg,
          borderBottom: `1px solid ${theme.border}`,
          backdropFilter: 'blur(16px)',
        }}
      >
        {/* Left: Back to Library + Contents + Switch Book */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onBackToLibrary}
            aria-label="Back to Library"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center sm:justify-start gap-1.5 rounded-xl px-2 sm:px-3 text-sm font-semibold cursor-pointer transition-opacity hover:opacity-75 whitespace-nowrap"
          >
            <ArrowLeft className="h-[18px] w-[18px]" strokeWidth={2.3} />
            <span className="hidden sm:inline">Library</span>
          </button>

          <button
            type="button"
            onClick={() =>
              setDrawerTab((t) => (t ? null : 'chapters'))
            }
            aria-label="Table of contents, bookmarks, and highlights"
            aria-expanded={drawerTab !== null}
            className="flex h-11 w-11 items-center justify-center rounded-xl cursor-pointer transition-opacity hover:opacity-75"
          >
            <List className="h-[19px] w-[19px]" strokeWidth={2.25} />
          </button>

          {readableBooks.length > 1 && (
            <button
              type="button"
              onClick={() => setBookPickerOpen(true)}
              aria-label="Switch book"
              title="Switch book"
              className="hidden sm:inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold cursor-pointer transition-opacity hover:opacity-75 whitespace-nowrap"
              style={{ backgroundColor: theme.surfaceBg }}
            >
              <BookOpen className="h-3.5 w-3.5" strokeWidth={2.2} />
              Books
            </button>
          )}
        </div>

        {/* Center: Subtle Book & Chapter Title */}
        <button
          type="button"
          onClick={() =>
            readableBooks.length > 1 ? setBookPickerOpen(true) : setDrawerTab('chapters')
          }
          className="min-w-0 flex-1 text-center px-2 cursor-pointer"
        >
          <p className="truncate text-xs sm:text-sm font-semibold leading-tight">
            {displayBookTitle}
          </p>
          {chapterDisplay && (
            <p
              className="truncate text-[11px] leading-tight"
              style={{ color: theme.mutedInk }}
            >
              {chapterDisplay.cleanTitle}
            </p>
          )}
        </button>

        {/* Right: Search, Listen, AA Appearance, Bookmark Ribbon */}
        <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              setAppearanceOpen(false);
              setSearchOpen(true);
            }}
            aria-label="Search inside book"
            className="flex h-11 w-11 items-center justify-center rounded-xl cursor-pointer transition-opacity hover:opacity-75"
          >
            <Search className="h-[18px] w-[18px]" strokeWidth={2.25} />
          </button>

          <button
            type="button"
            onClick={() => onOpenAudioPlayer(book, safeChapterIndex)}
            aria-label={isAudioPlaying ? 'Switch to Audio Player (playing)' : 'Listen with Audio Player'}
            title="Listen in Audio Player"
            className="flex h-11 min-w-[44px] items-center justify-center gap-1.5 rounded-xl px-2 sm:px-3 text-xs font-semibold cursor-pointer transition-opacity hover:opacity-75 whitespace-nowrap"
          >
            <Headphones className="h-[18px] w-[18px]" strokeWidth={2.25} />
            <span className="hidden md:inline">
              {isAudioPlaying ? 'Playing' : 'Listen'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSearchOpen(false);
              setAppearanceOpen((v) => !v);
            }}
            aria-label="Reading theme and typography settings"
            aria-expanded={appearanceOpen}
            className="flex h-11 w-11 items-center justify-center rounded-xl text-[15px] font-serif font-bold cursor-pointer transition-opacity hover:opacity-75"
            style={
              appearanceOpen ? { backgroundColor: theme.surfaceBg } : undefined
            }
          >
            AA
          </button>

          <button
            type="button"
            onClick={handleTogglePageBookmark}
            aria-label={
              isCurrentLocationBookmarked
                ? 'Remove bookmark for this chapter'
                : 'Bookmark this page'
            }
            aria-pressed={isCurrentLocationBookmarked}
            className="flex h-11 w-11 items-center justify-center rounded-xl cursor-pointer transition-transform active:scale-90"
          >
            <BookmarkIcon
              className="h-[19px] w-[19px]"
              strokeWidth={2.25}
              style={
                isCurrentLocationBookmarked
                  ? { color: '#C83B45', fill: '#C83B45' }
                  : undefined
              }
            />
          </button>
        </div>
      </header>

      {/* ================================================================
          MAIN READING AREA (PAGINATED HORIZONTAL OR VERTICAL SCROLL)
         ================================================================ */}
      <div
        ref={readerBodyRef}
        className="relative flex-1 min-h-0 overflow-hidden"
        onMouseUp={handleReadingSelectionEnd}
        onTouchEnd={(e) => {
          handleTouchEnd(e);
          window.setTimeout(handleReadingSelectionEnd, 80);
        }}
        onTouchStart={handleTouchStart}
        onClick={handlePageZoneClick}
      >
        {/* Subtle floating Return-to-Previous-Page pill (after jumping via TOC/Search) */}
        {jumpHistory.length > 0 && chromeVisible && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleReturnToPreviousJump();
            }}
            className="absolute top-3 left-1/2 -translate-x-1/2 z-20 inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3.5 py-1 text-xs font-semibold shadow-md cursor-pointer transition-transform active:scale-95 whitespace-nowrap"
            style={{
              backgroundColor: theme.chromeBg,
              color: theme.ink,
              border: `1px solid ${theme.border}`,
              backdropFilter: 'blur(12px)',
            }}
          >
            <Undo2 className="h-3.5 w-3.5" strokeWidth={2.3} />
            Back to {jumpHistory[jumpHistory.length - 1].label}
          </button>
        )}

        {/* Custom Word-Range Highlighter toggle banner */}
        {customTapMode && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute top-3 right-4 z-20 flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-semibold shadow-md"
            style={{
              backgroundColor: theme.accent,
              color: theme.accentInk,
            }}
          >
            <Highlighter className="h-3.5 w-3.5" strokeWidth={2.4} />
            {wordAnchor
              ? 'Tap end word or pick color'
              : 'Tap start & end word to highlight'}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setCustomTapMode(false);
                setWordAnchor(null);
              }}
              aria-label="Turn off custom word highlighter"
              className="ml-1 rounded-full p-0.5 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {loadingChapters ? (
          <div className="flex h-full items-center justify-center p-8 text-center">
            <div className="space-y-3">
              <div
                className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-t-transparent"
                style={{ borderColor: theme.mutedInk, borderTopColor: 'transparent' }}
              />
              <p className="text-sm font-medium" style={{ color: theme.mutedInk }}>
                Opening pages…
              </p>
            </div>
          </div>
        ) : !hasReadableText || paragraphs.length === 0 ? (
          <div className="flex h-full items-center justify-center p-6 text-center">
            <div className="max-w-md space-y-5">
              <CoverArt
                book={book}
                className="mx-auto h-44 w-32 rounded-xl shadow-md"
              />
              <div className="space-y-2">
                <h2 className="font-display text-2xl font-semibold">
                  {displayBookTitle}
                </h2>
                <p className="text-sm leading-relaxed" style={{ color: theme.mutedInk }}>
                  {book.sourceType === 'audio'
                    ? 'This title is an audio recording without an embedded text transcript.'
                    : book.description || 'This chapter does not contain readable text.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenAudioPlayer(book, safeChapterIndex);
                  }}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold cursor-pointer"
                  style={{ backgroundColor: theme.accent, color: theme.accentInk }}
                >
                  <Headphones className="h-4 w-4" />
                  Listen in Audio Player
                </button>
                {readableBooks.length > 0 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setBookPickerOpen(true);
                    }}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold cursor-pointer"
                    style={{
                      backgroundColor: theme.surfaceBg,
                      border: `1px solid ${theme.border}`,
                    }}
                  >
                    Switch Book
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : prefs.layoutMode === 'paginated' ? (
          /* ---------------- PAGINATED BOOK PAGES VIEWPORT ---------------- */
          <div className="relative h-full w-full flex flex-col">
            <div
              ref={viewportRef}
              className="relative flex-1 min-h-0 w-full max-w-[1160px] mx-auto overflow-hidden"
            >
              {/* Subtle two-page center book gutter shadow on wide spread screens */}
              {isSpread && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute top-4 bottom-4 left-1/2 -translate-x-1/2 w-8 z-10"
                  style={{
                    background: theme.isDark
                      ? 'linear-gradient(90deg, transparent 0%, rgba(0,0,0,0.32) 50%, transparent 100%)'
                      : 'linear-gradient(90deg, transparent 0%, rgba(0,0,0,0.06) 50%, transparent 100%)',
                  }}
                />
              )}

              {/* Desktop edge turn arrows when chrome is visible */}
              {chromeVisible && (
                <>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      goToPage(pageIndex - 1);
                    }}
                    disabled={pageIndex === 0 && safeChapterIndex === 0}
                    aria-label="Previous page"
                    className="hidden md:flex absolute left-2 top-1/2 -translate-y-1/2 z-20 h-11 w-11 items-center justify-center rounded-full opacity-55 hover:opacity-100 disabled:opacity-0 cursor-pointer transition-opacity"
                    style={{
                      backgroundColor: theme.surfaceBg,
                      color: theme.ink,
                    }}
                  >
                    <ChevronLeft className="h-5 w-5" strokeWidth={2.2} />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      goToPage(pageIndex + 1);
                    }}
                    disabled={
                      pageIndex >= totalPagesInChapter - 1 &&
                      safeChapterIndex >= resolvedChapters.length - 1
                    }
                    aria-label="Next page"
                    className="hidden md:flex absolute right-2 top-1/2 -translate-y-1/2 z-20 h-11 w-11 items-center justify-center rounded-full opacity-55 hover:opacity-100 disabled:opacity-0 cursor-pointer transition-opacity"
                    style={{
                      backgroundColor: theme.surfaceBg,
                      color: theme.ink,
                    }}
                  >
                    <ChevronRight className="h-5 w-5" strokeWidth={2.2} />
                  </button>
                </>
              )}

              {/* Multi-column book spread */}
              <div
                ref={columnsRef}
                className="h-full transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
                style={{
                  height: `${Math.max(200, viewportSize.h)}px`,
                  columnWidth: `${colWidthPx}px`,
                  columnGap: `${gutterPx}px`,
                  columnFill: 'auto',
                  transform: `translate3d(-${pageTurnOffsetPx}px, 0, 0)`,
                  fontFamily: font.cssFamily,
                  fontSize: `${prefs.fontSizePx}px`,
                  lineHeight: prefs.lineHeight,
                  fontWeight: prefs.theme === 'bold' ? 500 : 400,
                  textAlign: prefs.textAlign,
                  hyphens: prefs.textAlign === 'justify' ? 'auto' : 'manual',
                }}
              >
                {/* Chapter Opener Heading */}
                <div
                  className="pt-6 sm:pt-9 pb-6 break-inside-avoid"
                  style={{ paddingInline: `${marginPadPx}px` }}
                >
                  {chapterDisplay && (
                    <p
                      className="text-xs font-sans font-semibold tracking-[0.08em] uppercase"
                      style={{ color: theme.mutedInk }}
                    >
                      {chapterDisplay.kicker}
                    </p>
                  )}
                  <h1 className="mt-2 font-display text-2xl sm:text-3xl font-semibold leading-tight text-balance">
                    {chapterDisplay?.cleanTitle ?? currentChapter?.title}
                  </h1>
                  <div
                    aria-hidden="true"
                    className="mt-4 h-[1px] w-14"
                    style={{ backgroundColor: theme.border }}
                  />
                </div>

                {paragraphs.map((para, pIdx) => {
                  const paraHighlights = chapterHighlightsMap.get(pIdx) ?? [];
                  const isFirst = pIdx === 0;
                  const pendingAnchorRange =
                    wordAnchor && wordAnchor.paragraphIndex === pIdx
                      ? { start: wordAnchor.startOffset, end: wordAnchor.endOffset }
                      : null;
                  return (
                    <p
                      key={`${safeChapterIndex}-${pIdx}`}
                      data-para-idx={pIdx}
                      onClick={() => setActiveParaIndex(pIdx)}
                      style={{
                        paddingInline: `${marginPadPx}px`,
                        marginBottom: '1.05em',
                      }}
                      className={
                        isFirst
                          ? 'first-letter:float-left first-letter:mr-2.5 first-letter:mt-1 first-letter:font-display first-letter:text-[3.1em] first-letter:font-bold first-letter:leading-[0.84]'
                          : ''
                      }
                    >
                      {renderParagraphWithHighlights(
                        para,
                        paraHighlights,
                        theme.isDark,
                        (hl) => {
                          setSelectionDraft(null);
                          setEditingHighlight(hl);
                          setNoteInput(hl.note);
                          setNoteEditorOpen(Boolean(hl.note));
                        },
                        pendingAnchorRange,
                        customTapMode,
                        (wStart, wEnd) => handleWordTap(pIdx, wStart, wEnd),
                        theme.accent,
                        theme.accentInk
                      )}
                    </p>
                  );
                })}

                {/* Chapter End Card inside the final page */}
                <div
                  className="py-8 break-inside-avoid text-center space-y-3"
                  style={{ paddingInline: `${marginPadPx}px` }}
                >
                  <p
                    className="font-sans text-xs font-medium"
                    style={{ color: theme.mutedInk }}
                  >
                    End of {chapterDisplay?.cleanTitle ?? 'Chapter'}
                  </p>
                  {safeChapterIndex < resolvedChapters.length - 1 ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        userInteractedRef.current = true;
                        layoutMeasuredRef.current = false;
                        setChapterIndex(safeChapterIndex + 1);
                        setPageIndex(0);
                        setActiveParaIndex(0);
                      }}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-5 py-2 text-sm font-sans font-semibold cursor-pointer"
                      style={{
                        backgroundColor: theme.accent,
                        color: theme.accentInk,
                      }}
                    >
                      Next Chapter
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  ) : isBookCompleted ? (
                    <div className="inline-flex items-center gap-2 font-display text-lg font-semibold">
                      <Check className="h-5 w-5" strokeWidth={2.5} />
                      Book Completed
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        userInteractedRef.current = true;
                        onMarkBookCompleted(book.id);
                        onNotice?.('Marked book as completed');
                      }}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-5 py-2 text-sm font-sans font-semibold cursor-pointer"
                      style={{
                        backgroundColor: theme.accent,
                        color: theme.accentInk,
                      }}
                    >
                      <Check className="h-4 w-4" strokeWidth={2.4} />
                      Mark Book Completed
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Subtle persistent page footer even when chrome is hidden */}
            {!chromeVisible && (
              <div
                className="flex h-8 shrink-0 items-center justify-between px-6 sm:px-10 text-[11px] font-sans tabular-nums"
                style={{ color: theme.mutedInk }}
              >
                <span className="truncate max-w-[55%]">
                  {chapterDisplay?.cleanTitle}
                </span>
                <span>
                  Page {pageIndex + 1} of {totalPagesInChapter}
                </span>
              </div>
            )}
          </div>
        ) : (
          /* ---------------- VERTICAL CONTINUOUS SCROLL MODE ---------------- */
          <div
            ref={scrollContainerRef}
            onScroll={(e) => {
              userInteractedRef.current = true;
              const el = e.currentTarget;
              const ratio =
                el.scrollHeight > el.clientHeight
                  ? el.scrollTop / (el.scrollHeight - el.clientHeight)
                  : 0;
              const approxPara = Math.min(
                Math.max(0, paragraphs.length - 1),
                Math.floor(ratio * paragraphs.length)
              );
              if (approxPara !== activeParaIndex) {
                setActiveParaIndex(approxPara);
              }
            }}
            className="h-full overflow-y-auto px-5 sm:px-10 py-8 sm:py-12"
          >
            <div
              className="mx-auto transition-all"
              style={{
                maxWidth:
                  prefs.marginWidth === 'narrow'
                    ? '760px'
                    : prefs.marginWidth === 'wide'
                    ? '540px'
                    : '650px',
                fontFamily: font.cssFamily,
                fontSize: `${prefs.fontSizePx}px`,
                lineHeight: prefs.lineHeight,
                fontWeight: prefs.theme === 'bold' ? 500 : 400,
                textAlign: prefs.textAlign,
                hyphens: prefs.textAlign === 'justify' ? 'auto' : 'manual',
              }}
            >
              <div className="pb-6 mb-7" style={{ borderBottom: `1px solid ${theme.border}` }}>
                {chapterDisplay && (
                  <p
                    className="text-xs font-sans font-semibold tracking-[0.08em] uppercase"
                    style={{ color: theme.mutedInk }}
                  >
                    {chapterDisplay.kicker}
                  </p>
                )}
                <h1 className="mt-2 font-display text-3xl sm:text-4xl font-semibold leading-tight text-balance">
                  {chapterDisplay?.cleanTitle ?? currentChapter?.title}
                </h1>
              </div>

              <div className="space-y-5">
                {paragraphs.map((para, pIdx) => {
                  const paraHighlights = chapterHighlightsMap.get(pIdx) ?? [];
                  const isFirst = pIdx === 0;
                  const pendingAnchorRange =
                    wordAnchor && wordAnchor.paragraphIndex === pIdx
                      ? { start: wordAnchor.startOffset, end: wordAnchor.endOffset }
                      : null;
                  return (
                    <p
                      key={`${safeChapterIndex}-${pIdx}`}
                      data-para-idx={pIdx}
                      onClick={() => setActiveParaIndex(pIdx)}
                      className={
                        isFirst
                          ? 'first-letter:float-left first-letter:mr-3 first-letter:mt-1 first-letter:font-display first-letter:text-[3.25em] first-letter:font-bold first-letter:leading-[0.84]'
                          : ''
                      }
                    >
                      {renderParagraphWithHighlights(
                        para,
                        paraHighlights,
                        theme.isDark,
                        (hl) => {
                          setSelectionDraft(null);
                          setEditingHighlight(hl);
                          setNoteInput(hl.note);
                          setNoteEditorOpen(Boolean(hl.note));
                        },
                        pendingAnchorRange,
                        customTapMode,
                        (wStart, wEnd) => handleWordTap(pIdx, wStart, wEnd),
                        theme.accent,
                        theme.accentInk
                      )}
                    </p>
                  );
                })}
              </div>

              {/* Next / Previous Chapter Controls at bottom of Scroll */}
              <div
                className="mt-12 pt-6 flex items-center justify-between gap-3 font-sans"
                style={{ borderTop: `1px solid ${theme.border}` }}
              >
                <button
                  type="button"
                  disabled={safeChapterIndex === 0}
                  onClick={(e) => {
                    e.stopPropagation();
                    userInteractedRef.current = true;
                    setChapterIndex(Math.max(0, safeChapterIndex - 1));
                    setActiveParaIndex(0);
                    scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold disabled:opacity-35 cursor-pointer"
                  style={{ backgroundColor: theme.surfaceBg }}
                >
                  <ChevronLeft className="h-4 w-4" />
                  Previous Chapter
                </button>

                {safeChapterIndex < resolvedChapters.length - 1 ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      userInteractedRef.current = true;
                      setChapterIndex(
                        Math.min(resolvedChapters.length - 1, safeChapterIndex + 1)
                      );
                      setActiveParaIndex(0);
                      scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold cursor-pointer"
                    style={{
                      backgroundColor: theme.accent,
                      color: theme.accentInk,
                    }}
                  >
                    Next Chapter
                    <ChevronRight className="h-4 w-4" />
                  </button>
                ) : isBookCompleted ? (
                  <span className="inline-flex items-center gap-1.5 text-sm font-semibold">
                    <Check className="h-4 w-4" strokeWidth={2.4} />
                    Completed
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      userInteractedRef.current = true;
                      onMarkBookCompleted(book.id);
                      onNotice?.('Marked book as completed');
                    }}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold cursor-pointer"
                    style={{
                      backgroundColor: theme.accent,
                      color: theme.accentInk,
                    }}
                  >
                    <Check className="h-4 w-4" strokeWidth={2.4} />
                    Mark Completed
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ================================================================
          FLOATING HIGHLIGHT / NOTE BAR (when text selected or highlight tapped)
         ================================================================ */}
      {(selectionDraft || editingHighlight) && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="fixed left-1/2 bottom-20 -translate-x-1/2 z-50 w-[min(94vw,430px)] rounded-2xl p-3.5 shadow-2xl"
          style={{
            backgroundColor: theme.chromeBg,
            border: `1px solid ${theme.border}`,
            backdropFilter: 'blur(18px)',
          }}
        >
          <div className="flex items-center justify-between gap-2 pb-2.5">
            <p className="truncate text-xs font-medium flex-1" style={{ color: theme.mutedInk }}>
              “{(selectionDraft?.text ?? editingHighlight?.text ?? '').slice(0, 80)}”
            </p>
            <button
              type="button"
              onClick={() => {
                setSelectionDraft(null);
                setEditingHighlight(null);
                setNoteEditorOpen(false);
              }}
              aria-label="Close highlight menu"
              className="flex h-8 w-8 items-center justify-center rounded-full cursor-pointer hover:opacity-75"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* 5 Apple Books Highlighter Swatches */}
          <div className="flex items-center justify-between gap-2 py-1">
            <div className="flex items-center gap-2">
              {READER_HIGHLIGHT_SWATCHES.map((sw) => {
                const isSelected = editingHighlight?.color === sw.id;
                return (
                  <button
                    key={sw.id}
                    type="button"
                    aria-label={`${sw.label} highlight`}
                    title={sw.label}
                    onClick={() => {
                      if (editingHighlight) {
                        handleRecolorHighlight(editingHighlight.id, sw.id);
                      } else {
                        handleSaveHighlight(sw.id, noteInput);
                      }
                    }}
                    className="flex h-9 w-9 items-center justify-center rounded-full cursor-pointer transition-transform active:scale-90"
                    style={{
                      backgroundColor:
                        sw.id === 'underline' ? theme.surfaceBg : sw.swatch,
                      border: isSelected
                        ? `2.5px solid ${theme.ink}`
                        : `1px solid ${theme.border}`,
                    }}
                  >
                    {sw.id === 'underline' ? (
                      <span
                        className="text-xs font-bold underline decoration-2"
                        style={{ textDecorationColor: sw.swatch }}
                      >
                        U
                      </span>
                    ) : isSelected ? (
                      <Check className="h-4 w-4 text-[#121614]" strokeWidth={2.7} />
                    ) : null}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setNoteEditorOpen((v) => !v)}
                aria-label="Add or edit note"
                title="Note"
                className="flex h-9 w-9 items-center justify-center rounded-xl cursor-pointer hover:opacity-80"
                style={{ backgroundColor: theme.surfaceBg }}
              >
                <MessageSquarePlus className="h-4 w-4" strokeWidth={2.2} />
              </button>

              <button
                type="button"
                onClick={() => {
                  const text = selectionDraft?.text ?? editingHighlight?.text ?? '';
                  handleBookmarkHighlightToGallery(
                    text,
                    editingHighlight?.note ?? noteInput
                  );
                }}
                aria-label="Save to Bookmarks gallery"
                title="Save to Bookmarks"
                className="flex h-9 w-9 items-center justify-center rounded-xl cursor-pointer hover:opacity-80"
                style={{ backgroundColor: theme.surfaceBg }}
              >
                <BookmarkIcon className="h-4 w-4" strokeWidth={2.2} />
              </button>

              <button
                type="button"
                onClick={() => {
                  const text = selectionDraft?.text ?? editingHighlight?.text ?? '';
                  if (text && navigator.clipboard?.writeText) {
                    void navigator.clipboard.writeText(text);
                    onNotice?.('Copied passage');
                  }
                }}
                aria-label="Copy text"
                title="Copy"
                className="flex h-9 w-9 items-center justify-center rounded-xl cursor-pointer hover:opacity-80"
                style={{ backgroundColor: theme.surfaceBg }}
              >
                <Copy className="h-4 w-4" strokeWidth={2.2} />
              </button>

              <button
                type="button"
                onClick={() => {
                  const chIdx =
                    selectionDraft?.chapterIndex ??
                    editingHighlight?.chapterIndex ??
                    safeChapterIndex;
                  onOpenAudioPlayer(book, chIdx);
                }}
                aria-label="Listen from this chapter"
                title="Listen from here"
                className="flex h-9 w-9 items-center justify-center rounded-xl cursor-pointer hover:opacity-80"
                style={{ backgroundColor: theme.surfaceBg }}
              >
                <Headphones className="h-4 w-4" strokeWidth={2.2} />
              </button>

              {editingHighlight && (
                <button
                  type="button"
                  onClick={() => handleDeleteHighlight(editingHighlight.id)}
                  aria-label="Delete highlight"
                  title="Remove highlight"
                  className="flex h-9 w-9 items-center justify-center rounded-xl text-[#b93838] cursor-pointer hover:opacity-80"
                  style={{ backgroundColor: theme.surfaceBg }}
                >
                  <Trash2 className="h-4 w-4" strokeWidth={2.2} />
                </button>
              )}
            </div>
          </div>

          {noteEditorOpen && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (editingHighlight) {
                  handleUpdateHighlightNote(editingHighlight.id, noteInput);
                } else {
                  handleSaveHighlight('yellow', noteInput);
                }
              }}
              className="mt-2.5 flex items-center gap-2 pt-2.5"
              style={{ borderTop: `1px solid ${theme.border}` }}
            >
              <input
                type="text"
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder="Write a margin note..."
                autoFocus
                className="min-w-0 flex-1 rounded-xl px-3 py-2 text-sm focus:outline-none"
                style={{
                  backgroundColor: theme.surfaceBg,
                  color: theme.ink,
                }}
              />
              <button
                type="submit"
                className="min-h-[38px] rounded-xl px-3.5 py-1.5 text-xs font-semibold cursor-pointer shrink-0"
                style={{
                  backgroundColor: theme.accent,
                  color: theme.accentInk,
                }}
              >
                Save
              </button>
            </form>
          )}
        </div>
      )}

      {/* ================================================================
          APPLE BOOKS BOTTOM PROGRESS SCRUBBER BAR
         ================================================================ */}
      <footer
        className={`relative z-30 shrink-0 px-4 sm:px-8 py-2.5 transition-all duration-200 ${
          chromeVisible
            ? 'translate-y-0 opacity-100'
            : 'translate-y-full opacity-0 pointer-events-none'
        }`}
        style={{
          backgroundColor: theme.chromeBg,
          borderTop: `1px solid ${theme.border}`,
          backdropFilter: 'blur(16px)',
        }}
      >
        <div className="mx-auto max-w-3xl space-y-1.5">
          {hasReadableText && (
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setCustomTapMode((v) => !v);
                  setWordAnchor(null);
                }}
                aria-pressed={customTapMode}
                aria-label="Toggle custom word-range highlighter"
                title="Custom word-range highlighter"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl cursor-pointer transition-colors"
                style={
                  customTapMode
                    ? { backgroundColor: theme.accent, color: theme.accentInk }
                    : { backgroundColor: theme.surfaceBg, color: theme.ink }
                }
              >
                <Highlighter className="h-4 w-4" strokeWidth={2.2} />
              </button>

              {prefs.layoutMode === 'paginated' ? (
                <input
                  type="range"
                  aria-label="Scrub pages in chapter"
                  min={0}
                  max={Math.max(0, totalPagesInChapter - 1)}
                  step={1}
                  value={pageIndex}
                  onChange={(e) => {
                    userInteractedRef.current = true;
                    setPageIndex(Number(e.target.value));
                  }}
                  className="h-2 flex-1 cursor-pointer accent-current rounded-full"
                  style={{ accentColor: theme.accent }}
                />
              ) : (
                <input
                  type="range"
                  aria-label="Jump between chapters"
                  min={0}
                  max={Math.max(0, resolvedChapters.length - 1)}
                  step={1}
                  value={safeChapterIndex}
                  onChange={(e) => {
                    userInteractedRef.current = true;
                    setChapterIndex(Number(e.target.value));
                    setActiveParaIndex(0);
                    scrollContainerRef.current?.scrollTo({ top: 0 });
                  }}
                  className="h-2 flex-1 cursor-pointer accent-current rounded-full"
                  style={{ accentColor: theme.accent }}
                />
              )}

              <span
                className="text-xs font-semibold tabular-nums shrink-0"
                style={{ color: theme.mutedInk }}
              >
                {Math.round(overallCompletionRatio * 100)}%
              </span>
            </div>
          )}

          <div
            className="flex items-center justify-between gap-3 text-[11.5px] font-medium tabular-nums"
            style={{ color: theme.mutedInk }}
          >
            <span className="truncate">
              Ch. {safeChapterIndex + 1} of {Math.max(1, resolvedChapters.length)}
              {minutesLeftInChapter > 0 && ` · ${minutesLeftInChapter} min left in chapter`}
            </span>
            <span className="shrink-0">
              {prefs.layoutMode === 'paginated'
                ? `Page ${pageIndex + 1} of ${totalPagesInChapter}`
                : `${paragraphs.length} paragraphs`}
            </span>
          </div>
        </div>
      </footer>

      {/* ================================================================
          "AA" THEMES & TYPOGRAPHY SHEET (Apple Books Signature Sheet)
         ================================================================ */}
      {appearanceOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-start sm:justify-end bg-black/25 sm:bg-transparent sm:pt-14 sm:pr-6"
          onClick={() => setAppearanceOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Themes and typography settings"
            className="w-full sm:w-[372px] max-h-[82vh] overflow-y-auto rounded-t-3xl sm:rounded-2xl p-5 shadow-2xl space-y-5"
            style={{
              backgroundColor: theme.chromeBg,
              color: theme.ink,
              border: `1px solid ${theme.border}`,
              backdropFilter: 'blur(24px)',
            }}
          >
            <div className="flex items-center justify-between">
              <h2 className="font-sans text-base font-bold">Themes &amp; Settings</h2>
              <button
                type="button"
                onClick={() => setAppearanceOpen(false)}
                aria-label="Close appearance settings"
                className="flex h-9 w-9 items-center justify-center rounded-full cursor-pointer"
                style={{ backgroundColor: theme.surfaceBg }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Font Size A- / A+ & Layout Segmented Control */}
            <div className="grid grid-cols-2 gap-2.5">
              <div
                className="flex items-center justify-between rounded-xl p-1"
                style={{ backgroundColor: theme.surfaceBg }}
              >
                <button
                  type="button"
                  aria-label="Decrease text size"
                  disabled={prefs.fontSizePx <= 14}
                  onClick={() =>
                    updatePrefs({ fontSizePx: Math.max(14, prefs.fontSizePx - 1) })
                  }
                  className="flex h-10 flex-1 items-center justify-center rounded-lg font-serif text-sm font-semibold disabled:opacity-35 cursor-pointer"
                >
                  <Minus className="h-3.5 w-3.5 mr-0.5" />A
                </button>
                <span className="text-xs font-semibold tabular-nums px-1 opacity-70">
                  {prefs.fontSizePx}
                </span>
                <button
                  type="button"
                  aria-label="Increase text size"
                  disabled={prefs.fontSizePx >= 28}
                  onClick={() =>
                    updatePrefs({ fontSizePx: Math.min(28, prefs.fontSizePx + 1) })
                  }
                  className="flex h-10 flex-1 items-center justify-center rounded-lg font-serif text-base font-bold disabled:opacity-35 cursor-pointer"
                >
                  A<Plus className="h-3.5 w-3.5 ml-0.5" />
                </button>
              </div>

              <div
                className="grid grid-cols-2 gap-1 rounded-xl p-1"
                style={{ backgroundColor: theme.surfaceBg }}
              >
                <button
                  type="button"
                  onClick={() => updatePrefs({ layoutMode: 'paginated' })}
                  className="h-10 rounded-lg text-xs font-semibold cursor-pointer transition-colors"
                  style={
                    prefs.layoutMode === 'paginated'
                      ? { backgroundColor: theme.pageBg, color: theme.ink }
                      : { color: theme.mutedInk }
                  }
                >
                  Pages
                </button>
                <button
                  type="button"
                  onClick={() => updatePrefs({ layoutMode: 'scroll' })}
                  className="h-10 rounded-lg text-xs font-semibold cursor-pointer transition-colors"
                  style={
                    prefs.layoutMode === 'scroll'
                      ? { backgroundColor: theme.pageBg, color: theme.ink }
                      : { color: theme.mutedInk }
                  }
                >
                  Scroll
                </button>
              </div>
            </div>

            {/* 6 Apple Books Theme Cards */}
            <div className="space-y-2">
              <p className="text-xs font-semibold" style={{ color: theme.mutedInk }}>
                Paper Theme
              </p>
              <div className="grid grid-cols-3 gap-2">
                {(Object.keys(READER_THEMES) as ReaderThemeId[]).map((tid) => {
                  const spec = READER_THEMES[tid];
                  const active = prefs.theme === tid;
                  return (
                    <button
                      key={tid}
                      type="button"
                      onClick={() => updatePrefs({ theme: tid })}
                      className="flex flex-col items-center justify-center gap-1 rounded-xl py-2.5 px-2 cursor-pointer transition-transform active:scale-95"
                      style={{
                        backgroundColor: spec.swatchBg,
                        color: spec.swatchInk,
                        border: active
                          ? `2px solid ${theme.accent}`
                          : `1px solid ${theme.border}`,
                      }}
                    >
                      <span className="font-serif text-lg font-semibold leading-none">
                        Aa
                      </span>
                      <span className="text-[11px] font-medium">{spec.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Font Family */}
            <div className="space-y-2">
              <p className="text-xs font-semibold flex items-center gap-1.5" style={{ color: theme.mutedInk }}>
                <Type className="h-3.5 w-3.5" />
                Typeface
              </p>
              <div className="grid grid-cols-2 gap-2">
                {(Object.keys(READER_FONTS) as ReaderFontId[]).map((fid) => {
                  const spec = READER_FONTS[fid];
                  const active = prefs.fontFamily === fid;
                  return (
                    <button
                      key={fid}
                      type="button"
                      onClick={() => updatePrefs({ fontFamily: fid })}
                      className="flex items-center justify-between rounded-xl px-3 py-2.5 text-sm cursor-pointer"
                      style={{
                        fontFamily: spec.cssFamily,
                        backgroundColor: theme.surfaceBg,
                        border: active
                          ? `2px solid ${theme.accent}`
                          : `1px solid ${theme.border}`,
                      }}
                    >
                      <span className="font-medium truncate">{spec.label}</span>
                      {active && <Check className="h-4 w-4 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Line Spacing, Margins, Alignment */}
            <div className="grid grid-cols-3 gap-2">
              <div
                className="flex flex-col gap-1 rounded-xl p-2"
                style={{ backgroundColor: theme.surfaceBg }}
              >
                <span className="text-[11px] font-semibold" style={{ color: theme.mutedInk }}>
                  Spacing
                </span>
                <div className="grid grid-cols-3 gap-1">
                  {[
                    { id: 1.48, label: 'S' },
                    { id: 1.72, label: 'M' },
                    { id: 1.96, label: 'L' },
                  ].map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => updatePrefs({ lineHeight: opt.id })}
                      className="h-8 rounded-lg text-xs font-semibold cursor-pointer"
                      style={
                        Math.abs(prefs.lineHeight - opt.id) < 0.08
                          ? { backgroundColor: theme.pageBg, color: theme.ink }
                          : { color: theme.mutedInk }
                      }
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div
                className="flex flex-col gap-1 rounded-xl p-2"
                style={{ backgroundColor: theme.surfaceBg }}
              >
                <span className="text-[11px] font-semibold" style={{ color: theme.mutedInk }}>
                  Margins
                </span>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: 'narrow', label: 'W' },
                      { id: 'medium', label: 'M' },
                      { id: 'wide', label: 'N' },
                    ] as Array<{ id: ReaderMarginWidth; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updatePrefs({ marginWidth: opt.id })}
                      className="h-8 rounded-lg text-xs font-semibold cursor-pointer"
                      style={
                        prefs.marginWidth === opt.id
                          ? { backgroundColor: theme.pageBg, color: theme.ink }
                          : { color: theme.mutedInk }
                      }
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div
                className="flex flex-col gap-1 rounded-xl p-2"
                style={{ backgroundColor: theme.surfaceBg }}
              >
                <span className="text-[11px] font-semibold" style={{ color: theme.mutedInk }}>
                  Align
                </span>
                <div className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    aria-label="Align left"
                    onClick={() => updatePrefs({ textAlign: 'left' })}
                    className="flex h-8 items-center justify-center rounded-lg cursor-pointer"
                    style={
                      prefs.textAlign === 'left'
                        ? { backgroundColor: theme.pageBg, color: theme.ink }
                        : { color: theme.mutedInk }
                    }
                  >
                    <AlignLeft className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Justify text"
                    onClick={() => updatePrefs({ textAlign: 'justify' })}
                    className="flex h-8 items-center justify-center rounded-lg cursor-pointer"
                    style={
                      prefs.textAlign === 'justify'
                        ? { backgroundColor: theme.pageBg, color: theme.ink }
                        : { color: theme.mutedInk }
                    }
                  >
                    <AlignJustify className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Two-page spread toggle on wider screens */}
            {prefs.layoutMode === 'paginated' && viewportSize.w >= 960 && (
              <div
                className="flex items-center justify-between rounded-xl px-3.5 py-2.5"
                style={{ backgroundColor: theme.surfaceBg }}
              >
                <span className="text-xs font-semibold">Two-Page Spread</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={prefs.twoPageSpread}
                  onClick={() => updatePrefs({ twoPageSpread: !prefs.twoPageSpread })}
                  className="rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer"
                  style={
                    prefs.twoPageSpread
                      ? { backgroundColor: theme.accent, color: theme.accentInk }
                      : { backgroundColor: theme.pageBg, color: theme.mutedInk }
                  }
                >
                  {prefs.twoPageSpread ? 'On' : 'Single'}
                </button>
              </div>
            )}

            {/* Brightness Slider */}
            <div className="flex items-center gap-3 pt-1">
              <Sun className="h-4 w-4 shrink-0" style={{ color: theme.mutedInk }} />
              <input
                type="range"
                aria-label="Reader screen brightness"
                min={0.55}
                max={1}
                step={0.02}
                value={prefs.brightness}
                onChange={(e) => updatePrefs({ brightness: Number(e.target.value) })}
                className="h-2 flex-1 cursor-pointer"
                style={{ accentColor: theme.accent }}
              />
              <span
                className="text-xs font-semibold tabular-nums w-9 text-right"
                style={{ color: theme.mutedInk }}
              >
                {Math.round(prefs.brightness * 100)}%
              </span>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================
          CONTENTS / BOOKMARKS / HIGHLIGHTS DRAWER
         ================================================================ */}
      {drawerTab !== null && (
        <div
          className="fixed inset-0 z-50 flex justify-start bg-black/40 backdrop-blur-[2px]"
          onClick={() => setDrawerTab(null)}
        >
          <aside
            onClick={(e) => e.stopPropagation()}
            aria-label="Book contents and annotations"
            className="flex h-full w-full max-w-[400px] flex-col shadow-2xl"
            style={{
              backgroundColor: theme.pageBg,
              color: theme.ink,
              borderRight: `1px solid ${theme.border}`,
            }}
          >
            {/* Header + Tabs */}
            <div className="p-4 space-y-3" style={{ borderBottom: `1px solid ${theme.border}` }}>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  <CoverArt
                    book={book}
                    showTitleOnFallback={false}
                    className="h-12 w-9 shrink-0 rounded-md"
                  />
                  <div className="min-w-0">
                    <p className="font-display text-sm font-semibold truncate">
                      {displayBookTitle}
                    </p>
                    <p className="text-xs truncate" style={{ color: theme.mutedInk }}>
                      {book.author}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDrawerTab(null)}
                  aria-label="Close contents"
                  className="flex h-10 w-10 items-center justify-center rounded-full cursor-pointer"
                  style={{ backgroundColor: theme.surfaceBg }}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div
                role="tablist"
                className="grid grid-cols-3 gap-1 rounded-xl p-1"
                style={{ backgroundColor: theme.surfaceBg }}
              >
                {(
                  [
                    { id: 'chapters', label: 'Contents' },
                    { id: 'bookmarks', label: `Bookmarks (${bookBookmarks.length})` },
                    { id: 'highlights', label: `Highlights (${currentBookHighlights.length})` },
                  ] as Array<{ id: DrawerTab; label: string }>
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={drawerTab === t.id}
                    onClick={() => setDrawerTab(t.id)}
                    className="h-9 rounded-lg px-2 text-xs font-semibold cursor-pointer truncate tabular-nums transition-colors"
                    style={
                      drawerTab === t.id
                        ? { backgroundColor: theme.pageBg, color: theme.ink }
                        : { color: theme.mutedInk }
                    }
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y" style={{ borderColor: theme.border }}>
              {drawerTab === 'chapters' &&
                resolvedChapters.map((ch, idx) => {
                  const info = formatChapterDisplay(
                    ch.number ?? idx + 1,
                    ch.title,
                    resolvedChapters.length
                  );
                  const active = idx === safeChapterIndex;
                  const words = chapterWordCounts[idx] ?? 0;
                  const mins = Math.max(1, Math.round(words / 225));
                  return (
                    <button
                      key={ch.id || idx}
                      type="button"
                      onClick={() => {
                        jumpToLocation(idx, 0, true);
                        setDrawerTab(null);
                      }}
                      className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left cursor-pointer transition-colors"
                      style={{
                        backgroundColor: active ? theme.surfaceBg : undefined,
                        borderColor: theme.border,
                      }}
                    >
                      <div className="min-w-0 flex-1">
                        <p
                          className={`truncate text-sm ${
                            active ? 'font-bold' : 'font-medium'
                          }`}
                        >
                          {info.cleanTitle}
                        </p>
                        <p className="text-xs tabular-nums" style={{ color: theme.mutedInk }}>
                          {info.kicker}
                          {words > 0 ? ` · ~${mins} min` : ''}
                        </p>
                      </div>
                      {active && (
                        <span
                          className="text-xs font-semibold shrink-0"
                          style={{ color: theme.accent }}
                        >
                          Reading
                        </span>
                      )}
                    </button>
                  );
                })}

              {drawerTab === 'bookmarks' &&
                (bookBookmarks.length === 0 ? (
                  <div className="p-8 text-center space-y-2">
                    <BookmarkIcon className="mx-auto h-7 w-7 opacity-45" />
                    <p className="text-sm font-semibold">No bookmarks yet</p>
                    <p className="text-xs" style={{ color: theme.mutedInk }}>
                      Tap the bookmark ribbon in the top right to save your place.
                    </p>
                  </div>
                ) : (
                  bookBookmarks.map((bm) => (
                    <div
                      key={bm.id}
                      className="flex items-start justify-between gap-3 px-4 py-3.5"
                      style={{ borderColor: theme.border }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          jumpToLocation(bm.chapterIndex, 0, true);
                          setDrawerTab(null);
                        }}
                        className="min-w-0 flex-1 text-left cursor-pointer space-y-1"
                      >
                        <p className="text-xs font-semibold" style={{ color: theme.accent }}>
                          {bm.chapterTitle}
                        </p>
                        {bm.excerpt && (
                          <p className="text-sm line-clamp-2">“{bm.excerpt}”</p>
                        )}
                        {bm.note && (
                          <p className="text-xs" style={{ color: theme.mutedInk }}>
                            {bm.note}
                          </p>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteBookmark(bm.id)}
                        aria-label="Delete bookmark"
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg opacity-65 hover:opacity-100 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))
                ))}

              {drawerTab === 'highlights' && (
                <div>
                  {currentBookHighlights.length > 0 && (
                    <div
                      className="flex items-center gap-1.5 px-4 py-2.5 overflow-x-auto"
                      style={{ borderBottom: `1px solid ${theme.border}` }}
                    >
                      <button
                        type="button"
                        onClick={() => setHighlightColorFilter('all')}
                        className="rounded-lg px-2.5 py-1 text-xs font-semibold cursor-pointer"
                        style={
                          highlightColorFilter === 'all'
                            ? { backgroundColor: theme.accent, color: theme.accentInk }
                            : { backgroundColor: theme.surfaceBg }
                        }
                      >
                        All
                      </button>
                      {READER_HIGHLIGHT_SWATCHES.map((sw) => (
                        <button
                          key={sw.id}
                          type="button"
                          onClick={() => setHighlightColorFilter(sw.id)}
                          aria-label={`Filter ${sw.label} highlights`}
                          className="h-6 w-6 rounded-full shrink-0 cursor-pointer"
                          style={{
                            backgroundColor:
                              sw.id === 'underline' ? theme.surfaceBg : sw.swatch,
                            border:
                              highlightColorFilter === sw.id
                                ? `2px solid ${theme.ink}`
                                : `1px solid ${theme.border}`,
                          }}
                        />
                      ))}
                    </div>
                  )}

                  {filteredHighlights.length === 0 ? (
                    <div className="p-8 text-center space-y-2">
                      <Highlighter className="mx-auto h-7 w-7 opacity-45" />
                      <p className="text-sm font-semibold">No highlights yet</p>
                      <p className="text-xs" style={{ color: theme.mutedInk }}>
                        Select any custom word or phrase—or tap the highlighter icon at the bottom to pick a start &amp; end word.
                      </p>
                    </div>
                  ) : (
                    filteredHighlights.map((hl) => {
                      const sw =
                        READER_HIGHLIGHT_SWATCHES.find((s) => s.id === hl.color) ??
                        READER_HIGHLIGHT_SWATCHES[0];
                      return (
                        <div
                          key={hl.id}
                          className="flex items-start gap-3 px-4 py-3.5"
                          style={{ borderColor: theme.border }}
                        >
                          <span
                            aria-hidden="true"
                            className="mt-1 h-3 w-3 shrink-0 rounded-full"
                            style={{ backgroundColor: sw.swatch }}
                          />
                          <button
                            type="button"
                            onClick={() => {
                              jumpToLocation(hl.chapterIndex, hl.paragraphIndex, true);
                              setDrawerTab(null);
                            }}
                            className="min-w-0 flex-1 text-left cursor-pointer space-y-1"
                          >
                            <p className="text-[11px] font-semibold" style={{ color: theme.mutedInk }}>
                              Ch. {hl.chapterIndex + 1}
                            </p>
                            <p className="text-sm line-clamp-3">“{hl.text}”</p>
                            {hl.note && (
                              <p className="text-xs font-medium" style={{ color: theme.accent }}>
                                Note: {hl.note}
                              </p>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteHighlight(hl.id)}
                            aria-label="Delete highlight"
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg opacity-65 hover:opacity-100 cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* ================================================================
          IN-BOOK FULL-TEXT SEARCH SHEET
         ================================================================ */}
      {searchOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 p-0 sm:p-6"
          onClick={() => setSearchOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Search inside book"
            className="flex h-[82vh] sm:h-[74vh] w-full max-w-xl flex-col rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden"
            style={{
              backgroundColor: theme.pageBg,
              color: theme.ink,
              border: `1px solid ${theme.border}`,
            }}
          >
            <div
              className="flex items-center gap-2.5 p-4"
              style={{ borderBottom: `1px solid ${theme.border}` }}
            >
              <Search className="h-4 w-4 shrink-0" style={{ color: theme.mutedInk }} />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={`Search in ${displayBookTitle}...`}
                autoFocus
                className="min-w-0 flex-1 bg-transparent text-sm focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                aria-label="Close search"
                className="flex h-9 w-9 items-center justify-center rounded-full cursor-pointer"
                style={{ backgroundColor: theme.surfaceBg }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto divide-y" style={{ borderColor: theme.border }}>
              {searchQuery.trim().length < 2 ? (
                <p className="p-8 text-center text-sm" style={{ color: theme.mutedInk }}>
                  Type at least 2 characters to search across every chapter.
                </p>
              ) : searchResults.length === 0 ? (
                <p className="p-8 text-center text-sm" style={{ color: theme.mutedInk }}>
                  No passages match “{searchQuery.trim()}”.
                </p>
              ) : (
                searchResults.map((hit, idx) => {
                  const before = hit.snippet.slice(0, hit.matchStart);
                  const matched = hit.snippet.slice(
                    hit.matchStart,
                    hit.matchStart + hit.matchLength
                  );
                  const after = hit.snippet.slice(hit.matchStart + hit.matchLength);
                  return (
                    <button
                      key={`${hit.chapterIndex}-${hit.paragraphIndex}-${idx}`}
                      type="button"
                      onClick={() => {
                        jumpToLocation(hit.chapterIndex, hit.paragraphIndex, true);
                        setSearchOpen(false);
                      }}
                      className="block w-full px-5 py-3.5 text-left cursor-pointer hover:opacity-80"
                    >
                      <p className="text-xs font-semibold tabular-nums" style={{ color: theme.accent }}>
                        Ch. {hit.chapterIndex + 1} · {hit.chapterTitle}
                      </p>
                      <p className="mt-1 text-sm leading-relaxed">
                        {before}
                        <mark
                          className="rounded px-0.5 font-semibold"
                          style={{
                            backgroundColor: 'rgba(246, 212, 76, 0.45)',
                            color: 'inherit',
                          }}
                        >
                          {matched}
                        </mark>
                        {after}
                      </p>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================
          QUICK BOOK SWITCHER MODAL
         ================================================================ */}
      {bookPickerOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 p-0 sm:p-6"
          onClick={() => setBookPickerOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Switch readable book"
            className="flex max-h-[80vh] w-full max-w-lg flex-col rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden"
            style={{
              backgroundColor: theme.pageBg,
              color: theme.ink,
              border: `1px solid ${theme.border}`,
            }}
          >
            <div
              className="flex items-center justify-between px-5 py-4"
              style={{ borderBottom: `1px solid ${theme.border}` }}
            >
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4" style={{ color: theme.accent }} />
                <h2 className="font-display text-lg font-semibold">Switch Book</h2>
              </div>
              <button
                type="button"
                onClick={() => setBookPickerOpen(false)}
                aria-label="Close book switcher"
                className="flex h-9 w-9 items-center justify-center rounded-full cursor-pointer"
                style={{ backgroundColor: theme.surfaceBg }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto divide-y" style={{ borderColor: theme.border }}>
              {readableBooks.map((item) => {
                const isSelected = item.id === book.id;
                const loc = locations[item.id];
                const prog = progressByBookId[item.id];
                const completed = Boolean(loc?.finished || prog?.finished);
                const pct = completed
                  ? 100
                  : typeof loc?.completionRatio === 'number'
                  ? Math.round(loc.completionRatio * 100)
                  : 0;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectBook(item);
                      setBookPickerOpen(false);
                    }}
                    className="flex w-full items-center gap-3.5 px-5 py-3.5 text-left cursor-pointer"
                    style={{
                      backgroundColor: isSelected ? theme.surfaceBg : undefined,
                    }}
                  >
                    <CoverArt
                      book={item}
                      showTitleOnFallback={false}
                      className="h-14 w-10 shrink-0 rounded-md"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="font-display text-sm font-semibold truncate">
                        {formatCleanBookTitle(item.title, item.author)}
                      </p>
                      <p className="text-xs truncate tabular-nums" style={{ color: theme.mutedInk }}>
                        {item.author} · {completed ? 'Completed' : pct > 0 ? `${pct}% read` : 'Unread'}
                      </p>
                    </div>
                    {isSelected && (
                      <Check className="h-4 w-4 shrink-0" style={{ color: theme.accent }} />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
