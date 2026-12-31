import { EQ_PRESETS, VOICE_PROFILES } from '../data/voices';
import type { BookDigest, Chapter, StoredState, UserPreferences } from '../types/audiobook';

const STORAGE_KEY = 'folio_audiobook_state_v2';
const USER_STORAGE_PREFIX = 'folio_audiobook_state_v3_';
const MIGRATION_FLAG_KEY = 'folio_legacy_migrated_v1';
const TIGHT_PAUSE_MIGRATION_KEY = 'folio_tight_pauses_v1';
const RATE_15_MIGRATION_KEY = 'folio_rate_15_v1';
const LEGACY_KEYS = ['folio_audiobook_state_v1'];

export function normalizeLegacyPausePrefs(
  prefs: UserPreferences,
  scopeKey = 'global'
): UserPreferences {
  let next = prefs;

  const pauseFlagKey = `${TIGHT_PAUSE_MIGRATION_KEY}_${scopeKey}`;
  let shouldMigratePauses = false;
  try {
    if (window.localStorage.getItem(pauseFlagKey) !== '1') {
      window.localStorage.setItem(pauseFlagKey, '1');
      shouldMigratePauses = true;
    }
  } catch {
    shouldMigratePauses = true;
  }
  if (shouldMigratePauses) {
    const nextSentence =
      next.sentencePauseMs >= 180 && next.sentencePauseMs <= 360
        ? 0
        : next.sentencePauseMs;
    const nextParagraph =
      next.paragraphPauseMs >= 500 && next.paragraphPauseMs <= 850
        ? 180
        : next.paragraphPauseMs;
    if (nextSentence !== next.sentencePauseMs || nextParagraph !== next.paragraphPauseMs) {
      next = {
        ...next,
        sentencePauseMs: nextSentence,
        paragraphPauseMs: nextParagraph,
      };
    }
  }

  const rateFlagKey = `${RATE_15_MIGRATION_KEY}_${scopeKey}`;
  let shouldMigrateRate = false;
  try {
    if (window.localStorage.getItem(rateFlagKey) !== '1') {
      window.localStorage.setItem(rateFlagKey, '1');
      shouldMigrateRate = true;
    }
  } catch {
    shouldMigrateRate = true;
  }
  if (shouldMigrateRate && next.playbackRate >= 0.9 && next.playbackRate <= 1.05) {
    next = {
      ...next,
      playbackRate: 1.5,
    };
  }

  return next;
}
const DB_NAME = 'folio_audio_blobs_v1';
const DB_VERSION = 3;
const AUDIO_STORE = 'audio_files';
const CHAPTER_STORE = 'book_chapters';
const DIGEST_STORE = 'book_digests';

export const DEFAULT_PREFERENCES: UserPreferences = {
  theme: 'light',
  roomMood: 'normal',
  voiceEngine: 'neural',
  playbackRate: 1.5,
  voicePitch: VOICE_PROFILES[0].defaultPitch,
  voiceProfileId: VOICE_PROFILES[0].id,
  voiceURI: '',
  sentencePauseMs: VOICE_PROFILES[0].sentencePauseMs,
  paragraphPauseMs: VOICE_PROFILES[0].paragraphPauseMs,
  ambientSound: 'off',
  ambientVolume: 0.2,
  audioVolume: 0.92,
  eq: { ...EQ_PRESETS[0].eq },
  eqPreset: EQ_PRESETS[0].id,
  transcriptSize: 'md',
  autoScrollTranscript: true,
  dailyGoalMinutes: 30,
  weeklyGoalDays: 5,
  celebrateGoals: true,
};

export const DEFAULT_STATE: StoredState = {
  progressByBookId: {},
  bookmarks: [],
  importedBooks: [],
  listeningLog: {},
  lastActiveBookId: null,
  preferences: DEFAULT_PREFERENCES,
};

