import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  BookOpen,
  Check,
  ChevronLeft,
  Clock,
  Download,
  Gauge,
  HardDrive,
  Highlighter,
  Loader2,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  RotateCw,
  Share2,
  SkipBack,
  SkipForward,
  Sliders,
  Trash2,
  Volume1,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  Audiobook,
  Bookmark,
  Chapter,
  CompanionVoiceConfig,
  CreateBookmarkInput,
  SentenceSpan,
  SleepTimerOption,
  TranscriptSize,
} from '../types/audiobook';
import {
  countWords,
  formatChapterDisplay,
  formatCleanBookTitle,
  formatDuration,
  formatTimeRange,
} from '../utils/textAndTime';
import { resolveBookmarkMetadata } from '../utils/bookmarkShare';
import { BookmarkShareModal } from './BookmarkShareModal';
import { CoverArt } from './CoverArt';
import { BookCompanionPanel } from './BookCompanionPanel';
import {
  buildOfflineChapterId,
  deleteOfflineBook,
  deleteOfflineChapter,
  downloadBookWithFreeVoice,
  downloadChapterWithFreeVoice,
  formatVoiceBytes,
  getBookOfflineStats,
  getOfflineVoiceSummary,
  setFreeVoiceOfflineOnly,
  subscribeFreeVoiceOffline,
  type OfflineVoiceSummary,
} from '../services/freeVoiceOfflineStore';

interface NowPlayingViewProps {
  book: Audiobook | null;
  chapters: Chapter[];
  chapterIndex: number;
  sentenceIndex: number;
  chapterSentences: SentenceSpan[];
  currentTime: number;
  chapterDuration: number;
  isPlaying: boolean;
  isBuffering?: boolean;
  isPlayingOfflineVoice?: boolean;
  isLoadingAudio: boolean;
  audioError: string | null;
  speechNotice: string | null;
  playbackRate: number;
  activeVoiceLabel: string;
  voiceConfig?: CompanionVoiceConfig;
  sleepOption: SleepTimerOption;
  sleepRemainingSec: number | null;
  transcriptSize: TranscriptSize;
  autoScrollTranscript: boolean;
  theme: 'light' | 'dark';
  bookBookmarks: Bookmark[];
  onBackToLibrary: () => void;
  onOpenReader?: () => void;
  onOpenImport: () => void;
  onOpenVoices: () => void;
  onTogglePlay: () => void;
  onSeekToSeconds: (sec: number) => void;
  onSkipBy: (delta: number) => void;
  onSelectChapter: (chIdx: number) => void;
  onJumpToSentence: (chIdx: number, sentIdx: number) => void;
  onChangeRate: (rate: number) => void;
  onChangeSleepOption: (opt: SleepTimerOption) => void;
  onChangeTranscriptSize: (size: TranscriptSize) => void;
  onToggleAutoScroll: () => void;
  onAddBookmark: (input: CreateBookmarkInput) => void;
  onUpdateBookmarkNote?: (id: string, note: string) => void;
  onJumpToBookmark: (bm: Bookmark) => void;
  onDeleteBookmark: (id: string) => void;
  audioVolume?: number;
  onChangeAudioVolume?: (volume: number) => void;
  onNotice?: (message: string) => void;
}

type StudioTab = 'transcript' | 'chapters' | 'notes' | 'companion';
type ComposerScope = 'sentence' | 'paragraph' | 'custom';

const SPEED_OPTIONS = [0.7, 0.85, 1.0, 1.15, 1.25, 1.5, 1.75, 2.0];
const SLEEP_OPTIONS: { id: SleepTimerOption; label: string }[] = [
  { id: 'off', label: 'Off' },
  { id: '5', label: '5 min' },
  { id: '15', label: '15 min' },
  { id: '30', label: '30 min' },
  { id: '45', label: '45 min' },
  { id: '60', label: '1 hr' },
  { id: '120', label: '2 hr' },
  { id: '240', label: '4 hr' },
  { id: '480', label: '8 hr' },
  { id: '900', label: '15 hr' },
  { id: 'chapter', label: 'End of ch' },
];

