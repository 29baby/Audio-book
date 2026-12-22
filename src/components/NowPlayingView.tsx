import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  ChevronLeft,
  Clock,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  Sliders,
  Trash2,
} from 'lucide-react';
import type {
  Audiobook,
  Bookmark,
  Chapter,
  SentenceSpan,
  SleepTimerOption,
  TranscriptSize,
} from '../types/audiobook';
import { formatDuration } from '../utils/textAndTime';
import { CoverArt } from './CoverArt';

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
  onAddBookmark: (note: string) => void;
  onJumpToBookmark: (bm: Bookmark) => void;
  onDeleteBookmark: (id: string) => void;
}

type StudioTab = 'transcript' | 'chapters' | 'notes';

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
  sleepOption,
  sleepRemainingSec,
  transcriptSize,
  autoScrollTranscript,
  theme,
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
}: NowPlayingViewProps) {
  const [activeTab, setActiveTab] = useState<StudioTab>(
    book?.sourceType === 'audio' ? 'notes' : 'transcript'
  );
  const [noteDraft, setNoteDraft] = useState('');
  const [savedFlash, setSavedFlash] = useState(false);
  const activeSentenceRef = useRef<HTMLSpanElement | null>(null);
  const transcriptContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (book?.sourceType === 'audio' && activeTab === 'transcript') {
      setActiveTab('notes');
    } else if (book?.sourceType === 'tts' && activeTab === 'notes' && bookBookmarks.length === 0) {
      setActiveTab('transcript');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book?.id]);

  useEffect(() => {
    if (!autoScrollTranscript || activeTab !== 'transcript') return;
    if (activeSentenceRef.current && transcriptContainerRef.current) {
      activeSentenceRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [sentenceIndex, chapterIndex, autoScrollTranscript, activeTab]);

  const paragraphsWithSpans = useMemo(() => {
    const map = new Map<number, SentenceSpan[]>();
    chapterSentences.forEach((s) => {
      const arr = map.get(s.paragraphIndex) ?? [];
      arr.push(s);
      map.set(s.paragraphIndex, arr);
    });
    return Array.from(map.entries()).sort((a, b) => a[0] - b[0]);
  }, [chapterSentences]);

  if (!book) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <div className="folio-card rounded-xl bg-white p-8 dark:bg-[#1c201d]">
          <h1 className="font-display text-3xl font-semibold text-[#1f2421] dark:text-[#eae7e0]">
            No book selected
          </h1>
          <p className="mt-2 text-sm text-[#5e655f] dark:text-[#a4aba5]">
            Import an EPUB, PDF, text file, link, or audio file to start listening.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={onOpenImport}
              className="folio-btn min-h-[44px] rounded-lg border-transparent bg-[#254636] px-6 py-2.5 text-sm font-semibold text-[#f6f4ef] hover:bg-[#1b3529] dark:border-transparent dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer"
            >
              Import Something
            </button>
            <button
              type="button"
              onClick={onOpenVoices}
              className="folio-btn min-h-[44px] rounded-lg bg-[#f6f4ef] px-5 py-2.5 text-sm font-semibold text-[#1f2421] hover:bg-[#eeebe4] dark:bg-[#242926] dark:text-[#eae7e0] cursor-pointer"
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
  const pct =
    chapterDuration > 0
      ? Math.min(100, Math.max(0, (currentTime / chapterDuration) * 100))
      : 0;
  const remainingSec = Math.max(0, chapterDuration - currentTime);

  const fontSizeClass =
    transcriptSize === 'sm'
      ? 'text-[16px] leading-[1.78]'
      : transcriptSize === 'lg'
      ? 'text-[21px] leading-[1.82]'
      : 'text-[18px] leading-[1.82]';

  const handleSaveBookmark = (e: React.FormEvent) => {
    e.preventDefault();
    onAddBookmark(noteDraft.trim());
    setNoteDraft('');
    setSavedFlash(true);
    window.setTimeout(() => setSavedFlash(false), 1800);
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:py-8 space-y-6">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBackToLibrary}
          className="folio-btn inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-white px-3.5 py-1.5 text-xs font-semibold text-[#1f2421] hover:bg-[#f0ece4] dark:bg-[#1c201d] dark:text-[#eae7e0] dark:hover:bg-[#252b27] cursor-pointer"
        >
          <ChevronLeft className="h-4 w-4" />
          Library
        </button>

        <button
          type="button"
          onClick={onOpenVoices}
          className="folio-btn inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#e8eee9] px-3.5 py-1.5 text-xs font-semibold text-[#254636] hover:bg-[#dce5de] dark:border-[#2c322e] dark:bg-[#1f2b24] dark:text-[#b8cfc0] cursor-pointer"
        >
          <Sliders className="h-3.5 w-3.5" />
          {activeVoiceLabel}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[390px_1fr] lg:items-start">
        {/* LEFT: Cozy Player Console */}
        <section
          aria-label="Player controls"
          className="folio-card rounded-xl bg-white p-5 sm:p-6 dark:bg-[#1c201d]"
        >
          <div className="flex items-center gap-4 lg:flex-col lg:text-center">
            <div className="w-20 shrink-0 lg:w-44">
              <CoverArt
                book={book}
                showTitleOnFallback={false}
                className="rounded-lg border border-[#d5cfc4] dark:border-[#353c37]"
              />
            </div>

            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-semibold text-[#6d434b] dark:text-[#c9a4aa]">
                {book.sourceType === 'audio'
                  ? 'Local Audio File'
                  : `Chapter ${chapter?.number ?? 1} of ${chapterList.length}`}
              </p>
              <h1 className="mt-1 font-display text-xl font-semibold leading-tight text-[#1f2421] dark:text-[#eae7e0] sm:text-2xl line-clamp-2">
                {book.title}
              </h1>
              <p className="mt-1 text-xs sm:text-sm font-medium text-[#5e655f] dark:text-[#a4aba5] truncate">
                {chapter?.title && book.sourceType === 'tts'
                  ? chapter.title
                  : book.author}
              </p>
            </div>
          </div>

          {audioError && (
            <p
              role="alert"
              className="mt-4 rounded-lg border border-[#e4c5c5] bg-[#f9eded] px-3 py-2 text-xs font-semibold text-[#9b3a3a] dark:border-[#523232] dark:bg-[#2e1e1e] dark:text-[#e4aaaa]"
            >
              {audioError}
            </p>
          )}
          {speechNotice && (
            <p className="mt-4 rounded-lg border border-[#dfcbd0] bg-[#f4ecee] px-3 py-2 text-xs font-medium text-[#5f3b42] dark:border-[#49383c] dark:bg-[#2a2224] dark:text-[#dcc0c5]">
              {speechNotice}
            </p>
          )}

          {/* Scrubber */}
          <div className="mt-6">
            <div className="relative flex h-7 items-center">
              <div className="pointer-events-none h-2 w-full overflow-hidden rounded-full bg-[#e8e3d9] dark:bg-[#2a302c]">
                <div
                  className="h-full rounded-full bg-[#254636] dark:bg-[#b8cfc0]"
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
            <div className="mt-1 flex items-center justify-between text-xs font-medium text-[#5e655f] dark:text-[#a4aba5] tabular-nums">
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
              className="folio-btn flex h-10 w-10 items-center justify-center rounded-lg bg-[#f6f4ef] text-[#1f2421] hover:bg-[#eeebe4] disabled:opacity-35 dark:bg-[#242926] dark:text-[#eae7e0] dark:hover:bg-[#2d332f] cursor-pointer"
            >
              <SkipBack className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => onSkipBy(-15)}
              aria-label="Skip back 15 seconds"
              className="folio-btn flex h-11 w-11 flex-col items-center justify-center rounded-lg bg-[#f6f4ef] text-[#1f2421] hover:bg-[#eeebe4] dark:bg-[#242926] dark:text-[#eae7e0] dark:hover:bg-[#2d332f] cursor-pointer"
            >
              <RotateCcw className="h-4 w-4" />
              <span className="text-[10px] font-semibold leading-none mt-0.5 tabular-nums">15</span>
            </button>

            <button
              type="button"
              disabled={isLoadingAudio}
              onClick={onTogglePlay}
              aria-label={
                isBuffering ? 'Loading audio — tap to pause' : isPlaying ? 'Pause' : 'Play'
              }
              className="folio-btn flex h-14 w-14 items-center justify-center rounded-2xl border-transparent bg-[#254636] text-[#f6f4ef] hover:bg-[#1b3529] disabled:opacity-60 dark:border-transparent dark:bg-[#b8cfc0] dark:text-[#141f19] dark:hover:bg-[#a6c2af] cursor-pointer"
            >
              {isBuffering ? (
                <Loader2 className="h-6 w-6 animate-spin" />
              ) : isPlaying ? (
                <Pause className="h-6 w-6 fill-current" />
              ) : (
                <Play className="h-6 w-6 fill-current ml-0.5" />
              )}
            </button>

            <button
              type="button"
              onClick={() => onSkipBy(15)}
              aria-label="Skip forward 15 seconds"
              className="folio-btn flex h-11 w-11 flex-col items-center justify-center rounded-lg bg-[#f6f4ef] text-[#1f2421] hover:bg-[#eeebe4] dark:bg-[#242926] dark:text-[#eae7e0] dark:hover:bg-[#2d332f] cursor-pointer"
            >
              <RotateCw className="h-4 w-4" />
              <span className="text-[10px] font-semibold leading-none mt-0.5 tabular-nums">15</span>
            </button>

            <button
              type="button"
              disabled={
                book.sourceType === 'audio' || chapterIndex >= chapterList.length - 1
              }
              onClick={() => onSelectChapter(chapterIndex + 1)}
              aria-label="Next chapter"
              className="folio-btn flex h-10 w-10 items-center justify-center rounded-lg bg-[#f6f4ef] text-[#1f2421] hover:bg-[#eeebe4] disabled:opacity-35 dark:bg-[#242926] dark:text-[#eae7e0] dark:hover:bg-[#2d332f] cursor-pointer"
            >
              <SkipForward className="h-4 w-4" />
            </button>
          </div>

          {/* Quick Speed + Sleep Timer */}
          <div className="mt-6 grid grid-cols-2 gap-3 border-t border-[#e0dbd1] pt-5 dark:border-[#2c322e]">
            <label className="block">
              <span className="text-[11px] font-semibold text-[#5e655f] dark:text-[#a4aba5]">
                Speed
              </span>
              <select
                value={playbackRate}
                onChange={(e) => onChangeRate(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-[#d5cfc4] bg-[#f6f4ef] px-2.5 py-2 text-xs font-semibold text-[#1f2421] tabular-nums dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0] cursor-pointer"
              >
                {SPEED_OPTIONS.map((spd) => (
                  <option key={spd} value={spd}>
                    {spd.toFixed(spd % 1 === 0 ? 1 : 2).replace(/0$/, '')}×
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="flex items-center gap-1 text-[11px] font-semibold text-[#5e655f] dark:text-[#a4aba5]">
                <Clock className="h-3 w-3" />
                Sleep
                {sleepRemainingSec !== null && (
                  <span className="ml-auto text-[#254636] dark:text-[#b8cfc0] tabular-nums">
                    {formatDuration(sleepRemainingSec)}
                  </span>
                )}
              </span>
              <select
                value={sleepOption}
                onChange={(e) =>
                  onChangeSleepOption(e.target.value as SleepTimerOption)
                }
                className="mt-1 w-full rounded-lg border border-[#d5cfc4] bg-[#f6f4ef] px-2.5 py-2 text-xs font-semibold text-[#1f2421] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0] cursor-pointer"
              >
                {SLEEP_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Save Bookmark Composer */}
          <form
            onSubmit={handleSaveBookmark}
            className="mt-5 border-t border-[#e0dbd1] pt-5 dark:border-[#2c322e]"
          >
            <label className="block text-[11px] font-semibold text-[#5e655f] dark:text-[#a4aba5]">
              Save Bookmark at {formatDuration(currentTime)}
            </label>
            <div className="mt-2 flex gap-2">
              <input
                type="text"
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                placeholder="Quick note (optional)..."
                className="min-w-0 flex-1 rounded-lg border border-[#d5cfc4] bg-[#f6f4ef] px-3 py-2 text-xs font-medium text-[#1f2421] placeholder:text-[#7a807a] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0]"
              />
              <button
                type="submit"
                className="folio-btn inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#e8eee9] px-3.5 py-2 text-xs font-semibold text-[#254636] hover:bg-[#dce5de] dark:border-[#2c322e] dark:bg-[#1f2b24] dark:text-[#b8cfc0] shrink-0 cursor-pointer"
              >
                {savedFlash ? (
                  <>
                    <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                    Saved
                  </>
                ) : (
                  <>
                    <BookmarkPlus className="h-3.5 w-3.5" />
                    Save
                  </>
                )}
              </button>
            </div>
          </form>
        </section>

        {/* RIGHT: Calm Read-Along / Chapters / Notes Console */}
        <section
          aria-label="Transcript, chapters, and bookmarks"
          className="folio-card rounded-xl bg-white p-5 sm:p-6 dark:bg-[#1c201d]"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e0dbd1] pb-4 dark:border-[#2c322e]">
            <div role="tablist" className="flex items-center gap-1.5 flex-wrap">
              {book.sourceType === 'tts' && (
                <button
                  role="tab"
                  type="button"
                  aria-selected={activeTab === 'transcript'}
                  onClick={() => setActiveTab('transcript')}
                  className={`rounded-lg border px-3.5 py-1.5 text-xs font-semibold cursor-pointer transition-colors ${
                    activeTab === 'transcript'
                      ? 'border-[#254636] bg-[#254636] text-[#f6f4ef] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                      : 'border-[#d5cfc4] bg-[#f6f4ef] text-[#49514b] hover:bg-[#eeebe4] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#a4aba5]'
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
                className={`rounded-lg border px-3.5 py-1.5 text-xs font-semibold cursor-pointer transition-colors ${
                  activeTab === 'chapters'
                    ? 'border-[#254636] bg-[#254636] text-[#f6f4ef] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                    : 'border-[#d5cfc4] bg-[#f6f4ef] text-[#49514b] hover:bg-[#eeebe4] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#a4aba5]'
                }`}
              >
                Chapters ({chapterList.length})
              </button>
              <button
                role="tab"
                type="button"
                aria-selected={activeTab === 'notes'}
                onClick={() => setActiveTab('notes')}
                className={`rounded-lg border px-3.5 py-1.5 text-xs font-semibold cursor-pointer transition-colors ${
                  activeTab === 'notes'
                    ? 'border-[#254636] bg-[#254636] text-[#f6f4ef] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                    : 'border-[#d5cfc4] bg-[#f6f4ef] text-[#49514b] hover:bg-[#eeebe4] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#a4aba5]'
                }`}
              >
                Notes ({bookBookmarks.length})
              </button>
            </div>

            {activeTab === 'transcript' && book.sourceType === 'tts' && (
              <div className="flex items-center gap-2 text-xs font-semibold">
                <button
                  type="button"
                  onClick={onToggleAutoScroll}
                  className={`rounded-md px-2.5 py-1 cursor-pointer transition-colors ${
                    autoScrollTranscript
                      ? 'bg-[#e8eee9] text-[#254636] dark:bg-[#1f2b24] dark:text-[#b8cfc0]'
                      : 'text-[#5e655f] dark:text-[#a4aba5]'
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
                      className={`h-7 w-7 rounded border text-[11px] font-semibold uppercase cursor-pointer ${
                        transcriptSize === sz
                          ? 'border-[#254636] bg-[#254636] text-[#f6f4ef] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                          : 'border-[#d5cfc4] bg-[#f6f4ef] text-[#49514b] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#a4aba5]'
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
            <div
              ref={transcriptContainerRef}
              className="folio-scroll mt-5 max-h-[60vh] overflow-y-auto pr-2"
            >
              <div className="max-w-prose">
                <h2 className="font-display text-2xl font-semibold text-[#1f2421] dark:text-[#eae7e0]">
                  {chapter?.title}
                </h2>
                <p className="mt-1 text-xs font-medium text-[#767c76] dark:text-[#8d968f]">
                  Tap any sentence to jump straight to that line.
                </p>

                <div className="mt-6 space-y-5 pb-12 font-editorial text-[#242925] dark:text-[#e2dfd7]">
                  {paragraphsWithSpans.map(([pIdx, spans]) => (
                    <p key={pIdx} className={fontSizeClass}>
                      {spans.map((span) => {
                        const isActive = span.index === sentenceIndex;
                        return (
                          <span
                            key={span.index}
                            ref={isActive ? activeSentenceRef : undefined}
                            role="button"
                            tabIndex={0}
                            onClick={() => onJumpToSentence(chapterIndex, span.index)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                onJumpToSentence(chapterIndex, span.index);
                              }
                            }}
                            className={`mr-1 cursor-pointer rounded px-1 py-0.5 transition-colors ${
                              isActive
                                ? 'bg-[#e3ebe4] text-[#1b2b21] dark:bg-[#24342a] dark:text-[#f0ede6]'
                                : 'hover:bg-[#f1eee7] dark:hover:bg-[#232825]'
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
          )}

          {activeTab === 'chapters' && (
            <div className="folio-scroll mt-5 max-h-[60vh] overflow-y-auto space-y-2 pr-1">
              {chapterList.map((ch, idx) => {
                const isCurrent = idx === chapterIndex;
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => {
                      onSelectChapter(idx);
                      if (book.sourceType === 'tts') setActiveTab('transcript');
                    }}
                    className={`flex w-full items-center justify-between gap-4 rounded-lg border px-4 py-3 text-left transition-colors cursor-pointer ${
                      isCurrent
                        ? 'border-[#254636]/30 bg-[#e8eee9] text-[#1f2421] dark:border-[#b8cfc0]/30 dark:bg-[#1f2b24] dark:text-[#eae7e0]'
                        : 'border-[#e0dbd1] bg-[#f6f4ef] text-[#1f2421] hover:bg-[#eeebe4] dark:border-[#2c322e] dark:bg-[#141715] dark:text-[#d5d8d3] dark:hover:bg-[#222723]'
                    }`}
                  >
                    <p className="text-sm font-semibold truncate">
                      {String(ch.number).padStart(2, '0')}. {ch.title}
                    </p>
                    <span className="text-xs font-medium tabular-nums shrink-0 text-[#5e655f] dark:text-[#a4aba5]">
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
                <div className="rounded-lg border border-dashed border-[#cbc5b9] p-8 text-center dark:border-[#39413c]">
                  <p className="font-display text-lg font-semibold text-[#1f2421] dark:text-[#eae7e0]">
                    No bookmarks yet
                  </p>
                  <p className="mt-1 text-xs font-medium text-[#5e655f] dark:text-[#a4aba5]">
                    Use the Save Bookmark box on the player or press B while listening.
                  </p>
                </div>
              ) : (
                bookBookmarks.map((bm) => (
                  <div
                    key={bm.id}
                    className="rounded-lg border border-[#e0dbd1] bg-[#f6f4ef] p-4 dark:border-[#2c322e] dark:bg-[#141715]"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => onJumpToBookmark(bm)}
                        className="text-left cursor-pointer min-w-0 flex-1"
                      >
                        <p className="text-xs font-semibold text-[#254636] dark:text-[#b8cfc0] tabular-nums">
                          {bm.chapterTitle} · {formatDuration(bm.timeSeconds)}
                        </p>
                        {bm.excerpt && (
                          <p className="mt-1.5 font-editorial text-sm italic text-[#4d544e] dark:text-[#b5bbb6] line-clamp-2">
                            “{bm.excerpt}”
                          </p>
                        )}
                        {bm.note && (
                          <p className="mt-1 text-sm font-semibold text-[#1f2421] dark:text-[#eae7e0]">
                            {bm.note}
                          </p>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteBookmark(bm.id)}
                        aria-label="Delete bookmark"
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#d5cfc4] bg-white text-[#5e655f] hover:border-[#d5b3b3] hover:bg-[#f9eded] hover:text-[#9b3a3a] dark:border-[#353c37] dark:bg-[#1c201d] dark:text-[#a4aba5] cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