export function loadStoredState(): StoredState {
  try {
    let raw = window.localStorage.getItem(STORAGE_KEY);
    // Migrate ONLY user-imported books & preferences from v1 (strictly ignore any sample/curated books)
    if (!raw) {
      for (const oldKey of LEGACY_KEYS) {
        const legacy = window.localStorage.getItem(oldKey);
        if (legacy) {
          raw = legacy;
          break;
        }
      }
    }
    if (!raw) return DEFAULT_STATE;

    const parsed = JSON.parse(raw) as Partial<StoredState>;
    const sampleTitles = [
      'frankenstein',
      'pride and prejudice',
      'walden',
      'meditations',
      'the time machine',
      'the adventures of sherlock holmes',
    ];

    const importedBooks = Array.isArray(parsed.importedBooks)
      ? parsed.importedBooks
          .filter((book) => {
            if (!book || typeof book !== 'object') return false;
            if (book.id?.startsWith('curated-') || book.id?.startsWith('sample-') || book.id?.startsWith('demo-')) {
              return false;
            }
            if ((book as unknown as { isCurated?: boolean }).isCurated) {
              return false;
            }
            // If it matches an old built-in classic title and is not a local user import, drop it
            if (sampleTitles.includes(book.title?.trim().toLowerCase()) && !book.id?.startsWith('local-')) {
              return false;
            }
            return true;
          })
          .map((book) => ({
            ...book,
            importFormat: book.importFormat ?? (book.sourceType === 'audio' ? 'audio' : 'text'),
            genre: (['Books', 'Articles', 'Study & Notes', 'Audio Files'].includes(book.genre)
              ? book.genre
              : book.sourceType === 'audio'
              ? 'Audio Files'
              : 'Books') as StoredState['importedBooks'][number]['genre'],
          }))
      : [];

    const validIds = new Set(importedBooks.map((b) => b.id));
    const filteredProgress: StoredState['progressByBookId'] = {};
    if (parsed.progressByBookId && typeof parsed.progressByBookId === 'object') {
      for (const [id, prog] of Object.entries(parsed.progressByBookId)) {
        if (validIds.has(id)) filteredProgress[id] = prog;
      }
    }

    const filteredBookmarks = Array.isArray(parsed.bookmarks)
      ? parsed.bookmarks.filter((bm) => validIds.has(bm.bookId))
      : [];

    const lastActive =
      typeof parsed.lastActiveBookId === 'string' && validIds.has(parsed.lastActiveBookId)
        ? parsed.lastActiveBookId
        : importedBooks[0]?.id ?? null;

    return {
      progressByBookId: filteredProgress,
      bookmarks: filteredBookmarks,
      importedBooks,
      listeningLog:
        parsed.listeningLog && typeof parsed.listeningLog === 'object'
          ? parsed.listeningLog
          : {},
      lastActiveBookId: lastActive,
      preferences: normalizeLegacyPausePrefs(
        {
          ...DEFAULT_PREFERENCES,
          ...(parsed.preferences ?? {}),
          voiceEngine: 'neural',
          roomMood: parsed.preferences?.roomMood === 'storm' ? 'storm' : 'normal',
          eq: {
            ...DEFAULT_PREFERENCES.eq,
            ...(parsed.preferences?.eq ?? {}),
          },
        },
        'global'
      ),
    };
  } catch {
    return DEFAULT_STATE;
  }
}

const DELETED_BOOKS_PREFIX = 'folio_deleted_books_v1_';

