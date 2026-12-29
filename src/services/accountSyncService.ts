import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type {
  Audiobook,
  Bookmark,
  BookProgress,
  Chapter,
  DailyListeningLog,
  RoomMood,
  StoredState,
  UserPreferences,
} from '../types/audiobook';
import { db, handleFirestoreError, OperationType, withFirestoreRetry } from './firebase';
import { DEFAULT_PREFERENCES, loadBookChapters, saveBookChapters } from './storage';

export interface CloudMusicState {
  volume: number;
  shuffle: boolean;
  repeat: 'all' | 'one' | 'off';
  genreFilter: string;
  offlineOnly: boolean;
  favoriteIds: string[];
  savedGenres: string[];
  savedArtists?: string[];
  downloadedIds: string[];
  recentHistory: string[];
  currentTrackId: string;
  currentTime: number;
}

export interface ListeningEventRecord {
  id: string;
  kind: 'book' | 'music';
  itemId: string;
  title: string;
  subtitle: string;
  chapterTitle: string;
  chapterIndex: number;
  sentenceIndex: number;
  positionSeconds: number;
  durationSeconds: number;
  playedAtMs: number;
}

export interface CloudAccountSnapshot {
  hasCloudData: boolean;
  books: Audiobook[];
  progressByBookId: Record<string, BookProgress>;
  bookmarks: Bookmark[];
  listeningLog: DailyListeningLog;
  listeningEvents: ListeningEventRecord[];
  preferences: UserPreferences | null;
  lastActiveBookId: string | null;
  musicState: CloudMusicState | null;
}

const MAX_CHUNK_PARAGRAPHS = 100;
const MAX_CHUNK_BYTES = 200_000;
const VALID_BOOK_GENRES = new Set<Audiobook['genre']>([
  'Books',
  'Articles',
  'Study & Notes',
  'Audio Files',
]);
const VALID_IMPORT_FORMATS = new Set<Audiobook['importFormat']>([
  'audio',
  'epub',
  'pdf',
  'text',
  'link',
]);
const DATE_KEY_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const SAFE_ID_RE = /^[a-zA-Z0-9_-]+$/;
const cancelledBookUploads = new Set<string>();

function uploadCancelKey(uid: string, safeBookId: string): string {
  return `${uid}:${safeBookId}`;
}

