import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  ChevronLeft,
  Clock,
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
        <div className="folio-card rounded-xl bg-white p-8 dark:bg-[#171b22]">
          <h1 className="font-display text-3xl font-bold text-[#141518] dark:text-white">
            No book selected
          </h1>
          <p className="mt-2 text-sm text-stone-600 dark:text-stone-300">
            Import an EPUB, PDF, text file, link, or audio file to start listening.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={onOpenImport}
              className="folio-btn min-h-[46px] rounded-lg bg-[#1d4ed8] px-6 py-2.5 text-sm font-bold text-white dark:bg-[#fbbf24] dark:text-[#141518] cursor-pointer"
            >
              Import Something
            </button>
            <button
              type="button"
              onClick={onOpenVoices}
              className="folio-btn min-h-[46px] rounded-lg bg-white px-5 py-2.5 text-sm font-bold text-[#141518] dark:bg-[#232934] dark:text-white cursor-pointer"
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
          className="folio-btn inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-white px-3.5 py-1.5 text-xs font-bold text-[#141518] dark:bg-[#171b22] dark:text-white cursor-pointer"
        >
          <ChevronLeft className="h-4 w-4" />
          Library
        </button>

        <button
          type="button"
          onClick={onOpenVoices}
          className="folio-btn inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#fef3c7] px-3.5 py-1.5 text-xs font-bold text-[#141518] cursor-pointer"
        >
          <Sliders className="h-3.5 w-3.5" />
          {activeVoiceLabel}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[390px_1fr] lg:items-start">
        {/* LEFT: Bold Player Console */}
        <section
          aria-label="Player controls"
          className="folio-card rounded-xl bg-white p-5 sm:p-6 dark:bg-[#171b22]"
        >
          <div className="flex items-center gap-4 lg:flex-col lg:text-center">
            <div className="w-20 shrink-0 lg:w-44">
              <CoverArt
                book={book}
                showTitleOnFallback={false}
                className="rounded-lg border-2 border-[#141518] dark:border-[#e7e5df]"
              />
            </div>

            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#1d4ed8] dark:text-[#60a5fa]">
                {book.sourceType === 'audio'
                  ? 'Local Audio File'
                  : `Chapter ${chapter?.number ?? 1} of ${chapterList.length}`}
              </p>
              <h1 className="mt-1 font-display text-xl font-bold leading-tight text-[#141518] dark:text-white sm:text-2xl line-clamp-2">
                {book.title}
              </h1>
              <p className="mt-1 text-xs sm:text-sm font-semibold text-stone-600 dark:text-stone-300 truncate">
                {chapter?.title && book.sourceType === 'tts'
                  ? chapter.title
                  : book.author}
              </p>
            </div>
          </div>

          {audioError && (
            <p
              role="alert"
              className="mt-4 rounded-lg border-2 border-red-700 bg-red-50 px-3 py-2 text-xs font-bold text-red-800 dark:bg-red-950/50 dark:text-red-200"
            >
              {audioError}
            </p>
          )}
          {speechNotice && (
            <p className="mt-4 rounded-lg border-2 border-[#141518] bg-[#fef3c7] px-3 py-2 text-xs font-bold text-[#141518]">
              {speechNotice}
            </p>
          )}

          {/* Scrubber */}
          <div className="mt-6">
            <div className="relative flex h-7 items-center">
              <div className="pointer-events-none h-2.5 w-full overflow-hidden rounded-full border-2 border-[#141518] bg-stone-200 dark:border-[#e7e5df] dark:bg-stone-800">
                <div
                  className="h-full bg-[#1d4ed8] dark:bg-[#60a5fa]"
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
            <div className="mt-1 flex items-center justify-between text-xs font-bold text-stone-700 dark:text-stone-300 tabular-nums">
              <span>{formatDuration(currentTime)}</span>
              <span>-{formatDuration(remainingSec)}</span>
            </div>
          </div>

          {/* Big Thumb-Friendly Transport */}
          <div className="mt-5 flex items-center justify-center gap-3">
            <button
              type="button"
              disabled={book.sourceType === 'audio' || chapterIndex === 0}
              onClick={() => onSelectChapter(chapterIndex - 1)}
              aria-label="Previous chapter"
              className="folio-btn flex h-11 w-11 items-center justify-center rounded-lg bg-white text-[#141518] disabled:opacity-35 dark:bg-[#232934] dark:text-white cursor-pointer"
            >
              <SkipBack className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => onSkipBy(-15)}
              aria-label="Skip back 15 seconds"
              className="folio-btn flex h-12 w-12 flex-col items-center justify-center rounded-lg bg-white text-[#141518] dark:bg-[#232934] dark:text-white cursor-pointer"
            >
              <RotateCcw className="h-4 w-4" />
              <span className="text-[10px] font-bold leading-none mt-0.5 tabular-nums">15</span>
            </button>

            <button
              type="button"
              disabled={isLoadingAudio}
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              className="folio-btn flex h-16 w-16 items-center justify-center rounded-2xl bg-[#1d4ed8] text-white disabled:opacity-60 dark:bg-[#fbbf24] dark:text-[#141518] cursor-pointer"
            >
              {isPlaying ? (
                <Pause className="h-7 w-7 fill-current" />
              ) : (
                <Play className="h-7 w-7 fill-current ml-0.5" />
              )}
            </button>

            <button
              type="button"
              onClick={() => onSkipBy(15)}
              aria-label="Skip forward 15 seconds"
              className="folio-btn flex h-12 w-12 flex-col items-center justify-center rounded-lg bg-white text-[#141518] dark:bg-[#232934] dark:text-white cursor-pointer"
            >
              <RotateCw className="h-4 w-4" />
              <span className="text-[10px] font-bold leading-none mt-0.5 tabular-nums">15</span>
            </button>

            <button
              type="button"
              disabled={
                book.sourceType === 'audio' || chapterIndex >= chapterList.length - 1
              }
              onClick={() => onSelectChapter(chapterIndex + 1)}
              aria-label="Next chapter"
              className="folio-btn flex h-11 w-11 items-center justify-center rounded-lg bg-white text-[#141518] disabled:opacity-35 dark:bg-[#232934] dark:text-white cursor-pointer"
            >
              <SkipForward className="h-4 w-4" />
            </button>
          </div>

          {/* Quick Speed + Sleep Timer */}
          <div className="mt-6 grid grid-cols-2 gap-3 border-t-2 border-[#141518] pt-5 dark:border-[#e7e5df]">
            <label className="block">
              <span className="text-[11px] font-bold text-stone-600 dark:text-stone-400">
                Speed
              </span>
              <select
                value={playbackRate}
                onChange={(e) => onChangeRate(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border-2 border-[#141518] bg-[#faf9f5] px-2.5 py-2 text-xs font-bold text-[#141518] tabular-nums dark:border-[#e7e5df] dark:bg-[#0f1116] dark:text-white cursor-pointer"
              >
                {SPEED_OPTIONS.map((spd) => (
                  <option key={spd} value={spd}>
                    {spd.toFixed(spd % 1 === 0 ? 1 : 2).replace(/0$/, '')}×
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="flex items-center gap-1 text-[11px] font-bold text-stone-600 dark:text-stone-400">
                <Clock className="h-3 w-3" />
                Sleep
                {sleepRemainingSec !== null && (
                  <span className="ml-auto text-[#1d4ed8] dark:text-[#fbbf24] tabular-nums">
                    {formatDuration(sleepRemainingSec)}
                  </span>
                )}
              </span>
              <select
                value={sleepOption}
                onChange={(e) =>
                  onChangeSleepOption(e.target.value as SleepTimerOption)
                }
                className="mt-1 w-full rounded-lg border-2 border-[#141518] bg-[#faf9f5] px-2.5 py-2 text-xs font-bold text-[#141518] dark:border-[#e7e5df] dark:bg-[#0f1116] dark:text-white cursor-pointer"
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
            className="mt-5 border-t-2 border-[#141518] pt-5 dark:border-[#e7e5df]"
          >
            <label className="block text-[11px] font-bold text-stone-600 dark:text-stone-400">
              Save Bookmark at {formatDuration(currentTime)}
            </label>
            <div className="mt-2 flex gap-2">
              <input
                type="text"
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                placeholder="Quick note (optional)..."
                className="min-w-0 flex-1 rounded-lg border-2 border-[#141518] bg-[#faf9f5] px-3 py-2 text-xs font-medium text-[#141518] placeholder:text-stone-500 dark:border-[#e7e5df] dark:bg-[#0f1116] dark:text-white"
              />
              <button
                type="submit"
                className="folio-btn inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#f59e0b] px-3.5 py-2 text-xs font-bold text-[#141518] shrink-0 cursor-pointer"
              >
                {savedFlash ? (
                  <>
                    <Check className="h-4 w-4" strokeWidth={3} />
                    Saved
                  </>
                ) : (
                  <>
                    <BookmarkPlus className="h-4 w-4" />
                    Save
                  </>
                )}
              </button>
            </div>
          </form>
        </section>

        {/* RIGHT: Bold Read-Along / Chapters / Notes Console */}
        <section
          aria-label="Transcript, chapters, and bookmarks"
          className="folio-card rounded-xl bg-white p-5 sm:p-6 dark:bg-[#171b22]"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-[#141518] pb-4 dark:border-[#e7e5df]">
            <div role="tablist" className="flex items-center gap-1.5 flex-wrap">
              {book.sourceType === 'tts' && (
                <button
                  role="tab"
                  type="button"
                  aria-selected={activeTab === 'transcript'}
                  onClick={() => setActiveTab('transcript')}
                  className={`rounded-lg border-2 border-[#141518] px-3.5 py-1.5 text-xs font-bold cursor-pointer dark:border-[#e7e5df] ${
                    activeTab === 'transcript'
                      ? 'bg-[#141518] text-white dark:bg-[#fbbf24] dark:text-[#141518]'
                      : 'bg-white text-[#141518] hover:bg-stone-100 dark:bg-[#232934] dark:text-stone-200'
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
                className={`rounded-lg border-2 border-[#141518] px-3.5 py-1.5 text-xs font-bold cursor-pointer dark:border-[#e7e5df] ${
                  activeTab === 'chapters'
                    ? 'bg-[#141518] text-white dark:bg-[#fbbf24] dark:text-[#141518]'
                    : 'bg-white text-[#141518] hover:bg-stone-100 dark:bg-[#232934] dark:text-stone-200'
                }`}
              >
                Chapters ({chapterList.length})
              </button>
              <button
                role="tab"
                type="button"
                aria-selected={activeTab === 'notes'}
                onClick={() => setActiveTab('notes')}
                className={`rounded-lg border-2 border-[#141518] px-3.5 py-1.5 text-xs font-bold cursor-pointer dark:border-[#e7e5df] ${
                  activeTab === 'notes'
                    ? 'bg-[#141518] text-white dark:bg-[#fbbf24] dark:text-[#141518]'
                    : 'bg-white text-[#141518] hover:bg-stone-100 dark:bg-[#232934] dark:text-stone-200'
                }`}
              >
                Notes ({bookBookmarks.length})
              </button>
            </div>

            {activeTab === 'transcript' && book.sourceType === 'tts' && (
              <div className="flex items-center gap-2 text-xs font-bold">
                <button
                  type="button"
                  onClick={onToggleAutoScroll}
                  className={`rounded-md px-2 py-1 cursor-pointer ${
                    autoScrollTranscript
                      ? 'bg-[#dbeafe] text-[#1e3a8a] dark:bg-[#1e2d4a] dark:text-[#60a5fa]'
                      : 'text-stone-600 dark:text-stone-400'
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
                      className={`h-7 w-7 rounded border-2 border-[#141518] text-[11px] font-bold uppercase cursor-pointer dark:border-[#e7e5df] ${
                        transcriptSize === sz
                          ? 'bg-[#f59e0b] text-[#141518]'
                          : 'bg-white text-[#141518] dark:bg-[#232934] dark:text-white'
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
                <h2 className="font-display text-2xl font-bold text-[#141518] dark:text-white">
                  {chapter?.title}
                </h2>
                <p className="mt-1 text-xs font-semibold text-stone-500 dark:text-stone-400">
                  Tap any sentence to jump straight to that line.
                </p>

                <div className="mt-6 space-y-5 pb-12 font-editorial text-[#141518] dark:text-stone-100">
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
                            className={`mr-1 cursor-pointer rounded px-0.5 py-0.5 transition-colors ${
                              isActive
                                ? 'bg-[#fef3c7] text-[#141518] font-medium dark:bg-[#fbbf24] dark:text-[#141518]'
                                : 'hover:bg-stone-100 dark:hover:bg-stone-800'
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
                    className={`flex w-full items-center justify-between gap-4 rounded-lg border-2 border-[#141518] px-4 py-3 text-left transition-colors cursor-pointer dark:border-[#e7e5df] ${
                      isCurrent
                        ? 'bg-[#dbeafe] text-[#141518] dark:bg-[#1e2d4a] dark:text-white'
                        : 'bg-[#faf9f5] text-[#141518] hover:bg-stone-200 dark:bg-[#0f1116] dark:text-stone-200'
                    }`}
                  >
                    <p className="text-sm font-bold truncate">
                      {String(ch.number).padStart(2, '0')}. {ch.title}
                    </p>
                    <span className="text-xs font-bold tabular-nums shrink-0 opacity-80">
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
                <div className="rounded-lg border-2 border-dashed border-stone-400 p-8 text-center">
                  <p className="font-display text-lg font-bold text-[#141518] dark:text-white">
                    No bookmarks yet
                  </p>
                  <p className="mt-1 text-xs font-medium text-stone-600 dark:text-stone-400">
                    Use the Save Bookmark box on the player or press B while listening.
                  </p>
                </div>
              ) : (
                bookBookmarks.map((bm) => (
                  <div
                    key={bm.id}
                    className="rounded-lg border-2 border-[#141518] bg-[#faf9f5] p-4 dark:border-[#e7e5df] dark:bg-[#0f1116]"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => onJumpToBookmark(bm)}
                        className="text-left cursor-pointer min-w-0 flex-1"
                      >
                        <p className="text-xs font-bold text-[#1d4ed8] dark:text-[#60a5fa] tabular-nums">
                          {bm.chapterTitle} · {formatDuration(bm.timeSeconds)}
                        </p>
                        {bm.excerpt && (
                          <p className="mt-1.5 font-editorial text-sm italic text-stone-700 dark:text-stone-300 line-clamp-2">
                            “{bm.excerpt}”
                          </p>
                        )}
                        {bm.note && (
                          <p className="mt-1 text-sm font-semibold text-[#141518] dark:text-white">
                            {bm.note}
                          </p>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteBookmark(bm.id)}
                        aria-label="Delete bookmark"
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border-2 border-[#141518] bg-white text-stone-700 hover:bg-red-50 hover:text-red-700 dark:border-[#e7e5df] dark:bg-[#171b22] dark:text-stone-200 cursor-pointer"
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
