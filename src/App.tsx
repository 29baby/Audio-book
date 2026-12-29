import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { Moon, Sun } from 'lucide-react';
import authHeroArt from './assets/images/cover_botanical_noir_1797930060882.jpg';
import oakGrainV from './assets/images/oak_shelf_back_panel_1798110642325.jpg';
import oakGrainH from './assets/images/oak_shelf_horizontal_plank_1798110643180.jpg';
import shelfEmptyBayArt from './assets/images/shelf_empty_oak_bay_1798114776681.jpg';
import shelfTopArt from './assets/images/shelf_top_roman_flowers_1798109993602.jpg';
import { AuthPanel } from './components/AuthPanel';
import { BookmarksView } from './components/BookmarksView';
import { BookReaderView } from './components/BookReaderView';
import { Header } from './components/Header';
import { ImportModal, type ImportTab } from './components/ImportModal';
import { LibraryView } from './components/LibraryView';
import { LoadingSplash } from './components/LoadingSplash';
import { MiniPlayer } from './components/MiniPlayer';
import { MobileNav } from './components/MobileNav';
import { MusicNowPlayingPage } from './components/MusicNowPlayingPage';
import { NowPlayingView } from './components/NowPlayingView';
import { OfflineIndicator } from './components/OfflineIndicator';
import { ProfileView } from './components/ProfileView';
import { PWAInstallPrompt } from './components/PWAInstallButton';
import { VoiceAudioStudioView } from './components/VoiceAudioStudioView';
import { getVoiceProfileById } from './data/voices';
import { useAudioEngine } from './hooks/useAudioEngine';
import {
  deleteBookFromCloud,
  deleteBookmarkFromCloud,
  loadFullAccountSnapshot,
  migrateLegacyStateToCloud,
  recordListeningEventInCloud,
  repairBookCoverUrlInCloud,
  saveBookToCloud,
  saveBookmarkToCloud,
  saveListeningDayToCloud,
  saveMusicStateToCloud,
  savePreferencesToCloud,
  saveProgressToCloud,
  updateBookmarkNoteInCloud,
  type CloudMusicState,
  type ListeningEventRecord,
} from './services/accountSyncService';
import { bookLearner } from './services/bookLearner';
import { auth } from './services/firebase';
import { musicEngine } from './services/musicEngine';
import { syncVinylFromCloud } from './services/vinylDiscStore';
import {
  DEFAULT_PREFERENCES,
  clearDeletedBook,
  deleteAudioBlob,
  deleteBookChapters,
  deleteBookDigest,
  getDeletedBookIds,
  hasPendingLegacyMigration,
  loadStoredState,
  loadStoredStateForUser,
  markBookDeleted,
  markLegacyMigrated,
  saveStoredStateForUser,
} from './services/storage';
import { deleteAllOfflineBookData } from './services/freeVoiceOfflineStore';
import {
  loadLastReadBookId,
  saveLastReadBookId,
} from './services/readerStore';
import {
  loadOrCreateUserProfile,
  type UserProfileRecord,
} from './services/userProfileService';
import type {
  AppView,
  Audiobook,
  BookProgress,
  Bookmark,
  Chapter,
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
const GATE_THEME_KEY = 'folio_theme_pref_v1';

function readGateTheme(): 'light' | 'dark' {
  try {
    return window.localStorage.getItem(GATE_THEME_KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

function writeGateTheme(theme: 'light' | 'dark'): void {
  try {
    window.localStorage.setItem(GATE_THEME_KEY, theme);
  } catch {
    // Ignore storage quota errors
  }
}

const CORE_VISUAL_ASSETS = [
  '/assets/aistudio/C8DB4837-A590-41F2-BD30-307517352786_a648aa8c.png',
  '/assets/aistudio/IMG_6258_40a1f191.png',
  oakGrainV,
  oakGrainH,
  shelfEmptyBayArt,
  shelfTopArt,
  authHeroArt,
];

function waitForAnimationFrames(count = 2): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      resolve();
      return;
    }
    let remaining = Math.max(1, count);
    const step = () => {
      remaining -= 1;
      if (remaining <= 0) resolve();
      else window.requestAnimationFrame(step);
    };
    window.requestAnimationFrame(step);
  });
}

async function waitForVisualsReady(container: ParentNode | null, maxWaitMs = 3400): Promise<void> {
  if (typeof window === 'undefined') return;

  const deadlinePromise = new Promise<void>((resolve) => {
    window.setTimeout(resolve, maxWaitMs);
  });

  const work = (async () => {
    await waitForAnimationFrames(2);

    const fontsReady =
      typeof document !== 'undefined' && 'fonts' in document && document.fonts?.ready
        ? document.fonts.ready.catch(() => {})
        : Promise.resolve();

    const imgs = container ? Array.from(container.querySelectorAll('img')) : [];
    const imgTasks = imgs.map(
      (img) =>
        new Promise<void>((resolve) => {
          const finishDecode = () => {
            if (typeof img.decode === 'function') {
              img.decode().then(() => resolve()).catch(() => resolve());
            } else {
              resolve();
            }
          };
          if (img.complete) {
            finishDecode();
            return;
          }
          const done = () => {
            img.removeEventListener('load', done);
            img.removeEventListener('error', done);
            finishDecode();
          };
          img.addEventListener('load', done, { once: true });
          img.addEventListener('error', done, { once: true });
        })
    );

    await Promise.all([fontsReady, ...imgTasks]);
    await waitForAnimationFrames(1);
  })();

  await Promise.race([work, deadlinePromise]);
}

interface AuthenticatedFolioProps {
  user: User;
  showToast: (message: string) => void;
  onThemeSynced: (theme: 'light' | 'dark') => void;
  splashVisible?: boolean;
  onSplashStatus?: (message: string) => void;
  onInitialReady?: () => void;
}