export function sanitizeDocId(raw: string, fallbackPrefix = 'item'): string {
  const cleaned = String(raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 128);
  if (cleaned && SAFE_ID_RE.test(cleaned)) return cleaned;
  return `${fallbackPrefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function clampStr(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.slice(0, maxLen);
}

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  return Math.round(clampNum(val, min, max, fallback));
}

const COVER_DATA_URL_RE =
  /^data:image\/(?:jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
const MAX_COVER_HTTP_LEN = 2000;
const MAX_COVER_DATA_URL_LEN = 160_000;

function sanitizeCoverUrlOrEmpty(val: unknown): string {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed.slice(0, MAX_COVER_HTTP_LEN);
  }
  if (COVER_DATA_URL_RE.test(trimmed) && trimmed.length <= MAX_COVER_DATA_URL_LEN) {
    return trimmed.replace(
      /^data:image\/(jpeg|jpg|png|webp|gif);base64,/i,
      (_, subtype: string) => `data:image/${subtype.toLowerCase()};base64,`
    );
  }
  return '';
}

function sanitizeUrlOrEmpty(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) return '';
  return trimmed.slice(0, maxLen);
}

function sanitizeStringArray(val: unknown, maxItems: number, maxItemLen = 128): string[] {
  if (!Array.isArray(val)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of val) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().slice(0, maxItemLen);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

function utf8ByteLength(str: string): number {
  try {
    return new TextEncoder().encode(str).byteLength;
  } catch {
    return str.length * 2;
  }
}

interface ChapterChunkPayload {
  chunkIndex: number;
  chapterIndex: number;
  chapterId: string;
  chapterNumber: number;
  chapterTitle: string;
  durationSeconds: number;
  partIndex: number;
  partCount: number;
  paragraphs: string[];
}

function splitChaptersIntoChunks(chapters: Chapter[]): ChapterChunkPayload[] {
  const rawChunks: Omit<ChapterChunkPayload, 'chunkIndex' | 'partCount'>[] = [];
  const partCountsByChapter = new Map<number, number>();

  for (let chIdx = 0; chIdx < chapters.length; chIdx += 1) {
    const ch = chapters[chIdx];
    const chId = sanitizeDocId(ch.id || `ch-${chIdx + 1}`, 'ch');
    const chNum = clampInt(ch.number, 1, 5000, chIdx + 1);
    const chTitle = clampStr(ch.title || `Chapter ${chNum}`, 240);
    const chDur = clampNum(ch.durationSeconds, 0, 1_000_000, 0);
    const sourceParas = Array.isArray(ch.paragraphs)
      ? ch.paragraphs.filter((p): p is string => typeof p === 'string' && p.length > 0)
      : [];

    if (sourceParas.length === 0) {
      rawChunks.push({
        chapterIndex: chIdx,
        chapterId: chId,
        chapterNumber: chNum,
        chapterTitle: chTitle,
        durationSeconds: chDur,
        partIndex: 0,
        paragraphs: [],
      });
      partCountsByChapter.set(chIdx, 1);
      continue;
    }

    let current: string[] = [];
    let currentBytes = 0;
    let partIndex = 0;

    const flush = () => {
      if (current.length === 0) return;
      rawChunks.push({
        chapterIndex: chIdx,
        chapterId: chId,
        chapterNumber: chNum,
        chapterTitle: chTitle,
        durationSeconds: chDur,
        partIndex,
        paragraphs: current,
      });
      partIndex += 1;
      current = [];
      currentBytes = 0;
    };

    for (const para of sourceParas) {
      // Split any extraordinarily long single paragraph defensively
      const slices: string[] = [];
      if (utf8ByteLength(para) > MAX_CHUNK_BYTES / 2) {
        const step = 60_000;
        for (let i = 0; i < para.length; i += step) {
          slices.push(para.slice(i, i + step));
        }
      } else {
        slices.push(para);
      }

      for (const slice of slices) {
        const bytes = utf8ByteLength(slice);
        if (
          current.length > 0 &&
          (current.length >= MAX_CHUNK_PARAGRAPHS || currentBytes + bytes > MAX_CHUNK_BYTES)
        ) {
          flush();
        }
        current.push(slice);
        currentBytes += bytes;
      }
    }
    flush();
    partCountsByChapter.set(chIdx, Math.max(1, partIndex));
  }

  return rawChunks.slice(0, 5000).map((item, idx) => ({
    ...item,
    chunkIndex: idx,
    partCount: partCountsByChapter.get(item.chapterIndex) ?? 1,
  }));
}

function reconstructChaptersFromChunks(chunks: ChapterChunkPayload[]): Chapter[] {
  if (chunks.length === 0) return [];
  const sorted = [...chunks].sort((a, b) => a.chunkIndex - b.chunkIndex);
  const byChapter = new Map<number, Chapter>();

  for (const chunk of sorted) {
    const existing = byChapter.get(chunk.chapterIndex);
    if (!existing) {
      byChapter.set(chunk.chapterIndex, {
        id: chunk.chapterId || `ch-${chunk.chapterIndex + 1}`,
        number: chunk.chapterNumber || chunk.chapterIndex + 1,
        title: chunk.chapterTitle || `Chapter ${chunk.chapterIndex + 1}`,
        durationSeconds: chunk.durationSeconds || 0,
        paragraphs: [...chunk.paragraphs],
      });
    } else {
      existing.paragraphs.push(...chunk.paragraphs);
    }
  }

  return Array.from(byChapter.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, chapter]) => chapter);
}

function buildBookDocPayload(uid: string, book: Audiobook, chunkCount: number, isCreate: boolean) {
  const safeId = sanitizeDocId(book.id, 'local');
  const g0 =
    Array.isArray(book.coverGradient) && typeof book.coverGradient[0] === 'string'
      ? book.coverGradient[0].slice(0, 40)
      : '#1a3b2b';
  const g1 =
    Array.isArray(book.coverGradient) && typeof book.coverGradient[1] === 'string'
      ? book.coverGradient[1].slice(0, 40)
      : '#5d2833';
  const genre = VALID_BOOK_GENRES.has(book.genre) ? book.genre : 'Books';
  const importFormat = VALID_IMPORT_FORMATS.has(book.importFormat)
    ? book.importFormat
    : book.sourceType === 'audio'
    ? 'audio'
    : 'text';

  const base: Record<string, unknown> = {
    id: safeId,
    ownerId: uid,
    title: clampStr(book.title, 240).trim() || 'Untitled Book',
    author: clampStr(book.author, 160),
    year: clampStr(book.year, 32),
    genre,
    narratorLabel: clampStr(book.narratorLabel, 120),
    description: clampStr(book.description, 1200),
    coverUrl: sanitizeCoverUrlOrEmpty(book.coverUrl),
    abstractCoverId: clampStr(book.abstractCoverId, 80),
    coverGradient: [g0, g1],
    coverAccent: clampStr(book.coverAccent, 40) || '#fcfbf8',
    sourceType: book.sourceType === 'audio' ? 'audio' : 'tts',
    importFormat,
    sourceUrl: sanitizeUrlOrEmpty(book.sourceUrl, 800),
    totalDurationSeconds: clampNum(book.totalDurationSeconds, 0, 10_000_000, 0),
    chapterCount: clampInt(book.chapters?.length ?? 0, 0, 2000, 0),
    chunkCount: clampInt(chunkCount, 0, 5000, 0),
    fileName: clampStr(book.fileName, 240),
    fileSizeBytes: clampInt(book.fileSizeBytes, 0, 2_000_000_000, 0),
    mimeType: clampStr(book.mimeType, 120),
    hasLocalAudioOnly: book.sourceType === 'audio',
    addedAt: clampNum(book.addedAt, 0, 9_999_999_999_999, Date.now()),
    updatedAt: serverTimestamp(),
  };

  if (isCreate) {
    base.createdAt = serverTimestamp();
  }
  return { safeId, payload: base };
}

export async function saveBookToCloud(
  uid: string,
  book: Audiobook,
  explicitChapters?: Chapter[]
): Promise<void> {
  const safeBookId = sanitizeDocId(book.id, 'local');
  const cancelKey = uploadCancelKey(uid, safeBookId);
  cancelledBookUploads.delete(cancelKey);

  let fullChapters =
    explicitChapters && explicitChapters.some((c: Chapter) => c.paragraphs && c.paragraphs.length > 0)
      ? explicitChapters
      : book.chapters ?? [];

  if (
    book.sourceType === 'tts' &&
    (fullChapters.length === 0 || fullChapters.some((c: Chapter) => !c.paragraphs || c.paragraphs.length === 0))
  ) {
    const fromIdb = await loadBookChapters(book.id).catch(() => null);
    if (fromIdb && fromIdb.length > 0 && fromIdb.some((c: Chapter) => c.paragraphs && c.paragraphs.length > 0)) {
      fullChapters = fromIdb;
    }
  }

  // Also ensure local IndexedDB is populated with these full chapters so local playback never fails!
  if (book.sourceType === 'tts' && fullChapters.some((c: Chapter) => c.paragraphs && c.paragraphs.length > 0)) {
    void saveBookChapters(safeBookId, fullChapters).catch(() => {});
  }

  const chunks = book.sourceType === 'tts' ? splitChaptersIntoChunks(fullChapters) : [];
  const bookPath = `users/${uid}/books/${safeBookId}`;
  const bookRef = doc(db, 'users', uid, 'books', safeBookId);
  const { payload } = buildBookDocPayload(uid, { ...book, id: safeBookId }, chunks.length, true);

  if (cancelledBookUploads.has(cancelKey)) return;

  try {
    await withFirestoreRetry(() => setDoc(bookRef, payload));
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, bookPath);
  }

  // Write full chapter text chunks in Firestore-safe batches
  const BATCH_SIZE = 200;
  for (let i = 0; i < chunks.length; i += BATCH_SIZE) {
    if (cancelledBookUploads.has(cancelKey)) {
      void deleteBookFromCloud(uid, safeBookId).catch(() => {});
      return;
    }
    const slice = chunks.slice(i, i + BATCH_SIZE);
    const batch = writeBatch(db);
    for (const chunk of slice) {
      const chunkId = `c-${chunk.chunkIndex}`;
      const chunkRef = doc(db, 'users', uid, 'books', safeBookId, 'chunks', chunkId);
      batch.set(chunkRef, {
        ownerId: uid,
        bookId: safeBookId,
        chunkIndex: chunk.chunkIndex,
        chapterIndex: chunk.chapterIndex,
        chapterId: clampStr(chunk.chapterId, 128),
        chapterNumber: chunk.chapterNumber,
        chapterTitle: clampStr(chunk.chapterTitle, 240),
        durationSeconds: chunk.durationSeconds,
        partIndex: chunk.partIndex,
        partCount: chunk.partCount,
        paragraphs: chunk.paragraphs,
        createdAt: serverTimestamp(),
      });
    }
    try {
      await withFirestoreRetry(() => batch.commit());
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `${bookPath}/chunks`);
    }
  }
}

export async function updateBookCoverInCloud(
  uid: string,
  bookId: string,
  patch: {
    abstractCoverId: string;
    coverGradient: [string, string];
    coverAccent: string;
  }
): Promise<void> {
  const safeBookId = sanitizeDocId(bookId, 'local');
  const path = `users/${uid}/books/${safeBookId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'books', safeBookId), {
      coverUrl: '',
      abstractCoverId: clampStr(patch.abstractCoverId, 80),
      coverGradient: [
        clampStr(patch.coverGradient[0], 40) || '#1a3b2b',
        clampStr(patch.coverGradient[1], 40) || '#5d2833',
      ],
      coverAccent: clampStr(patch.coverAccent, 40) || '#fcfbf8',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function repairBookCoverUrlInCloud(
  uid: string,
  bookId: string,
  coverUrl: string
): Promise<void> {
  const cleanCoverUrl = sanitizeCoverUrlOrEmpty(coverUrl);
  if (!cleanCoverUrl) return;
  const safeBookId = sanitizeDocId(bookId, 'local');
  try {
    await updateDoc(doc(db, 'users', uid, 'books', safeBookId), {
      coverUrl: cleanCoverUrl,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking best-effort cover recovery
  }
}

export async function deleteBookFromCloud(uid: string, bookId: string): Promise<void> {
  const safeBookId = sanitizeDocId(bookId, 'local');
  cancelledBookUploads.add(uploadCancelKey(uid, safeBookId));
  if (bookId && bookId !== safeBookId) {
    cancelledBookUploads.add(uploadCancelKey(uid, bookId));
  }

  const candidateIds =
    bookId && SAFE_ID_RE.test(bookId) && bookId !== safeBookId
      ? [safeBookId, bookId]
      : [safeBookId];

  for (const targetId of candidateIds) {
    const chunksPath = `users/${uid}/books/${targetId}/chunks`;
    const bookPath = `users/${uid}/books/${targetId}`;
    const progressPath = `users/${uid}/progress/${targetId}`;

    // Delete parent book metadata and progress first so the book never remains visible on reload
    try {
      await withFirestoreRetry(() => deleteDoc(doc(db, 'users', uid, 'books', targetId)));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, bookPath);
    }

    try {
      await withFirestoreRetry(() => deleteDoc(doc(db, 'users', uid, 'progress', targetId)));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, progressPath);
    }

    // Drain all chapter chunks in batches of 200 (handles large 500+ chunk books cleanly)
    try {
      let guard = 0;
      while (guard < 40) {
        guard += 1;
        const q = query(
          collection(db, 'users', uid, 'books', targetId, 'chunks'),
          where('ownerId', '==', uid),
          limit(200)
        );
        const snap = await withFirestoreRetry(() => getDocs(q));
        if (snap.empty) break;
        const batch = writeBatch(db);
        for (const docSnap of snap.docs) {
          batch.delete(docSnap.ref);
        }
        await withFirestoreRetry(() => batch.commit());
        if (snap.size < 200) break;
      }
    } catch (error) {
      // Book doc is already removed; log/surface cleanly if needed without blocking deletion
      console.warn(`Unable to clean up all chunks for ${chunksPath}:`, error);
    }
  }
}

export async function saveProgressToCloud(uid: string, progress: BookProgress): Promise<void> {
  const safeBookId = sanitizeDocId(progress.bookId, 'local');
  const path = `users/${uid}/progress/${safeBookId}`;
  const ref = doc(db, 'users', uid, 'progress', safeBookId);
  try {
    await setDoc(ref, {
      ownerId: uid,
      bookId: safeBookId,
      chapterIndex: clampInt(progress.chapterIndex, 0, 5000, 0),
      sentenceIndex: clampInt(progress.sentenceIndex, 0, 200_000, 0),
      currentTimeSeconds: clampNum(progress.currentTimeSeconds, 0, 10_000_000, 0),
      completionRatio: clampNum(progress.completionRatio, 0, 1, 0),
      lastPlayedAt: clampNum(progress.lastPlayedAt, 0, 9_999_999_999_999, Date.now()),
      finished: Boolean(progress.finished),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveBookmarkToCloud(uid: string, bm: Bookmark): Promise<void> {
  const safeId = sanitizeDocId(bm.id, 'bm');
  const safeBookId = sanitizeDocId(bm.bookId, 'local');
  const path = `users/${uid}/bookmarks/${safeId}`;
  const ref = doc(db, 'users', uid, 'bookmarks', safeId);
  try {
    await setDoc(ref, {
      id: safeId,
      ownerId: uid,
      bookId: safeBookId,
      bookTitle: clampStr(bm.bookTitle, 240),
      bookAuthor: clampStr(bm.bookAuthor, 160),
      chapterIndex: clampInt(bm.chapterIndex, 0, 5000, 0),
      chapterNumber: clampInt(bm.chapterNumber, 1, 5000, 1),
      totalChapters: clampInt(bm.totalChapters, 1, 5000, 1),
      chapterTitle: clampStr(bm.chapterTitle, 240),
      sentenceIndex:
        typeof bm.sentenceIndex === 'number'
          ? clampInt(bm.sentenceIndex, -1, 200_000, -1)
          : -1,
      endSentenceIndex:
        typeof bm.endSentenceIndex === 'number'
          ? clampInt(bm.endSentenceIndex, -1, 200_000, -1)
          : -1,
      timeSeconds: clampNum(bm.timeSeconds, 0, 10_000_000, 0),
      endTimeSeconds:
        typeof bm.endTimeSeconds === 'number'
          ? clampNum(bm.endTimeSeconds, -1, 10_000_000, -1)
          : -1,
      excerpt: clampStr(bm.excerpt, 2000),
      note: clampStr(bm.note, 2000),
      createdAtMs: clampNum(bm.createdAt, 0, 9_999_999_999_999, Date.now()),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateBookmarkNoteInCloud(
  uid: string,
  bookmarkId: string,
  note: string,
  excerpt?: string
): Promise<void> {
  const safeId = sanitizeDocId(bookmarkId, 'bm');
  const path = `users/${uid}/bookmarks/${safeId}`;
  const patch: Record<string, unknown> = {
    note: clampStr(note, 2000),
    updatedAt: serverTimestamp(),
  };
  if (excerpt !== undefined) {
    patch.excerpt = clampStr(excerpt, 2000);
  }
  try {
    await updateDoc(doc(db, 'users', uid, 'bookmarks', safeId), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteBookmarkFromCloud(uid: string, bookmarkId: string): Promise<void> {
  const safeId = sanitizeDocId(bookmarkId, 'bm');
  const path = `users/${uid}/bookmarks/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'bookmarks', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveListeningDayToCloud(
  uid: string,
  dateKey: string,
  seconds: number
): Promise<void> {
  if (!DATE_KEY_RE.test(dateKey)) return;
  const path = `users/${uid}/history/${dateKey}`;
  const ref = doc(db, 'users', uid, 'history', dateKey);
  try {
    await setDoc(ref, {
      ownerId: uid,
      dateKey,
      seconds: clampNum(seconds, 0, 86400 * 3, 0),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function recordListeningEventInCloud(
  uid: string,
  event: Omit<ListeningEventRecord, 'id'>
): Promise<ListeningEventRecord> {
  const id = sanitizeDocId(
    `ev-${event.kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    'ev'
  );
  const path = `users/${uid}/listeningEvents/${id}`;
  const clean: ListeningEventRecord = {
    id,
    kind: event.kind === 'music' ? 'music' : 'book',
    itemId: clampStr(event.itemId, 128) || 'unknown',
    title: clampStr(event.title, 240).trim() || 'Untitled',
    subtitle: clampStr(event.subtitle, 200),
    chapterTitle: clampStr(event.chapterTitle, 240),
    chapterIndex: clampInt(event.chapterIndex, 0, 5000, 0),
    sentenceIndex: clampInt(event.sentenceIndex, 0, 200_000, 0),
    positionSeconds: clampNum(event.positionSeconds, 0, 10_000_000, 0),
    durationSeconds: clampNum(event.durationSeconds, 0, 10_000_000, 0),
    playedAtMs: clampNum(event.playedAtMs, 0, 9_999_999_999_999, Date.now()),
  };
  try {
    await setDoc(doc(db, 'users', uid, 'listeningEvents', id), {
      ...clean,
      ownerId: uid,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
  return clean;
}

function sanitizeRoomMood(value: unknown): RoomMood {
  return value === 'storm' ? 'storm' : 'normal';
}

export async function savePreferencesToCloud(
  uid: string,
  prefs: UserPreferences,
  lastActiveBookId: string | null
): Promise<void> {
  const path = `users/${uid}/settings/preferences`;
  const ref = doc(db, 'users', uid, 'settings', 'preferences');
  try {
    await setDoc(ref, {
      ownerId: uid,
      lastActiveBookId: lastActiveBookId ? sanitizeDocId(lastActiveBookId, 'local') : '',
      theme: prefs.theme === 'dark' ? 'dark' : 'light',
      roomMood: sanitizeRoomMood(prefs.roomMood),
      voiceEngine:
        prefs.voiceEngine === 'elevenlabs' || prefs.voiceEngine === 'deepgram'
          ? prefs.voiceEngine
          : 'browser',
      elevenLabsVoiceId: clampStr(prefs.elevenLabsVoiceId, 128),
      elevenLabsVoiceName: clampStr(prefs.elevenLabsVoiceName, 120),
      elevenLabsModelId: clampStr(prefs.elevenLabsModelId, 80) || 'eleven_flash_v2_5',
      elevenLabsStability: clampNum(prefs.elevenLabsStability, 0, 1, 0.5),
      elevenLabsSimilarity: clampNum(prefs.elevenLabsSimilarity, 0, 1, 0.75),
      elevenLabsStyle: clampNum(prefs.elevenLabsStyle, 0, 1, 0.1),
      deepgramVoiceId: clampStr(prefs.deepgramVoiceId, 128),
      deepgramVoiceName: clampStr(prefs.deepgramVoiceName, 120),
      playbackRate: clampNum(prefs.playbackRate, 0.5, 3, 0.98),
      voicePitch: clampNum(prefs.voicePitch, 0.5, 2, 1),
      voiceProfileId: clampStr(prefs.voiceProfileId, 120),
      voiceURI: clampStr(prefs.voiceURI, 240),
      sentencePauseMs: clampInt(prefs.sentencePauseMs, 0, 5000, 320),
      paragraphPauseMs: clampInt(prefs.paragraphPauseMs, 0, 5000, 650),
      ambientSound: clampStr(prefs.ambientSound, 60) || 'off',
      ambientVolume: clampNum(prefs.ambientVolume, 0, 1, 0.2),
      audioVolume: clampNum(prefs.audioVolume, 0, 2.5, 0.92),
      bassGain: clampNum(prefs.eq?.bassGain, -15, 15, 0),
      midGain: clampNum(prefs.eq?.midGain, -15, 15, 0),
      trebleGain: clampNum(prefs.eq?.trebleGain, -15, 15, 0),
      voiceBoost: Boolean(prefs.eq?.voiceBoost),
      eqPreset: clampStr(prefs.eqPreset, 80) || 'balanced',
      transcriptSize:
        prefs.transcriptSize === 'sm' || prefs.transcriptSize === 'lg'
          ? prefs.transcriptSize
          : 'md',
      autoScrollTranscript: Boolean(prefs.autoScrollTranscript),
      dailyGoalMinutes: clampInt(prefs.dailyGoalMinutes, 5, 480, 30),
      weeklyGoalDays: clampInt(prefs.weeklyGoalDays, 1, 7, 5),
      celebrateGoals: Boolean(prefs.celebrateGoals),
      lastCelebratedDailyDate: clampStr(prefs.lastCelebratedDailyDate, 20),
      lastCelebratedWeeklyKey: clampStr(prefs.lastCelebratedWeeklyKey, 24),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveMusicStateToCloud(
  uid: string,
  music: CloudMusicState
): Promise<void> {
  const path = `users/${uid}/settings/music`;
  const ref = doc(db, 'users', uid, 'settings', 'music');
  try {
    await setDoc(ref, {
      ownerId: uid,
      volume: clampNum(music.volume, 0, 1, 0.4),
      shuffle: Boolean(music.shuffle),
      repeat:
        music.repeat === 'one' || music.repeat === 'off' ? music.repeat : 'all',
      genreFilter: clampStr(music.genreFilter, 80) || 'All',
      offlineOnly: Boolean(music.offlineOnly),
      favoriteIds: sanitizeStringArray(music.favoriteIds, 500, 128),
      savedGenres: sanitizeStringArray(music.savedGenres, 40, 80),
      savedArtists: sanitizeStringArray(music.savedArtists ?? [], 80, 100),
      downloadedIds: sanitizeStringArray(music.downloadedIds, 500, 128),
      recentHistory: sanitizeStringArray(music.recentHistory, 50, 128),
      currentTrackId: clampStr(music.currentTrackId, 128),
      currentTime: clampNum(music.currentTime, 0, 1_000_000, 0),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

async function fetchBookChunks(uid: string, bookId: string): Promise<Chapter[]> {
  const safeBookId = sanitizeDocId(bookId, 'local');
  const path = `users/${uid}/books/${safeBookId}/chunks`;
  try {
    const q = query(
      collection(db, 'users', uid, 'books', safeBookId, 'chunks'),
      where('ownerId', '==', uid),
      limit(500)
    );
    const snap = await withFirestoreRetry(() => getDocs(q));
    if (snap.empty) return [];
    const chunks = snap.docs.map((d) => {
      const data = d.data() as Partial<ChapterChunkPayload>;
      return {
        chunkIndex: Number(data.chunkIndex) || 0,
        chapterIndex: Number(data.chapterIndex) || 0,
        chapterId: typeof data.chapterId === 'string' ? data.chapterId : '',
        chapterNumber: Number(data.chapterNumber) || 1,
        chapterTitle: typeof data.chapterTitle === 'string' ? data.chapterTitle : 'Chapter',
        durationSeconds: Number(data.durationSeconds) || 0,
        partIndex: Number(data.partIndex) || 0,
        partCount: Number(data.partCount) || 1,
        paragraphs: Array.isArray(data.paragraphs)
          ? data.paragraphs.filter((p): p is string => typeof p === 'string')
          : [],
      };
    });
    // Sort in memory so no composite index on (ownerId, chunkIndex) is required
    chunks.sort((a, b) => a.chunkIndex - b.chunkIndex);
    return reconstructChaptersFromChunks(chunks);
  } catch (error) {
    console.warn(`[fetchBookChunks] Failed to retrieve chunks for ${path}:`, error);
    return [];
  }
}

export async function fetchBookChaptersFromCloud(
  uid: string,
  bookId: string
): Promise<Chapter[]> {
  if (!uid || !bookId) return [];
  try {
    return await fetchBookChunks(uid, bookId);
  } catch {
    return [];
  }
}

export async function loadFullAccountSnapshot(uid: string): Promise<CloudAccountSnapshot> {
  const booksPath = `users/${uid}/books`;
  const progressPath = `users/${uid}/progress`;
  const bookmarksPath = `users/${uid}/bookmarks`;
  const historyPath = `users/${uid}/history`;
  const eventsPath = `users/${uid}/listeningEvents`;
  const prefsPath = `users/${uid}/settings/preferences`;
  const musicPath = `users/${uid}/settings/music`;

  const [booksSnap, progressSnap, bookmarksSnap, historySnap, eventsSnap, prefsSnap, musicSnap] =
    await Promise.all([
      withFirestoreRetry(() =>
        getDocs(
          query(
            collection(db, 'users', uid, 'books'),
            where('ownerId', '==', uid),
            limit(200)
          )
        )
      ).catch((e) => handleFirestoreError(e, OperationType.LIST, booksPath)),
      withFirestoreRetry(() =>
        getDocs(
          query(
            collection(db, 'users', uid, 'progress'),
            where('ownerId', '==', uid),
            limit(200)
          )
        )
      ).catch((e) => handleFirestoreError(e, OperationType.LIST, progressPath)),
      withFirestoreRetry(() =>
        getDocs(
          query(
            collection(db, 'users', uid, 'bookmarks'),
            where('ownerId', '==', uid),
            limit(500)
          )
        )
      ).catch((e) => handleFirestoreError(e, OperationType.LIST, bookmarksPath)),
      withFirestoreRetry(() =>
        getDocs(
          query(
            collection(db, 'users', uid, 'history'),
            where('ownerId', '==', uid),
            limit(366)
          )
        )
      ).catch((e) => handleFirestoreError(e, OperationType.LIST, historyPath)),
      withFirestoreRetry(() =>
        getDocs(
          query(
            collection(db, 'users', uid, 'listeningEvents'),
            where('ownerId', '==', uid),
            limit(100)
          )
        )
      ).catch((e) => handleFirestoreError(e, OperationType.LIST, eventsPath)),
      withFirestoreRetry(() => getDoc(doc(db, 'users', uid, 'settings', 'preferences'))).catch(
        (e) => handleFirestoreError(e, OperationType.GET, prefsPath)
      ),
      withFirestoreRetry(() => getDoc(doc(db, 'users', uid, 'settings', 'music'))).catch((e) =>
        handleFirestoreError(e, OperationType.GET, musicPath)
      ),
    ]);

  const sortedBooksDocs = [...booksSnap.docs].sort((a, b) => {
    const aTime = Number(a.data().addedAt) || 0;
    const bTime = Number(b.data().addedAt) || 0;
    return bTime - aTime;
  });

  const books: Audiobook[] = await Promise.all(
    sortedBooksDocs.map(async (d) => {
      const data = d.data();
      const sourceType = data.sourceType === 'audio' ? 'audio' : 'tts';
      const bookId = d.id || String(data.id);
      let chapters: Chapter[] = [];
      if (sourceType === 'tts' && Number(data.chunkCount) > 0) {
        chapters = await fetchBookChaptersFromCloud(uid, bookId).catch(() => []);
      }
      const cloudHasText =
        chapters.length > 0 && chapters.some((c: Chapter) => c.paragraphs && c.paragraphs.length > 0);

      if (sourceType === 'tts') {
        const localChapters = await loadBookChapters(bookId).catch(() => null);
        const localHasText =
          localChapters &&
          localChapters.length > 0 &&
          localChapters.some((c: Chapter) => c.paragraphs && c.paragraphs.length > 0);

        if (cloudHasText) {
          // Cloud has complete paragraphs: save to local IndexedDB for immediate offline access
          await saveBookChapters(bookId, chapters).catch(() => {});
        } else if (localHasText) {
          // Cloud was empty or pending, but local device already has the text:
          // NEVER wipe out local chapters! Keep local text and heal cloud in the background.
          chapters = localChapters;
          void saveBookToCloud(
            uid,
            {
              id: bookId,
              title: String(data.title || 'Untitled Book'),
              author: String(data.author || 'Unknown Author'),
              year: String(data.year || ''),
              genre: VALID_BOOK_GENRES.has(data.genre) ? data.genre : 'Books',
              narratorLabel: String(data.narratorLabel || ''),
              description: String(data.description || ''),
              coverUrl: typeof data.coverUrl === 'string' ? data.coverUrl : undefined,
              abstractCoverId: typeof data.abstractCoverId === 'string' ? data.abstractCoverId : undefined,
              coverGradient:
                Array.isArray(data.coverGradient) && data.coverGradient.length === 2
                  ? [String(data.coverGradient[0]), String(data.coverGradient[1])]
                  : ['#1a3b2b', '#5d2833'],
              coverAccent: String(data.coverAccent || '#fcfbf8'),
              sourceType: 'tts',
              importFormat: VALID_IMPORT_FORMATS.has(data.importFormat) ? data.importFormat : 'text',
              sourceUrl: typeof data.sourceUrl === 'string' ? data.sourceUrl : undefined,
              totalDurationSeconds: Number(data.totalDurationSeconds) || 0,
              fileName: typeof data.fileName === 'string' ? data.fileName : undefined,
              fileSizeBytes: typeof data.fileSizeBytes === 'number' ? data.fileSizeBytes : undefined,
              mimeType: typeof data.mimeType === 'string' ? data.mimeType : undefined,
              addedAt: Number(data.addedAt) || Date.now(),
              chapters: localChapters,
            } as Audiobook,
            localChapters
          ).catch(() => {});
        }
      }

      return {
        id: bookId,
        title: String(data.title || 'Untitled Book'),
        author: String(data.author || 'Unknown Author'),
        year: String(data.year || ''),
        genre: VALID_BOOK_GENRES.has(data.genre) ? data.genre : 'Books',
        narratorLabel: String(data.narratorLabel || ''),
        description: String(data.description || ''),
        coverUrl: typeof data.coverUrl === 'string' && data.coverUrl ? data.coverUrl : undefined,
        abstractCoverId:
          typeof data.abstractCoverId === 'string' && data.abstractCoverId
            ? data.abstractCoverId
            : undefined,
        coverGradient:
          Array.isArray(data.coverGradient) && data.coverGradient.length === 2
            ? [String(data.coverGradient[0]), String(data.coverGradient[1])]
            : ['#1a3b2b', '#5d2833'],
        coverAccent: String(data.coverAccent || '#fcfbf8'),
        sourceType,
        importFormat: VALID_IMPORT_FORMATS.has(data.importFormat)
          ? data.importFormat
          : sourceType === 'audio'
          ? 'audio'
          : 'text',
        sourceUrl:
          typeof data.sourceUrl === 'string' && data.sourceUrl ? data.sourceUrl : undefined,
        totalDurationSeconds: Number(data.totalDurationSeconds) || 0,
        chapters,
        chaptersInIndexedDB: sourceType === 'tts',
        fileName:
          typeof data.fileName === 'string' && data.fileName ? data.fileName : undefined,
        fileSizeBytes:
          typeof data.fileSizeBytes === 'number' && data.fileSizeBytes > 0
            ? data.fileSizeBytes
            : undefined,
        mimeType:
          typeof data.mimeType === 'string' && data.mimeType ? data.mimeType : undefined,
        addedAt: Number(data.addedAt) || Date.now(),
      } satisfies Audiobook;
    })
  );

  const progressByBookId: Record<string, BookProgress> = {};
  for (const d of progressSnap.docs) {
    const data = d.data();
    const bookId = String(data.bookId || d.id);
    progressByBookId[bookId] = {
      bookId,
      chapterIndex: Number(data.chapterIndex) || 0,
      sentenceIndex: Number(data.sentenceIndex) || 0,
      currentTimeSeconds: Number(data.currentTimeSeconds) || 0,
      completionRatio: Number(data.completionRatio) || 0,
      lastPlayedAt: Number(data.lastPlayedAt) || 0,
      finished: Boolean(data.finished),
    };
  }

  const bookmarks: Bookmark[] = bookmarksSnap.docs.map((d) => {
    const data = d.data();
    return {
      id: String(data.id || d.id),
      bookId: String(data.bookId || ''),
      bookTitle: String(data.bookTitle || ''),
      bookAuthor: String(data.bookAuthor || ''),
      chapterIndex: Number(data.chapterIndex) || 0,
      chapterNumber: Number(data.chapterNumber) || 1,
      totalChapters: Number(data.totalChapters) || 1,
      chapterTitle: String(data.chapterTitle || ''),
      sentenceIndex:
        typeof data.sentenceIndex === 'number' && data.sentenceIndex >= 0
          ? data.sentenceIndex
          : undefined,
      endSentenceIndex:
        typeof data.endSentenceIndex === 'number' && data.endSentenceIndex >= 0
          ? data.endSentenceIndex
          : undefined,
      timeSeconds: Number(data.timeSeconds) || 0,
      endTimeSeconds:
        typeof data.endTimeSeconds === 'number' && data.endTimeSeconds >= 0
          ? data.endTimeSeconds
          : undefined,
      excerpt: String(data.excerpt || ''),
      note: String(data.note || ''),
      createdAt: Number(data.createdAtMs) || Date.now(),
    };
  });

  const listeningLog: DailyListeningLog = {};
  for (const d of historySnap.docs) {
    const data = d.data();
    const key = String(data.dateKey || d.id);
    if (DATE_KEY_RE.test(key)) {
      listeningLog[key] = Number(data.seconds) || 0;
    }
  }

  const listeningEvents: ListeningEventRecord[] = eventsSnap.docs
    .map((d) => {
      const data = d.data();
      return {
        id: String(data.id || d.id),
        kind: (data.kind === 'music' ? 'music' : 'book') as 'book' | 'music',
        itemId: String(data.itemId || ''),
        title: String(data.title || 'Untitled'),
        subtitle: String(data.subtitle || ''),
        chapterTitle: String(data.chapterTitle || ''),
        chapterIndex: Number(data.chapterIndex) || 0,
        sentenceIndex: Number(data.sentenceIndex) || 0,
        positionSeconds: Number(data.positionSeconds) || 0,
        durationSeconds: Number(data.durationSeconds) || 0,
        playedAtMs: Number(data.playedAtMs) || Date.now(),
      };
    })
    .filter((ev) => ev.kind === 'book');

  let preferences: UserPreferences | null = null;
  let lastActiveBookId: string | null = null;
  if (prefsSnap.exists()) {
    const data = prefsSnap.data();
    lastActiveBookId =
      typeof data.lastActiveBookId === 'string' && data.lastActiveBookId
        ? data.lastActiveBookId
        : null;
    preferences = {
      ...DEFAULT_PREFERENCES,
      theme: data.theme === 'dark' ? 'dark' : 'light',
      roomMood: sanitizeRoomMood(data.roomMood),
      voiceEngine:
        data.voiceEngine === 'elevenlabs' || data.voiceEngine === 'deepgram'
          ? data.voiceEngine
          : 'browser',
      elevenLabsVoiceId: String(data.elevenLabsVoiceId || ''),
      elevenLabsVoiceName: String(data.elevenLabsVoiceName || ''),
      elevenLabsModelId:
        data.elevenLabsModelId === 'eleven_multilingual_v2'
          ? 'eleven_multilingual_v2'
          : 'eleven_flash_v2_5',
      elevenLabsStability: Number(data.elevenLabsStability ?? DEFAULT_PREFERENCES.elevenLabsStability),
      elevenLabsSimilarity: Number(data.elevenLabsSimilarity ?? DEFAULT_PREFERENCES.elevenLabsSimilarity),
      elevenLabsStyle: Number(data.elevenLabsStyle ?? DEFAULT_PREFERENCES.elevenLabsStyle),
      deepgramVoiceId: String(data.deepgramVoiceId || DEFAULT_PREFERENCES.deepgramVoiceId),
      deepgramVoiceName: String(data.deepgramVoiceName || DEFAULT_PREFERENCES.deepgramVoiceName),
      playbackRate: Number(data.playbackRate ?? DEFAULT_PREFERENCES.playbackRate),
      voicePitch: Number(data.voicePitch ?? DEFAULT_PREFERENCES.voicePitch),
      voiceProfileId: String(data.voiceProfileId || DEFAULT_PREFERENCES.voiceProfileId),
      voiceURI: String(data.voiceURI || ''),
      sentencePauseMs: Number(data.sentencePauseMs ?? DEFAULT_PREFERENCES.sentencePauseMs),
      paragraphPauseMs: Number(data.paragraphPauseMs ?? DEFAULT_PREFERENCES.paragraphPauseMs),
      ambientSound: (data.ambientSound || 'off') as UserPreferences['ambientSound'],
      ambientVolume: Number(data.ambientVolume ?? DEFAULT_PREFERENCES.ambientVolume),
      audioVolume: Number(data.audioVolume ?? DEFAULT_PREFERENCES.audioVolume),
      eq: {
        bassGain: Number(data.bassGain ?? 0),
        midGain: Number(data.midGain ?? 0),
        trebleGain: Number(data.trebleGain ?? 0),
        voiceBoost: Boolean(data.voiceBoost),
      },
      eqPreset: String(data.eqPreset || DEFAULT_PREFERENCES.eqPreset),
      transcriptSize:
        data.transcriptSize === 'sm' || data.transcriptSize === 'lg'
          ? data.transcriptSize
          : 'md',
      autoScrollTranscript:
        typeof data.autoScrollTranscript === 'boolean' ? data.autoScrollTranscript : true,
      dailyGoalMinutes: Number(data.dailyGoalMinutes ?? DEFAULT_PREFERENCES.dailyGoalMinutes),
      weeklyGoalDays: Number(data.weeklyGoalDays ?? DEFAULT_PREFERENCES.weeklyGoalDays),
      celebrateGoals:
        typeof data.celebrateGoals === 'boolean' ? data.celebrateGoals : true,
      lastCelebratedDailyDate: data.lastCelebratedDailyDate
        ? String(data.lastCelebratedDailyDate)
        : undefined,
      lastCelebratedWeeklyKey: data.lastCelebratedWeeklyKey
        ? String(data.lastCelebratedWeeklyKey)
        : undefined,
    };
  }

  let musicState: CloudMusicState | null = null;
  if (musicSnap.exists()) {
    const data = musicSnap.data();
    musicState = {
      volume: clampNum(data.volume, 0, 1, 0.4),
      shuffle: Boolean(data.shuffle),
      repeat: data.repeat === 'one' || data.repeat === 'off' ? data.repeat : 'all',
      genreFilter: clampStr(data.genreFilter, 80) || 'All',
      offlineOnly: Boolean(data.offlineOnly),
      favoriteIds: sanitizeStringArray(data.favoriteIds, 500, 128),
      savedGenres: sanitizeStringArray(data.savedGenres, 40, 80),
      savedArtists: sanitizeStringArray(data.savedArtists, 80, 100),
      downloadedIds: sanitizeStringArray(data.downloadedIds, 500, 128),
      recentHistory: sanitizeStringArray(data.recentHistory, 50, 128),
      currentTrackId: clampStr(data.currentTrackId, 128),
      currentTime: clampNum(data.currentTime, 0, 1_000_000, 0),
    };
  }

  const hasCloudData =
    books.length > 0 ||
    Object.keys(progressByBookId).length > 0 ||
    bookmarks.length > 0 ||
    Object.keys(listeningLog).length > 0 ||
    prefsSnap.exists() ||
    musicSnap.exists();

  return {
    hasCloudData,
    books,
    progressByBookId,
    bookmarks,
    listeningLog,
    listeningEvents,
    preferences,
    lastActiveBookId,
    musicState,
  };
}

export async function migrateLegacyStateToCloud(
  uid: string,
  legacyState: StoredState,
  legacyMusic: CloudMusicState | null
): Promise<void> {
  const tasks: Promise<unknown>[] = [];
  for (const book of legacyState.importedBooks) {
    tasks.push(saveBookToCloud(uid, book));
  }
  for (const prog of Object.values(legacyState.progressByBookId)) {
    tasks.push(saveProgressToCloud(uid, prog));
  }
  for (const bm of legacyState.bookmarks) {
    tasks.push(saveBookmarkToCloud(uid, bm));
  }
  for (const [dateKey, seconds] of Object.entries(legacyState.listeningLog)) {
    if (DATE_KEY_RE.test(dateKey) && seconds > 0) {
      tasks.push(saveListeningDayToCloud(uid, dateKey, seconds));
    }
  }
  tasks.push(savePreferencesToCloud(uid, legacyState.preferences, legacyState.lastActiveBookId));
  if (legacyMusic) {
    tasks.push(saveMusicStateToCloud(uid, legacyMusic));
  }
  await Promise.allSettled(tasks);
}
