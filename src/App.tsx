import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookmarksView } from './components/BookmarksView';
import { Header } from './components/Header';
import { ImportModal, type ImportTab } from './components/ImportModal';
import { LibraryView } from './components/LibraryView';
import { MiniPlayer } from './components/MiniPlayer';
import { MobileNav } from './components/MobileNav';
import { NowPlayingView } from './components/NowPlayingView';
import { VoiceAudioStudioView } from './components/VoiceAudioStudioView';
import { getVoiceProfileById } from './data/voices';
import { useAudioEngine } from './hooks/useAudioEngine';
import {
  DEFAULT_PREFERENCES,
  deleteAudioBlob,
  deleteBookChapters,
  loadStoredState,
  saveStoredState,
} from './services/storage';
import type {
  AppView,
  Audiobook,
  BookProgress,
  Bookmark,
  ElevenLabsVoice,
  SleepTimerOption,
  StoredState,
  TranscriptSize,
  UserPreferences,
  VoiceProfile,
} from './types/audiobook';
import { formatDuration, todayIsoDate } from './utils/textAndTime';

const SPEED_CYCLE = [0.75, 1.0, 1.25, 1.5, 1.75, 2.0];

export default function App() {
  const [state, setState] = useState<StoredState>(() => loadStoredState());
  const [activeView, setActiveView] = useState<AppView>('library');
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [importInitialTab, setImportInitialTab] = useState<ImportTab>('file');
  const [toast, setToast] = useState<string | null>(null);
  const [elevenLabsConfigured, setElevenLabsConfigured] = useState<boolean | null>(null);
  const [elevenLabsVoices, setElevenLabsVoices] = useState<ElevenLabsVoice[]>([]);
  const [elevenLabsLoading, setElevenLabsLoading] = useState(false);
  const [elevenLabsError, setElevenLabsError] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 2200);
  }, []);

  useEffect(() => {
    saveStoredState(state);
  }, [state]);

  useEffect(() => {
    const root = document.documentElement;
    if (state.preferences.theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
  }, [state.preferences.theme]);

  const refreshElevenLabs = useCallback(async () => {
    setElevenLabsLoading(true);
    setElevenLabsError(null);
    try {
      const statusRes = await fetch('/api/elevenlabs/status', { cache: 'no-store' });
      if (!statusRes.ok) {
        setElevenLabsConfigured(false);
        setElevenLabsVoices([]);
        return;
      }
      const statusData = (await statusRes.json()) as { configured?: boolean };
      const configured = Boolean(statusData?.configured);
      setElevenLabsConfigured(configured);
      if (!configured) {
        setElevenLabsVoices([]);
        return;
      }

      const voicesRes = await fetch('/api/elevenlabs/voices', { cache: 'no-store' });
      if (!voicesRes.ok) {
        let msg = 'Could not load voices from ElevenLabs.';
        try {
          const errData = (await voicesRes.json()) as { error?: string };
          if (errData?.error) msg = errData.error;
        } catch {
          // Ignore
        }
        setElevenLabsError(msg);
        return;
      }

      const voicesData = (await voicesRes.json()) as { voices?: ElevenLabsVoice[] };
      const list = Array.isArray(voicesData?.voices) ? voicesData.voices : [];
      setElevenLabsVoices(list);
      if (list.length > 0) {
        setState((prev) => {
          const hasCurrent =
            prev.preferences.elevenLabsVoiceId &&
            list.some((v) => v.voice_id === prev.preferences.elevenLabsVoiceId);
          if (hasCurrent) return prev;
          return {
            ...prev,
            preferences: {
              ...prev.preferences,
              elevenLabsVoiceId: list[0].voice_id,
              elevenLabsVoiceName: list[0].name,
            },
          };
        });
      }
    } catch {
      setElevenLabsError('Unable to reach the server to check ElevenLabs status.');
    } finally {
      setElevenLabsLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshElevenLabs();
  }, [refreshElevenLabs]);

  const books = state.importedBooks;

  const activeBook = useMemo<Audiobook | null>(() => {
    if (books.length === 0) return null;
    if (!state.lastActiveBookId) return books[0];
    return books.find((b) => b.id === state.lastActiveBookId) ?? books[0];
  }, [books, state.lastActiveBookId]);

  const activeProgress = activeBook
    ? state.progressByBookId[activeBook.id] ?? null
    : null;

  const handleUpdateProgress = useCallback(
    (bookId: string, patch: Partial<BookProgress>) => {
      setState((prev) => {
        const existing = prev.progressByBookId[bookId] ?? {
          bookId,
          chapterIndex: 0,
          sentenceIndex: 0,
          currentTimeSeconds: 0,
          completionRatio: 0,
          lastPlayedAt: Date.now(),
          finished: false,
        };
        return {
          ...prev,
          progressByBookId: {
            ...prev.progressByBookId,
            [bookId]: { ...existing, ...patch },
          },
        };
      });
    },
    []
  );

  const handleLogListeningSeconds = useCallback((seconds: number) => {
    const key = todayIsoDate();
    setState((prev) => ({
      ...prev,
      listeningLog: {
        ...prev.listeningLog,
        [key]: (prev.listeningLog[key] ?? 0) + seconds,
      },
    }));
  }, []);

  const engine = useAudioEngine({
    activeBook,
    progress: activeProgress,
    playbackRate: state.preferences.playbackRate,
    voicePitch: state.preferences.voicePitch,
    voiceEngine: state.preferences.voiceEngine,
    voiceProfileId: state.preferences.voiceProfileId,
    voiceURI: state.preferences.voiceURI,
    elevenLabsVoiceId: state.preferences.elevenLabsVoiceId,
    elevenLabsModelId: state.preferences.elevenLabsModelId,
    elevenLabsStability: state.preferences.elevenLabsStability,
    elevenLabsSimilarity: state.preferences.elevenLabsSimilarity,
    elevenLabsStyle: state.preferences.elevenLabsStyle,
    sentencePauseMs: state.preferences.sentencePauseMs,
    paragraphPauseMs: state.preferences.paragraphPauseMs,
    eq: state.preferences.eq,
    ambientSound: state.preferences.ambientSound,
    ambientVolume: state.preferences.ambientVolume,
    audioVolume: state.preferences.audioVolume,
    onUpdateProgress: handleUpdateProgress,
    onLogListeningSeconds: handleLogListeningSeconds,
  });

  const pendingActionRef = useRef<{
    bookId: string;
    autoPlay: boolean;
    bookmark?: Bookmark;
  } | null>(null);

  useEffect(() => {
    const pending = pendingActionRef.current;
    if (!pending || !activeBook || activeBook.id !== pending.bookId) return;
    pendingActionRef.current = null;

    if (pending.bookmark) {
      if (activeBook.sourceType === 'tts') {
        engine.jumpToSentence(
          pending.bookmark.chapterIndex,
          pending.bookmark.sentenceIndex ?? 0,
          true
        );
      } else {
        engine.seekToSeconds(pending.bookmark.timeSeconds);
        engine.play();
      }
      return;
    }
    if (pending.autoPlay) engine.play();
  }, [activeBook, engine]);

  const openImport = useCallback((tab: ImportTab = 'file') => {
    setImportInitialTab(tab);
    setIsImportOpen(true);
  }, []);

  const handlePlayBook = useCallback(
    (book: Audiobook) => {
      if (activeBook?.id === book.id) {
        if (activeView !== 'player') {
          setActiveView('player');
          if (!engine.isPlaying) engine.play();
        } else {
          engine.togglePlay();
        }
        return;
      }
      pendingActionRef.current = { bookId: book.id, autoPlay: true };
      setState((prev) => ({ ...prev, lastActiveBookId: book.id }));
      setActiveView('player');
    },
    [activeBook?.id, activeView, engine]
  );

  const handleImportedBook = useCallback(
    (book: Audiobook, startPlaying: boolean) => {
      setState((prev) => ({
        ...prev,
        importedBooks: [book, ...prev.importedBooks],
        lastActiveBookId: startPlaying ? book.id : prev.lastActiveBookId ?? book.id,
      }));
      showToast(`Imported “${book.title}”`);
      if (startPlaying) {
        pendingActionRef.current = { bookId: book.id, autoPlay: true };
        setActiveView('player');
      } else {
        setActiveView('library');
      }
    },
    [showToast]
  );

  const handleDeleteBook = useCallback(
    async (bookId: string) => {
      if (activeBook?.id === bookId) engine.stopAll();
      await Promise.all([
        deleteAudioBlob(bookId).catch(() => {}),
        deleteBookChapters(bookId).catch(() => {}),
      ]);
      setState((prev) => {
        const remaining = prev.importedBooks.filter((b) => b.id !== bookId);
        const nextProgress = { ...prev.progressByBookId };
        delete nextProgress[bookId];
        return {
          ...prev,
          importedBooks: remaining,
          progressByBookId: nextProgress,
          bookmarks: prev.bookmarks.filter((bm) => bm.bookId !== bookId),
          lastActiveBookId:
            prev.lastActiveBookId === bookId ? remaining[0]?.id ?? null : prev.lastActiveBookId,
        };
      });
      showToast('Removed from library');
    },
    [activeBook?.id, engine, showToast]
  );

  const handleAddBookmark = useCallback(
    (note: string) => {
      if (!activeBook) return;
      const chapter =
        engine.effectiveChapters[engine.chapterIndex] ?? activeBook.chapters[0];
      const excerpt =
        activeBook.sourceType === 'tts'
          ? engine.chapterSentences[engine.sentenceIndex]?.text ?? ''
          : '';
      const bm: Bookmark = {
        id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        bookId: activeBook.id,
        chapterIndex: engine.chapterIndex,
        chapterTitle: chapter?.title ?? activeBook.title,
        sentenceIndex:
          activeBook.sourceType === 'tts' ? engine.sentenceIndex : undefined,
        timeSeconds: engine.currentTime,
        excerpt,
        note,
        createdAt: Date.now(),
      };
      setState((prev) => ({ ...prev, bookmarks: [bm, ...prev.bookmarks] }));
      showToast(`Saved bookmark at ${formatDuration(bm.timeSeconds)}`);
    },
    [activeBook, engine, showToast]
  );

  const handleJumpToBookmark = useCallback(
    (bm: Bookmark) => {
      const target = books.find((b) => b.id === bm.bookId);
      if (!target) return;
      setActiveView('player');
      if (activeBook?.id === target.id) {
        if (target.sourceType === 'tts') {
          engine.jumpToSentence(bm.chapterIndex, bm.sentenceIndex ?? 0, true);
        } else {
          engine.seekToSeconds(bm.timeSeconds);
          engine.play();
        }
      } else {
        pendingActionRef.current = { bookId: target.id, autoPlay: true, bookmark: bm };
        setState((prev) => ({ ...prev, lastActiveBookId: target.id }));
      }
    },
    [activeBook?.id, books, engine]
  );

  const handleUpdateBookmarkNote = useCallback((id: string, note: string) => {
    setState((prev) => ({
      ...prev,
      bookmarks: prev.bookmarks.map((bm) => (bm.id === id ? { ...bm, note } : bm)),
    }));
  }, []);

  const handleDeleteBookmark = useCallback(
    (id: string) => {
      setState((prev) => ({
        ...prev,
        bookmarks: prev.bookmarks.filter((bm) => bm.id !== id),
      }));
      showToast('Bookmark deleted');
    },
    [showToast]
  );

  const handleUpdatePrefs = useCallback(
    (patch: Partial<UserPreferences>) => {
      const nextEngine = patch.voiceEngine ?? state.preferences.voiceEngine;
      setState((prev) => ({
        ...prev,
        preferences: { ...prev.preferences, ...patch },
      }));

      const voiceChanged =
        patch.voiceEngine !== undefined ||
        patch.voiceURI !== undefined ||
        patch.voicePitch !== undefined ||
        patch.elevenLabsVoiceId !== undefined ||
        patch.elevenLabsModelId !== undefined ||
        patch.elevenLabsStability !== undefined ||
        patch.elevenLabsSimilarity !== undefined ||
        patch.elevenLabsStyle !== undefined ||
        (patch.playbackRate !== undefined && nextEngine !== 'elevenlabs');

      if (voiceChanged) {
        engine.restartVoiceNow({
          voiceEngine: patch.voiceEngine,
          voiceURI: patch.voiceURI,
          pitch: patch.voicePitch,
          rate: patch.playbackRate,
          elevenLabsVoiceId: patch.elevenLabsVoiceId,
          elevenLabsModelId: patch.elevenLabsModelId,
          elevenLabsStability: patch.elevenLabsStability,
          elevenLabsSimilarity: patch.elevenLabsSimilarity,
          elevenLabsStyle: patch.elevenLabsStyle,
        });
      }
    },
    [engine, state.preferences.voiceEngine]
  );

  const handleApplyVoiceProfile = useCallback(
    (profile: VoiceProfile) => {
      setState((prev) => ({
        ...prev,
        preferences: {
          ...prev.preferences,
          voiceEngine: 'browser',
          voiceProfileId: profile.id,
          voiceURI: '',
          voicePitch: profile.defaultPitch,
          playbackRate: profile.defaultRate,
          sentencePauseMs: profile.sentencePauseMs,
          paragraphPauseMs: profile.paragraphPauseMs,
        },
      }));
      engine.restartVoiceNow({
        voiceEngine: 'browser',
        profileId: profile.id,
        voiceURI: '',
        pitch: profile.defaultPitch,
        rate: profile.defaultRate,
      });
      showToast(`Voice set to ${profile.name} (${profile.accent})`);
    },
    [engine, showToast]
  );

  const handleResetVoiceDefaults = useCallback(() => {
    const firstEl = elevenLabsVoices[0];
    setState((prev) => ({
      ...prev,
      preferences: {
        ...DEFAULT_PREFERENCES,
        theme: prev.preferences.theme,
        elevenLabsVoiceId: firstEl?.voice_id ?? '',
        elevenLabsVoiceName: firstEl?.name ?? '',
      },
    }));
    engine.restartVoiceNow({
      voiceEngine: DEFAULT_PREFERENCES.voiceEngine,
      profileId: DEFAULT_PREFERENCES.voiceProfileId,
      voiceURI: '',
      pitch: DEFAULT_PREFERENCES.voicePitch,
      rate: DEFAULT_PREFERENCES.playbackRate,
      elevenLabsVoiceId: firstEl?.voice_id ?? '',
      elevenLabsModelId: DEFAULT_PREFERENCES.elevenLabsModelId,
      elevenLabsStability: DEFAULT_PREFERENCES.elevenLabsStability,
      elevenLabsSimilarity: DEFAULT_PREFERENCES.elevenLabsSimilarity,
      elevenLabsStyle: DEFAULT_PREFERENCES.elevenLabsStyle,
    });
    showToast('Voice & audio reset to defaults');
  }, [elevenLabsVoices, engine, showToast]);

  const handleToggleTheme = useCallback(() => {
    handleUpdatePrefs({
      theme: state.preferences.theme === 'light' ? 'dark' : 'light',
    });
  }, [handleUpdatePrefs, state.preferences.theme]);

  const handleCycleSpeed = useCallback(() => {
    const idx = SPEED_CYCLE.indexOf(state.preferences.playbackRate);
    const next = SPEED_CYCLE[(idx + 1) % SPEED_CYCLE.length];
    handleUpdatePrefs({ playbackRate: next });
    showToast(`Speed ${next}×`);
  }, [handleUpdatePrefs, showToast, state.preferences.playbackRate]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        target?.isContentEditable ||
        isImportOpen
      ) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        engine.togglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        engine.skipBy(-15);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        engine.skipBy(15);
      } else if (e.key.toLowerCase() === 'b' && activeBook) {
        e.preventDefault();
        handleAddBookmark('');
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        handleUpdatePrefs({
          audioVolume: state.preferences.audioVolume > 0 ? 0 : 0.92,
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeBook,
    engine,
    handleAddBookmark,
    handleUpdatePrefs,
    isImportOpen,
    state.preferences.audioVolume,
  ]);

  const minutesToday = Math.round((state.listeningLog[todayIsoDate()] ?? 0) / 60);
  const activeProfile = getVoiceProfileById(state.preferences.voiceProfileId);
  const activeVoiceLabel =
    state.preferences.voiceEngine === 'elevenlabs' &&
    state.preferences.elevenLabsVoiceId
      ? `${state.preferences.elevenLabsVoiceName || 'Narrator'} · ElevenLabs`
      : `${activeProfile.name} · ${activeProfile.accent}`;
  const currentChapterTitle =
    engine.effectiveChapters[engine.chapterIndex]?.title ?? activeBook?.title ?? '';
  const activeBookBookmarks = useMemo(() => {
    if (!activeBook) return [];
    return state.bookmarks
      .filter((bm) => bm.bookId === activeBook.id)
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [activeBook, state.bookmarks]);

  const showMiniPlayer = Boolean(activeBook) && activeView !== 'player';

  return (
    <div className="flex min-h-screen flex-col bg-[#faf9f5] text-[#141518] dark:bg-[#0f1116] dark:text-[#f3f2ed]">
      <audio
        ref={engine.audioRef}
        preload="auto"
        playsInline
        onLoadedMetadata={engine.onAudioLoadedMetadata}
        onTimeUpdate={engine.onAudioTimeUpdate}
        onEnded={engine.onAudioEnded}
        className="hidden"
      />

      <Header
        activeView={activeView}
        onNavigate={setActiveView}
        onOpenImport={() => openImport('file')}
      />

      <main
        className={`flex-1 ${
          showMiniPlayer ? 'pb-40 md:pb-24' : 'pb-24 md:pb-12'
        }`}
      >
        {activeView === 'library' && (
          <LibraryView
            books={books}
            progressByBookId={state.progressByBookId}
            activeBookId={activeBook?.id ?? null}
            isPlaying={engine.isPlaying}
            minutesToday={minutesToday}
            bookmarkCount={state.bookmarks.length}
            activeVoiceLabel={activeVoiceLabel}
            theme={state.preferences.theme}
            onToggleTheme={handleToggleTheme}
            onPlayBook={handlePlayBook}
            onDeleteBook={handleDeleteBook}
            onOpenImport={openImport}
            onOpenVoices={() => setActiveView('voices')}
          />
        )}

        {activeView === 'player' && (
          <NowPlayingView
            book={activeBook}
            chapters={engine.effectiveChapters}
            chapterIndex={engine.chapterIndex}
            sentenceIndex={engine.sentenceIndex}
            chapterSentences={engine.chapterSentences}
            currentTime={engine.currentTime}
            chapterDuration={engine.chapterDuration}
            isPlaying={engine.isPlaying}
            isLoadingAudio={engine.isLoadingAudio}
            audioError={engine.audioError}
            speechNotice={engine.speechNotice}
            playbackRate={state.preferences.playbackRate}
            activeVoiceLabel={activeVoiceLabel}
            sleepOption={engine.sleepOption}
            sleepRemainingSec={engine.sleepRemainingSec}
            transcriptSize={state.preferences.transcriptSize}
            autoScrollTranscript={state.preferences.autoScrollTranscript}
            theme={state.preferences.theme}
            bookBookmarks={activeBookBookmarks}
            onBackToLibrary={() => setActiveView('library')}
            onOpenImport={() => openImport('file')}
            onOpenVoices={() => setActiveView('voices')}
            onTogglePlay={engine.togglePlay}
            onSeekToSeconds={engine.seekToSeconds}
            onSkipBy={engine.skipBy}
            onSelectChapter={(idx) => engine.selectChapter(idx, engine.isPlaying)}
            onJumpToSentence={(chIdx, sentIdx) =>
              engine.jumpToSentence(chIdx, sentIdx, true)
            }
            onChangeRate={(rate) => handleUpdatePrefs({ playbackRate: rate })}
            onChangeSleepOption={(opt: SleepTimerOption) =>
              engine.setSleepOption(opt)
            }
            onChangeTranscriptSize={(sz: TranscriptSize) =>
              handleUpdatePrefs({ transcriptSize: sz })
            }
            onToggleAutoScroll={() =>
              handleUpdatePrefs({
                autoScrollTranscript: !state.preferences.autoScrollTranscript,
              })
            }
            onAddBookmark={handleAddBookmark}
            onJumpToBookmark={handleJumpToBookmark}
            onDeleteBookmark={handleDeleteBookmark}
          />
        )}

        {activeView === 'voices' && (
          <VoiceAudioStudioView
            preferences={state.preferences}
            rawVoices={engine.rawVoices}
            isBookPlaying={engine.isPlaying}
            elevenLabsConfigured={elevenLabsConfigured}
            elevenLabsVoices={elevenLabsVoices}
            elevenLabsLoading={elevenLabsLoading}
            elevenLabsError={elevenLabsError}
            onRefreshElevenLabs={refreshElevenLabs}
            onPauseBook={engine.pause}
            onUpdatePrefs={handleUpdatePrefs}
            onApplyProfile={handleApplyVoiceProfile}
            onResetDefaults={handleResetVoiceDefaults}
          />
        )}

        {activeView === 'bookmarks' && (
          <BookmarksView
            bookmarks={state.bookmarks}
            books={books}
            onJumpToBookmark={handleJumpToBookmark}
            onUpdateBookmarkNote={handleUpdateBookmarkNote}
            onDeleteBookmark={handleDeleteBookmark}
          />
        )}
      </main>

      <footer
        className={`hidden md:block border-t-2 border-[#141518] py-5 text-xs font-semibold text-stone-600 dark:border-[#e7e5df] dark:text-stone-400 ${
          showMiniPlayer ? 'mb-16' : ''
        }`}
      >
        <div className="mx-auto flex max-w-6xl items-center justify-between px-8">
          <span className="font-display text-sm font-bold text-[#141518] dark:text-white">
            Folio
          </span>
          <span>Only your imported books. Everything stays privately in this browser.</span>
        </div>
      </footer>

      {showMiniPlayer && activeBook && (
        <MiniPlayer
          book={activeBook}
          chapterTitle={currentChapterTitle}
          isPlaying={engine.isPlaying}
          currentTime={engine.currentTime}
          duration={engine.chapterDuration}
          playbackRate={state.preferences.playbackRate}
          onTogglePlay={engine.togglePlay}
          onSkipBack={() => engine.skipBy(-15)}
          onSkipForward={() => engine.skipBy(15)}
          onCycleSpeed={handleCycleSpeed}
          onQuickBookmark={() => handleAddBookmark('')}
          onOpenPlayer={() => setActiveView('player')}
        />
      )}

      <MobileNav activeView={activeView} onNavigate={setActiveView} />

      <ImportModal
        isOpen={isImportOpen}
        initialTab={importInitialTab}
        onClose={() => setIsImportOpen(false)}
        onImported={handleImportedBook}
      />

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="folio-card-sm fixed top-20 left-1/2 z-50 -translate-x-1/2 rounded-lg bg-[#fef3c7] px-4 py-2 text-xs font-bold text-[#141518] whitespace-nowrap"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
