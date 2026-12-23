import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  ChevronLeft,
  Clock,
  Highlighter,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Share2,
  SkipBack,
  SkipForward,
  Sliders,
  Trash2,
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
  onJumpToBookmark: (bm: Bookmark) => void;
  onDeleteBookmark: (id: string) => void;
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
  { id: 'chapter', label: 'End of chapter' },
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
  onJumpToBookmark,
  onDeleteBookmark,
  onNotice,
}: NowPlayingViewProps) {
  const [activeTab, setActiveTab] = useState<StudioTab>(
    book?.sourceType === 'audio' ? 'notes' : 'transcript'
  );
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

  const activeSentenceRef = useRef<HTMLSpanElement | null>(null);
  const transcriptContainerRef = useRef<HTMLDivElement | null>(null);
  const transcriptProseRef = useRef<HTMLDivElement | null>(null);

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

    // Preserve paragraph breaks when selection spans multiple paragraphs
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
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <div className="folio-card rounded-2xl bg-[#fcfbf8] p-8 dark:bg-[#1c201d]">
          <h1 className="font-display text-3xl font-semibold text-[#121614] dark:text-[#eae7e0]">
            No book selected
          </h1>
          <p className="mt-2 text-sm text-[#49524b] dark:text-[#a4aba5]">
            Import an EPUB, PDF, text file, link, or audio file to start listening.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={onOpenImport}
              className="folio-btn min-h-[44px] rounded-lg border-transparent bg-[#1a3b2b] px-6 py-2.5 text-sm font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:border-transparent dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer"
            >
              Import Something
            </button>
            <button
              type="button"
              onClick={onOpenVoices}
              className="folio-btn min-h-[44px] rounded-lg border-[#b0a99b] bg-[#f1ede4] px-5 py-2.5 text-sm font-semibold text-[#121614] hover:bg-[#e7e1d5] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#eae7e0] cursor-pointer"
            >
              Browse Voices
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
  const activeSentenceText = chapterSentences[sentenceIndex]?.text?.trim() || '';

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
    if (composerScope === 'paragraph' && book.sourceType === 'tts' && currentParagraphSpans.length > 0) {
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
    window.setTimeout(() => setSavedFlash(false), 1800);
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
      // Starting a fresh range on third tap makes adjusting fast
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

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:py-8 space-y-6">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBackToLibrary}
          className="folio-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl border-[#b0a99b] bg-[#fcfbf8] px-4 py-2 text-xs sm:text-sm font-semibold text-[#121614] hover:bg-[#f0ece3] dark:border-[#353c37] dark:bg-[#1c201d] dark:text-[#eae7e0] dark:hover:bg-[#252b27] cursor-pointer whitespace-nowrap shrink-0"
        >
          <ChevronLeft className="h-5 w-5" strokeWidth={2.4} />
          Library
        </button>

        <button
          type="button"
          onClick={onOpenVoices}
          className="folio-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl border-[#8fae9a] bg-[#dce8df] px-4 py-2 text-xs sm:text-sm font-semibold text-[#163626] hover:bg-[#cfe0d4] dark:border-[#2c322e] dark:bg-[#1f2b24] dark:text-[#b8cfc0] cursor-pointer whitespace-nowrap shrink-0"
        >
          <Sliders className="h-[18px] w-[18px]" strokeWidth={2.4} />
          {activeVoiceLabel}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[410px_1fr] lg:items-start">
        {/* LEFT: Full-Bleed Blended Cover Player Console */}
        <section
          aria-label="Player controls"
          className="folio-card relative overflow-hidden rounded-2xl bg-[#fcfbf8] dark:bg-[#191e1b]"
        >
          {/* Full-width top cover art blending smoothly into editorial metadata & controls */}
          <div className="relative">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-[370px] sm:h-[420px] lg:h-[340px] overflow-hidden"
            >
              <CoverArt
                book={book}
                showTitleOnFallback={false}
                aspectClass=""
                objectFit="cover"
                disableZoom={true}
                imgClassName="object-[50%_18%]"
                className="h-full w-full"
              />
            </div>

            <div
              aria-hidden="true"
              className="folio-player-scrim pointer-events-none absolute inset-x-0 top-0 h-[372px] sm:h-[422px] lg:h-[342px]"
            />

            <div className="relative z-10 px-5 pt-[245px] pb-3 sm:px-7 sm:pt-[280px] lg:px-6 lg:pt-[220px]">
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#5d2833] dark:text-[#d4aeb4] tabular-nums">
                {book.sourceType === 'audio'
                  ? 'Audio Recording'
                  : chapterDisplay.kicker}
              </p>

              <h1 className="mt-1.5 font-display text-2xl font-semibold leading-[1.12] tracking-tight text-[#121614] dark:text-[#f2efe9] sm:text-3xl lg:text-[28px] line-clamp-3">
                {displayTitle}
              </h1>

              <p className="mt-1.5 text-sm sm:text-base font-medium text-[#353d37] dark:text-[#bcc3bd]">
                <span>{book.author}</span>
                {book.sourceType === 'tts' &&
                  chapterDisplay.hasCustomTitle &&
                  chapterDisplay.cleanTitle.toLowerCase() !== displayTitle.toLowerCase() && (
                    <span className="text-[#1a3b2b] dark:text-[#b8cfc0]">
                      {' '}
                      · {chapterDisplay.cleanTitle}
                    </span>
                  )}
              </p>

              {book.sourceType === 'tts' && activeSentenceText && (
                <p className="mt-2.5 font-editorial text-sm italic leading-relaxed text-[#353d37] dark:text-[#adb5ae] line-clamp-2">
                  “{activeSentenceText}”
                </p>
              )}
            </div>
          </div>

          <div className="relative z-10 px-5 pb-6 sm:px-7 sm:pb-7 lg:px-6 lg:pb-6">
            {audioError && (
              <p
                role="alert"
                className="mt-2 rounded-xl border border-[#c98e8e] bg-[#f9eded] px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-[#8c2727] dark:border-[#523232] dark:bg-[#2e1e1e] dark:text-[#e4aaaa]"
              >
                {audioError}
              </p>
            )}
            {speechNotice && (
              <p className="mt-2 rounded-xl border border-[#c8a5ad] bg-[#f4e8eb] px-3.5 py-2.5 text-xs sm:text-sm font-medium text-[#5d2833] dark:border-[#49383c] dark:bg-[#2a2224] dark:text-[#dcc0c5]">
                {speechNotice}
              </p>
            )}

            {/* Scrubber */}
            <div className="mt-4">
              <div className="relative flex h-8 items-center">
                <div className="pointer-events-none h-2 w-full overflow-hidden rounded-full bg-[#d6d0c3] dark:bg-[#2a302c]">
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
              <div className="mt-1 flex items-center justify-between text-xs sm:text-sm font-semibold text-[#49524b] dark:text-[#a4aba5] tabular-nums">
                <span>{formatDuration(currentTime)}</span>
                <span>-{formatDuration(remainingSec)}</span>
              </div>
            </div>

            {/* Thumb-Friendly Transport */}
            <div className="mt-5 flex items-center justify-center gap-3">
              <button
                type="button"
                disabled={book.sourceType === 'audio' || chapterIndex === 0}
                onClick={() => onSelectChapter(chapterIndex - 1)}
                aria-label="Previous chapter"
                className="folio-btn flex h-11 w-11 items-center justify-center rounded-xl border-[#b0a99b] bg-[#f1ede4] text-[#121614] hover:bg-[#e6e0d3] disabled:opacity-35 dark:border-[#353c37] dark:bg-[#242926] dark:text-[#eae7e0] dark:hover:bg-[#2d332f] cursor-pointer"
              >
                <SkipBack className="h-5 w-5" strokeWidth={2.4} />
              </button>

              <button
                type="button"
                onClick={() => onSkipBy(-15)}
                aria-label="Skip back 15 seconds"
                className="folio-btn flex h-12 w-12 flex-col items-center justify-center rounded-xl border-[#b0a99b] bg-[#f1ede4] text-[#121614] hover:bg-[#e6e0d3] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#eae7e0] dark:hover:bg-[#2d332f] cursor-pointer"
              >
                <RotateCcw className="h-5 w-5" strokeWidth={2.4} />
                <span className="text-xs font-bold leading-none mt-0.5 tabular-nums">15</span>
              </button>

              <button
                type="button"
                disabled={isLoadingAudio}
                onClick={onTogglePlay}
                aria-label={
                  isBuffering ? 'Loading audio — tap to pause' : isPlaying ? 'Pause' : 'Play'
                }
                className="folio-btn flex h-16 w-16 items-center justify-center rounded-2xl border-transparent bg-[#1a3b2b] text-[#fcfbf8] shadow-sm hover:bg-[#122a1e] disabled:opacity-60 dark:border-transparent dark:bg-[#b8cfc0] dark:text-[#141f19] dark:hover:bg-[#a6c2af] cursor-pointer"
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
                className="folio-btn flex h-12 w-12 flex-col items-center justify-center rounded-xl border-[#b0a99b] bg-[#f1ede4] text-[#121614] hover:bg-[#e6e0d3] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#eae7e0] dark:hover:bg-[#2d332f] cursor-pointer"
              >
                <RotateCw className="h-5 w-5" strokeWidth={2.4} />
                <span className="text-xs font-bold leading-none mt-0.5 tabular-nums">15</span>
              </button>

              <button
                type="button"
                disabled={
                  book.sourceType === 'audio' || chapterIndex >= chapterList.length - 1
                }
                onClick={() => onSelectChapter(chapterIndex + 1)}
                aria-label="Next chapter"
                className="folio-btn flex h-11 w-11 items-center justify-center rounded-xl border-[#b0a99b] bg-[#f1ede4] text-[#121614] hover:bg-[#e6e0d3] disabled:opacity-35 dark:border-[#353c37] dark:bg-[#242926] dark:text-[#eae7e0] dark:hover:bg-[#2d332f] cursor-pointer"
              >
                <SkipForward className="h-5 w-5" strokeWidth={2.4} />
              </button>
            </div>

            {/* Quick Speed + Sleep Timer */}
            <div className="mt-6 grid grid-cols-2 gap-3 border-t border-[#cfc9bb] pt-5 dark:border-[#2c322e]">
              <label className="block">
                <span className="text-xs font-semibold text-[#49524b] dark:text-[#a4aba5]">
                  Speed
                </span>
                <select
                  value={playbackRate}
                  onChange={(e) => onChangeRate(Number(e.target.value))}
                  className="mt-1.5 w-full rounded-xl border border-[#b0a99b] bg-[#efece4] px-3 py-2.5 text-sm font-semibold text-[#121614] tabular-nums dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0] cursor-pointer"
                >
                  {SPEED_OPTIONS.map((spd) => (
                    <option key={spd} value={spd}>
                      {spd.toFixed(spd % 1 === 0 ? 1 : 2).replace(/0$/, '')}×
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-[#49524b] dark:text-[#a4aba5]">
                  <Clock className="h-4 w-4" strokeWidth={2.3} />
                  Sleep
                  {sleepRemainingSec !== null && (
                    <span className="ml-auto text-[#1a3b2b] dark:text-[#b8cfc0] tabular-nums">
                      {formatDuration(sleepRemainingSec)}
                    </span>
                  )}
                </span>
                <select
                  value={sleepOption}
                  onChange={(e) =>
                    onChangeSleepOption(e.target.value as SleepTimerOption)
                  }
                  className="mt-1.5 w-full rounded-xl border border-[#b0a99b] bg-[#efece4] px-3 py-2.5 text-sm font-semibold text-[#121614] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0] cursor-pointer"
                >
                  {SLEEP_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* Save Bookmark Composer (Supports Line, Paragraph, or Any-Length Custom Passage) */}
            <form
              onSubmit={handleSaveBookmark}
              className="mt-5 border-t border-[#cfc9bb] pt-5 dark:border-[#2c322e] space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#49524b] dark:text-[#a4aba5] tabular-nums">
                  Bookmark at {formatDuration(currentTime)}
                </span>
                {book.sourceType === 'tts' ? (
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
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
                        className={`rounded-lg border px-2.5 py-1 cursor-pointer transition-colors whitespace-nowrap ${
                          composerScope === opt.id
                            ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                            : 'border-[#b8b1a3] bg-[#efece4] text-[#353d37] hover:bg-[#e4dfd3] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#a4aba5]'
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
              </div>

              {composerScope === 'custom' && (
                <textarea
                  rows={3}
                  value={customExcerptDraft}
                  onChange={(e) => setCustomExcerptDraft(e.target.value)}
                  placeholder="Type, paste, or edit any passage length from the story..."
                  className="w-full resize-y rounded-xl border border-[#b0a99b] bg-[#efece4] px-3.5 py-2.5 font-editorial text-sm leading-relaxed text-[#121614] placeholder:text-[#636b64] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0]"
                />
              )}

              <div className="flex gap-2">
                <input
                  type="text"
                  value={noteDraft}
                  onChange={(e) => setNoteDraft(e.target.value)}
                  placeholder="Personal note (optional)..."
                  className="min-w-0 flex-1 rounded-xl border border-[#b0a99b] bg-[#efece4] px-3.5 py-2.5 text-sm font-medium text-[#121614] placeholder:text-[#636b64] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0]"
                />
                <button
                  type="submit"
                  className="folio-btn inline-flex min-h-[42px] items-center gap-2 rounded-xl border-[#8fae9a] bg-[#dce8df] px-4 py-2 text-sm font-semibold text-[#163626] hover:bg-[#cfe0d4] dark:border-[#2c322e] dark:bg-[#1f2b24] dark:text-[#b8cfc0] shrink-0 cursor-pointer whitespace-nowrap"
                >
                  {savedFlash ? (
                    <>
                      <Check className="h-[18px] w-[18px]" strokeWidth={2.5} />
                      Saved
                    </>
                  ) : (
                    <>
                      <BookmarkPlus className="h-[18px] w-[18px]" strokeWidth={2.4} />
                      Save
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </section>

        {/* RIGHT: Calm Read-Along / Chapters / Notes Console */}
        <section
          aria-label="Transcript, chapters, and bookmarks"
          className="folio-card rounded-2xl bg-[#fcfbf8] p-5 sm:p-6 dark:bg-[#191e1b]"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#cfc9bb] pb-4 dark:border-[#2c322e]">
            <div role="tablist" className="flex items-center gap-2 flex-wrap">
              {book.sourceType === 'tts' && (
                <button
                  role="tab"
                  type="button"
                  aria-selected={activeTab === 'transcript'}
                  onClick={() => setActiveTab('transcript')}
                  className={`min-h-[40px] rounded-xl border px-4 py-2 text-xs sm:text-sm font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === 'transcript'
                      ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                      : 'border-[#b0a99b] bg-[#f1ede4] text-[#353d37] hover:bg-[#e6e0d3] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#a4aba5]'
                  }`}
                >
                  Read Along
                </button>
              )}
              <button
                role="tab"
                type="button"
                aria-selected={activeTab === 'chapters'}
                onClick={() => setActiveTab('chapters')}
                className={`min-h-[40px] rounded-xl border px-4 py-2 text-xs sm:text-sm font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'chapters'
                    ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                    : 'border-[#b0a99b] bg-[#f1ede4] text-[#353d37] hover:bg-[#e6e0d3] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#a4aba5]'
                }`}
              >
                Chapters ({chapterList.length})
              </button>
              <button
                role="tab"
                type="button"
                aria-selected={activeTab === 'notes'}
                onClick={() => setActiveTab('notes')}
                className={`min-h-[40px] rounded-xl border px-4 py-2 text-xs sm:text-sm font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'notes'
                    ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                    : 'border-[#b0a99b] bg-[#f1ede4] text-[#353d37] hover:bg-[#e6e0d3] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#a4aba5]'
                }`}
              >
                Notes ({bookBookmarks.length})
              </button>
              <button
                role="tab"
                type="button"
                aria-selected={activeTab === 'companion'}
                onClick={() => setActiveTab('companion')}
                className={`min-h-[40px] rounded-xl border px-4 py-2 text-xs sm:text-sm font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'companion'
                    ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                    : 'border-[#b0a99b] bg-[#f1ede4] text-[#353d37] hover:bg-[#e6e0d3] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#a4aba5]'
                }`}
              >
                Companion
              </button>
            </div>

            {activeTab === 'transcript' && book.sourceType === 'tts' && (
              <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm font-semibold">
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
                  className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 py-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                    selectMode
                      ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                      : 'border-[#8fae9a] bg-[#dce8df] text-[#163626] hover:bg-[#cfe0d4] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#b8cfc0]'
                  }`}
                >
                  <Highlighter className="h-4 w-4" strokeWidth={2.35} />
                  {selectMode ? 'Selecting Passage' : 'Select Passage'}
                </button>

                <button
                  type="button"
                  onClick={onToggleAutoScroll}
                  className={`min-h-[36px] rounded-lg border px-3 py-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                    autoScrollTranscript
                      ? 'border-[#8fae9a] bg-[#dce8df] text-[#163626] dark:border-transparent dark:bg-[#1f2b24] dark:text-[#b8cfc0]'
                      : 'border-[#b0a99b] bg-[#f1ede4] text-[#49524b] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#a4aba5]'
                  }`}
                >
                  Follow {autoScrollTranscript ? 'On' : 'Off'}
                </button>
                <div className="flex items-center gap-1" role="group" aria-label="Text size">
                  {(['sm', 'md', 'lg'] as TranscriptSize[]).map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => onChangeTranscriptSize(sz)}
                      className={`h-8 w-8 rounded-lg border text-xs font-semibold uppercase cursor-pointer ${
                        transcriptSize === sz
                          ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                          : 'border-[#b0a99b] bg-[#f1ede4] text-[#353d37] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#a4aba5]'
                      }`}
                    >
                      {sz}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {activeTab === 'transcript' && book.sourceType === 'tts' && (
            <div className="mt-4 space-y-4">
              {/* Native Text Highlight Action Ribbon */}
              {!selectMode && nativeHighlightText && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#8fae9a] bg-[#dce8df] px-4 py-3 dark:border-[#b8cfc0]/30 dark:bg-[#1f2b24]">
                  <p className="min-w-0 flex-1 text-xs sm:text-sm font-semibold text-[#121614] dark:text-[#eae7e0] truncate">
                    Highlighted {countWords(nativeHighlightText)} words: “{nativeHighlightText}”
                  </p>
                  <button
                    type="button"
                    onClick={handleSaveNativeHighlight}
                    className="folio-btn inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border-transparent bg-[#1a3b2b] px-4 py-1.5 text-xs sm:text-sm font-semibold text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer shrink-0"
                  >
                    <BookmarkPlus className="h-4 w-4" strokeWidth={2.35} />
                    Bookmark Highlight
                  </button>
                </div>
              )}

              {/* Interactive Multi-Length Passage Selector Bar */}
              {selectMode && (
                <div className="rounded-xl border border-[#8fae9a] bg-[#f2eee4] p-4 space-y-3 dark:border-[#b8cfc0]/25 dark:bg-[#161b18]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-[#1a3b2b] dark:text-[#b8cfc0]">
                        Tap a start line, then tap an end line to select any length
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
                      className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[#b0a99b] bg-[#fcfbf8] text-[#353d37] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#a4aba5] cursor-pointer"
                    >
                      <X className="h-5 w-5" strokeWidth={2.35} />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                    <button
                      type="button"
                      onClick={handleSelectCurrentParagraph}
                      className="rounded-lg border border-[#b0a99b] bg-[#fcfbf8] px-3 py-1.5 text-[#121614] hover:bg-[#ebe6dc] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#eae7e0] cursor-pointer"
                    >
                      Full Paragraph
                    </button>
                    <button
                      type="button"
                      onClick={handleExpandSelectionOneSentence}
                      className="rounded-lg border border-[#b0a99b] bg-[#fcfbf8] px-3 py-1.5 text-[#121614] hover:bg-[#ebe6dc] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#eae7e0] cursor-pointer"
                    >
                      + Next Line
                    </button>
                    <button
                      type="button"
                      onClick={handleSelectEntireChapter}
                      className="rounded-lg border border-[#b0a99b] bg-[#fcfbf8] px-3 py-1.5 text-[#121614] hover:bg-[#ebe6dc] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#eae7e0] cursor-pointer"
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
                        className="rounded-lg px-2.5 py-1.5 text-[#49524b] hover:text-[#121614] dark:text-[#a4aba5] cursor-pointer"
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
                        placeholder="Add a personal note for this passage (optional)..."
                        className="min-w-0 flex-1 rounded-xl border border-[#b0a99b] bg-[#fcfbf8] px-3.5 py-2.5 text-sm font-medium text-[#121614] placeholder:text-[#636b64] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0]"
                      />
                      <button
                        type="button"
                        onClick={handleSaveRangeBookmark}
                        className="folio-btn inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border-transparent bg-[#1a3b2b] px-4 py-2 text-sm font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:bg-[#b8cfc0] dark:text-[#141f19] shrink-0 cursor-pointer"
                      >
                        <BookmarkPlus className="h-[18px] w-[18px]" strokeWidth={2.35} />
                        Save Passage ({selectedRangeInfo.wordCount}w)
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div
                ref={transcriptContainerRef}
                className="folio-scroll max-h-[60vh] overflow-y-auto pr-2"
              >
                <div className="max-w-prose">
                  <p className="text-xs font-semibold uppercase tracking-[0.13em] text-[#5d2833] dark:text-[#c9a4aa] tabular-nums">
                    {chapterDisplay.kicker}
                  </p>
                  <h2 className="mt-1 font-display text-2xl sm:text-3xl font-semibold text-[#121614] dark:text-[#eae7e0]">
                    {chapterDisplay.cleanTitle}
                  </h2>
                  <p className="mt-1.5 text-sm font-medium text-[#49524b] dark:text-[#8d968f]">
                    {selectMode
                      ? 'Tap start & end lines below to frame your bookmark.'
                      : 'Tap any line to jump straight there, or highlight text / click Select Passage to save any length.'}
                  </p>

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
          )}

          {activeTab === 'chapters' && (
            <div className="folio-scroll mt-5 max-h-[60vh] overflow-y-auto space-y-2.5 pr-1">
              {chapterList.map((ch, idx) => {
                const isCurrent = idx === chapterIndex;
                const chDisplay = formatChapterDisplay(
                  ch.number ?? idx + 1,
                  ch.title,
                  chapterList.length
                );
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => {
                      onSelectChapter(idx);
                      if (book.sourceType === 'tts') setActiveTab('transcript');
                    }}
                    className={`flex w-full items-center justify-between gap-4 rounded-xl border px-4 py-3.5 text-left transition-colors cursor-pointer ${
                      isCurrent
                        ? 'border-[#8fae9a] bg-[#dce8df] text-[#121614] dark:border-[#b8cfc0]/30 dark:bg-[#1f2b24] dark:text-[#eae7e0]'
                        : 'border-[#c4bdb0] bg-[#f1ede4] text-[#121614] hover:bg-[#e6e0d3] dark:border-[#2c322e] dark:bg-[#141715] dark:text-[#d5d8d3] dark:hover:bg-[#222723]'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#49524b] dark:text-[#a4aba5] tabular-nums">
                        Chapter {String(ch.number ?? idx + 1).padStart(2, '0')}
                      </p>
                      <p className="text-sm sm:text-base font-semibold truncate">{chDisplay.cleanTitle}</p>
                    </div>
                    <span className="text-xs sm:text-sm font-medium tabular-nums shrink-0 text-[#49524b] dark:text-[#a4aba5]">
                      {formatDuration(
                        book.sourceType === 'audio' && chapterDuration > 0
                          ? chapterDuration
                          : ch.durationSeconds
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {activeTab === 'notes' && (
            <div className="mt-5 space-y-3">
              {bookBookmarks.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#b0a99b] p-8 text-center dark:border-[#39413c]">
                  <p className="font-display text-xl font-semibold text-[#121614] dark:text-[#eae7e0]">
                    No bookmarks yet
                  </p>
                  <p className="mt-1.5 text-sm font-medium text-[#49524b] dark:text-[#a4aba5]">
                    Use Select Passage in Read Along, highlight any text, or save from the player console.
                  </p>
                </div>
              ) : (
                bookBookmarks.map((bm) => {
                  const bmMeta = resolveBookmarkMetadata(bm, book);
                  const words = countWords(bm.excerpt || '');
                  return (
                    <div
                      key={bm.id}
                      className="rounded-xl border border-[#b8b1a3] bg-[#f1ede4] p-4 dark:border-[#2c322e] dark:bg-[#141715]"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => onJumpToBookmark(bm)}
                          className="text-left cursor-pointer min-w-0 flex-1"
                        >
                          <p className="text-xs font-semibold uppercase tracking-[0.11em] text-[#1a3b2b] dark:text-[#b8cfc0] tabular-nums">
                            {bmMeta.compactChapter} · {bmMeta.timeLabel}
                            {words > 0 && ` · ${words}w`}
                          </p>
                          {bm.excerpt && (
                            <p className="mt-2 font-editorial text-base sm:text-lg italic leading-relaxed text-[#1d221f] dark:text-[#d5d8d3] line-clamp-3">
                              “{bm.excerpt}”
                            </p>
                          )}
                          {bm.note && (
                            <p className="mt-2 text-sm font-semibold text-[#121614] dark:text-[#eae7e0]">
                              {bm.note}
                            </p>
                          )}
                        </button>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => setShareTarget(bm)}
                            aria-label="Share bookmark"
                            className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#8fae9a] bg-[#dce8df] text-[#163626] hover:bg-[#cfe0d4] dark:border-[#353c37] dark:bg-[#1c201d] dark:text-[#b8cfc0] cursor-pointer"
                          >
                            <Share2 className="h-[18px] w-[18px]" strokeWidth={2.35} />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteBookmark(bm.id)}
                            aria-label="Delete bookmark"
                            className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#b0a99b] bg-[#fcfbf8] text-[#49524b] hover:border-[#b57a7a] hover:bg-[#f9eded] hover:text-[#8f2e2e] dark:border-[#353c37] dark:bg-[#1c201d] dark:text-[#a4aba5] cursor-pointer"
                          >
                            <Trash2 className="h-[18px] w-[18px]" strokeWidth={2.35} />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {activeTab === 'companion' && (
            <div className="p-4 sm:p-6">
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