export function getDeletedBookIds(uid: string): Set<string> {
  if (!uid) return new Set();
  try {
    const raw = window.localStorage.getItem(`${DELETED_BOOKS_PREFIX}${uid}`);
    if (!raw) return new Set();
    const list = JSON.parse(raw);
    return new Set(Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

export function markBookDeleted(uid: string, bookId: string): void {
  if (!uid || !bookId) return;
  try {
    const existing = getDeletedBookIds(uid);
    existing.add(bookId);
    window.localStorage.setItem(
      `${DELETED_BOOKS_PREFIX}${uid}`,
      JSON.stringify(Array.from(existing).slice(-200))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function clearDeletedBook(uid: string, bookId: string): void {
  if (!uid || !bookId) return;
  try {
    const existing = getDeletedBookIds(uid);
    if (existing.delete(bookId)) {
      window.localStorage.setItem(
        `${DELETED_BOOKS_PREFIX}${uid}`,
        JSON.stringify(Array.from(existing))
      );
    }
  } catch {
    // Ignore
  }
}

export function loadStoredStateForUser(uid: string): StoredState {
  try {
    let raw = window.localStorage.getItem(`${USER_STORAGE_PREFIX}${uid}`);
    if (!raw) {
      const fallback = loadStoredState();
      if (fallback.importedBooks.length > 0) {
        saveStoredStateForUser(uid, fallback);
        return fallback;
      }
      return DEFAULT_STATE;
    }
    const parsed = JSON.parse(raw) as Partial<StoredState>;
    const importedBooks = Array.isArray(parsed.importedBooks) ? parsed.importedBooks : [];
    const validIds = new Set(importedBooks.map((b) => b.id));
    const filteredProgress: StoredState['progressByBookId'] = {};
    if (parsed.progressByBookId && typeof parsed.progressByBookId === 'object') {
      for (const [id, prog] of Object.entries(parsed.progressByBookId)) {
        if (validIds.has(id)) filteredProgress[id] = prog;
      }
    }
    const filteredBookmarks = Array.isArray(parsed.bookmarks)
      ? parsed.bookmarks.filter((bm) => validIds.has(bm.bookId))
      : [];
    const lastActive =
      typeof parsed.lastActiveBookId === 'string' && validIds.has(parsed.lastActiveBookId)
        ? parsed.lastActiveBookId
        : importedBooks[0]?.id ?? null;
    return {
      progressByBookId: filteredProgress,
      bookmarks: filteredBookmarks,
      importedBooks,
      listeningLog:
        parsed.listeningLog && typeof parsed.listeningLog === 'object'
          ? parsed.listeningLog
          : {},
      lastActiveBookId: lastActive,
      preferences: normalizeLegacyPausePrefs(
        {
          ...DEFAULT_PREFERENCES,
          ...(parsed.preferences ?? {}),
          voiceEngine: 'neural',
          roomMood: parsed.preferences?.roomMood === 'storm' ? 'storm' : 'normal',
          eq: {
            ...DEFAULT_PREFERENCES.eq,
            ...(parsed.preferences?.eq ?? {}),
          },
        },
        uid
      ),
    };
  } catch {
    return DEFAULT_STATE;
  }
}

export function saveStoredStateForUser(uid: string, state: StoredState): void {
  if (!uid) return;
  try {
    const slimState: StoredState = {
      ...state,
      importedBooks: state.importedBooks.map((book) =>
        book.chaptersInIndexedDB
          ? {
              ...book,
              chapters: book.chapters.map((ch) => ({
                ...ch,
                paragraphs: [],
              })),
            }
          : book
      ),
    };
    const json = JSON.stringify(slimState);
    try {
      window.localStorage.setItem(`${USER_STORAGE_PREFIX}${uid}`, json);
    } catch {
      // If embedded cover data URLs exceed localStorage quota (~5MB), cache lightweight metadata
      const compactFallback: StoredState = {
        ...slimState,
        importedBooks: slimState.importedBooks.map((book) => ({
          ...book,
          coverUrl:
            book.coverUrl && !book.coverUrl.startsWith('data:')
              ? book.coverUrl
              : undefined,
        })),
      };
      window.localStorage.setItem(
        `${USER_STORAGE_PREFIX}${uid}`,
        JSON.stringify(compactFallback)
      );
    }
  } catch {
    // Ignore quota issues gracefully
  }
}

export function hasPendingLegacyMigration(): boolean {
  try {
    if (window.localStorage.getItem(MIGRATION_FLAG_KEY)) return false;
    return Boolean(
      window.localStorage.getItem(STORAGE_KEY) ||
        window.localStorage.getItem(LEGACY_KEYS[0])
    );
  } catch {
    return false;
  }
}

export function markLegacyMigrated(uid: string): void {
  try {
    window.localStorage.setItem(MIGRATION_FLAG_KEY, uid);
  } catch {
    // Ignore
  }
}

export function saveStoredState(state: StoredState): void {
  try {
    const slimState: StoredState = {
      ...state,
      importedBooks: state.importedBooks.map((book) =>
        book.chaptersInIndexedDB
          ? {
              ...book,
              chapters: book.chapters.map((ch) => ({
                ...ch,
                paragraphs: [],
              })),
            }
          : book
      ),
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(slimState));
  } catch {
    // Ignore quota issues gracefully
  }
}

function openAudioDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('IndexedDB open timed out.'));
    }, 3500);
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(AUDIO_STORE)) {
          db.createObjectStore(AUDIO_STORE);
        }
        if (!db.objectStoreNames.contains(CHAPTER_STORE)) {
          db.createObjectStore(CHAPTER_STORE);
        }
        if (!db.objectStoreNames.contains(DIGEST_STORE)) {
          db.createObjectStore(DIGEST_STORE);
        }
      };
      req.onsuccess = () => {
        if (settled) {
          req.result.close();
          return;
        }
        settled = true;
        window.clearTimeout(timer);
        const db = req.result;
        db.onversionchange = () => {
          try {
            db.close();
          } catch {
            // ignore
          }
        };
        resolve(db);
      };
      req.onerror = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        reject(req.error);
      };
      req.onblocked = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        reject(new Error('IndexedDB open blocked by another tab.'));
      };
    } catch (err) {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        reject(err);
      }
    }
  });
}

