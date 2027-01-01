import type { Audiobook, BookDigest, Chapter } from '../types/audiobook';
import { buildLearnSourceText, DIGEST_VERSION } from '../utils/bookCompanion';
import {
  deleteBookDigest,
  loadBookChapters,
  loadBookDigest,
  saveBookDigest,
} from './storage';

export type BookLearnStatus = 'idle' | 'queued' | 'learning' | 'ready' | 'error';

export interface BookLearnEntry {
  status: BookLearnStatus;
  digest: BookDigest | null;
  error: string | null;
}

export interface BookLearnerSnapshot {
  entries: Record<string, BookLearnEntry>;
  totalBooks: number;
  readyCount: number;
  activeBookId: string | null;
  isProcessing: boolean;
}

type LearnerListener = (snap: BookLearnerSnapshot) => void;

class BookLearnerService {
  private entries = new Map<string, BookLearnEntry>();
  private booksById = new Map<string, Audiobook>();
  private queue: string[] = [];
  private activeBookId: string | null = null;
  private isProcessing = false;
  private listeners = new Set<LearnerListener>();
  private hydratedIds = new Set<string>();
  private syncInProgress = false;

  private emit(): void {
    const obj: Record<string, BookLearnEntry> = {};
    let readyCount = 0;
    for (const [id, entry] of this.entries.entries()) {
      obj[id] = entry;
      if (this.booksById.has(id) && entry.status === 'ready') {
        readyCount += 1;
      }
    }
    const snap: BookLearnerSnapshot = {
      entries: obj,
      totalBooks: this.booksById.size,
      readyCount,
      activeBookId: this.activeBookId,
      isProcessing: this.isProcessing,
    };
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  public getSnapshot(): BookLearnerSnapshot {
    const obj: Record<string, BookLearnEntry> = {};
    let readyCount = 0;
    for (const [id, entry] of this.entries.entries()) {
      obj[id] = entry;
      if (this.booksById.has(id) && entry.status === 'ready') {
        readyCount += 1;
      }
    }
    return {
      entries: obj,
      totalBooks: this.booksById.size,
      readyCount,
      activeBookId: this.activeBookId,
      isProcessing: this.isProcessing,
    };
  }

  public subscribe(listener: LearnerListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getEntry(bookId: string): BookLearnEntry {
    return (
      this.entries.get(bookId) ?? {
        status: 'idle',
        digest: null,
        error: null,
      }
    );
  }

  public getDigest(bookId: string): BookDigest | null {
    const entry = this.entries.get(bookId);
    return entry?.digest ?? null;
  }

  private isDigestFresh(digest: BookDigest | null): digest is BookDigest {
    if (!digest || digest.version !== DIGEST_VERSION || !digest.overview) return false;
    if (digest.overview.includes('is indexed locally in your browser')) return false;
    return true;
  }

  /**
   * Scans the entire saved library, restores cached digests from IndexedDB,
   * and automatically queues every book that hasn't been learned yet.
   */
  public async syncLibrary(
    books: Audiobook[],
    prioritizeBookId?: string | null
  ): Promise<void> {
    this.booksById.clear();
    for (const b of books) {
      this.booksById.set(b.id, b);
    }

    // Prune deleted books from queue
    this.queue = this.queue.filter((id) => this.booksById.has(id));

    if (this.syncInProgress) {
      if (prioritizeBookId && this.booksById.has(prioritizeBookId)) {
        this.enqueue(this.booksById.get(prioritizeBookId)!, true, false);
      }
      this.emit();
      return;
    }

    this.syncInProgress = true;
    try {
      const missing: string[] = [];

      for (const book of books) {
        if (!this.hydratedIds.has(book.id)) {
          this.hydratedIds.add(book.id);
          try {
            const cached = await loadBookDigest(book.id);
            if (this.isDigestFresh(cached)) {
              this.entries.set(book.id, {
                status: 'ready',
                digest: cached,
                error: null,
              });
              continue;
            }
          } catch {
            // Fall through to learning
          }
        }

        const existing = this.entries.get(book.id);
        if (existing?.status === 'ready' || existing?.status === 'learning') {
          continue;
        }
        missing.push(book.id);
      }

      // Put the active book at the very front so it finishes first
      missing.sort((a, b) => {
        if (a === prioritizeBookId) return -1;
        if (b === prioritizeBookId) return 1;
        return 0;
      });

      for (const id of missing) {
        if (!this.queue.includes(id) && this.activeBookId !== id) {
          this.queue.push(id);
          const prev = this.entries.get(id);
          this.entries.set(id, {
            status: 'queued',
            digest: prev?.digest ?? null,
            error: null,
          });
        }
      }

      this.emit();
      void this.pumpQueue();
    } finally {
      this.syncInProgress = false;
    }
  }

  /**
   * Immediately queues a newly uploaded or manually refreshed book for pre-learning.
   */
  public enqueue(book: Audiobook, prioritize = true, force = false): void {
    this.booksById.set(book.id, book);
    this.hydratedIds.add(book.id);

    const existing = this.entries.get(book.id);
    if (!force && existing?.status === 'ready' && this.isDigestFresh(existing.digest)) {
      return;
    }
    if (!force && this.activeBookId === book.id) {
      return;
    }

    this.queue = this.queue.filter((id) => id !== book.id);
    if (prioritize) {
      this.queue.unshift(book.id);
    } else {
      this.queue.push(book.id);
    }

    this.entries.set(book.id, {
      status: this.activeBookId === book.id ? 'learning' : 'queued',
      digest: force ? null : existing?.digest ?? null,
      error: null,
    });
    this.emit();
    void this.pumpQueue();
  }

  public prioritize(bookId: string): void {
    const idx = this.queue.indexOf(bookId);
    if (idx <= 0) return;
    this.queue.splice(idx, 1);
    this.queue.unshift(bookId);
    this.emit();
  }

  public remove(bookId: string): void {
    this.booksById.delete(bookId);
    this.entries.delete(bookId);
    this.hydratedIds.delete(bookId);
    this.queue = this.queue.filter((id) => id !== bookId);
    void deleteBookDigest(bookId).catch(() => {});
    this.emit();
  }

  private async pumpQueue(): Promise<void> {
    if (this.isProcessing) return;
    this.isProcessing = true;

    try {
      while (this.queue.length > 0) {
        const nextId = this.queue.shift();
        if (!nextId) break;
        const book = this.booksById.get(nextId);
        if (!book) continue;

        this.activeBookId = nextId;
        this.entries.set(nextId, {
          status: 'learning',
          digest: this.entries.get(nextId)?.digest ?? null,
          error: null,
        });
        this.emit();

        try {
          await this.learnOneBook(book);
        } catch (err) {
          const msg =
            err instanceof Error ? err.message : 'Unable to study this book right now.';
          if (this.booksById.has(nextId)) {
            this.entries.set(nextId, {
              status: 'error',
              digest: this.entries.get(nextId)?.digest ?? null,
              error: msg,
            });
            this.emit();
          }
          // Pause briefly on rate limit before trying the next saved book
          if (msg.toLowerCase().includes('rate') || msg.includes('429')) {
            await new Promise((r) => setTimeout(r, 2500));
          }
        } finally {
          if (this.activeBookId === nextId) {
            this.activeBookId = null;
          }
        }

        if (this.queue.length > 0) {
          await new Promise((r) => setTimeout(r, 350));
        }
      }
    } finally {
      this.isProcessing = false;
      this.activeBookId = null;
      this.emit();
    }
  }

  private async learnOneBook(book: Audiobook): Promise<void> {
    let chapters: Chapter[] = book.chapters ?? [];
    const needsHydration =
      book.chaptersInIndexedDB ||
      chapters.every((ch) => !ch.paragraphs || ch.paragraphs.length === 0);

    if (book.sourceType === 'tts' && needsHydration) {
      try {
        const loaded = await loadBookChapters(book.id);
        if (loaded && loaded.length > 0) {
          chapters = loaded;
        }
      } catch {
        // Proceed with metadata if IndexedDB read fails
      }
    }

    const payload = buildLearnSourceText(book, chapters);

    const res = await fetch('/api/book-companion/learn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bookTitle: book.title,
        bookAuthor: book.author,
        hasTranscript: payload.hasTranscript,
        sourceText: payload.sourceText,
      }),
    });