export function NowPlayingView({
  book,
  chapters,
  chapterIndex,
  sentenceIndex,
  chapterSentences,
  currentTime,
  chapterDuration,
  isPlaying,
  isBuffering = false,
  isPlayingOfflineVoice = false,
  isLoadingAudio,
  audioError,
  speechNotice,
  playbackRate,
  activeVoiceLabel,
  voiceConfig,
  sleepOption,
  sleepRemainingSec,
  transcriptSize,
  autoScrollTranscript,
  bookBookmarks,
  onBackToLibrary,
  onOpenReader,
  onOpenImport,
  onOpenVoices,
  onTogglePlay,
  onSeekToSeconds,
  onSkipBy,
  onSelectChapter,
  onJumpToSentence,
  onChangeRate,
  onChangeSleepOption,
  onChangeTranscriptSize,
  onToggleAutoScroll,
  onAddBookmark,
  onUpdateBookmarkNote,
  onJumpToBookmark,
  onDeleteBookmark,
  audioVolume = 0.92,
  onChangeAudioVolume,
  onNotice,
}: NowPlayingViewProps) {
  const [activeTab, setActiveTab] = useState<StudioTab>(
    book?.sourceType === 'audio' ? 'notes' : 'transcript'
  );
  const [composerOpen, setComposerOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const [composerScope, setComposerScope] = useState<ComposerScope>('sentence');
  const [customExcerptDraft, setCustomExcerptDraft] = useState('');
  const [savedFlash, setSavedFlash] = useState(false);

  // Manual multi-length passage selection in Read Along
  const [selectMode, setSelectMode] = useState(false);
  const [rangeStartIdx, setRangeStartIdx] = useState<number | null>(null);
  const [rangeEndIdx, setRangeEndIdx] = useState<number | null>(null);
  const [passageNoteDraft, setPassageNoteDraft] = useState('');
  const [nativeHighlightText, setNativeHighlightText] = useState('');
  const [shareTarget, setShareTarget] = useState<Bookmark | null>(null);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editingNoteDraft, setEditingNoteDraft] = useState('');

  // Free Voice offline chapter downloads & Data Saver
  const [offlineSummary, setOfflineSummary] = useState<OfflineVoiceSummary | null>(null);
  const [chapterDownloadState, setChapterDownloadState] = useState<{
    chapterId: string;
    completed: number;
    total: number;
    bytes: number;
  } | null>(null);
  const [chapterDownloadError, setChapterDownloadError] = useState<string | null>(null);
  const chapterDownloadAbortRef = useRef<AbortController | null>(null);
  const [bookDownloadState, setBookDownloadState] = useState<{
    bookId: string;
    chapterNumber: number;
    totalChapters: number;
    completedClips: number;
    totalClips: number;
    bytes: number;
  } | null>(null);
  const bookDownloadAbortRef = useRef<AbortController | null>(null);

  const activeSentenceRef = useRef<HTMLSpanElement | null>(null);
  const transcriptContainerRef = useRef<HTMLDivElement | null>(null);
  const transcriptProseRef = useRef<HTMLDivElement | null>(null);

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
      chapterDownloadAbortRef.current?.abort();
      bookDownloadAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (book?.sourceType === 'audio' && activeTab === 'transcript') {
      setActiveTab('notes');
    } else if (book?.sourceType === 'tts' && activeTab === 'notes' && bookBookmarks.length === 0) {
      setActiveTab('transcript');
    }
    setSelectMode(false);
    setRangeStartIdx(null);
    setRangeEndIdx(null);
    setNativeHighlightText('');
    setComposerOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book?.id]);

  // Clear transcript range when switching chapter
  useEffect(() => {
    setRangeStartIdx(null);
    setRangeEndIdx(null);
    setNativeHighlightText('');
  }, [chapterIndex]);

  useEffect(() => {
    if (!autoScrollTranscript || activeTab !== 'transcript' || selectMode) return;
    if (activeSentenceRef.current && transcriptContainerRef.current) {
      activeSentenceRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [sentenceIndex, chapterIndex, autoScrollTranscript, activeTab, selectMode]);

  // Capture native browser text drag/selection inside the Read Along prose
  useEffect(() => {
    if (activeTab !== 'transcript' || selectMode) {
      setNativeHighlightText('');
      return;
    }
    const handleSelectionChange = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !transcriptProseRef.current) {
        setNativeHighlightText('');
        return;
      }
      const anchorNode = sel.anchorNode;
      const focusNode = sel.focusNode;
      if (
        !anchorNode ||
        !focusNode ||
        !transcriptProseRef.current.contains(anchorNode) ||
        !transcriptProseRef.current.contains(focusNode)
      ) {
        setNativeHighlightText('');
        return;
      }
      const cleaned = sel.toString().replace(/\s+/g, ' ').trim();
      setNativeHighlightText(cleaned.length >= 4 ? cleaned : '');
    };
    document.addEventListener('selectionchange', handleSelectionChange);
    return () => document.removeEventListener('selectionchange', handleSelectionChange);
  }, [activeTab, selectMode]);

  const paragraphsWithSpans = useMemo(() => {
    const map = new Map<number, SentenceSpan[]>();
    chapterSentences.forEach((s) => {
      const arr = map.get(s.paragraphIndex) ?? [];
      arr.push(s);
      map.set(s.paragraphIndex, arr);
    });
    return Array.from(map.entries()).sort((a, b) => a[0] - b[0]);
  }, [chapterSentences]);

  const currentParagraphSpans = useMemo(() => {
    const cur = chapterSentences[sentenceIndex];
    if (!cur) return [];
    return chapterSentences.filter((s) => s.paragraphIndex === cur.paragraphIndex);
  }, [chapterSentences, sentenceIndex]);

  const selectedRangeInfo = useMemo(() => {
    if (rangeStartIdx === null || chapterSentences.length === 0) return null;
    const rawEnd = rangeEndIdx ?? rangeStartIdx;
    const startIdx = Math.max(0, Math.min(rangeStartIdx, rawEnd));
    const endIdx = Math.min(chapterSentences.length - 1, Math.max(rangeStartIdx, rawEnd));
    const spans = chapterSentences.slice(startIdx, endIdx + 1);
    if (spans.length === 0) return null;

    const parts: string[] = [];
    let currentParaIdx = spans[0].paragraphIndex;
    let paraSentences: string[] = [];
    spans.forEach((s) => {
      if (s.paragraphIndex !== currentParaIdx) {
        parts.push(paraSentences.join(' '));
        paraSentences = [s.text];
        currentParaIdx = s.paragraphIndex;
      } else {
        paraSentences.push(s.text);
      }
    });
    if (paraSentences.length > 0) parts.push(paraSentences.join(' '));

    const text = parts.join('\n\n');
    const first = spans[0];
    const last = spans[spans.length - 1];
    return {
      startIdx,
      endIdx,
      text,
      wordCount: countWords(text),
      startTimeSec: first.estimatedStartSec,
      endTimeSec: last.estimatedStartSec + last.estimatedDurationSec,
    };
  }, [chapterSentences, rangeEndIdx, rangeStartIdx]);

  if (!book) {
    return (
      <div className="mx-auto max-w-xl px-4 py-20 text-center">
        <div className="folio-card rounded-2xl bg-[#fcfbf8] p-8 sm:p-10 dark:bg-[#191e1b]">
          <h1 className="font-display text-3xl font-semibold text-[#121614] dark:text-[#eae7e0]">
            Nothing playing yet
          </h1>
          <p className="mt-2.5 text-sm sm:text-base text-[#49524b] dark:text-[#a4aba5]">
            Choose a book from your shelf or import an EPUB, PDF, link, or audio file to open the listening studio.
          </p>
          <div className="mt-7 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={onBackToLibrary}
              className="folio-btn min-h-[44px] rounded-xl border-[#b0a99b] bg-[#f1ede4] px-5 py-2.5 text-sm font-semibold text-[#121614] hover:bg-[#e7e1d5] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#eae7e0] cursor-pointer whitespace-nowrap"
            >
              Open Shelf
            </button>
            <button
              type="button"
              onClick={onOpenImport}
              className="folio-btn min-h-[44px] rounded-xl border-transparent bg-[#1a3b2b] px-6 py-2.5 text-sm font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:border-transparent dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer whitespace-nowrap"
            >
              Import Book
            </button>
          </div>
        </div>
      </div>
    );
  }

  const chapterList = chapters.length > 0 ? chapters : book.chapters;
  const chapter = chapterList[chapterIndex] ?? chapterList[0];
  const displayTitle = formatCleanBookTitle(book.title, book.author);
  const chapterDisplay = formatChapterDisplay(
    chapter?.number ?? chapterIndex + 1,
    chapter?.title,
    chapterList.length
  );

  const pct =
    chapterDuration > 0
      ? Math.min(100, Math.max(0, (currentTime / chapterDuration) * 100))
      : 0;
  const remainingSec = Math.max(0, chapterDuration - currentTime);

  const fontSizeClass =
    transcriptSize === 'sm'
      ? 'text-[17px] leading-[1.78]'
      : transcriptSize === 'lg'
      ? 'text-[22px] leading-[1.82]'
      : 'text-[19px] leading-[1.82]';

  const handleSelectComposerScope = (scope: ComposerScope) => {
    setComposerScope(scope);
    if (scope === 'custom') {
      const seed =
        book.sourceType === 'tts'
          ? currentParagraphSpans.map((s) => s.text).join(' ') ||
            chapterSentences[sentenceIndex]?.text ||
            ''
          : '';
      if (!customExcerptDraft.trim() && seed) {
        setCustomExcerptDraft(seed);
      }
    }
  };

  const handleSaveBookmark = (e: React.FormEvent) => {
    e.preventDefault();
    if (
      composerScope === 'paragraph' &&
      book.sourceType === 'tts' &&
      currentParagraphSpans.length > 0
    ) {
      const first = currentParagraphSpans[0];
      const last = currentParagraphSpans[currentParagraphSpans.length - 1];
      onAddBookmark({
        note: noteDraft.trim(),
        excerpt: currentParagraphSpans.map((s) => s.text).join(' '),
        chapterIndex,
        sentenceIndex: first.index,
        endSentenceIndex: last.index,
        timeSeconds: first.estimatedStartSec,
        endTimeSeconds: last.estimatedStartSec + last.estimatedDurationSec,
      });
    } else if (composerScope === 'custom') {
      onAddBookmark({
        note: noteDraft.trim(),
        excerpt: customExcerptDraft.trim(),
        chapterIndex,
        sentenceIndex: book.sourceType === 'tts' ? sentenceIndex : undefined,
        timeSeconds: currentTime,
      });
      setCustomExcerptDraft('');
      setComposerScope(book.sourceType === 'tts' ? 'sentence' : 'custom');
    } else {
      onAddBookmark({
        note: noteDraft.trim(),
      });
    }

    setNoteDraft('');
    setSavedFlash(true);
    window.setTimeout(() => {
      setSavedFlash(false);
      setComposerOpen(false);
    }, 1400);
  };

  const handleSentenceInteraction = (spanIndex: number) => {
    if (!selectMode) {
      onJumpToSentence(chapterIndex, spanIndex);
      return;
    }

    if (rangeStartIdx === null) {
      setRangeStartIdx(spanIndex);
      setRangeEndIdx(spanIndex);
    } else if (rangeStartIdx === spanIndex && rangeEndIdx === spanIndex) {
      setRangeStartIdx(null);
      setRangeEndIdx(null);
    } else if (rangeEndIdx !== null && rangeEndIdx !== rangeStartIdx) {
      setRangeStartIdx(spanIndex);
      setRangeEndIdx(spanIndex);
    } else {
      setRangeEndIdx(spanIndex);
    }
  };

  const handleSelectCurrentParagraph = () => {
    if (currentParagraphSpans.length === 0) return;
    setSelectMode(true);
    setRangeStartIdx(currentParagraphSpans[0].index);
    setRangeEndIdx(currentParagraphSpans[currentParagraphSpans.length - 1].index);
  };

  const handleExpandSelectionOneSentence = () => {
    if (chapterSentences.length === 0) return;
    if (rangeStartIdx === null) {
      setRangeStartIdx(sentenceIndex);
      setRangeEndIdx(Math.min(chapterSentences.length - 1, sentenceIndex + 1));
      return;
    }
    const minIdx = Math.min(rangeStartIdx, rangeEndIdx ?? rangeStartIdx);
    const maxIdx = Math.max(rangeStartIdx, rangeEndIdx ?? rangeStartIdx);
    setRangeStartIdx(minIdx);
    setRangeEndIdx(Math.min(chapterSentences.length - 1, maxIdx + 1));
  };

  const handleSelectEntireChapter = () => {
    if (chapterSentences.length === 0) return;
    setSelectMode(true);
    setRangeStartIdx(0);
    setRangeEndIdx(chapterSentences.length - 1);
  };

  const handleSaveRangeBookmark = () => {
    if (!selectedRangeInfo) return;
    onAddBookmark({
      note: passageNoteDraft.trim(),
      excerpt: selectedRangeInfo.text,
      chapterIndex,
      sentenceIndex: selectedRangeInfo.startIdx,
      endSentenceIndex: selectedRangeInfo.endIdx,
      timeSeconds: selectedRangeInfo.startTimeSec,
      endTimeSeconds: selectedRangeInfo.endTimeSec,
    });
    setPassageNoteDraft('');
    setRangeStartIdx(null);
    setRangeEndIdx(null);
    setSelectMode(false);
  };

  const handleSaveNativeHighlight = () => {
    if (!nativeHighlightText) return;
    onAddBookmark({
      note: '',
      excerpt: nativeHighlightText,
      chapterIndex,
      sentenceIndex,
      timeSeconds: currentTime,
    });
    window.getSelection()?.removeAllRanges();
    setNativeHighlightText('');
  };

  // Free voice offline state
  const isFreeVoiceBook =
    book.sourceType === 'tts' && voiceConfig?.voiceEngine === 'browser' && Boolean(chapter);
  const freeVoiceId = voiceConfig?.voiceProfileId || 'clara-us';
  const freePitch = voiceConfig?.voicePitch ?? 1;
  const chOfflineId = buildOfflineChapterId(book.id, chapterIndex, freeVoiceId, freePitch);
  const savedMeta = offlineSummary?.chaptersById.get(chOfflineId);
  const bookStats = getBookOfflineStats(
    offlineSummary,
    book.id,
    chapterList,
    freeVoiceId,
    freePitch
  );
  const isDownloadingThis = chapterDownloadState?.chapterId === chOfflineId;
  const isDownloadingBook = bookDownloadState?.bookId === book.id;
  const offlineOnlyOn = offlineSummary?.offlineOnly ?? false;
  const chProgressPct =
    isDownloadingThis && chapterDownloadState && chapterDownloadState.total > 0
      ? Math.round((chapterDownloadState.completed / chapterDownloadState.total) * 100)
      : 0;
  const bookProgressPct =
    isDownloadingBook && bookDownloadState && bookDownloadState.totalClips > 0
      ? Math.round((bookDownloadState.completedClips / bookDownloadState.totalClips) * 100)
      : 0;

  const handleStartDownload = async () => {
    if (!chapter) return;
    setChapterDownloadError(null);
    chapterDownloadAbortRef.current?.abort();
    const controller = new AbortController();
    chapterDownloadAbortRef.current = controller;
    setChapterDownloadState({
      chapterId: chOfflineId,
      completed: 0,
      total: 1,
      bytes: 0,
    });
    try {
      const meta = await downloadChapterWithFreeVoice({
        bookId: book.id,
        chapterIndex,
        chapterTitle: chapterDisplay.cleanTitle,
        chapter,
        voiceId: freeVoiceId,
        pitch: freePitch,
        signal: controller.signal,
        onProgress: (completed, total, bytes) => {
          setChapterDownloadState({
            chapterId: chOfflineId,
            completed,
            total,
            bytes,
          });
        },
      });
      onNotice?.(
        `Chapter saved offline (${formatVoiceBytes(meta.sizeBytes)}) — 0 data to replay.`
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setChapterDownloadError(null);
      } else {
        setChapterDownloadError(
          err instanceof Error ? err.message : 'Could not download this chapter right now.'
        );
      }
    } finally {
      if (chapterDownloadAbortRef.current === controller) {
        chapterDownloadAbortRef.current = null;
        setChapterDownloadState(null);
      }
    }
  };

  const handleStartBookDownload = async () => {
    setChapterDownloadError(null);
    chapterDownloadAbortRef.current?.abort();
    bookDownloadAbortRef.current?.abort();
    const controller = new AbortController();
    bookDownloadAbortRef.current = controller;
    setBookDownloadState({
      bookId: book.id,
      chapterNumber: 1,
      totalChapters: chapterList.length,
      completedClips: 0,
      totalClips: 1,
      bytes: 0,
    });
    try {
      const res = await downloadBookWithFreeVoice({
        bookId: book.id,
        chapters: chapterList,
        voiceId: freeVoiceId,
        pitch: freePitch,
        signal: controller.signal,
        onProgress: (info) => {
          setBookDownloadState({
            bookId: book.id,
            chapterNumber: info.chapterNumber,
            totalChapters: info.totalChapters,
            completedClips: info.completedClips,
            totalClips: info.totalClips,
            bytes: info.bytesSaved,
          });
        },
      });
      onNotice?.(
        `Full book saved offline (${formatVoiceBytes(res.totalBytes)}) — 0 data to replay.`
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setChapterDownloadError(null);
      } else {
        setChapterDownloadError(
          err instanceof Error ? err.message : 'Could not download the full book right now.'
        );
      }
    } finally {
      if (bookDownloadAbortRef.current === controller) {
        bookDownloadAbortRef.current = null;
        setBookDownloadState(null);
      }
    }
  };

  const handleCancelDownload = () => {
    chapterDownloadAbortRef.current?.abort();
    chapterDownloadAbortRef.current = null;
    setChapterDownloadState(null);
    bookDownloadAbortRef.current?.abort();
    bookDownloadAbortRef.current = null;
    setBookDownloadState(null);
  };

  const handleRemoveOffline = async () => {
    setChapterDownloadError(null);
    await deleteOfflineChapter(book.id, chapterIndex, freeVoiceId, freePitch);
    onNotice?.('Removed offline chapter audio from this device.');
  };

  const handleRemoveBookOffline = async () => {
    setChapterDownloadError(null);
    await deleteOfflineBook(book.id, freeVoiceId, freePitch);
    onNotice?.('Removed all offline audio for this book from this device.');
  };

  const showSubtitleChapter =
    book.sourceType === 'tts' &&
    chapterDisplay.hasCustomTitle &&
    chapterDisplay.cleanTitle.toLowerCase() !== displayTitle.toLowerCase();

  return (
    <div className="mx-auto max-w-6xl px-4 py-5 sm:px-8 sm:py-7 space-y-5">
      {/* Slim Studio Navigation Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onBackToLibrary}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#cfc9bb] bg-[#fcfbf8] px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#121614] hover:bg-[#f0ece3] dark:border-[#2c322e] dark:bg-[#191e1b] dark:text-[#eae7e0] dark:hover:bg-[#232925] cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          >
            <ChevronLeft className="h-[18px] w-[18px]" strokeWidth={2.4} />
            Library
          </button>

          {onOpenReader && book.sourceType === 'tts' && (
            <button
              type="button"
              onClick={onOpenReader}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#cfc9bb] bg-[#fcfbf8] px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#121614] hover:bg-[#f0ece3] dark:border-[#2c322e] dark:bg-[#191e1b] dark:text-[#eae7e0] dark:hover:bg-[#232925] cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              <BookOpen className="h-4 w-4 shrink-0" strokeWidth={2.3} />
              Read Book
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenVoices}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[#8fae9a] bg-[#e2ece5] px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#163626] hover:bg-[#d5e3d9] dark:border-[#2e3d33] dark:bg-[#1d2922] dark:text-[#b8cfc0] dark:hover:bg-[#24342a] cursor-pointer whitespace-nowrap shrink-0 transition-colors"
        >
          <Sliders className="h-4 w-4 shrink-0" strokeWidth={2.35} />
          <span>{activeVoiceLabel}</span>
        </button>
      </div>

      {/* Main 2-Column Studio */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[360px_minmax(0,1fr)] xl:grid-cols-[380px_minmax(0,1fr)] lg:items-start">
        {/* LEFT: Focused, Uncluttered Audio Console */}
        <section
          aria-label="Player controls"
          className="folio-card rounded-2xl bg-[#fcfbf8] p-6 sm:p-7 dark:bg-[#191e1b] lg:sticky lg:top-[88px]"
        >
          {/* Crisp Framed Artwork + Clean Editorial Metadata */}
          <div className="flex flex-col items-center text-center">
            <div
              className={`overflow-hidden rounded-xl shadow-[0_12px_30px_rgba(18,22,20,0.16)] ring-1 ring-black/10 dark:ring-white/10 ${
                !book.coverUrl?.trim()
                  ? 'w-36 sm:w-44 aspect-[2/3]'
                  : book.sourceType === 'audio'
                  ? 'w-40 sm:w-44 aspect-square'
                  : 'w-36 sm:w-44 aspect-[3/4]'
              }`}
            >
              <CoverArt
                book={book}
                showTitleOnFallback={true}
                aspectClass=""
                objectFit="cover"
                disableZoom={true}
                className="h-full w-full"
              />
            </div>

            <div className="mt-5 w-full space-y-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#5d2833] dark:text-[#d4aeb4] tabular-nums">
                {book.sourceType === 'audio' ? 'Audio Recording' : chapterDisplay.kicker}
                {book.sourceType === 'tts' &&
                  voiceConfig?.voiceEngine === 'browser' &&
                  isPlayingOfflineVoice && (
                    <span className="text-[#1a3b2b] dark:text-[#b8cfc0]">
                      {' '}
                      · Offline (0 data)
                    </span>
                  )}
              </p>

              <h1 className="font-display text-2xl sm:text-[26px] font-semibold leading-[1.18] tracking-tight text-[#121614] dark:text-[#f2efe9] line-clamp-2">
                {displayTitle}
              </h1>

              <p className="text-sm font-medium text-[#49524b] dark:text-[#a4aba5] truncate">
                {book.author}
                {showSubtitleChapter ? ` · ${chapterDisplay.cleanTitle}` : ''}
              </p>
            </div>
          </div>

          {audioError && (
            <p
              role="alert"
              className="mt-4 rounded-xl border border-[#c98e8e] bg-[#f9eded] px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-[#8c2727] dark:border-[#523232] dark:bg-[#2e1e1e] dark:text-[#e4aaaa]"
            >
              {audioError}
            </p>
          )}
          {speechNotice && (
            <p className="mt-4 rounded-xl border border-[#c8a5ad] bg-[#f4e8eb] px-3.5 py-2.5 text-xs sm:text-sm font-medium text-[#5d2833] dark:border-[#49383c] dark:bg-[#2a2224] dark:text-[#dcc0c5]">
              {speechNotice}
            </p>
          )}

          {/* Scrubber */}
          <div className="mt-6">
            <div className="relative flex h-7 items-center">
              <div className="pointer-events-none h-1.5 w-full overflow-hidden rounded-full bg-[#d6d0c3] dark:bg-[#2a302c]">
                <div
                  className="h-full rounded-full bg-[#1a3b2b] dark:bg-[#b8cfc0]"
                  style={{ width: `${pct}%` }}
                />
              </div>
              <input
                type="range"
                min={0}
                max={Math.max(1, chapterDuration)}
                step={1}
                value={Math.min(currentTime, Math.max(1, chapterDuration))}
                onChange={(e) => onSeekToSeconds(Number(e.target.value))}
                aria-label="Seek position"
                className="folio-range absolute inset-0 w-full"
              />
            </div>
            <div className="mt-1 flex items-center justify-between text-xs font-semibold text-[#5a635c] dark:text-[#98a19a] tabular-nums">
              <span>{formatDuration(currentTime)}</span>
              <span>-{formatDuration(remainingSec)}</span>
            </div>
          </div>

          {/* Primary Transport */}
          <div className="mt-5 flex items-center justify-center gap-2.5 sm:gap-3">
            <button
              type="button"
              disabled={book.sourceType === 'audio' || chapterIndex === 0}
              onClick={() => onSelectChapter(chapterIndex - 1)}
              aria-label="Previous chapter"
              className="flex h-11 w-11 items-center justify-center rounded-xl text-[#353d37] hover:bg-[#efece4] disabled:opacity-30 dark:text-[#d5d8d3] dark:hover:bg-[#242926] cursor-pointer transition-colors"
            >
              <SkipBack className="h-5 w-5" strokeWidth={2.3} />
            </button>

            <button
              type="button"
              onClick={() => onSkipBy(-15)}
              aria-label="Skip back 15 seconds"
              className="flex h-11 w-11 flex-col items-center justify-center rounded-xl text-[#121614] hover:bg-[#efece4] dark:text-[#eae7e0] dark:hover:bg-[#242926] cursor-pointer transition-colors"
            >
              <RotateCcw className="h-[19px] w-[19px]" strokeWidth={2.3} />
              <span className="text-[10px] font-bold leading-none mt-0.5 tabular-nums">15</span>
            </button>

            <button
              type="button"
              disabled={isLoadingAudio}
              onClick={onTogglePlay}
              aria-label={
                isBuffering ? 'Loading audio — tap to pause' : isPlaying ? 'Pause' : 'Play'
              }
              className="folio-btn flex h-16 w-16 items-center justify-center rounded-full border-transparent bg-[#1a3b2b] text-[#fcfbf8] shadow-sm hover:bg-[#122a1e] disabled:opacity-60 dark:border-transparent dark:bg-[#b8cfc0] dark:text-[#141f19] dark:hover:bg-[#a6c2af] cursor-pointer"
            >
              {isBuffering ? (
                <Loader2 className="h-7 w-7 animate-spin" strokeWidth={2.4} />
              ) : isPlaying ? (
                <Pause className="h-7 w-7 fill-current" strokeWidth={2.4} />
              ) : (
                <Play className="h-7 w-7 fill-current ml-0.5" strokeWidth={2.4} />
              )}
            </button>

            <button
              type="button"
              onClick={() => onSkipBy(15)}
              aria-label="Skip forward 15 seconds"
              className="flex h-11 w-11 flex-col items-center justify-center rounded-xl text-[#121614] hover:bg-[#efece4] dark:text-[#eae7e0] dark:hover:bg-[#242926] cursor-pointer transition-colors"
            >
              <RotateCw className="h-[19px] w-[19px]" strokeWidth={2.3} />
              <span className="text-[10px] font-bold leading-none mt-0.5 tabular-nums">15</span>
            </button>

            <button
              type="button"
              disabled={book.sourceType === 'audio' || chapterIndex >= chapterList.length - 1}
              onClick={() => onSelectChapter(chapterIndex + 1)}
              aria-label="Next chapter"
              className="flex h-11 w-11 items-center justify-center rounded-xl text-[#353d37] hover:bg-[#efece4] disabled:opacity-30 dark:text-[#d5d8d3] dark:hover:bg-[#242926] cursor-pointer transition-colors"
            >
              <SkipForward className="h-5 w-5" strokeWidth={2.3} />
            </button>
          </div>

          {/* Book Reading Volume Control (0%–250% with clean limiter boost) */}
          {onChangeAudioVolume && (
            <div className="mt-5 flex items-center gap-2.5 px-1">
              <button
                type="button"
                onClick={() => onChangeAudioVolume(audioVolume > 0 ? 0 : 1)}
                aria-label={audioVolume > 0 ? 'Mute book volume' : 'Unmute book volume'}
                title={audioVolume > 0 ? 'Mute' : 'Unmute'}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#49524b] hover:bg-[#efece4] hover:text-[#121614] dark:text-[#a4aba5] dark:hover:bg-[#242926] dark:hover:text-[#eae7e0] cursor-pointer transition-colors"
              >
                {audioVolume <= 0.01 ? (
                  <VolumeX className="h-4 w-4" strokeWidth={2.2} />
                ) : audioVolume < 0.8 ? (
                  <Volume1 className="h-4 w-4" strokeWidth={2.2} />
                ) : (
                  <Volume2 className="h-4 w-4" strokeWidth={2.2} />
                )}
              </button>
              <div className="relative flex h-6 flex-1 items-center">
                <div className="pointer-events-none h-1.5 w-full overflow-hidden rounded-full bg-[#d6d0c3] dark:bg-[#2a302c]">
                  <div
                    className={`h-full rounded-full transition-[width] duration-75 ${
                      audioVolume > 1
                        ? 'bg-[#2a6b49] dark:bg-[#93c9aa]'
                        : 'bg-[#1a3b2b] dark:bg-[#b8cfc0]'
                    }`}
                    style={{ width: `${Math.min(100, Math.max(0, (audioVolume / 2.5) * 100))}%` }}
                  />
                </div>
                <input
                  type="range"
                  min={0}
                  max={2.5}
                  step={0.05}
                  value={Math.max(0, Math.min(2.5, audioVolume))}
                  onChange={(e) => onChangeAudioVolume(Number(e.target.value))}
                  aria-label="Book reading volume"
                  className="folio-range absolute inset-0 w-full"
                />
              </div>
              <span
                className={`w-11 shrink-0 text-right text-xs font-semibold tabular-nums ${
                  audioVolume > 1
                    ? 'text-[#1a5235] dark:text-[#93c9aa]'
                    : 'text-[#5a635c] dark:text-[#98a19a]'
                }`}
              >
                {Math.round(audioVolume * 100)}%
              </span>
            </div>
          )}

          {/* Slim Compact Utility Row: Speed · Sleep · Bookmark */}
          <div className="mt-4 grid grid-cols-3 gap-2 border-t border-[#e0dad0] pt-4 dark:border-[#2a302c]">
            <label className="flex flex-col items-center justify-center rounded-xl px-2 py-2 hover:bg-[#f2eee5] dark:hover:bg-[#222723] cursor-pointer transition-colors">
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#5a635c] dark:text-[#98a19a]">
                <Gauge className="h-3.5 w-3.5" strokeWidth={2.3} />
                Speed
              </span>
              <select
                aria-label="Speed"
                value={playbackRate}
                onChange={(e) => onChangeRate(Number(e.target.value))}
                className="mt-0.5 w-full bg-transparent text-center text-sm font-semibold text-[#121614] dark:text-[#eae7e0] tabular-nums focus:outline-none cursor-pointer"
              >
                {SPEED_OPTIONS.map((spd) => (
                  <option key={spd} value={spd}>
                    {spd % 1 === 0 ? `${spd}.0` : String(spd)}×
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col items-center justify-center rounded-xl px-2 py-2 hover:bg-[#f2eee5] dark:hover:bg-[#222723] cursor-pointer transition-colors">
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#5a635c] dark:text-[#98a19a]">
                <Clock className="h-3.5 w-3.5" strokeWidth={2.3} />
                Sleep
              </span>
              <select
                aria-label="Sleep"
                value={sleepOption}
                onChange={(e) => onChangeSleepOption(e.target.value as SleepTimerOption)}
                className="mt-0.5 w-full bg-transparent text-center text-sm font-semibold text-[#121614] dark:text-[#eae7e0] tabular-nums focus:outline-none cursor-pointer"
              >
                {SLEEP_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {sleepRemainingSec !== null && opt.id === sleepOption
                      ? formatDuration(sleepRemainingSec)
                      : opt.label}
                  </option>
                ))}
              </select>
            </label>

            <button
              type="button"
              onClick={() => setComposerOpen((v) => !v)}
              aria-expanded={composerOpen}
              className={`flex flex-col items-center justify-center rounded-xl px-2 py-2 cursor-pointer transition-colors ${
                composerOpen || savedFlash
                  ? 'bg-[#e2ece5] text-[#163626] dark:bg-[#1f2b24] dark:text-[#b8cfc0]'
                  : 'hover:bg-[#f2eee5] text-[#121614] dark:text-[#eae7e0] dark:hover:bg-[#222723]'
              }`}
            >
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#5a635c] dark:text-[#98a19a]">
                {savedFlash ? (
                  <Check className="h-3.5 w-3.5 text-[#1a3b2b] dark:text-[#b8cfc0]" strokeWidth={2.5} />
                ) : (
                  <BookmarkPlus className="h-3.5 w-3.5" strokeWidth={2.3} />
                )}
                Bookmark
              </span>
              <span className="mt-0.5 text-sm font-semibold tabular-nums">
                {savedFlash ? 'Saved' : formatDuration(currentTime)}
              </span>
            </button>
          </div>

          {/* Expandable Inline Bookmark Composer (keeps console compact unless opened) */}
          {composerOpen && (
            <form
              onSubmit={handleSaveBookmark}
              className="mt-3 space-y-2.5 border-t border-[#e0dad0] pt-3.5 dark:border-[#2a302c]"
            >
              <div className="flex items-center justify-between gap-2">
                {book.sourceType === 'tts' ? (
                  <div className="inline-flex items-center gap-1 rounded-lg bg-[#efece4] p-0.5 text-xs font-semibold dark:bg-[#141715]">
                    {(
                      [
                        { id: 'sentence', label: 'Line' },
                        { id: 'paragraph', label: 'Paragraph' },
                        { id: 'custom', label: 'Custom' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handleSelectComposerScope(opt.id)}
                        className={`rounded-md px-2.5 py-1 cursor-pointer transition-colors whitespace-nowrap ${
                          composerScope === opt.id
                            ? 'bg-[#1a3b2b] text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                            : 'text-[#49524b] hover:text-[#121614] dark:text-[#a4aba5]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      setComposerScope((s) => (s === 'custom' ? 'sentence' : 'custom'))
                    }
                    className="text-xs font-semibold text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer"
                  >
                    {composerScope === 'custom' ? 'Hide Quote Box' : '+ Add Quote Text'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setComposerOpen(false)}
                  aria-label="Close bookmark composer"
                  className="p-1 text-[#5a635c] hover:text-[#121614] dark:text-[#98a19a] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {composerScope === 'custom' && (
                <textarea
                  rows={2}
                  value={customExcerptDraft}
                  onChange={(e) => setCustomExcerptDraft(e.target.value)}
                  placeholder="Type or edit passage quote..."
                  className="w-full resize-y rounded-xl border border-[#cfc9bb] bg-[#f6f3ec] px-3 py-2 font-editorial text-sm leading-relaxed text-[#121614] placeholder:text-[#636b64] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0]"
                />
              )}

              <div className="flex gap-2">
                <input
                  type="text"
                  value={noteDraft}
                  onChange={(e) => setNoteDraft(e.target.value)}
                  placeholder="Note (optional)..."
                  className="min-w-0 flex-1 rounded-xl border border-[#cfc9bb] bg-[#f6f3ec] px-3 py-2 text-sm font-medium text-[#121614] placeholder:text-[#636b64] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0]"
                />
                <button
                  type="submit"
                  className="folio-btn inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border-transparent bg-[#1a3b2b] px-4 py-1.5 text-sm font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:bg-[#b8cfc0] dark:text-[#141f19] shrink-0 cursor-pointer whitespace-nowrap"
                >
                  Save
                </button>
              </div>
            </form>
          )}

          {/* Hairline Offline Strip (Free Neural Voice) */}
          {isFreeVoiceBook && (
            <div className="mt-4 border-t border-[#e0dad0] pt-4 dark:border-[#2a302c] space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-[#49524b] dark:text-[#a4aba5] tabular-nums">
                  <HardDrive
                    className={`h-3.5 w-3.5 shrink-0 ${
                      savedMeta || bookStats.isFullBookSaved
                        ? 'text-[#1a3b2b] dark:text-[#b8cfc0]'
                        : 'text-[#6c756e] dark:text-[#8d968f]'
                    }`}
                    strokeWidth={2.2}
                  />
                  <span className="truncate">
                    {isDownloadingBook && bookDownloadState
                      ? `Saving book ch ${bookDownloadState.chapterNumber}/${bookDownloadState.totalChapters} (${bookProgressPct}%)`
                      : isDownloadingThis && chapterDownloadState
                      ? `Saving ch ${chapterDownloadState.completed}/${chapterDownloadState.total} (${chProgressPct}%)`
                      : bookStats.isFullBookSaved
                      ? `Full book offline (${formatVoiceBytes(bookStats.totalBytes)})`
                      : savedMeta
                      ? `Chapter offline (${formatVoiceBytes(savedMeta.sizeBytes)})`
                      : 'Offline · 0 data'}
                  </span>
                </span>

                <button
                  type="button"
                  onClick={() => setFreeVoiceOfflineOnly(!offlineOnlyOn)}
                  aria-pressed={offlineOnlyOn}
                  className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                    offlineOnlyOn
                      ? 'bg-[#1a3b2b] text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                      : 'text-[#49524b] hover:bg-[#efece4] dark:text-[#a4aba5] dark:hover:bg-[#242926]'
                  }`}
                >
                  <WifiOff className="h-3.5 w-3.5" strokeWidth={2.3} />
                  {offlineOnlyOn ? 'Offline On' : 'Offline Only'}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {isDownloadingThis || isDownloadingBook ? (
                  <button
                    type="button"
                    onClick={handleCancelDownload}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#c8a5ad] bg-[#f4e8eb] px-3 py-1 text-xs font-semibold text-[#5d2833] cursor-pointer whitespace-nowrap"
                  >
                    <X className="h-3.5 w-3.5" strokeWidth={2.4} />
                    Cancel
                  </button>
                ) : (
                  <>
                    {savedMeta ? (
                      <button
                        type="button"
                        onClick={() => void handleRemoveOffline()}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#cfc9bb] px-2.5 py-1 text-xs font-semibold text-[#5d2833] hover:bg-[#f4e8eb] dark:border-[#353c37] dark:text-[#d4aeb4] dark:hover:bg-[#2a2224] cursor-pointer whitespace-nowrap"
                      >
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={2.2} />
                        Remove Ch
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleStartDownload()}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#cfc9bb] bg-[#f3efe6] px-3 py-1 text-xs font-semibold text-[#121614] hover:bg-[#e8e3d6] dark:border-[#353c37] dark:bg-[#222723] dark:text-[#eae7e0] dark:hover:bg-[#2a312c] cursor-pointer whitespace-nowrap"
                      >
                        <Download className="h-3.5 w-3.5" strokeWidth={2.3} />
                        Download Ch
                      </button>
                    )}

                    {chapterList.length > 1 &&
                      (bookStats.isFullBookSaved ? (
                        <button
                          type="button"
                          onClick={() => void handleRemoveBookOffline()}
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#c8a5ad] px-2.5 py-1 text-xs font-semibold text-[#5d2833] hover:bg-[#f4e8eb] dark:border-[#3e3134] dark:text-[#d4aeb4] cursor-pointer whitespace-nowrap"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={2.2} />
                          Remove Book
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleStartBookDownload()}
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[#1a3b2b] px-3 py-1 text-xs font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer whitespace-nowrap tabular-nums"
                        >
                          <Download className="h-3.5 w-3.5" strokeWidth={2.3} />
                          {bookStats.savedCount > 0
                            ? `Rest (${bookStats.totalCount - bookStats.savedCount} ch)`
                            : `Full Book (${bookStats.totalCount} ch)`}
                        </button>
                      ))}
                  </>
                )}
              </div>

              {(isDownloadingThis || isDownloadingBook) && (
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#d6d0c3] dark:bg-[#2a302c]">
                  <div
                    className="h-full rounded-full bg-[#1a3b2b] transition-all duration-200 dark:bg-[#b8cfc0]"
                    style={{
                      width: `${Math.max(4, isDownloadingBook ? bookProgressPct : chProgressPct)}%`,
                    }}
                  />
                </div>
              )}

              {chapterDownloadError && (
                <p role="alert" className="text-xs font-medium text-[#8c2727] dark:text-[#e4aaaa]">
                  {chapterDownloadError}
                </p>
              )}
            </div>
          )}
        </section>

        {/* RIGHT: Editorial Reading & Workspace Surface */}
        <section
          aria-label="Transcript, chapters, and bookmarks"
          className="folio-card overflow-hidden rounded-2xl bg-[#fcfbf8] dark:bg-[#191e1b]"
        >
          {/* Clean Underline Tab Bar */}
          <div
            role="tablist"
            className="flex items-center justify-between sm:justify-start sm:gap-6 overflow-x-auto border-b border-[#dfd9cc] px-4 sm:px-7 pt-3 dark:border-[#2a302c]"
          >
            {book.sourceType === 'tts' && (
              <button
                role="tab"
                type="button"
                aria-selected={activeTab === 'transcript'}
                onClick={() => setActiveTab('transcript')}
                className={`relative pb-3.5 text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  activeTab === 'transcript'
                    ? 'text-[#1a3b2b] dark:text-[#b8cfc0]'
                    : 'text-[#5a635c] hover:text-[#121614] dark:text-[#98a19a] dark:hover:text-[#eae7e0]'
                }`}
              >
                Read Along
                {activeTab === 'transcript' && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-[2.5px] rounded-full bg-[#1a3b2b] dark:bg-[#b8cfc0]"
                  />
                )}
              </button>
            )}

            <button
              role="tab"
              type="button"
              aria-selected={activeTab === 'chapters'}
              onClick={() => setActiveTab('chapters')}
              className={`relative pb-3.5 text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors tabular-nums ${
                activeTab === 'chapters'
                  ? 'text-[#1a3b2b] dark:text-[#b8cfc0]'
                  : 'text-[#5a635c] hover:text-[#121614] dark:text-[#98a19a] dark:hover:text-[#eae7e0]'
              }`}
            >
              Chapters ({chapterList.length})
              {activeTab === 'chapters' && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 bottom-0 h-[2.5px] rounded-full bg-[#1a3b2b] dark:bg-[#b8cfc0]"
                />
              )}
            </button>

            <button
              role="tab"
              type="button"
              aria-selected={activeTab === 'notes'}
              onClick={() => setActiveTab('notes')}
              className={`relative pb-3.5 text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors tabular-nums ${
                activeTab === 'notes'
                  ? 'text-[#1a3b2b] dark:text-[#b8cfc0]'
                  : 'text-[#5a635c] hover:text-[#121614] dark:text-[#98a19a] dark:hover:text-[#eae7e0]'
              }`}
            >
              Notes ({bookBookmarks.length})
              {activeTab === 'notes' && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 bottom-0 h-[2.5px] rounded-full bg-[#1a3b2b] dark:bg-[#b8cfc0]"
                />
              )}
            </button>

            <button
              role="tab"
              type="button"
              aria-selected={activeTab === 'companion'}
              onClick={() => setActiveTab('companion')}
              className={`relative pb-3.5 text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                activeTab === 'companion'
                  ? 'text-[#1a3b2b] dark:text-[#b8cfc0]'
                  : 'text-[#5a635c] hover:text-[#121614] dark:text-[#98a19a] dark:hover:text-[#eae7e0]'
              }`}
            >
              Companion
              {activeTab === 'companion' && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 bottom-0 h-[2.5px] rounded-full bg-[#1a3b2b] dark:bg-[#b8cfc0]"
                />
              )}
            </button>
          </div>

          {/* Read Along View */}
          {activeTab === 'transcript' && book.sourceType === 'tts' && (
            <div>
              {/* Quiet Secondary Reading Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#e8e3d7] bg-[#f6f3ec] px-5 py-2.5 sm:px-7 dark:border-[#252b27] dark:bg-[#151916]">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectMode((v) => {
                        const next = !v;
                        if (next && rangeStartIdx === null && chapterSentences.length > 0) {
                          setRangeStartIdx(sentenceIndex);
                          setRangeEndIdx(sentenceIndex);
                        }
                        if (!next) {
                          setRangeStartIdx(null);
                          setRangeEndIdx(null);
                        }
                        return next;
                      });
                    }}
                    className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                      selectMode
                        ? 'bg-[#1a3b2b] text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                        : 'bg-[#e2ece5] text-[#163626] hover:bg-[#d5e3d9] dark:bg-[#1f2b24] dark:text-[#b8cfc0]'
                    }`}
                  >
                    <Highlighter className="h-3.5 w-3.5" strokeWidth={2.35} />
                    {selectMode ? 'Selecting' : 'Select Passage'}
                  </button>

                  <button
                    type="button"
                    onClick={onToggleAutoScroll}
                    className={`min-h-[34px] rounded-lg px-2.5 py-1 text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                      autoScrollTranscript
                        ? 'bg-[#eae6dc] text-[#121614] dark:bg-[#232925] dark:text-[#eae7e0]'
                        : 'text-[#5a635c] hover:text-[#121614] dark:text-[#98a19a]'
                    }`}
                  >
                    Follow {autoScrollTranscript ? 'On' : 'Off'}
                  </button>
                </div>

                <div
                  className="inline-flex items-center rounded-lg bg-[#eae6dc] p-0.5 dark:bg-[#212723]"
                  role="group"
                  aria-label="Text size"
                >
                  {(['sm', 'md', 'lg'] as TranscriptSize[]).map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => onChangeTranscriptSize(sz)}
                      className={`h-7 px-2.5 rounded-md text-xs font-semibold uppercase cursor-pointer transition-colors ${
                        transcriptSize === sz
                          ? 'bg-[#fcfbf8] text-[#121614] shadow-xs dark:bg-[#141715] dark:text-[#eae7e0]'
                          : 'text-[#5a635c] hover:text-[#121614] dark:text-[#98a19a]'
                      }`}
                    >
                      {sz}
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-5 sm:p-8 space-y-4">
                {/* Native Text Highlight Action Ribbon */}
                {!selectMode && nativeHighlightText && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#8fae9a] bg-[#e2ece5] px-4 py-3 dark:border-[#b8cfc0]/30 dark:bg-[#1f2b24]">
                    <p className="min-w-0 flex-1 text-xs sm:text-sm font-semibold text-[#121614] dark:text-[#eae7e0] truncate">
                      {countWords(nativeHighlightText)} words: “{nativeHighlightText}”
                    </p>
                    <button
                      type="button"
                      onClick={handleSaveNativeHighlight}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#1a3b2b] px-3.5 py-1.5 text-xs font-semibold text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer shrink-0 whitespace-nowrap"
                    >
                      <BookmarkPlus className="h-4 w-4" strokeWidth={2.35} />
                      Bookmark
                    </button>
                  </div>
                )}

                {/* Interactive Passage Selector Bar */}
                {selectMode && (
                  <div className="rounded-xl border border-[#8fae9a] bg-[#f4f0e7] p-4 space-y-3 dark:border-[#b8cfc0]/25 dark:bg-[#151916]">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-[#1a3b2b] dark:text-[#b8cfc0]">
                          Tap start &amp; end lines to bookmark any passage
                        </p>
                        {selectedRangeInfo && (
                          <p className="mt-0.5 text-xs font-medium text-[#49524b] dark:text-[#a4aba5] tabular-nums">
                            {selectedRangeInfo.endIdx - selectedRangeInfo.startIdx + 1}{' '}
                            {selectedRangeInfo.endIdx === selectedRangeInfo.startIdx
                              ? 'line'
                              : 'lines'}{' '}
                            · {selectedRangeInfo.wordCount} words ·{' '}
                            {formatTimeRange(
                              selectedRangeInfo.startTimeSec,
                              selectedRangeInfo.endTimeSec
                            )}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectMode(false);
                          setRangeStartIdx(null);
                          setRangeEndIdx(null);
                        }}
                        aria-label="Exit passage selection"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#49524b] hover:bg-[#e5e0d4] dark:text-[#a4aba5] dark:hover:bg-[#242926] cursor-pointer"
                      >
                        <X className="h-4 w-4" strokeWidth={2.35} />
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                      <button
                        type="button"
                        onClick={handleSelectCurrentParagraph}
                        className="rounded-lg border border-[#cfc9bb] bg-[#fcfbf8] px-3 py-1.5 text-[#121614] hover:bg-[#ebe6dc] dark:border-[#353c37] dark:bg-[#1e2320] dark:text-[#eae7e0] cursor-pointer"
                      >
                        Full Paragraph
                      </button>
                      <button
                        type="button"
                        onClick={handleExpandSelectionOneSentence}
                        className="rounded-lg border border-[#cfc9bb] bg-[#fcfbf8] px-3 py-1.5 text-[#121614] hover:bg-[#ebe6dc] dark:border-[#353c37] dark:bg-[#1e2320] dark:text-[#eae7e0] cursor-pointer"
                      >
                        + Next Line
                      </button>
                      <button
                        type="button"
                        onClick={handleSelectEntireChapter}
                        className="rounded-lg border border-[#cfc9bb] bg-[#fcfbf8] px-3 py-1.5 text-[#121614] hover:bg-[#ebe6dc] dark:border-[#353c37] dark:bg-[#1e2320] dark:text-[#eae7e0] cursor-pointer"
                      >
                        Whole Chapter
                      </button>
                      {selectedRangeInfo && (
                        <button
                          type="button"
                          onClick={() => {
                            setRangeStartIdx(null);
                            setRangeEndIdx(null);
                          }}
                          className="px-2 py-1 text-[#5a635c] hover:text-[#121614] dark:text-[#a4aba5] cursor-pointer"
                        >
                          Reset
                        </button>
                      )}
                    </div>

                    {selectedRangeInfo && (
                      <div className="flex flex-col sm:flex-row gap-2 pt-1">
                        <input
                          type="text"
                          value={passageNoteDraft}
                          onChange={(e) => setPassageNoteDraft(e.target.value)}
                          placeholder="Note for this passage (optional)..."
                          className="min-w-0 flex-1 rounded-xl border border-[#cfc9bb] bg-[#fcfbf8] px-3.5 py-2 text-sm font-medium text-[#121614] placeholder:text-[#636b64] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0]"
                        />
                        <button
                          type="button"
                          onClick={handleSaveRangeBookmark}
                          className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-xl bg-[#1a3b2b] px-4 py-2 text-sm font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:bg-[#b8cfc0] dark:text-[#141f19] shrink-0 cursor-pointer whitespace-nowrap"
                        >
                          <BookmarkPlus className="h-4 w-4" strokeWidth={2.35} />
                          Save ({selectedRangeInfo.wordCount}w)
                        </button>
                      </div>
                    )}
                  </div>
                )}

                <div
                  ref={transcriptContainerRef}
                  className="folio-scroll max-h-[68vh] overflow-y-auto pr-2"
                >
                  <div className="mx-auto max-w-[64ch]">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#5d2833] dark:text-[#c9a4aa] tabular-nums">
                      {chapterDisplay.kicker}
                    </p>
                    <h2 className="mt-1 font-display text-2xl sm:text-3xl font-semibold text-[#121614] dark:text-[#eae7e0]">
                      {chapterDisplay.cleanTitle}
                    </h2>

                    <div
                      ref={transcriptProseRef}
                      className="mt-6 space-y-5 pb-12 font-editorial text-[#1a1f1c] dark:text-[#e2dfd7]"
                    >
                      {paragraphsWithSpans.map(([pIdx, spans]) => (
                        <p key={pIdx} className={fontSizeClass}>
                          {spans.map((span) => {
                            const isActive = span.index === sentenceIndex;
                            const isInSelectedRange =
                              selectedRangeInfo !== null &&
                              span.index >= selectedRangeInfo.startIdx &&
                              span.index <= selectedRangeInfo.endIdx;
                            return (
                              <span
                                key={span.index}
                                ref={isActive ? activeSentenceRef : undefined}
                                role="button"
                                tabIndex={0}
                                onClick={() => handleSentenceInteraction(span.index)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    handleSentenceInteraction(span.index);
                                  }
                                }}
                                className={`mr-1 cursor-pointer rounded px-1 py-0.5 transition-colors ${
                                  isInSelectedRange
                                    ? 'bg-[#c9ded0] text-[#0d2015] ring-1 ring-[#1a3b2b]/35 dark:bg-[#2a4334] dark:text-[#f5f2eb] dark:ring-[#b8cfc0]/30'
                                    : isActive
                                    ? 'bg-[#dde8e0] text-[#112318] dark:bg-[#24342a] dark:text-[#f0ede6]'
                                    : 'hover:bg-[#ebe6dc] dark:hover:bg-[#232825]'
                                }`}
                              >
                                {span.text}
                              </span>
                            );
                          })}
                        </p>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Chapters View */}
          {activeTab === 'chapters' && (
            <div className="folio-scroll max-h-[68vh] overflow-y-auto p-5 sm:p-7 space-y-2.5">
              {book.sourceType === 'tts' &&
                voiceConfig?.voiceEngine === 'browser' &&
                chapterList.length > 0 && (
                  <div className="mb-3 pb-3 border-b border-[#e5e0d4] dark:border-[#2a302c] space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                      <span className="inline-flex items-center gap-2 text-xs sm:text-sm font-medium text-[#353d37] dark:text-[#b4bbb5] tabular-nums">
                        <HardDrive
                          className={`h-4 w-4 shrink-0 ${
                            bookStats.isFullBookSaved
                              ? 'text-[#1a3b2b] dark:text-[#b8cfc0]'
                              : 'text-[#59635b] dark:text-[#8d968f]'
                          }`}
                          strokeWidth={2.2}
                        />
                        {isDownloadingBook && bookDownloadState
                          ? `Saving chapter ${bookDownloadState.chapterNumber}/${bookDownloadState.totalChapters} (${bookProgressPct}%)`
                          : bookStats.isFullBookSaved
                          ? `Full book offline (${formatVoiceBytes(bookStats.totalBytes)}) · 0 data`
                          : `${bookStats.savedCount}/${bookStats.totalCount} chapters saved offline${
                              bookStats.totalBytes > 0
                                ? ` · ${formatVoiceBytes(bookStats.totalBytes)}`
                                : ''
                            }`}
                      </span>

                      {isDownloadingBook ? (
                        <button
                          type="button"
                          onClick={handleCancelDownload}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#c8a5ad] bg-[#f4e8eb] px-3 py-1 text-xs font-semibold text-[#5d2833] cursor-pointer whitespace-nowrap"
                        >
                          <X className="h-3.5 w-3.5" strokeWidth={2.4} />
                          Cancel
                        </button>
                      ) : bookStats.isFullBookSaved ? (
                        <button
                          type="button"
                          onClick={() => void handleRemoveBookOffline()}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#cfc9bb] px-3 py-1 text-xs font-semibold text-[#5d2833] hover:bg-[#f4e8eb] dark:border-[#353c37] dark:text-[#d4aeb4] cursor-pointer whitespace-nowrap"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={2.2} />
                          Remove Book
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleStartBookDownload()}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#1a3b2b] px-3.5 py-1.5 text-xs font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer whitespace-nowrap"
                        >
                          <Download className="h-3.5 w-3.5" strokeWidth={2.3} />
                          {bookStats.savedCount > 0 ? 'Download Remaining' : 'Download Full Book'}
                        </button>
                      )}
                    </div>

                    {isDownloadingBook && (
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#d6d0c3] dark:bg-[#2a302c]">
                        <div
                          className="h-full rounded-full bg-[#1a3b2b] transition-all duration-200 dark:bg-[#b8cfc0]"
                          style={{ width: `${Math.max(4, bookProgressPct)}%` }}
                        />
                      </div>
                    )}
                  </div>
                )}

              <div className="divide-y divide-[#e8e3d7] dark:divide-[#262c28]">
                {chapterList.map((ch, idx) => {
                  const isCurrent = idx === chapterIndex;
                  const chDisplay = formatChapterDisplay(
                    ch.number ?? idx + 1,
                    ch.title,
                    chapterList.length
                  );
                  const isSaved =
                    book.sourceType === 'tts' &&
                    voiceConfig?.voiceEngine === 'browser' &&
                    offlineSummary?.chaptersById.has(
                      buildOfflineChapterId(
                        book.id,
                        idx,
                        freeVoiceId,
                        freePitch
                      )
                    );
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => {
                        onSelectChapter(idx);
                        if (book.sourceType === 'tts') setActiveTab('transcript');
                      }}
                      className={`flex w-full items-center justify-between gap-4 rounded-xl px-4 py-3.5 text-left transition-colors cursor-pointer ${
                        isCurrent
                          ? 'bg-[#e2ece5] text-[#121614] dark:bg-[#1f2b24] dark:text-[#eae7e0]'
                          : 'text-[#121614] hover:bg-[#f4f0e7] dark:text-[#d5d8d3] dark:hover:bg-[#222723]'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#5a635c] dark:text-[#98a19a] tabular-nums">
                          Chapter {String(ch.number ?? idx + 1).padStart(2, '0')}
                        </p>
                        <p className="text-sm sm:text-base font-semibold truncate">
                          {chDisplay.cleanTitle}
                        </p>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        {isSaved && (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#1a3b2b] dark:text-[#b8cfc0]">
                            <Check className="h-3.5 w-3.5" strokeWidth={2.6} />
                            Offline
                          </span>
                        )}
                        <span className="text-xs sm:text-sm font-medium tabular-nums text-[#5a635c] dark:text-[#98a19a]">
                          {formatDuration(
                            book.sourceType === 'audio' && chapterDuration > 0
                              ? chapterDuration
                              : ch.durationSeconds
                          )}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Notes View — Creative Magazine Editorial Spread */}
          {activeTab === 'notes' && (
            <div className="p-5 sm:p-8 space-y-6">
              {/* Editorial Masthead */}
              <div className="border-t-2 border-[#121614] pt-4 dark:border-[#eae7e0]">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.15em] text-[#5d2833] dark:text-[#d4aeb4] tabular-nums">
                    {chapterDisplay.kicker} · {formatDuration(currentTime)}
                  </p>
                  <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#5a635c] dark:text-[#98a19a] tabular-nums">
                    {bookBookmarks.length}{' '}
                    {bookBookmarks.length === 1 ? 'entry' : 'entries'}
                  </span>
                </div>
                <h2 className="mt-1.5 font-magazine text-[32px] sm:text-[42px] font-black leading-[0.98] tracking-[-0.03em] text-[#121614] dark:text-[#eae7e0]">
                  Field <span className="italic font-bold">Notes</span>
                </h2>
              </div>

              {/* Broadsheet Editorial Note Composer */}
              <form
                onSubmit={handleSaveBookmark}
                className="border-y border-[#c7c0b2] bg-[#f7f4ec]/80 px-4 py-4 sm:px-5 sm:py-5 dark:border-[#2c322e] dark:bg-[#141715]/85 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="player-editorial-note-input"
                    className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#49524b] dark:text-[#a4aba5] tabular-nums"
                  >
                    New note at {formatDuration(currentTime)}
                  </label>
                  {savedFlash && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1a3b2b] dark:text-[#b8cfc0]">
                      <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                      Saved
                    </span>
                  )}
                </div>

                <textarea
                  id="player-editorial-note-input"
                  rows={2}
                  value={noteDraft}
                  onChange={(e) => setNoteDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleSaveBookmark(e as unknown as React.FormEvent);
                    }
                  }}
                  placeholder="Write a bold headline, passing thought, or reflection..."
                  className="w-full resize-none bg-transparent font-magazine text-[24px] sm:text-[29px] font-extrabold leading-[1.12] tracking-[-0.032em] text-[#121614] placeholder:font-semibold placeholder:text-[#7c847d] focus:outline-none dark:text-[#eae7e0] dark:placeholder:text-[#6f7871]"
                />

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <span className="hidden sm:inline text-[11px] font-medium text-[#6c756e] dark:text-[#8d968f]">
                    Press Enter to save · Shift + Enter for new line
                  </span>
                  <button
                    type="submit"
                    className="folio-btn ml-auto inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border-transparent bg-[#1a3b2b] px-4 py-2 text-xs font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer whitespace-nowrap"
                  >
                    <BookmarkPlus className="h-4 w-4" strokeWidth={2.35} />
                    Save Note
                  </button>
                </div>
              </form>

              {bookBookmarks.length === 0 ? (
                <div className="py-10 text-center">
                  <p className="font-magazine text-3xl sm:text-4xl font-extrabold tracking-[-0.038em] text-[#121614] dark:text-[#eae7e0]">
                    The page is wide open.
                  </p>
                  <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[#5a635c] dark:text-[#98a19a]">
                    Jot a thought above or highlight lines in Read Along — every saved note sets like an editorial spread here.
                  </p>
                </div>
              ) : (
                <div className="space-y-6">
                  {/* Lead Feature Note */}
                  {(() => {
                    const lead = bookBookmarks[0];
                    const leadMeta = resolveBookmarkMetadata(lead, book);
                    const leadWords = countWords(lead.excerpt || '');
                    const isEditingLead = editingNoteId === lead.id;
                    const hasCustomNote = Boolean(lead.note.trim());

                    return (
                      <article className="border-b-2 border-[#121614]/20 pb-6 dark:border-[#eae7e0]/20 space-y-3.5">
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-baseline gap-2.5 min-w-0">
                            <span className="font-magazine text-xl sm:text-2xl font-extrabold tracking-[-0.03em] text-[#8a928b] dark:text-[#737c75] tabular-nums leading-none">
                              01
                            </span>
                            <p className="truncate text-[11px] font-semibold uppercase tracking-[0.12em] text-[#5d2833] dark:text-[#d4aeb4] tabular-nums">
                              {leadMeta.compactChapter} · {leadMeta.timeLabel}
                              {leadWords > 0 && ` · ${leadWords}w`}
                            </p>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            {onUpdateBookmarkNote && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingNoteId(lead.id);
                                  setEditingNoteDraft(lead.note);
                                }}
                                aria-label="Edit note"
                                title="Edit note"
                                className="flex h-9 w-9 items-center justify-center rounded-lg text-[#49524b] hover:bg-[#efece4] hover:text-[#121614] dark:text-[#98a19a] dark:hover:bg-[#242926] dark:hover:text-[#eae7e0] cursor-pointer transition-colors"
                              >
                                <Pencil className="h-4 w-4" strokeWidth={2.2} />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setShareTarget(lead)}
                              aria-label="Share note"
                              title="Share note"
                              className="flex h-9 w-9 items-center justify-center rounded-lg text-[#163626] hover:bg-[#e2ece5] dark:text-[#b8cfc0] dark:hover:bg-[#1f2b24] cursor-pointer transition-colors"
                            >
                              <Share2 className="h-[17px] w-[17px]" strokeWidth={2.3} />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteBookmark(lead.id)}
                              aria-label="Delete note"
                              title="Delete note"
                              className="flex h-9 w-9 items-center justify-center rounded-lg text-[#5a635c] hover:bg-[#f9eded] hover:text-[#8f2e2e] dark:text-[#98a19a] dark:hover:bg-[#2e1e1e] dark:hover:text-[#e4aaaa] cursor-pointer transition-colors"
                            >
                              <Trash2 className="h-[17px] w-[17px]" strokeWidth={2.3} />
                            </button>
                          </div>
                        </div>

                        {isEditingLead ? (
                          <div className="space-y-3 pt-1">
                            <textarea
                              rows={3}
                              value={editingNoteDraft}
                              onChange={(e) => setEditingNoteDraft(e.target.value)}
                              autoFocus
                              placeholder="Edit your note..."
                              className="w-full rounded-xl border border-[#cfc9bb] bg-[#f7f4ec] px-3.5 py-2.5 font-magazine text-2xl font-extrabold leading-tight tracking-[-0.025em] text-[#121614] focus:border-[#1a3b2b] focus:outline-none dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0]"
                            />
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  onUpdateBookmarkNote?.(lead.id, editingNoteDraft.trim());
                                  setEditingNoteId(null);
                                  onNotice?.('Note updated');
                                }}
                                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#1a3b2b] px-4 py-1.5 text-xs font-semibold text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer"
                              >
                                <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingNoteId(null)}
                                className="inline-flex min-h-[38px] items-center rounded-xl border border-[#cfc9bb] px-3.5 py-1.5 text-xs font-semibold text-[#49524b] dark:border-[#353c37] dark:text-[#a4aba5] cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onJumpToBookmark(lead)}
                            className="block w-full text-left cursor-pointer group space-y-3"
                          >
                            {hasCustomNote ? (
                              <h3 className="whitespace-pre-line font-magazine text-[28px] sm:text-[38px] font-extrabold leading-[1.06] tracking-[-0.036em] text-[#121614] group-hover:text-[#1a3b2b] dark:text-[#eae7e0] dark:group-hover:text-[#b8cfc0] transition-colors [text-wrap:balance]">
                                {lead.note}
                              </h3>
                            ) : lead.excerpt ? (
                              <blockquote className="whitespace-pre-line font-magazine text-[27px] sm:text-[35px] font-extrabold leading-[1.08] tracking-[-0.034em] text-[#121614] group-hover:text-[#1a3b2b] dark:text-[#eae7e0] dark:group-hover:text-[#b8cfc0] transition-colors [text-wrap:balance]">
                                “{lead.excerpt}”
                              </blockquote>
                            ) : (
                              <h3 className="font-magazine text-[28px] sm:text-[34px] font-extrabold leading-tight tracking-[-0.032em] text-[#121614] dark:text-[#eae7e0]">
                                Marked passage at {leadMeta.timeLabel}
                              </h3>
                            )}

                            {hasCustomNote && lead.excerpt && (
                              <p className="font-editorial italic text-[15px] sm:text-base leading-[1.6] text-[#49524b] dark:text-[#b2b9b3] line-clamp-3">
                                “{lead.excerpt}”
                              </p>
                            )}
                          </button>
                        )}

                        <div className="pt-0.5">
                          <button
                            type="button"
                            onClick={() => onJumpToBookmark(lead)}
                            className="text-xs font-semibold tracking-[0.02em] text-[#1a3b2b] hover:underline underline-offset-4 dark:text-[#b8cfc0] cursor-pointer"
                          >
                            Jump to {leadMeta.timeLabel} →
                          </button>
                        </div>
                      </article>
                    );
                  })()}

                  {/* Secondary Two-Column Broadsheet Grid */}
                  {bookBookmarks.length > 1 && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-5">
                      {bookBookmarks.slice(1).map((bm, idx) => {
                        const bmMeta = resolveBookmarkMetadata(bm, book);
                        const words = countWords(bm.excerpt || '');
                        const entryNum = String(idx + 2).padStart(2, '0');
                        const isEditing = editingNoteId === bm.id;
                        const hasCustomNote = Boolean(bm.note.trim());

                        return (
                          <article
                            key={bm.id}
                            className="flex flex-col justify-between border-b border-[#ddd7c9] pb-5 dark:border-[#262c28] space-y-2.5"
                          >
                            <div className="space-y-2.5">
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-baseline gap-2 min-w-0">
                                  <span className="font-magazine text-base font-extrabold tracking-[-0.03em] text-[#8a928b] dark:text-[#737c75] tabular-nums leading-none">
                                    {entryNum}
                                  </span>
                                  <p className="truncate text-[11px] font-semibold uppercase tracking-[0.11em] text-[#1a3b2b] dark:text-[#b8cfc0] tabular-nums">
                                    {bmMeta.compactChapter} · {bmMeta.timeLabel}
                                    {words > 0 && ` · ${words}w`}
                                  </p>
                                </div>
                                <div className="flex items-center gap-0.5 shrink-0">
                                  {onUpdateBookmarkNote && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingNoteId(bm.id);
                                        setEditingNoteDraft(bm.note);
                                      }}
                                      aria-label="Edit note"
                                      className="flex h-8 w-8 items-center justify-center rounded-lg text-[#49524b] hover:bg-[#efece4] dark:text-[#98a19a] dark:hover:bg-[#242926] cursor-pointer"
                                    >
                                      <Pencil className="h-3.5 w-3.5" strokeWidth={2.2} />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => setShareTarget(bm)}
                                    aria-label="Share note"
                                    className="flex h-8 w-8 items-center justify-center rounded-lg text-[#163626] hover:bg-[#e2ece5] dark:text-[#b8cfc0] dark:hover:bg-[#1f2b24] cursor-pointer"
                                  >
                                    <Share2 className="h-3.5 w-3.5" strokeWidth={2.25} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onDeleteBookmark(bm.id)}
                                    aria-label="Delete note"
                                    className="flex h-8 w-8 items-center justify-center rounded-lg text-[#5a635c] hover:bg-[#f9eded] hover:text-[#8f2e2e] dark:text-[#98a19a] dark:hover:bg-[#2e1e1e] dark:hover:text-[#e4aaaa] cursor-pointer"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" strokeWidth={2.25} />
                                  </button>
                                </div>
                              </div>

                              {isEditing ? (
                                <div className="space-y-2">
                                  <textarea
                                    rows={2}
                                    value={editingNoteDraft}
                                    onChange={(e) => setEditingNoteDraft(e.target.value)}
                                    autoFocus
                                    placeholder="Edit your note..."
                                    className="w-full rounded-xl border border-[#cfc9bb] bg-[#f7f4ec] px-3 py-2 font-magazine text-xl font-extrabold leading-tight tracking-[-0.025em] text-[#121614] focus:border-[#1a3b2b] focus:outline-none dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0]"
                                  />
                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        onUpdateBookmarkNote?.(bm.id, editingNoteDraft.trim());
                                        setEditingNoteId(null);
                                        onNotice?.('Note updated');
                                      }}
                                      className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[#1a3b2b] px-3 py-1 text-xs font-semibold text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer"
                                    >
                                      Save
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingNoteId(null)}
                                      className="inline-flex min-h-[34px] items-center rounded-lg border border-[#cfc9bb] px-2.5 py-1 text-xs font-semibold text-[#49524b] dark:border-[#353c37] dark:text-[#a4aba5] cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => onJumpToBookmark(bm)}
                                  className="block w-full text-left cursor-pointer group space-y-2"
                                >
                                  {hasCustomNote ? (
                                    <h4 className="whitespace-pre-line font-magazine text-[22px] sm:text-[26px] font-extrabold leading-[1.12] tracking-[-0.032em] text-[#121614] group-hover:text-[#1a3b2b] dark:text-[#eae7e0] dark:group-hover:text-[#b8cfc0] transition-colors">
                                      {bm.note}
                                    </h4>
                                  ) : bm.excerpt ? (
                                    <blockquote className="whitespace-pre-line font-magazine text-[21px] sm:text-[24px] font-extrabold leading-[1.15] tracking-[-0.03em] text-[#121614] group-hover:text-[#1a3b2b] dark:text-[#eae7e0] dark:group-hover:text-[#b8cfc0] transition-colors line-clamp-3">
                                      “{bm.excerpt}”
                                    </blockquote>
                                  ) : (
                                    <h4 className="font-magazine text-[22px] font-extrabold tracking-[-0.028em] text-[#121614] dark:text-[#eae7e0]">
                                      Marked moment at {bmMeta.timeLabel}
                                    </h4>
                                  )}

                                  {hasCustomNote && bm.excerpt && (
                                    <p className="font-editorial italic text-[13.5px] leading-relaxed text-[#49524b] dark:text-[#a4aba5] line-clamp-2">
                                      “{bm.excerpt}”
                                    </p>
                                  )}
                                </button>
                              )}
                            </div>

                            <div className="pt-1">
                              <button
                                type="button"
                                onClick={() => onJumpToBookmark(bm)}
                                className="text-[11.5px] font-semibold text-[#5a635c] hover:text-[#1a3b2b] hover:underline underline-offset-4 dark:text-[#98a19a] dark:hover:text-[#b8cfc0] cursor-pointer"
                              >
                                Jump to {bmMeta.timeLabel}
                              </button>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Companion View */}
          {activeTab === 'companion' && (
            <div className="p-5 sm:p-7">
              <BookCompanionPanel
                book={book}
                chapters={chapterList}
                chapterIndex={chapterIndex}
                sentenceIndex={sentenceIndex}
                currentTimeSeconds={currentTime}
                isBookPlaying={isPlaying}
                playbackRate={playbackRate}
                voiceConfig={voiceConfig}
                onPauseBook={() => {
                  if (isPlaying) onTogglePlay();
                }}
                onSaveNote={onAddBookmark}
                onNotice={onNotice}
              />
            </div>
          )}
        </section>
      </div>

      <BookmarkShareModal
        bookmark={shareTarget}
        book={book}
        onClose={() => setShareTarget(null)}
        onNotice={onNotice}
      />
    </div>
  );
}