export async function saveAudioBlob(bookId: string, blob: Blob): Promise<void> {
  const db = await openAudioDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(AUDIO_STORE, 'readwrite');
    tx.objectStore(AUDIO_STORE).put(blob, bookId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function loadAudioBlob(bookId: string): Promise<Blob | null> {
  const db = await openAudioDB();
  const result = await new Promise<Blob | null>((resolve, reject) => {
    const tx = db.transaction(AUDIO_STORE, 'readonly');
    const req = tx.objectStore(AUDIO_STORE).get(bookId);
    req.onsuccess = () => resolve((req.result as Blob | undefined) ?? null);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return result;
}

export async function deleteAudioBlob(bookId: string): Promise<void> {
  const db = await openAudioDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(AUDIO_STORE, 'readwrite');
    tx.objectStore(AUDIO_STORE).delete(bookId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function saveBookChapters(bookId: string, chapters: Chapter[]): Promise<void> {
  const db = await openAudioDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(CHAPTER_STORE, 'readwrite');
    tx.objectStore(CHAPTER_STORE).put(chapters, bookId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function loadBookChapters(bookId: string): Promise<Chapter[] | null> {
  const db = await openAudioDB();
  const result = await new Promise<Chapter[] | null>((resolve, reject) => {
    const tx = db.transaction(CHAPTER_STORE, 'readonly');
    const req = tx.objectStore(CHAPTER_STORE).get(bookId);
    req.onsuccess = () => resolve((req.result as Chapter[] | undefined) ?? null);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return result;
}

export async function deleteBookChapters(bookId: string): Promise<void> {
  const db = await openAudioDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(CHAPTER_STORE, 'readwrite');
    tx.objectStore(CHAPTER_STORE).delete(bookId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function saveBookDigest(digest: BookDigest): Promise<void> {
  const db = await openAudioDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(DIGEST_STORE, 'readwrite');
    tx.objectStore(DIGEST_STORE).put(digest, digest.bookId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function loadBookDigest(bookId: string): Promise<BookDigest | null> {
  const db = await openAudioDB();
  const result = await new Promise<BookDigest | null>((resolve, reject) => {
    const tx = db.transaction(DIGEST_STORE, 'readonly');
    const req = tx.objectStore(DIGEST_STORE).get(bookId);
    req.onsuccess = () => resolve((req.result as BookDigest | undefined) ?? null);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return result;
}

export async function deleteBookDigest(bookId: string): Promise<void> {
  const db = await openAudioDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(DIGEST_STORE, 'readwrite');
    tx.objectStore(DIGEST_STORE).delete(bookId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}
