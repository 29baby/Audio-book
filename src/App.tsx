import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { BookmarksView } from './components/BookmarksView';
import { Header } from './components/Header';
import { ImportModal, type ImportTab } from './components/ImportModal';
import { LibraryView } from './components/LibraryView';
import { MiniPlayer } from './components/MiniPlayer';
import { MobileNav } from './components/MobileNav';
import { NowPlayingView } from './components/NowPlayingView';
import { ProfileView } from './components/ProfileView';
import { VoiceAudioStudioView } from './components/VoiceAudioStudioView';
import { getVoiceProfileById } from './data/voices';
import { useAudioEngine } from './hooks/useAudioEngine';
import { auth } from './services/firebase';
import { bookLearner } from './services/bookLearner';
import {
  DEFAULT_PREFERENCES,
  deleteAudioBlob,
  deleteBookChapters,
  loadStoredState,
  saveStoredState,
} from './services/storage';
import { ABSTRACT_COVERS } from './utils/coverArt';
import {
  loadOrCreateUserProfile,
  type UserProfileRecord,
} from './services/userProfileService';
import type {
  AppView,
  Audiobook,
  BookProgress,
  Bookmark,
  CompanionVoiceConfig,
  CreateBookmarkInput,
  DeepgramVoice,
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
  const [deepgramConfigured, setDeepgramConfigured] = useState<boolean | null>(null);
  const [deepgramVoices, setDeepgramVoices] = useState<DeepgramVoice[]>([]);
  const [deepgramLoading, setDeepgramLoading] = useState(false);
  const [deepgramError, setDeepgramError] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfileRecord | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 2200);
  }, []);

  const latestStateRef = useRef(state);
  latestStateRef.current = state;

  useEffect(() => {
    const id = window.setTimeout(() => {
      saveStoredState(latestStateRef.current);
    }, 450);
    return () => window.clearTimeout(id);
  }, [state]);

  useEffect(() => {
    const flush = () => saveStoredState(latestStateRef.current);
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('beforeunload', flush);
      flush();
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (state.preferences.theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
  }, [state.preferences.theme]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setAuthUser(user);
      setAuthReady(true);
      if (!user) {
        setUserProfile(null);
        setProfileError(null);
        setProfileLoading(false);
      }
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!authReady || !authUser) return;
    let cancelled = false;
    setProfileLoading(true);
    setProfileError(null);

    loadOrCreateUserProfile(authUser, {
      preferredTheme: state.preferences.theme,
      preferredVoiceEngine: state.preferences.voiceEngine,
    })
      .then((profile) => {
        if (cancelled) return;
        setUserProfile(profile);
        setState((prev) => ({
          ...prev,
          preferences: {
            ...prev.preferences,
            theme: profile.preferredTheme,
            voiceEngine: profile.preferredVoiceEngine,
            dailyGoalMinutes: profile.dailyGoalMinutes || prev.preferences.dailyGoalMinutes,
          },
        }));
      })
      .catch((err) => {
        if (cancelled) return;
        setProfileError(
          err instanceof Error ? err.message : 'Unable to load your saved profile.'
        );
      })
      .finally(() => {
        if (!cancelled) setProfileLoading(false);
      });

    return () => {
      cancelled = true;
    };
    // Only reload when the authenticated user UID changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, authUser?.uid]);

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

  const refreshDeepgram = useCallback(async () => {
    setDeepgramLoading(true);
    setDeepgramError(null);
    try {
      const [statusRes, voicesRes] = await Promise.all([
        fetch('/api/deepgram/status', { cache: 'no-store' }),
        fetch('/api/deepgram/voices', { cache: 'no-store' }),
      ]);
      if (statusRes.ok) {
        const statusData = (await statusRes.json()) as { configured?: boolean };
        setDeepgramConfigured(Boolean(statusData?.configured));
      } else {
        setDeepgramConfigured(false);
      }

      if (voicesRes.ok) {
        const voicesData = (await voicesRes.json()) as { voices?: DeepgramVoice[] };
        const list = Array.isArray(voicesData?.voices) ? voicesData.voices : [];
        setDeepgramVoices(list);
        if (list.length > 0) {
          setState((prev) => {
            const hasCurrent =
              prev.preferences.deepgramVoiceId &&
              list.some((v) => v.voice_id === prev.preferences.deepgramVoiceId);
            if (hasCurrent) return prev;
            return {
              ...prev,
              preferences: {
                ...prev.preferences,
                deepgramVoiceId: list[0].voice_id,
                deepgramVoiceName: list[0].name,
              },
            };
          });
        }
      } else {
        setDeepgramError('Could not load Deepgram voice catalog.');
      }
    } catch {
      setDeepgramError('Unable to reach the server to check Deepgram status.');
    } finally {
      setDeepgramLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshElevenLabs();
    refreshDeepgram();
  }, [refreshDeepgram, refreshElevenLabs]);

  const books = state.importedBooks;

  const activeBook = useMemo<Audiobook | null>(() => {
    if (books.length === 0) return null;
    if (!state.lastActiveBookId) return books[0];
    return books.find((b) => b.id === state.lastActiveBookId) ?? books[0];
  }, [books, state.lastActiveBookId]);

  const activeProgress = activeBook
    ? state.progressByBookId[activeBook.id] ?? null
    : null;

  // Automatically pre-learn every saved book in the background so Companion answers are instant
  useEffect(() => {
    if (books.length === 0) return;
    void bookLearner.syncLibrary(books, activeBook?.id ?? null);
  }, [books, activeBook?.id]);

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
    deepgramVoiceId: state.preferences.deepgramVoiceId,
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
    chapterIndex?: number;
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
    if (typeof pending.chapterIndex === 'number') {
      engine.selectChapter(pending.chapterIndex, pending.autoPlay);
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
      engine.stopAll();
      pendingActionRef.current = { bookId: book.id, autoPlay: true };
      setState((prev) => ({ ...prev, lastActiveBookId: book.id }));
      setActiveView('player');
    },
    [activeBook?.id, activeView, engine]
  );

  const handleTogglePlayBookInline = useCallback(
    (book: Audiobook) => {
      if (activeBook?.id === book.id) {
        engine.togglePlay();
        return;
      }
      engine.stopAll();
      pendingActionRef.current = { bookId: book.id, autoPlay: true };
      setState((prev) => ({ ...prev, lastActiveBookId: book.id }));
    },
    [activeBook?.id, engine]
  );

  const handlePlayChapterInline = useCallback(
    (book: Audiobook, chapterIndex: number) => {
      if (activeBook?.id === book.id) {
        engine.selectChapter(chapterIndex, true);
        return;
      }
      engine.stopAll();
      pendingActionRef.current = {
        bookId: book.id,
        autoPlay: true,
        chapterIndex,
      };
      setState((prev) => ({ ...prev, lastActiveBookId: book.id }));
    },
    [activeBook?.id, engine]
  );

  const handleImportedBook = useCallback(
    (book: Audiobook, startPlaying: boolean) => {
      setState((prev) => ({
        ...prev,
        importedBooks: [book, ...prev.importedBooks],
        lastActiveBookId: startPlaying ? book.id : prev.lastActiveBookId ?? book.id,
      }));
      // Immediately start learning the uploaded book before the user asks any question
      bookLearner.enqueue(book, true, true);
      showToast(`Imported “${book.title}” — learning for instant Q&A`);
      if (startPlaying) {
        engine.stopAll();
        pendingActionRef.current = { bookId: book.id, autoPlay: true };
        setActiveView('player');
      } else {
        setActiveView('library');
      }
    },
    [engine, showToast]
  );

  const handleDeleteBook = useCallback(
    async (bookId: string) => {
      if (activeBook?.id === bookId) engine.stopAll();
      bookLearner.remove(bookId);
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

  const handleUpdateBookCoverStyle = useCallback(
    (bookId: string, abstractCoverId: string) => {
      const chosen = ABSTRACT_COVERS.find((c) => c.id === abstractCoverId);
      setState((prev) => ({
        ...prev,
        importedBooks: prev.importedBooks.map((b) =>
          b.id === bookId
            ? {
                ...b,
                abstractCoverId,
                coverUrl: undefined,
                coverGradient: chosen ? chosen.gradient : b.coverGradient,
                coverAccent: chosen ? chosen.accent : b.coverAccent,
              }
            : b
        ),
      }));
      if (chosen) {
        showToast(`Cover style updated to ${chosen.label}`);
      }
    },
    [showToast]
  );

  const handleAddBookmark = useCallback(
    (input: string | CreateBookmarkInput = '') => {
      if (!activeBook) return;
      const payload: CreateBookmarkInput =
        typeof input === 'string' ? { note: input } : input;

      const targetChapterIdx =
        typeof payload.chapterIndex === 'number'
          ? payload.chapterIndex
          : engine.chapterIndex;
      const totalChapters =
        engine.effectiveChapters.length > 0
          ? engine.effectiveChapters.length
          : activeBook.chapters.length;
      const chapter =
        engine.effectiveChapters[targetChapterIdx] ??
        activeBook.chapters[targetChapterIdx] ??
        activeBook.chapters[0];
      const defaultExcerpt =
        activeBook.sourceType === 'tts'
          ? engine.chapterSentences[engine.sentenceIndex]?.text ?? ''
          : '';
      const excerpt =
        payload.excerpt !== undefined ? payload.excerpt.trim() : defaultExcerpt;

      const bm: Bookmark = {
        id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        bookId: activeBook.id,
        bookTitle: activeBook.title,
        bookAuthor: activeBook.author,
        chapterIndex: targetChapterIdx,
        chapterNumber: chapter?.number ?? targetChapterIdx + 1,
        totalChapters,
        chapterTitle: chapter?.title ?? activeBook.title,
        sentenceIndex:
          payload.sentenceIndex !== undefined
            ? payload.sentenceIndex
            : activeBook.sourceType === 'tts'
            ? engine.sentenceIndex
            : undefined,
        endSentenceIndex: payload.endSentenceIndex,
        timeSeconds:
          payload.timeSeconds !== undefined
            ? payload.timeSeconds
            : engine.currentTime,
        endTimeSeconds: payload.endTimeSeconds,
        excerpt,
        note: payload.note.trim(),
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
        engine.stopAll();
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
        patch.deepgramVoiceId !== undefined;
      void nextEngine;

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
          deepgramVoiceId: patch.deepgramVoiceId,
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
    const firstDg = deepgramVoices[0];
    setState((prev) => ({
      ...prev,
      preferences: {
        ...DEFAULT_PREFERENCES,
        theme: prev.preferences.theme,
        elevenLabsVoiceId: firstEl?.voice_id ?? '',
        elevenLabsVoiceName: firstEl?.name ?? '',
        deepgramVoiceId: firstDg?.voice_id ?? DEFAULT_PREFERENCES.deepgramVoiceId,
        deepgramVoiceName: firstDg?.name ?? DEFAULT_PREFERENCES.deepgramVoiceName,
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
      deepgramVoiceId: firstDg?.voice_id ?? DEFAULT_PREFERENCES.deepgramVoiceId,
    });
    showToast('Voice & audio reset to defaults');
  }, [deepgramVoices, elevenLabsVoices, engine, showToast]);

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
    state.preferences.voiceEngine === 'deepgram'
      ? `${state.preferences.deepgramVoiceName || 'Draco'} · Deepgram`
      : state.preferences.voiceEngine === 'elevenlabs' &&
        state.preferences.elevenLabsVoiceId
      ? `${state.preferences.elevenLabsVoiceName || 'Narrator'} · ElevenLabs`
      : `${activeProfile.name} · ${activeProfile.accent}`;
  const companionVoiceConfig: CompanionVoiceConfig = useMemo(
    () => ({
      voiceEngine: state.preferences.voiceEngine,
      voiceProfileId: state.preferences.voiceProfileId,
      voicePitch: state.preferences.voicePitch,
      voiceURI: state.preferences.voiceURI,
      deepgramVoiceId: state.preferences.deepgramVoiceId,
      elevenLabsVoiceId: state.preferences.elevenLabsVoiceId,
      elevenLabsModelId: state.preferences.elevenLabsModelId,
      elevenLabsStability: state.preferences.elevenLabsStability,
      elevenLabsSimilarity: state.preferences.elevenLabsSimilarity,
      elevenLabsStyle: state.preferences.elevenLabsStyle,
      playbackRate: state.preferences.playbackRate,
      audioVolume: state.preferences.audioVolume,
      activeVoiceLabel,
    }),
    [
      activeVoiceLabel,
      state.preferences.audioVolume,
      state.preferences.deepgramVoiceId,
      state.preferences.elevenLabsModelId,
      state.preferences.elevenLabsSimilarity,
      state.preferences.elevenLabsStability,
      state.preferences.elevenLabsStyle,
      state.preferences.elevenLabsVoiceId,
      state.preferences.playbackRate,
      state.preferences.voiceEngine,
      state.preferences.voicePitch,
      state.preferences.voiceProfileId,
      state.preferences.voiceURI,
    ]
  );
  const currentChapterObj =
    engine.effectiveChapters[engine.chapterIndex] ?? activeBook?.chapters[0];
  const currentChapterTitle = currentChapterObj?.title ?? activeBook?.title ?? '';
  const currentChapterNumber = currentChapterObj?.number ?? engine.chapterIndex + 1;
  const totalChaptersCount =
    engine.effectiveChapters.length > 0
      ? engine.effectiveChapters.length
      : activeBook?.chapters.length ?? 1;
  const activeBookBookmarks = useMemo(() => {
    if (!activeBook) return [];
    return state.bookmarks
      .filter((bm) => bm.bookId === activeBook.id)
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [activeBook, state.bookmarks]);

  const showMiniPlayer = Boolean(activeBook) && activeView !== 'player';
  const profileLabel = userProfile?.displayName
    ? userProfile.displayName.split(/\s+/)[0].slice(0, 14)
    : authUser
    ? 'Profile'
    : 'Sign In';

  return (
    <div className="flex min-h-screen flex-col bg-[#ebe7de] text-[#121614] dark:bg-[#141715] dark:text-[#eae7e0]">
      <audio
        ref={engine.audioRef}
        preload="auto"
        playsInline
        aria-hidden="true"
        onLoadedMetadata={engine.onAudioLoadedMetadata}
        onTimeUpdate={engine.onAudioTimeUpdate}
        onPlay={engine.onAudioPlay}
        onPause={engine.onAudioPause}
        onPlaying={engine.onAudioPlaying}
        onWaiting={engine.onAudioWaiting}
        onEnded={engine.onAudioEnded}
        onError={engine.onAudioError}
        className="sr-only"
      />

      <Header
        activeView={activeView}
        profileLabel={profileLabel}
        theme={state.preferences.theme}
        onToggleTheme={handleToggleTheme}
        onNavigate={setActiveView}
        onOpenImport={() => openImport('file')}
      />

      <main
        className={`flex-1 ${
          showMiniPlayer ? 'pb-44 md:pb-28' : 'pb-28 md:pb-14'
        }`}
      >
        {activeView === 'library' && (
          <LibraryView
            books={books}
            progressByBookId={state.progressByBookId}
            bookmarks={state.bookmarks}
            listeningLog={state.listeningLog}
            activeBookId={activeBook?.id ?? null}
            activeChapterIndex={engine.chapterIndex}
            activeSentenceIndex={engine.sentenceIndex}
            activeCurrentTime={engine.currentTime}
            playbackRate={state.preferences.playbackRate}
            isPlaying={engine.isPlaying}
            bookmarkCount={state.bookmarks.length}
            voiceConfig={companionVoiceConfig}
            dailyGoalMinutes={state.preferences.dailyGoalMinutes}
            weeklyGoalDays={state.preferences.weeklyGoalDays}
            celebrateGoals={state.preferences.celebrateGoals}
            lastCelebratedDailyDate={state.preferences.lastCelebratedDailyDate}
            lastCelebratedWeeklyKey={state.preferences.lastCelebratedWeeklyKey}
            onUpdateGoals={handleUpdatePrefs}
            onPlayBook={handlePlayBook}
            onTogglePlayInline={handleTogglePlayBookInline}
            onPlayChapterInline={handlePlayChapterInline}
            onSkipBy={engine.skipBy}
            onCycleSpeed={handleCycleSpeed}
            onPauseBook={engine.pause}
            onAddBookmark={handleAddBookmark}
            onJumpToBookmark={handleJumpToBookmark}
            onDeleteBookmark={handleDeleteBookmark}
            onDeleteBook={handleDeleteBook}
            onUpdateBookCoverStyle={handleUpdateBookCoverStyle}
            onOpenImport={openImport}
            onOpenBookmarks={() => setActiveView('bookmarks')}
            onNotice={showToast}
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
            isBuffering={engine.isBuffering}
            isPlayingOfflineVoice={engine.isPlayingOfflineVoice}
            isLoadingAudio={engine.isLoadingAudio}
            audioError={engine.audioError}
            speechNotice={engine.speechNotice}
            playbackRate={state.preferences.playbackRate}
            activeVoiceLabel={activeVoiceLabel}
            voiceConfig={companionVoiceConfig}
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
            onNotice={showToast}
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
            deepgramConfigured={deepgramConfigured}
            deepgramVoices={deepgramVoices}
            deepgramLoading={deepgramLoading}
            deepgramError={deepgramError}
            onRefreshDeepgram={refreshDeepgram}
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
            onNotice={showToast}
          />
        )}

        {activeView === 'profile' && (
          <ProfileView
            authReady={authReady}
            user={authUser}
            profile={userProfile}
            profileLoading={profileLoading}
            profileError={profileError}
            importedCount={books.length}
            bookmarkCount={state.bookmarks.length}
            minutesToday={minutesToday}
            onProfileUpdated={(patch) => {
              setUserProfile((prev) => (prev ? { ...prev, ...patch } : prev));
              if (patch.dailyGoalMinutes !== undefined) {
                handleUpdatePrefs({ dailyGoalMinutes: patch.dailyGoalMinutes });
              }
            }}
            onApplySyncedPreferences={({ theme, voiceEngine }) =>
              handleUpdatePrefs({ theme, voiceEngine })
            }
            onShowToast={showToast}
          />
        )}
      </main>

      <footer
        className={`hidden md:block border-t border-[#c7c0b2] py-6 text-sm font-medium text-[#49524b] dark:border-[#2c322e] dark:text-[#8f9790] ${
          showMiniPlayer ? 'mb-[76px]' : ''
        }`}
      >
        <div className="mx-auto flex max-w-6xl items-center justify-between px-8">
          <div className="flex items-center gap-2.5">
            <div className="h-[38px] w-[38px] overflow-hidden rounded-full flex items-center justify-center">
              <img
                src="/assets/aistudio/C8DB4837-A590-41F2-BD30-307517352786_a648aa8c.png"
                alt="Folio logo"
                className="h-full w-full object-cover scale-[2.4]"
              />
            </div>
            <span className="font-display text-base font-semibold text-[#121614] dark:text-[#eae7e0]">
              Folio
            </span>
          </div>
          <span>Only your imported books. Everything stays privately in this browser.</span>
        </div>
      </footer>

      {showMiniPlayer && activeBook && (
        <MiniPlayer
          book={activeBook}
          chapterNumber={currentChapterNumber}
          totalChapters={totalChaptersCount}
          chapterTitle={currentChapterTitle}
          isPlaying={engine.isPlaying}
          isBuffering={engine.isBuffering}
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
          className="folio-card-sm fixed top-[84px] left-1/2 z-50 -translate-x-1/2 rounded-xl border-transparent bg-[#1a3b2b] px-5 py-2.5 text-sm font-semibold text-[#fcfbf8] dark:border-transparent dark:bg-[#b8cfc0] dark:text-[#141f19] whitespace-nowrap"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