    const data = (await res.json().catch(() => ({}))) as {
      digest?: Partial<BookDigest>;
      error?: string;
    };

    if (!res.ok || !data.digest || !data.digest.overview) {
      throw new Error(data.error || 'Could not learn this book right now.');
    }

    const remote = data.digest;
    const finalDigest: BookDigest = {
      bookId: book.id,
      bookTitle: book.title,
      bookAuthor: book.author,
      version: DIGEST_VERSION,
      learnedAt: Date.now(),
      chapterCount: payload.chapterCount,
      coverageNote: payload.coverageNote,
      overview: remote.overview || `${book.title} by ${book.author}.`,
      setting: remote.setting || '',
      spoilerFreeTeaser: remote.spoilerFreeTeaser || `${book.title} by ${book.author}.`,
      mainPlotArc: remote.mainPlotArc || '',
      themes: Array.isArray(remote.themes) ? remote.themes : [],
      characters: Array.isArray(remote.characters) ? remote.characters : [],
      chapterSummaries: Array.isArray(remote.chapterSummaries) ? remote.chapterSummaries : [],
      keyTerms: Array.isArray(remote.keyTerms) ? remote.keyTerms : [],
    };

    if (!this.booksById.has(book.id)) return;

    await saveBookDigest(finalDigest).catch(() => {});
    this.entries.set(book.id, {
      status: 'ready',
      digest: finalDigest,
      error: null,
    });
    this.emit();
  }
}

export const bookLearner = new BookLearnerService();