function AuthenticatedFolio({
  user,
  showToast,
  onThemeSynced,
  splashVisible = false,
  onSplashStatus,
  onInitialReady,
}: AuthenticatedFolioProps) {
  const uid = user.uid;
  const [state, setState] = useState<StoredState>(() => loadStoredStateForUser(uid));
  const [activeView, setActiveView] = useState<AppView>('library');
  const [readerBookId, setReaderBookId] = useState<string | null>(() => loadLastReadBookId(uid));
  const [readerChapterIndex, setReaderChapterIndex] = useState<number | null>(null);
  const [musicArtistKey, setMusicArtistKey] = useState<string | null>(null);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [importInitialTab, setImportInitialTab] = useState<ImportTab>('file');

  const [elevenLabsConfigured, setElevenLabsConfigured] = useState<boolean | null>(null);
  const [elevenLabsVoices, setElevenLabsVoices] = useState<ElevenLabsVoice[]>([]);
  const [elevenLabsLoading, setElevenLabsLoading] = useState(false);
  const [elevenLabsError, setElevenLabsError] = useState<string | null>(null);
  const [deepgramConfigured, setDeepgramConfigured] = useState<boolean | null>(null);
  const [deepgramVoices, setDeepgramVoices] = useState<DeepgramVoice[]>([]);
  const [deepgramLoading, setDeepgramLoading] = useState(false);
  const [deepgramError, setDeepgramError] = useState<string | null>(null);
  const [voicesChecked, setVoicesChecked] = useState(false);

  const [userProfile, setUserProfile] = useState<UserProfileRecord | null>(null);
  const [profileLoading, setProfileLoading] = useState(true);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [cloudLoading, setCloudLoading] = useState(true);
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);
  const [listeningEvents, setListeningEvents] = useState<ListeningEventRecord[]>([]);
  const [syncAttempt, setSyncAttempt] = useState(0);

  const shellRef = useRef<HTMLDivElement | null>(null);
  const initialReadySentRef = useRef(false);
  const onInitialReadyRef = useRef(onInitialReady);
  onInitialReadyRef.current = onInitialReady;
  const onSplashStatusRef = useRef(onSplashStatus);
  onSplashStatusRef.current = onSplashStatus;

  const latestStateRef = useRef(state);
  latestStateRef.current = state;

  const cloudHydratedUidRef = useRef<string | null>(null);
  const lastBookEventKeyRef = useRef<string>('');
  const pendingProgressRef = useRef<Map<string, BookProgress>>(new Map());
  const progressTimerRef = useRef<number | null>(null);
  const pendingHistoryRef = useRef<Map<string, number>>(new Map());
  const historyTimerRef = useRef<number | null>(null);
  const prefsDirtyRef = useRef(false);
  const prefsTimerRef = useRef<number | null>(null);
  const pendingMusicRef = useRef<CloudMusicState | null>(null);
  const musicTimerRef = useRef<number | null>(null);
  const bookmarkNoteTimersRef = useRef<Map<string, number>>(new Map());
  const saveStateTimerRef = useRef<number | null>(null);

  const reportSyncError = useCallback((err: unknown) => {
    const raw = err instanceof Error ? err.message : '';
    if (raw.includes('permission-denied') || raw.includes('Missing or insufficient')) {
      setCloudSyncError(
        'Cloud sync could not save a change right now. Please sign in again or retry.'
      );
      return;
    }
    setCloudSyncError('Some changes have not synced to the cloud yet. Check your connection.');
  }, []);

  const clearPendingTimers = useCallback(() => {
    if (progressTimerRef.current !== null) {
      window.clearTimeout(progressTimerRef.current);
      progressTimerRef.current = null;
    }
    if (historyTimerRef.current !== null) {
      window.clearTimeout(historyTimerRef.current);
      historyTimerRef.current = null;
    }
    if (prefsTimerRef.current !== null) {
      window.clearTimeout(prefsTimerRef.current);
      prefsTimerRef.current = null;
    }
    if (musicTimerRef.current !== null) {
      window.clearTimeout(musicTimerRef.current);
      musicTimerRef.current = null;
    }
    if (saveStateTimerRef.current !== null) {
      window.clearTimeout(saveStateTimerRef.current);
      saveStateTimerRef.current = null;
    }
    for (const timer of bookmarkNoteTimersRef.current.values()) {
      window.clearTimeout(timer);
    }
    bookmarkNoteTimersRef.current.clear();
  }, []);

  const flushCloudWrites = useCallback(() => {
    if (cloudHydratedUidRef.current !== uid) return;
    if (auth.currentUser?.uid !== uid) return;

    saveStoredStateForUser(uid, latestStateRef.current);

    if (pendingProgressRef.current.size > 0) {
      const items = Array.from(pendingProgressRef.current.values());
      pendingProgressRef.current.clear();
      for (const prog of items) {
        void saveProgressToCloud(uid, prog).catch(reportSyncError);
      }
    }

    if (pendingHistoryRef.current.size > 0) {
      const entries = Array.from(pendingHistoryRef.current.entries());
      pendingHistoryRef.current.clear();
      for (const [dateKey, seconds] of entries) {
        void saveListeningDayToCloud(uid, dateKey, seconds).catch(reportSyncError);
      }
    }

    if (prefsDirtyRef.current) {
      prefsDirtyRef.current = false;
      void savePreferencesToCloud(
        uid,
        latestStateRef.current.preferences,
        latestStateRef.current.lastActiveBookId
      ).catch(reportSyncError);
    }

    if (pendingMusicRef.current) {
      const snap = pendingMusicRef.current;
      pendingMusicRef.current = null;
      void saveMusicStateToCloud(uid, snap).catch(reportSyncError);
    }
  }, [reportSyncError, uid]);

  const scheduleProgressSync = useCallback(
    (progress: BookProgress, immediate = false) => {
      if (cloudHydratedUidRef.current !== uid) return;
      if (immediate) {
        pendingProgressRef.current.delete(progress.bookId);
        void saveProgressToCloud(uid, progress).catch(reportSyncError);
        return;
      }
      pendingProgressRef.current.set(progress.bookId, progress);
      if (progressTimerRef.current !== null) return;
      progressTimerRef.current = window.setTimeout(() => {
        progressTimerRef.current = null;
        if (cloudHydratedUidRef.current !== uid || auth.currentUser?.uid !== uid) return;
        const items = Array.from(pendingProgressRef.current.values());
        pendingProgressRef.current.clear();
        for (const prog of items) {
          void saveProgressToCloud(uid, prog).catch(reportSyncError);
        }
      }, 1800);
    },
    [reportSyncError, uid]
  );

  const scheduleHistorySync = useCallback(
    (dateKey: string, totalSeconds: number) => {
      if (cloudHydratedUidRef.current !== uid) return;
      pendingHistoryRef.current.set(dateKey, totalSeconds);
      if (historyTimerRef.current !== null) return;
      historyTimerRef.current = window.setTimeout(() => {
        historyTimerRef.current = null;
        if (cloudHydratedUidRef.current !== uid || auth.currentUser?.uid !== uid) return;
        const entries = Array.from(pendingHistoryRef.current.entries());
        pendingHistoryRef.current.clear();
        for (const [key, secs] of entries) {
          void saveListeningDayToCloud(uid, key, secs).catch(reportSyncError);
        }
      }, 4500);
    },
    [reportSyncError, uid]
  );

  const schedulePrefsSync = useCallback(() => {
    if (cloudHydratedUidRef.current !== uid) return;
    prefsDirtyRef.current = true;
    if (prefsTimerRef.current !== null) window.clearTimeout(prefsTimerRef.current);
    prefsTimerRef.current = window.setTimeout(() => {
      prefsTimerRef.current = null;
      if (!prefsDirtyRef.current) return;
      if (cloudHydratedUidRef.current !== uid || auth.currentUser?.uid !== uid) return;
      prefsDirtyRef.current = false;
      void savePreferencesToCloud(
        uid,
        latestStateRef.current.preferences,
        latestStateRef.current.lastActiveBookId
      ).catch(reportSyncError);
    }, 1000);
  }, [reportSyncError, uid]);

  // Persist UID-scoped local cache on state changes
  useEffect(() => {
    if (saveStateTimerRef.current !== null) window.clearTimeout(saveStateTimerRef.current);
    saveStateTimerRef.current = window.setTimeout(() => {
      saveStateTimerRef.current = null;
      saveStoredStateForUser(uid, latestStateRef.current);
    }, 450);
    return () => {
      if (saveStateTimerRef.current !== null) {
        window.clearTimeout(saveStateTimerRef.current);
        saveStateTimerRef.current = null;
      }
    };
  }, [state, uid]);

  // Keep theme synced with document + gate preference
  useEffect(() => {
    onThemeSynced(state.preferences.theme);
  }, [onThemeSynced, state.preferences.theme]);

  // Flush pending cloud writes on page hide / unload, and reset music engine cleanly on sign-out unmount
  useEffect(() => {
    const handleUnload = () => flushCloudWrites();
    window.addEventListener('pagehide', handleUnload);
    window.addEventListener('beforeunload', handleUnload);
    return () => {
      window.removeEventListener('pagehide', handleUnload);
      window.removeEventListener('beforeunload', handleUnload);
      if (auth.currentUser?.uid === uid) {
        flushCloudWrites();
      }
      clearPendingTimers();
      musicEngine.setCloudSyncCallbacks({});
      musicEngine.resetForSignOut();
      cloudHydratedUidRef.current = null;
    };
  }, [clearPendingTimers, flushCloudWrites, uid]);

  // Wire music cloud sync callbacks strictly for this authenticated account
  useEffect(() => {
    musicEngine.setCloudSyncCallbacks({
      onChange: (snap) => {
        if (cloudHydratedUidRef.current !== uid) return;
        pendingMusicRef.current = snap;
        if (musicTimerRef.current !== null) window.clearTimeout(musicTimerRef.current);
        musicTimerRef.current = window.setTimeout(() => {
          musicTimerRef.current = null;
          if (!pendingMusicRef.current) return;
          if (cloudHydratedUidRef.current !== uid || auth.currentUser?.uid !== uid) return;
          const nextSnap = pendingMusicRef.current;
          pendingMusicRef.current = null;
          void saveMusicStateToCloud(uid, nextSnap).catch(reportSyncError);
        }, 1200);
      },
    });
    return () => {
      musicEngine.setCloudSyncCallbacks({});
    };
  }, [reportSyncError, uid]);

  // Keep user's saved vinyl designs & active disc synced from Firestore
  useEffect(() => {
    void syncVinylFromCloud(uid).catch(() => {});
  }, [uid]);

  // Load account profile + complete cloud snapshot (and run one-time legacy migration if applicable)
  useEffect(() => {
    let cancelled = false;
    setProfileLoading(true);
    setProfileError(null);
    setCloudLoading(true);
    setCloudSyncError(null);
    cloudHydratedUidRef.current = null;

    const cachedState = latestStateRef.current;

    Promise.all([
      loadOrCreateUserProfile(user, {
        preferredTheme: cachedState.preferences.theme,
        preferredVoiceEngine: cachedState.preferences.voiceEngine,
      }),
      loadFullAccountSnapshot(uid),
    ])
      .then(async ([profile, snapshot]) => {
        if (cancelled) return;
        setUserProfile(profile);

        if (!snapshot.hasCloudData && hasPendingLegacyMigration()) {
          const legacyState = loadStoredState();
          const legacyMusic = musicEngine.getLegacyPrefsSnapshot();
          const hasLegacyContent =
            legacyState.importedBooks.length > 0 ||
            legacyState.bookmarks.length > 0 ||
            Object.keys(legacyState.listeningLog).length > 0 ||
            Boolean(legacyMusic);

          if (hasLegacyContent) {
            await migrateLegacyStateToCloud(uid, legacyState, legacyMusic);
            markLegacyMigrated(uid);
            if (cancelled) return;

            const mergedPrefs: UserPreferences = {
              ...legacyState.preferences,
              theme: profile.preferredTheme || legacyState.preferences.theme,
              voiceEngine: profile.preferredVoiceEngine || legacyState.preferences.voiceEngine,
              dailyGoalMinutes:
                profile.dailyGoalMinutes || legacyState.preferences.dailyGoalMinutes,
            };
            const hydrated: StoredState = {
              ...legacyState,
              preferences: mergedPrefs,
            };
            setState(hydrated);
            saveStoredStateForUser(uid, hydrated);
            musicEngine.applyCloudSnapshot(uid, legacyMusic);
            cloudHydratedUidRef.current = uid;
            showToast('Your library has been synced to your account');
            return;
          }
        }

        const basePrefs: UserPreferences = snapshot.preferences
          ? {
              ...DEFAULT_PREFERENCES,
              ...snapshot.preferences,
              theme: snapshot.preferences.theme ?? profile.preferredTheme,
              roomMood:
                snapshot.preferences.roomMood ?? cachedState.preferences.roomMood ?? 'normal',
              voiceEngine: snapshot.preferences.voiceEngine ?? profile.preferredVoiceEngine,
              dailyGoalMinutes:
                snapshot.preferences.dailyGoalMinutes || profile.dailyGoalMinutes || 30,
            }
          : {
              ...DEFAULT_PREFERENCES,
              ...cachedState.preferences,
              theme: profile.preferredTheme,
              roomMood: cachedState.preferences.roomMood ?? 'normal',
              voiceEngine: profile.preferredVoiceEngine,
              dailyGoalMinutes: profile.dailyGoalMinutes || cachedState.preferences.dailyGoalMinutes,
            };

        const cachedCoversById = new Map<string, string>();
        const cachedBooksById = new Map<string, Audiobook>();
        for (const cachedBook of cachedState.importedBooks) {
          cachedBooksById.set(cachedBook.id, cachedBook);
          const cachedCover = cachedBook.coverUrl?.trim();
          if (cachedCover) {
            cachedCoversById.set(cachedBook.id, cachedCover);
          }
        }

        const deletedIds = getDeletedBookIds(uid);

        const cloudBooks = snapshot.books.map((cloudBook) => {
          if (cloudBook.coverUrl?.trim()) return cloudBook;
          const cachedCover = cachedCoversById.get(cloudBook.id);
          if (!cachedCover) return cloudBook;
          void repairBookCoverUrlInCloud(uid, cloudBook.id, cachedCover);
          return { ...cloudBook, coverUrl: cachedCover };
        });

        // Any local book that hasn't finished syncing to cloud (and wasn't deleted by the user)
        // MUST BE PRESERVED so a site reload never erases the user's books!
        const cloudBookIds = new Set(cloudBooks.map((b) => b.id));
        const localPendingBooks: Audiobook[] = [];
        for (const cachedBook of cachedState.importedBooks) {
          if (!cloudBookIds.has(cachedBook.id) && !deletedIds.has(cachedBook.id)) {
            localPendingBooks.push(cachedBook);
            void saveBookToCloud(uid, cachedBook).catch(() => {});
          }
        }

        const mergedBooks = [...cloudBooks, ...localPendingBooks];

        const validBookIds = new Set(mergedBooks.map((b) => b.id));
        const nextLastActive =
          snapshot.lastActiveBookId && validBookIds.has(snapshot.lastActiveBookId)
            ? snapshot.lastActiveBookId
            : mergedBooks[0]?.id ?? null;

        const hydrated: StoredState = {
          importedBooks: mergedBooks,
          progressByBookId: snapshot.progressByBookId,
          bookmarks: snapshot.bookmarks,
          listeningLog: snapshot.listeningLog,
          lastActiveBookId: nextLastActive,
          preferences: basePrefs,
        };

        setState(hydrated);
        saveStoredStateForUser(uid, hydrated);
        setListeningEvents(
          snapshot.listeningEvents.filter((ev) => ev.kind === 'book')
        );
        musicEngine.applyCloudSnapshot(uid, snapshot.musicState);
        cloudHydratedUidRef.current = uid;
      })
      .catch((err) => {
        if (cancelled) return;
        const raw = err instanceof Error ? err.message : '';
        let friendly = 'Unable to load your saved account data right now.';
        if (raw.toLowerCase().includes('the client is offline') || raw.toLowerCase().includes('unavailable')) {
          friendly =
            'Could not reach cloud sync right now. Check your connection — we will retry automatically when you are back online.';
        } else if (raw.toLowerCase().includes('permission')) {
          friendly =
            'Your session could not access your saved account data. Please sign out and sign in again.';
        }
        setProfileError(friendly);
        setCloudSyncError('Could not finish syncing your account data. Tap Retry Sync to try again.');
        // Keep cached state usable locally while still preventing destructive cloud overwrites
        musicEngine.applyCloudSnapshot(uid, null);
      })
      .finally(() => {
        if (!cancelled) {
          setProfileLoading(false);
          setCloudLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [showToast, syncAttempt, uid, user]);

  useEffect(() => {
    if (!cloudSyncError) return;
    const onOnline = () => setSyncAttempt((n) => n + 1);
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [cloudSyncError]);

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
    let active = true;
    Promise.allSettled([refreshElevenLabs(), refreshDeepgram()]).finally(() => {
      if (active) setVoicesChecked(true);
    });
    return () => {
      active = false;
    };
  }, [refreshDeepgram, refreshElevenLabs]);

  const books = state.importedBooks;

  const activeBook = useMemo<Audiobook | null>(() => {
    if (books.length === 0) return null;
    if (!state.lastActiveBookId) return books[0];
    return books.find((b) => b.id === state.lastActiveBookId) ?? books[0];
  }, [books, state.lastActiveBookId]);

  useEffect(() => {
    setReaderBookId(loadLastReadBookId(uid));
  }, [uid]);

  const readerBook = useMemo<Audiobook | null>(() => {
    if (books.length === 0) return null;
    if (readerBookId) {
      const found = books.find((b) => b.id === readerBookId);
      if (found) return found;
    }
    const readable = books.filter((b) => b.sourceType === 'tts' && b.chapters.length > 0);
    return readable[0] ?? activeBook ?? books[0];
  }, [activeBook, books, readerBookId]);

  const activeProgress = activeBook
    ? state.progressByBookId[activeBook.id] ?? null
    : null;

  // Automatically pre-learn saved books in the background only while authenticated
  useEffect(() => {
    if (books.length === 0) return;
    void bookLearner.syncLibrary(books, activeBook?.id ?? null);
  }, [books, activeBook?.id]);

  const recordBookEventIfNeeded = useCallback(
    (book: Audiobook, chapterIndex: number, sentenceIndex: number, positionSeconds: number) => {
      if (cloudHydratedUidRef.current !== uid || auth.currentUser?.uid !== uid) return;
      const key = `${book.id}:${chapterIndex}`;
      if (lastBookEventKeyRef.current === key) return;
      lastBookEventKeyRef.current = key;

      const ch = book.chapters[chapterIndex] ?? book.chapters[0];
      void recordListeningEventInCloud(uid, {
        kind: 'book',
        itemId: book.id,
        title: book.title,
        subtitle: book.author,
        chapterTitle: ch?.title ?? '',
        chapterIndex,
        sentenceIndex,
        positionSeconds,
        durationSeconds: ch?.durationSeconds ?? book.totalDurationSeconds ?? 0,
        playedAtMs: Date.now(),
      })
        .then((saved) => {
          setListeningEvents((prev) => [saved, ...prev].slice(0, 100));
        })
        .catch(() => {
          // Non-blocking history event failure
        });
    },
    [uid]
  );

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
        const merged: BookProgress = { ...existing, ...patch };
        scheduleProgressSync(merged, Boolean(patch.finished));
        const targetBook = prev.importedBooks.find((b) => b.id === bookId);
        if (targetBook && (patch.currentTimeSeconds ?? 0) > 0) {
          recordBookEventIfNeeded(
            targetBook,
            merged.chapterIndex,
            merged.sentenceIndex,
            merged.currentTimeSeconds
          );
        }
        return {
          ...prev,
          progressByBookId: {
            ...prev.progressByBookId,
            [bookId]: merged,
          },
        };
      });
    },
    [recordBookEventIfNeeded, scheduleProgressSync]
  );

  const handleMarkBookCompleted = useCallback(
    (bookId: string) => {
      setState((prev) => {
        const existing = prev.progressByBookId[bookId] ?? {
          bookId,
          chapterIndex: 0,
          sentenceIndex: 0,
          currentTimeSeconds: 0,
          completionRatio: 1,
          lastPlayedAt: Date.now(),
          finished: true,
        };
        if (existing.finished && existing.completionRatio >= 1) return prev;
        const merged: BookProgress = {
          ...existing,
          completionRatio: Math.max(existing.completionRatio, 1),
          finished: true,
          lastPlayedAt: Date.now(),
        };
        scheduleProgressSync(merged, true);
        return {
          ...prev,
          progressByBookId: {
            ...prev.progressByBookId,
            [bookId]: merged,
          },
        };
      });
    },
    [scheduleProgressSync]
  );

  const handleLogListeningSeconds = useCallback(
    (seconds: number) => {
      const key = todayIsoDate();
      setState((prev) => {
        const nextTotal = (prev.listeningLog[key] ?? 0) + seconds;
        scheduleHistorySync(key, nextTotal);
        return {
          ...prev,
          listeningLog: {
            ...prev.listeningLog,
            [key]: nextTotal,
          },
        };
      });
    },
    [scheduleHistorySync]
  );

  const engine = useAudioEngine({
    uid,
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

  // Surface audio errors / offline notices even when triggered from the Library shelf or MiniPlayer
  const lastSurfacedNoticeRef = useRef<string | null>(null);
  useEffect(() => {
    const msg = engine.audioError || engine.speechNotice;
    if (!msg) {
      lastSurfacedNoticeRef.current = null;
      return;
    }
    if (activeView !== 'player' && lastSurfacedNoticeRef.current !== msg) {
      lastSurfacedNoticeRef.current = msg;
      showToast(msg);
    }
  }, [activeView, engine.audioError, engine.speechNotice, showToast]);

  // Ensure account data, voice providers, layout, fonts, and visible images are ready underneath LoadingSplash
  useEffect(() => {
    if (initialReadySentRef.current) return;
    if (cloudLoading || profileLoading || !voicesChecked) {
      onSplashStatusRef.current?.('Syncing your library & voices…');
      return;
    }
    let cancelled = false;
    onSplashStatusRef.current?.('Preparing shelf artwork & layout…');
    void waitForVisualsReady(shellRef.current, 3400).then(() => {
      if (cancelled || initialReadySentRef.current) return;
      initialReadySentRef.current = true;
      onInitialReadyRef.current?.();
    });
    return () => {
      cancelled = true;
    };
  }, [cloudLoading, profileLoading, voicesChecked, state.importedBooks.length]);

  // Stop book playback cleanly when AuthenticatedFolio unmounts (on sign-out)
  const stopAllRef = useRef(engine.stopAll);
  stopAllRef.current = engine.stopAll;
  useEffect(() => {
    return () => {
      stopAllRef.current();
    };
  }, []);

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

  const handleNavigate = useCallback((view: AppView) => {
    if (view === 'reader') {
      setReaderChapterIndex(null);
    }
    setActiveView(view);
  }, []);

  const handleOpenMusicPage = useCallback((artistKey?: string) => {
    setMusicArtistKey(artistKey ?? null);
    setActiveView('music');
  }, []);

  const handleOpenReader = useCallback(
    (book: Audiobook, chapterIndex?: number) => {
      setReaderBookId(book.id);
      saveLastReadBookId(book.id, uid);
      setReaderChapterIndex(typeof chapterIndex === 'number' ? chapterIndex : null);
      setActiveView('reader');
    },
    [uid]
  );

  const handleOpenAudioFromReader = useCallback(
    (book: Audiobook, chapterIndex?: number) => {
      if (activeBook?.id === book.id) {
        setActiveView('player');
        if (typeof chapterIndex === 'number') {
          engine.selectChapter(chapterIndex, true);
        } else if (!engine.isPlaying) {
          engine.play();
        }
        return;
      }
      engine.stopAll();
      engine.unlockAudioElement();
      pendingActionRef.current = {
        bookId: book.id,
        autoPlay: true,
        chapterIndex,
      };
      setState((prev) => ({ ...prev, lastActiveBookId: book.id }));
      schedulePrefsSync();
      setActiveView('player');
    },
    [activeBook?.id, engine, schedulePrefsSync]
  );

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
      engine.unlockAudioElement();
      pendingActionRef.current = { bookId: book.id, autoPlay: true };
      setState((prev) => ({ ...prev, lastActiveBookId: book.id }));
      schedulePrefsSync();
      setActiveView('player');
    },
    [activeBook?.id, activeView, engine, schedulePrefsSync]
  );

  const handleTogglePlayBookInline = useCallback(
    (book: Audiobook) => {
      if (activeBook?.id === book.id) {
        engine.togglePlay();
        return;
      }
      engine.stopAll();
      engine.unlockAudioElement();
      pendingActionRef.current = { bookId: book.id, autoPlay: true };
      setState((prev) => ({ ...prev, lastActiveBookId: book.id }));
      schedulePrefsSync();
    },
    [activeBook?.id, engine, schedulePrefsSync]
  );

  const handlePlayChapterInline = useCallback(
    (book: Audiobook, chapterIndex: number) => {
      if (activeBook?.id === book.id) {
        engine.selectChapter(chapterIndex, true);
        return;
      }
      engine.stopAll();
      engine.unlockAudioElement();
      pendingActionRef.current = {
        bookId: book.id,
        autoPlay: true,
        chapterIndex,
      };
      setState((prev) => ({ ...prev, lastActiveBookId: book.id }));
      schedulePrefsSync();
    },
    [activeBook?.id, engine, schedulePrefsSync]
  );

  const handleImportedBook = useCallback(
    (book: Audiobook, startPlaying: boolean, fullChapters?: Chapter[]) => {
      clearDeletedBook(uid, book.id);
      const nextBooks = [book, ...latestStateRef.current.importedBooks.filter((b) => b.id !== book.id)];
      const nextState: StoredState = {
        ...latestStateRef.current,
        importedBooks: nextBooks,
        lastActiveBookId: startPlaying ? book.id : latestStateRef.current.lastActiveBookId ?? book.id,
      };
      latestStateRef.current = nextState;
      saveStoredStateForUser(uid, nextState);
      setState(nextState);

      if (auth.currentUser?.uid === uid) {
        void saveBookToCloud(uid, book, fullChapters).catch(reportSyncError);
        schedulePrefsSync();
      }
      bookLearner.enqueue(book, true, true);
      showToast(`Imported “${book.title}” — saving to your account`);
      if (startPlaying) {
        engine.stopAll();
        engine.unlockAudioElement();
        pendingActionRef.current = { bookId: book.id, autoPlay: true };
        setActiveView('player');
      } else {
        setActiveView('library');
      }
    },
    [engine, reportSyncError, schedulePrefsSync, showToast, uid]
  );

  const handleDeleteBook = useCallback(
    (bookId: string) => {
      markBookDeleted(uid, bookId);
      if (activeBook?.id === bookId) engine.stopAll();
      if (readerBookId === bookId) {
        setReaderBookId(null);
        saveLastReadBookId(null, uid);
      }
      pendingActionRef.current =
        pendingActionRef.current?.bookId === bookId ? null : pendingActionRef.current;
      pendingProgressRef.current.delete(bookId);
      bookLearner.remove(bookId);

      const matchingBookmarkIds = latestStateRef.current.bookmarks
        .filter((bm) => bm.bookId === bookId)
        .map((bm) => bm.id);

      setState((prev) => {
        const remaining = prev.importedBooks.filter((b) => b.id !== bookId);
        const nextProgress = { ...prev.progressByBookId };
        delete nextProgress[bookId];
        const nextState: StoredState = {
          ...prev,
          importedBooks: remaining,
          progressByBookId: nextProgress,
          bookmarks: prev.bookmarks.filter((bm) => bm.bookId !== bookId),
          lastActiveBookId:
            prev.lastActiveBookId === bookId ? remaining[0]?.id ?? null : prev.lastActiveBookId,
        };
        latestStateRef.current = nextState;
        saveStoredStateForUser(uid, nextState);
        return nextState;
      });

      void Promise.resolve()
        .then(() => deleteAudioBlob(bookId))
        .catch(() => {});
      void Promise.resolve()
        .then(() => deleteBookChapters(bookId))
        .catch(() => {});
      void Promise.resolve()
        .then(() => deleteBookDigest(bookId))
        .catch(() => {});
      void Promise.resolve()
        .then(() => deleteAllOfflineBookData(bookId))
        .catch(() => {});

      if (cloudHydratedUidRef.current === uid || auth.currentUser?.uid === uid) {
        void deleteBookFromCloud(uid, bookId).catch(reportSyncError);
        for (const bmId of matchingBookmarkIds) {
          void deleteBookmarkFromCloud(uid, bmId).catch(reportSyncError);
        }
        schedulePrefsSync();
      }
      showToast('Removed from library');
    },
    [activeBook?.id, engine, reportSyncError, schedulePrefsSync, showToast, uid]
  );

  const handleAddBookmark = useCallback(
    (input: string | CreateBookmarkInput = '') => {
      const payload: CreateBookmarkInput =
        typeof input === 'string' ? { note: input } : input;
      const targetBook =
        (payload.bookId ? books.find((b) => b.id === payload.bookId) : null) ?? activeBook;
      if (!targetBook) return;

      const isActiveAudioTarget = targetBook.id === activeBook?.id;
      const chaptersList =
        isActiveAudioTarget && engine.effectiveChapters.length > 0
          ? engine.effectiveChapters
          : targetBook.chapters;
      const targetChapterIdx =
        typeof payload.chapterIndex === 'number'
          ? payload.chapterIndex
          : isActiveAudioTarget
          ? engine.chapterIndex
          : 0;
      const totalChapters = chaptersList.length;
      const chapter =
        chaptersList[targetChapterIdx] ??
        targetBook.chapters[targetChapterIdx] ??
        targetBook.chapters[0];
      const defaultExcerpt =
        targetBook.sourceType === 'tts' && isActiveAudioTarget
          ? engine.chapterSentences[engine.sentenceIndex]?.text ?? ''
          : '';
      const excerpt =
        payload.excerpt !== undefined ? payload.excerpt.trim() : defaultExcerpt;

      const bm: Bookmark = {
        id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        bookId: targetBook.id,
        bookTitle: targetBook.title,
        bookAuthor: targetBook.author,
        chapterIndex: targetChapterIdx,
        chapterNumber: chapter?.number ?? targetChapterIdx + 1,
        totalChapters,
        chapterTitle: chapter?.title ?? targetBook.title,
        sentenceIndex:
          payload.sentenceIndex !== undefined
            ? payload.sentenceIndex
            : targetBook.sourceType === 'tts' && isActiveAudioTarget
            ? engine.sentenceIndex
            : undefined,
        endSentenceIndex: payload.endSentenceIndex,
        timeSeconds:
          payload.timeSeconds !== undefined
            ? payload.timeSeconds
            : isActiveAudioTarget
            ? engine.currentTime
            : 0,
        endTimeSeconds: payload.endTimeSeconds,
        excerpt,
        note: payload.note.trim(),
        createdAt: Date.now(),
      };
      setState((prev) => ({ ...prev, bookmarks: [bm, ...prev.bookmarks] }));
      if (cloudHydratedUidRef.current === uid) {
        void saveBookmarkToCloud(uid, bm).catch(reportSyncError);
      }
      showToast(
        payload.bookId && !isActiveAudioTarget
          ? `Saved bookmark in “${targetBook.title}”`
          : `Saved bookmark at ${formatDuration(bm.timeSeconds)}`
      );
    },
    [activeBook, books, engine, reportSyncError, showToast, uid]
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
        engine.unlockAudioElement();
        pendingActionRef.current = { bookId: target.id, autoPlay: true, bookmark: bm };
        setState((prev) => ({ ...prev, lastActiveBookId: target.id }));
        schedulePrefsSync();
      }
    },
    [activeBook?.id, books, engine, schedulePrefsSync]
  );

  const handleUpdateBookmarkNote = useCallback(
    (id: string, note: string) => {
      setState((prev) => ({
        ...prev,
        bookmarks: prev.bookmarks.map((bm) => (bm.id === id ? { ...bm, note } : bm)),
      }));
      if (cloudHydratedUidRef.current !== uid) return;
      const existingTimer = bookmarkNoteTimersRef.current.get(id);
      if (existingTimer !== undefined) window.clearTimeout(existingTimer);
      const timer = window.setTimeout(() => {
        bookmarkNoteTimersRef.current.delete(id);
        if (cloudHydratedUidRef.current !== uid || auth.currentUser?.uid !== uid) return;
        void updateBookmarkNoteInCloud(uid, id, note).catch(reportSyncError);
      }, 800);
      bookmarkNoteTimersRef.current.set(id, timer);
    },
    [reportSyncError, uid]
  );

  const handleDeleteBookmark = useCallback(
    (id: string) => {
      setState((prev) => ({
        ...prev,
        bookmarks: prev.bookmarks.filter((bm) => bm.id !== id),
      }));
      if (cloudHydratedUidRef.current === uid) {
        void deleteBookmarkFromCloud(uid, id).catch(reportSyncError);
      }
      showToast('Bookmark deleted');
    },
    [reportSyncError, showToast, uid]
  );

  const handleUpdatePrefs = useCallback(
    (patch: Partial<UserPreferences>) => {
      setState((prev) => ({
        ...prev,
        preferences: { ...prev.preferences, ...patch },
      }));
      schedulePrefsSync();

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
    [engine, schedulePrefsSync]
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
      schedulePrefsSync();
      engine.restartVoiceNow({
        voiceEngine: 'browser',
        profileId: profile.id,
        voiceURI: '',
        pitch: profile.defaultPitch,
        rate: profile.defaultRate,
      });
      showToast(`Voice set to ${profile.name} (${profile.accent})`);
    },
    [engine, schedulePrefsSync, showToast]
  );

  const handleResetVoiceDefaults = useCallback(() => {
    const firstEl = elevenLabsVoices[0];
    const firstDg = deepgramVoices[0];
    setState((prev) => ({
      ...prev,
      preferences: {
        ...DEFAULT_PREFERENCES,
        theme: prev.preferences.theme,
        roomMood: prev.preferences.roomMood ?? 'normal',
        elevenLabsVoiceId: firstEl?.voice_id ?? '',
        elevenLabsVoiceName: firstEl?.name ?? '',
        deepgramVoiceId: firstDg?.voice_id ?? DEFAULT_PREFERENCES.deepgramVoiceId,
        deepgramVoiceName: firstDg?.name ?? DEFAULT_PREFERENCES.deepgramVoiceName,
      },
    }));
    schedulePrefsSync();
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
  }, [deepgramVoices, elevenLabsVoices, engine, schedulePrefsSync, showToast]);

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

  // Global keyboard shortcuts (mounted only when authenticated)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        activeView === 'reader' ||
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
    activeView,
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

  const isReaderMode = activeView === 'reader';
  const showMiniPlayer =
    Boolean(activeBook) && activeView !== 'player' && !isReaderMode;
  const profileLabel = userProfile?.displayName
    ? userProfile.displayName.split(/\s+/)[0].slice(0, 14)
    : 'Profile';

  return (
    <div
      ref={shellRef}
      aria-hidden={splashVisible || undefined}
      className="flex min-h-screen flex-col bg-[#ebe7de] text-[#121614] dark:bg-[#141715] dark:text-[#eae7e0]"
    >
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

      {!isReaderMode && (
        <Header
          activeView={activeView}
          profileLabel={profileLabel}
          theme={state.preferences.theme}
          onToggleTheme={handleToggleTheme}
          onNavigate={handleNavigate}
          onOpenImport={() => openImport('file')}
        />
      )}

      <main
        className={`flex-1 ${
          isReaderMode
            ? ''
            : showMiniPlayer
            ? 'pb-44 md:pb-28'
            : 'pb-28 md:pb-14'
        }`}
      >
        <div
          className={activeView === 'library' ? 'contents' : 'hidden'}
          aria-hidden={activeView !== 'library'}
        >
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
            audioVolume={state.preferences.audioVolume}
            sleepRemainingSec={engine.sleepRemainingSec}
            bookmarkCount={state.bookmarks.length}
            voiceConfig={companionVoiceConfig}
            dailyGoalMinutes={state.preferences.dailyGoalMinutes}
            weeklyGoalDays={state.preferences.weeklyGoalDays}
            celebrateGoals={state.preferences.celebrateGoals}
            lastCelebratedDailyDate={state.preferences.lastCelebratedDailyDate}
            lastCelebratedWeeklyKey={state.preferences.lastCelebratedWeeklyKey}
            onUpdateGoals={handleUpdatePrefs}
            onPlayBook={handlePlayBook}
            onOpenReader={handleOpenReader}
            onTogglePlayInline={handleTogglePlayBookInline}
            onPlayChapterInline={handlePlayChapterInline}
            onSkipBy={engine.skipBy}
            onCycleSpeed={handleCycleSpeed}
            onPauseBook={engine.pause}
            onAddBookmark={handleAddBookmark}
            onUpdateBookmarkNote={handleUpdateBookmarkNote}
            onJumpToBookmark={handleJumpToBookmark}
            onDeleteBookmark={handleDeleteBookmark}
            onDeleteBook={handleDeleteBook}
            onOpenImport={openImport}
            onOpenBookmarks={() => setActiveView('bookmarks')}
            onOpenMusicPage={handleOpenMusicPage}
            onNotice={showToast}
            roomMood={state.preferences.roomMood ?? 'normal'}
          />
        </div>

        {activeView === 'music' && (
          <MusicNowPlayingPage
            initialArtistKey={musicArtistKey}
            onClearInitialArtistKey={() => setMusicArtistKey(null)}
            onBackToLibrary={() => setActiveView('library')}
          />
        )}

        {activeView === 'reader' && (
          <BookReaderView
            uid={uid}
            books={books}
            book={readerBook}
            progressByBookId={state.progressByBookId}
            bookmarks={state.bookmarks}
            appTheme={state.preferences.theme}
            initialChapterIndex={readerChapterIndex}
            isAudioPlaying={engine.isPlaying}
            onSelectBook={(nextBook) => {
              setReaderBookId(nextBook.id);
              saveLastReadBookId(nextBook.id, uid);
              setReaderChapterIndex(null);
            }}
            onBackToLibrary={() => {
              setReaderChapterIndex(null);
              setActiveView('library');
            }}
            onOpenAudioPlayer={handleOpenAudioFromReader}
            onOpenImport={() => openImport('file')}
            onMarkBookCompleted={handleMarkBookCompleted}
            onAddBookmark={handleAddBookmark}
            onDeleteBookmark={handleDeleteBookmark}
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
            onOpenReader={
              activeBook ? () => handleOpenReader(activeBook) : undefined
            }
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
            audioVolume={state.preferences.audioVolume}
            onChangeAudioVolume={(vol) =>
              handleUpdatePrefs({ audioVolume: Math.max(0, Math.min(2.5, vol)) })
            }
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
            onUpdateBookmarkNote={handleUpdateBookmarkNote}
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
            authReady
            user={user}
            profile={userProfile}
            profileLoading={profileLoading}
            profileError={profileError}
            cloudSyncError={cloudSyncError}
            onRetrySync={() => setSyncAttempt((n) => n + 1)}
            listeningEvents={listeningEvents}
            importedCount={books.length}
            bookmarkCount={state.bookmarks.length}
            minutesToday={minutesToday}
            listeningLog={state.listeningLog}
            dailyGoalMinutes={state.preferences.dailyGoalMinutes}
            weeklyGoalDays={state.preferences.weeklyGoalDays}
            celebrateGoals={state.preferences.celebrateGoals}
            lastCelebratedDailyDate={state.preferences.lastCelebratedDailyDate}
            lastCelebratedWeeklyKey={state.preferences.lastCelebratedWeeklyKey}
            onUpdateGoals={handleUpdatePrefs}
            onProfileUpdated={(patch) => {
              setUserProfile((prev) => (prev ? { ...prev, ...patch } : prev));
              if (patch.dailyGoalMinutes !== undefined) {
                handleUpdatePrefs({ dailyGoalMinutes: patch.dailyGoalMinutes });
              }
            }}
            onApplySyncedPreferences={({ theme, voiceEngine }) =>
              handleUpdatePrefs({ theme, voiceEngine })
            }
            roomMood={state.preferences.roomMood ?? 'normal'}
            onChangeRoomMood={(roomMood) => handleUpdatePrefs({ roomMood })}
            onShowToast={showToast}
          />
        )}
      </main>

      {!isReaderMode && (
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
            <span>Your books, listening history, and music stay privately synced to your account.</span>
          </div>
        </footer>
      )}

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

      {!isReaderMode && (
        <MobileNav activeView={activeView} onNavigate={handleNavigate} />
      )}

      <ImportModal
        isOpen={isImportOpen}
        initialTab={importInitialTab}
        onClose={() => setIsImportOpen(false)}
        onImported={handleImportedBook}
      />
    </div>
  );
}

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [introMinDone, setIntroMinDone] = useState(false);
  const [contentReady, setContentReady] = useState(false);
  const [splashStatus, setSplashStatus] = useState('Connecting to your reading room…');
  const [splashMounted, setSplashMounted] = useState(true);
  const [splashFading, setSplashFading] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => readGateTheme());
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const authShellRef = useRef<HTMLDivElement | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 2400);
  }, []);

  const handleThemeSynced = useCallback((nextTheme: 'light' | 'dark') => {
    setTheme(nextTheme);
    writeGateTheme(nextTheme);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    const themeColorMeta = document.querySelector('meta[name="theme-color"]');
    if (themeColorMeta) {
      themeColorMeta.setAttribute('content', theme === 'dark' ? '#141715' : '#ebe7de');
    }
  }, [theme]);

  // Pre-warm core images right as the splash screen mounts
  useEffect(() => {
    const prewarmed: HTMLImageElement[] = [];
    for (const src of CORE_VISUAL_ASSETS) {
      const img = new Image();
      img.decoding = 'async';
      img.src = src;
      if (typeof img.decode === 'function') {
        void img.decode().catch(() => {});
      }
      prewarmed.push(img);
    }
    return () => {
      prewarmed.length = 0;
    };
  }, []);

  useEffect(() => {
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const minMs = prefersReducedMotion ? 260 : 850;
    const timer = window.setTimeout(() => {
      setIntroMinDone(true);
    }, minMs);
    return () => window.clearTimeout(timer);
  }, []);

  // Hard ceiling so offline or unresponsive external network requests can never trap the user on Splash
  useEffect(() => {
    if (!splashMounted) return;
    const hardTimer = window.setTimeout(() => {
      setContentReady(true);
      setIntroMinDone(true);
      setAuthReady(true);
    }, 8500);
    return () => window.clearTimeout(hardTimer);
  }, [splashMounted]);

  // Wait for signed-out AuthPanel artwork and fonts to finish decoding before revealing
  useEffect(() => {
    if (!authReady || authUser || contentReady) return;
    let cancelled = false;
    setSplashStatus('Preparing your reading room…');
    void waitForVisualsReady(authShellRef.current, 2800).then(() => {
      if (!cancelled) setContentReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [authReady, authUser, contentReady]);

  const handleAuthenticatedInitialReady = useCallback(() => {
    setContentReady(true);
  }, []);

  useEffect(() => {
    if (!authReady || !introMinDone || !contentReady) return;
    setSplashFading(true);
    const fadeTimer = window.setTimeout(() => {
      setSplashMounted(false);
    }, 300);
    return () => window.clearTimeout(fadeTimer);
  }, [authReady, introMinDone, contentReady]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setAuthUser(user);
      setAuthReady(true);
    });
    return unsubscribe;
  }, []);

  return (
    <>
      {!authReady ? (
        <div className="min-h-screen bg-[#ebe7de] dark:bg-[#141715]" />
      ) : !authUser ? (
        <div
          ref={authShellRef}
          aria-hidden={splashMounted || undefined}
          className="flex min-h-screen flex-col bg-[#ebe7de] text-[#121614] dark:bg-[#141715] dark:text-[#eae7e0]"
        >
          <header className="sticky top-0 z-30 border-b border-[#c7c0b2] bg-[#ebe7de]/95 backdrop-blur-sm dark:border-[#2c322e] dark:bg-[#141715]/95">
            <div className="mx-auto flex h-[68px] max-w-6xl items-center justify-between px-4 sm:px-8">
              <div className="flex items-center gap-2.5">
                <div className="h-[40px] w-[40px] overflow-hidden rounded-full flex items-center justify-center">
                  <img
                    src="/assets/aistudio/C8DB4837-A590-41F2-BD30-307517352786_a648aa8c.png"
                    alt="Folio logo"
                    className="h-full w-full object-cover scale-[2.4]"
                  />
                </div>
                <span className="font-display text-lg font-semibold tracking-tight text-[#121614] dark:text-[#eae7e0]">
                  Folio
                </span>
              </div>
              <button
                type="button"
                aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
                onClick={() => handleThemeSynced(theme === 'light' ? 'dark' : 'light')}
                className="folio-btn inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[#fcfbf8] text-[#121614] hover:bg-[#f1ede4] dark:bg-[#1c201d] dark:text-[#eae7e0] dark:hover:bg-[#242926] cursor-pointer"
              >
                {theme === 'light' ? (
                  <Moon className="h-[18px] w-[18px]" strokeWidth={2.2} />
                ) : (
                  <Sun className="h-[18px] w-[18px]" strokeWidth={2.2} />
                )}
              </button>
            </div>
          </header>

          <main className="flex flex-1 items-center justify-center py-4">
            <div className="w-full">
              <AuthPanel onSuccessMessage={showToast} />
            </div>
          </main>

          <footer className="border-t border-[#c7c0b2] py-5 text-center text-xs sm:text-sm font-medium text-[#49524b] dark:border-[#2c322e] dark:text-[#8f9790]">
            Sign in or create an account to use Folio and keep your books, listening history, and music synced across devices.
          </footer>
        </div>
      ) : (
        <AuthenticatedFolio
          key={authUser.uid}
          user={authUser}
          showToast={showToast}
          onThemeSynced={handleThemeSynced}
          splashVisible={splashMounted}
          onSplashStatus={setSplashStatus}
          onInitialReady={handleAuthenticatedInitialReady}
        />
      )}

      {splashMounted && (
        <LoadingSplash isFading={splashFading} message={splashStatus} />
      )}

      <OfflineIndicator />

      <PWAInstallPrompt
        splashVisible={splashMounted}
        onInstalled={() => showToast('Folio installed as an app')}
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
    </>
  );
}
