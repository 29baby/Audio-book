import { useMemo, useState } from 'react';
import { Check, Download, Pencil, Play, Search, Trash2, X } from 'lucide-react';
import type { Audiobook, Bookmark } from '../types/audiobook';
import { formatDuration } from '../utils/textAndTime';

interface BookmarksViewProps {
  bookmarks: Bookmark[];
  books: Audiobook[];
  onJumpToBookmark: (bm: Bookmark) => void;
  onUpdateBookmarkNote: (id: string, note: string) => void;
  onDeleteBookmark: (id: string) => void;
}

function downloadFile(content: string, fileName: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

export function BookmarksView({
  bookmarks,
  books,
  onJumpToBookmark,
  onUpdateBookmarkNote,
  onDeleteBookmark,
}: BookmarksViewProps) {
  const [query, setQuery] = useState('');
  const [filterBookId, setFilterBookId] = useState<string>('all');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');

  const bookMap = useMemo(() => {
    const map = new Map<string, Audiobook>();
    books.forEach((b) => map.set(b.id, b));
    return map;
  }, [books]);

  const booksWithBookmarks = useMemo(() => {
    const ids = new Set(bookmarks.map((bm) => bm.bookId));
    return books.filter((b) => ids.has(b.id));
  }, [bookmarks, books]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...bookmarks]
      .sort((a, b) => b.createdAt - a.createdAt)
      .filter((bm) => {
        if (filterBookId !== 'all' && bm.bookId !== filterBookId) return false;
        if (!q) return true;
        const book = bookMap.get(bm.bookId);
        return (
          bm.note.toLowerCase().includes(q) ||
          bm.excerpt.toLowerCase().includes(q) ||
          bm.chapterTitle.toLowerCase().includes(q) ||
          (book?.title.toLowerCase().includes(q) ?? false)
        );
      });
  }, [bookMap, bookmarks, filterBookId, query]);

  const handleExportMarkdown = () => {
    const lines = ['# Folio Bookmarks & Notes', ''];
    filtered.forEach((bm) => {
      const book = bookMap.get(bm.bookId);
      lines.push(
        `## ${book?.title ?? 'Imported Book'} — ${bm.chapterTitle} (${formatDuration(
          bm.timeSeconds
        )})`
      );
      if (bm.excerpt) lines.push(`> ${bm.excerpt}`);
      if (bm.note) lines.push(`Note: ${bm.note}`);
      lines.push('');
    });
    downloadFile(lines.join('\n'), 'folio-bookmarks.md', 'text/markdown');
  };

  const handleExportJson = () => {
    downloadFile(JSON.stringify(filtered, null, 2), 'folio-bookmarks.json', 'application/json');
  };

  return (
    <div className="mx-auto max-w-5xl px-4 py-7 sm:px-8 sm:py-10 space-y-6">
      <div className="flex flex-col gap-4 border-b border-[#e0dbd1] pb-6 sm:flex-row sm:items-end sm:justify-between dark:border-[#2c322e]">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight text-[#1f2421] dark:text-[#eae7e0] sm:text-4xl">
            Bookmarks &amp; Notes
          </h1>
          <p className="mt-1.5 text-sm font-medium text-[#5e655f] dark:text-[#a4aba5]">
            Jump straight back to any saved quote or timestamp across your imported books.
          </p>
        </div>

        {filtered.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleExportMarkdown}
              className="folio-btn inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-xs font-semibold text-[#1f2421] hover:bg-[#f0ece4] dark:bg-[#1c201d] dark:text-[#eae7e0] dark:hover:bg-[#252b27] cursor-pointer whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              Markdown
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              className="folio-btn inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-xs font-semibold text-[#1f2421] hover:bg-[#f0ece4] dark:bg-[#1c201d] dark:text-[#eae7e0] dark:hover:bg-[#252b27] cursor-pointer whitespace-nowrap"
            >
              JSON
            </button>
          </div>
        )}
      </div>

      {bookmarks.length > 0 && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#767c76]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search notes, quotes, or chapters"
              className="w-full rounded-lg border border-[#d5cfc4] bg-white py-2.5 pr-3 pl-9 text-sm font-medium text-[#1f2421] placeholder:text-[#7a807a] dark:border-[#2c322e] dark:bg-[#1c201d] dark:text-[#eae7e0]"
            />
          </div>
          <select
            value={filterBookId}
            onChange={(e) => setFilterBookId(e.target.value)}
            aria-label="Filter bookmarks by book"
            className="min-h-[42px] rounded-lg border border-[#d5cfc4] bg-white px-3 py-2 text-sm font-semibold text-[#1f2421] dark:border-[#2c322e] dark:bg-[#1c201d] dark:text-[#eae7e0] sm:w-56"
          >
            <option value="all">All Imported Books</option>
            {booksWithBookmarks.map((b) => (
              <option key={b.id} value={b.id}>
                {b.title}
              </option>
            ))}
          </select>
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="folio-card rounded-xl bg-white p-10 text-center dark:bg-[#1c201d]">
          <p className="font-display text-xl font-semibold text-[#1f2421] dark:text-[#eae7e0]">
            {bookmarks.length === 0 ? 'No bookmarks saved yet' : 'No matching bookmarks'}
          </p>
          <p className="mt-1.5 text-sm text-[#5e655f] dark:text-[#a4aba5]">
            Save a moment from the Player screen or press B while listening.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((bm) => {
            const book = bookMap.get(bm.bookId);
            const isEditing = editingId === bm.id;

            return (
              <article
                key={bm.id}
                className="folio-card-sm rounded-xl bg-white p-5 dark:bg-[#1c201d]"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-[#254636] dark:text-[#b8cfc0] tabular-nums">
                      {book?.title ?? 'Removed Book'} · {bm.chapterTitle} ·{' '}
                      {formatDuration(bm.timeSeconds)}
                    </p>

                    {bm.excerpt && (
                      <blockquote className="mt-2 max-w-2xl font-editorial text-base italic leading-relaxed text-[#4d544e] dark:text-[#b5bbb6]">
                        “{bm.excerpt}”
                      </blockquote>
                    )}

                    {isEditing ? (
                      <div className="mt-3 flex max-w-xl items-center gap-2">
                        <input
                          type="text"
                          value={editDraft}
                          onChange={(e) => setEditDraft(e.target.value)}
                          autoFocus
                          className="flex-1 rounded-lg border border-[#d5cfc4] bg-[#f6f4ef] px-3 py-2 text-sm font-medium text-[#1f2421] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            onUpdateBookmarkNote(bm.id, editDraft.trim());
                            setEditingId(null);
                          }}
                          aria-label="Save note"
                          className="folio-btn flex h-10 w-10 items-center justify-center rounded-lg border-transparent bg-[#254636] text-[#f6f4ef] dark:border-transparent dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer"
                        >
                          <Check className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          aria-label="Cancel edit"
                          className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#d5cfc4] bg-[#f6f4ef] text-[#1f2421] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#eae7e0] cursor-pointer"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    ) : (
                      bm.note && (
                        <p className="mt-2 text-sm font-semibold text-[#1f2421] dark:text-[#eae7e0]">
                          {bm.note}
                        </p>
                      )
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {book && (
                      <button
                        type="button"
                        onClick={() => onJumpToBookmark(bm)}
                        className="folio-btn inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#e8eee9] px-3.5 py-2 text-xs font-semibold text-[#254636] hover:bg-[#dce5de] dark:border-[#2c322e] dark:bg-[#1f2b24] dark:text-[#b8cfc0] cursor-pointer whitespace-nowrap"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        Jump
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(bm.id);
                        setEditDraft(bm.note);
                      }}
                      aria-label="Edit note"
                      className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#d5cfc4] bg-[#f6f4ef] text-[#1f2421] hover:bg-[#eeebe4] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#eae7e0] cursor-pointer"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteBookmark(bm.id)}
                      aria-label="Delete bookmark"
                      className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#d5cfc4] bg-[#f6f4ef] text-[#5e655f] hover:border-[#d5b3b3] hover:bg-[#f9eded] hover:text-[#9b3a3a] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#a4aba5] cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
