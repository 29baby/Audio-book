import { useMemo, useState } from 'react';
import {
  ArrowDownUp,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  Pencil,
  Play,
  Search,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import type { Audiobook, Bookmark } from '../types/audiobook';
import { countWords } from '../utils/textAndTime';
import {
  formatBookmarkCitationText,
  resolveBookmarkMetadata,
} from '../utils/bookmarkShare';
import { BookmarkShareModal } from './BookmarkShareModal';
import { CoverArt } from './CoverArt';

interface BookmarksViewProps {
  bookmarks: Bookmark[];
  books: Audiobook[];
  onJumpToBookmark: (bm: Bookmark) => void;
  onUpdateBookmarkNote: (id: string, note: string) => void;
  onDeleteBookmark: (id: string) => void;
  onNotice?: (message: string) => void;
}

type SortMode = 'recent' | 'reading-order';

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
  onNotice,
}: BookmarksViewProps) {
  const [query, setQuery] = useState('');
  const [filterBookId, setFilterBookId] = useState<string>('all');
  const [sortMode, setSortMode] = useState<SortMode>('recent');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [shareTarget, setShareTarget] = useState<Bookmark | null>(null);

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
    const list = bookmarks.filter((bm) => {
      if (filterBookId !== 'all' && bm.bookId !== filterBookId) return false;
      if (!q) return true;
      const meta = resolveBookmarkMetadata(bm, bookMap.get(bm.bookId));
      return (
        bm.note.toLowerCase().includes(q) ||
        bm.excerpt.toLowerCase().includes(q) ||
        meta.cleanChapterTitle.toLowerCase().includes(q) ||
        meta.title.toLowerCase().includes(q) ||
        meta.author.toLowerCase().includes(q)
      );
    });

    if (sortMode === 'reading-order') {
      return [...list].sort((a, b) => {
        const metaA = resolveBookmarkMetadata(a, bookMap.get(a.bookId));
        const metaB = resolveBookmarkMetadata(b, bookMap.get(b.bookId));
        const titleCmp = metaA.title.localeCompare(metaB.title);
        if (titleCmp !== 0) return titleCmp;
        if (metaA.chapterNumber !== metaB.chapterNumber) {
          return metaA.chapterNumber - metaB.chapterNumber;
        }
        return a.timeSeconds - b.timeSeconds;
      });
    }

    return [...list].sort((a, b) => b.createdAt - a.createdAt);
  }, [bookMap, bookmarks, filterBookId, query, sortMode]);

  const totalWordsCaptured = useMemo(
    () =>
      filtered.reduce(
        (sum, bm) => sum + countWords(bm.excerpt || ''),
        0
      ),
    [filtered]
  );

  const handleExportMarkdown = () => {
    const lines = ['# Folio Commonplace Bookmarks', ''];
    filtered.forEach((bm) => {
      lines.push(formatBookmarkCitationText(bm, bookMap.get(bm.bookId), true));
      lines.push('', '---', '');
    });
    downloadFile(lines.join('\n'), 'folio-bookmarks.md', 'text/markdown');
    onNotice?.('Exported bookmarks as Markdown');
  };

  const handleExportJson = () => {
    downloadFile(JSON.stringify(filtered, null, 2), 'folio-bookmarks.json', 'application/json');
    onNotice?.('Exported bookmarks as JSON');
  };

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="mx-auto max-w-5xl px-4 py-7 sm:px-8 sm:py-10 space-y-7">
      {/* Editorial Archive Masthead */}
      <header className="flex flex-col gap-5 border-b border-[#c7c0b2] pb-6 sm:flex-row sm:items-end sm:justify-between dark:border-[#2c322e]">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#5d2833] dark:text-[#c9a4aa]">
            Commonplace Archive
          </p>
          <h1 className="mt-1.5 font-display text-3xl font-semibold tracking-tight text-[#121614] dark:text-[#eae7e0] sm:text-4xl">
            Bookmarks &amp; Notes
          </h1>
          <p className="mt-2 text-sm sm:text-base font-medium text-[#49524b] dark:text-[#a4aba5] tabular-nums">
            {filtered.length} {filtered.length === 1 ? 'saved passage' : 'saved passages'}
            {booksWithBookmarks.length > 0 &&
              ` across ${booksWithBookmarks.length} ${booksWithBookmarks.length === 1 ? 'title' : 'titles'}`}
            {totalWordsCaptured > 0 && ` · ${totalWordsCaptured.toLocaleString()} words collected`}
          </p>
        </div>

        {filtered.length > 0 && (
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleExportMarkdown}
              className="folio-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl border-[#b0a99b] bg-[#fcfbf8] px-4 py-2 text-xs sm:text-sm font-semibold text-[#121614] hover:bg-[#f0ece3] dark:border-[#353c37] dark:bg-[#1c201d] dark:text-[#eae7e0] dark:hover:bg-[#252b27] cursor-pointer whitespace-nowrap"
            >
              <Download className="h-[18px] w-[18px]" strokeWidth={2.35} />
              Export Markdown
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              className="folio-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl border-[#b0a99b] bg-[#fcfbf8] px-4 py-2 text-xs sm:text-sm font-semibold text-[#121614] hover:bg-[#f0ece3] dark:border-[#353c37] dark:bg-[#1c201d] dark:text-[#eae7e0] dark:hover:bg-[#252b27] cursor-pointer whitespace-nowrap"
            >
              JSON
            </button>
          </div>
        )}
      </header>

      {/* Search, Book Filter & Sort Ribbon */}
      {bookmarks.length > 0 && (
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-3.5 h-5 w-5 -translate-y-1/2 text-[#49524b] dark:text-[#8d968f]"
              strokeWidth={2.35}
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search passages, notes, titles, authors, or chapters..."
              className="w-full rounded-xl border border-[#b0a99b] bg-[#fcfbf8] py-3 pr-3.5 pl-11 text-sm sm:text-base font-medium text-[#121614] placeholder:text-[#636b64] dark:border-[#2c322e] dark:bg-[#1c201d] dark:text-[#eae7e0]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={filterBookId}
              onChange={(e) => setFilterBookId(e.target.value)}
              aria-label="Filter bookmarks by book"
              className="min-h-[44px] flex-1 sm:flex-none rounded-xl border border-[#b0a99b] bg-[#fcfbf8] px-3.5 py-2 text-sm font-semibold text-[#121614] dark:border-[#2c322e] dark:bg-[#1c201d] dark:text-[#eae7e0] sm:w-60 cursor-pointer"
            >
              <option value="all">All Books &amp; Articles</option>
              {booksWithBookmarks.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.title}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() =>
                setSortMode((m) => (m === 'recent' ? 'reading-order' : 'recent'))
              }
              className="folio-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl border-[#b0a99b] bg-[#fcfbf8] px-4 py-2 text-xs sm:text-sm font-semibold text-[#121614] hover:bg-[#f0ece3] dark:border-[#353c37] dark:bg-[#1c201d] dark:text-[#eae7e0] dark:hover:bg-[#252b27] cursor-pointer whitespace-nowrap"
            >
              <ArrowDownUp className="h-[18px] w-[18px] text-[#1a3b2b] dark:text-[#b8cfc0]" strokeWidth={2.35} />
              {sortMode === 'recent' ? 'Newest First' : 'Reading Order'}
            </button>
          </div>
        </div>
      )}

      {/* Literary Folio Plates */}
      {filtered.length === 0 ? (
        <div className="folio-card rounded-2xl bg-[#fcfbf8] p-10 sm:p-14 text-center dark:bg-[#1c201d]">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-[#b0a99b] bg-[#f1ede4] text-[#1a3b2b] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#b8cfc0]">
            <BookOpen className="h-7 w-7" strokeWidth={2.3} />
          </div>
          <h2 className="mt-4 font-display text-2xl sm:text-3xl font-semibold text-[#121614] dark:text-[#eae7e0]">
            {bookmarks.length === 0 ? 'Your commonplace archive is empty' : 'No matching passages'}
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm sm:text-base leading-relaxed text-[#49524b] dark:text-[#a4aba5]">
            {bookmarks.length === 0
              ? 'While listening or reading along, select any single line, paragraph, or multi-paragraph passage to preserve and share it here.'
              : 'Try adjusting your search keywords or clearing the book filter.'}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((bm, index) => {
            const book = bookMap.get(bm.bookId);
            const meta = resolveBookmarkMetadata(bm, book);
            const isEditing = editingId === bm.id;
            const excerptWords = countWords(bm.excerpt || '');
            const isLongExcerpt = bm.excerpt.length > 340;
            const isExpanded = Boolean(expandedIds[bm.id]);
            const savedDate = new Date(bm.createdAt).toLocaleDateString(undefined, {
              month: 'short',
              day: 'numeric',
              year: 'numeric',
            });

            return (
              <article
                key={bm.id}
                className="folio-card overflow-hidden rounded-2xl bg-[#fcfbf8] dark:bg-[#1c201d]"
              >
                {/* Accession Header Strip */}
                <div className="flex flex-col gap-2.5 border-b border-[#cfc9bb] bg-[#f3efe6] px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-6 dark:border-[#2a302c] dark:bg-[#171b18]">
                  <div className="flex items-center gap-3.5 min-w-0">
                    {book && (
                      <button
                        type="button"
                        onClick={() => onJumpToBookmark(bm)}
                        className="shrink-0 cursor-pointer"
                        aria-label={`Open ${meta.title}`}
                      >
                        <CoverArt
                          book={book}
                          showTitleOnFallback={false}
                          className="h-14 w-11 rounded-md border border-[#b0a99b] dark:border-[#353c37]"
                        />
                      </button>
                    )}

                    <div className="min-w-0">
                      <p className="text-xs font-semibold uppercase tracking-[0.13em] text-[#1a3b2b] dark:text-[#b8cfc0] tabular-nums">
                        {meta.kicker}
                        {meta.timeLabel && ` · ${meta.timeLabel}`}
                        {excerptWords > 0 && ` · ${excerptWords} ${excerptWords === 1 ? 'word' : 'words'}`}
                      </p>
                      <h2 className="mt-0.5 font-display text-lg sm:text-xl font-semibold leading-snug text-[#121614] dark:text-[#eae7e0] truncate">
                        {meta.title}
                      </h2>
                      <p className="text-sm font-medium text-[#49524b] dark:text-[#a4aba5] truncate">
                        {meta.author}
                        {meta.cleanChapterTitle &&
                          meta.cleanChapterTitle.toLowerCase() !== meta.title.toLowerCase() && (
                            <>
                              {' · '}
                              <span className="text-[#2c332e] dark:text-[#c7ccc7]">
                                {meta.cleanChapterTitle}
                              </span>
                            </>
                          )}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between sm:flex-col sm:items-end gap-0.5 shrink-0 text-xs font-medium text-[#49524b] dark:text-[#8d968f] tabular-nums">
                    <span>Entry #{String(filtered.length - index).padStart(2, '0')}</span>
                    <span>{savedDate}</span>
                  </div>
                </div>

                {/* Quote Plate Body */}
                <div className="px-4 py-4 sm:px-6 sm:py-5">
                  {bm.excerpt ? (
                    <div className="relative">
                      <span
                        aria-hidden="true"
                        className="pointer-events-none select-none font-display text-4xl leading-none text-[#1a3b2b]/25 dark:text-[#b8cfc0]/20 block -mb-2.5 -ml-0.5"
                      >
                        “
                      </span>
                      <blockquote
                        className={`max-w-prose whitespace-pre-line font-editorial text-base sm:text-lg italic leading-[1.7] text-[#121614] dark:text-[#eae7e0] ${
                          isLongExcerpt && !isExpanded ? 'line-clamp-4' : ''
                        }`}
                      >
                        {bm.excerpt}
                      </blockquote>

                      {isLongExcerpt && (
                        <button
                          type="button"
                          onClick={() => toggleExpand(bm.id)}
                          className="mt-2.5 inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer"
                        >
                          {isExpanded ? (
                            <>
                              <ChevronUp className="h-4 w-4" strokeWidth={2.35} />
                              Show less
                            </>
                          ) : (
                            <>
                              <ChevronDown className="h-4 w-4" strokeWidth={2.35} />
                              Read full passage ({excerptWords} words)
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  ) : (
                    <p className="font-editorial text-sm sm:text-base italic text-[#49524b] dark:text-[#a4aba5]">
                      Timestamp bookmark at {meta.timeLabel} in {meta.compactChapter}.
                    </p>
                  )}

                  {/* Personal Note / Marginalia */}
                  {isEditing ? (
                    <div className="mt-4 border-t border-[#cfc9bb] pt-3.5 dark:border-[#2a302c]">
                      <label className="block text-xs font-semibold uppercase tracking-[0.12em] text-[#49524b] dark:text-[#a4aba5]">
                        Edit Personal Note
                      </label>
                      <textarea
                        rows={3}
                        value={editDraft}
                        onChange={(e) => setEditDraft(e.target.value)}
                        autoFocus
                        placeholder="Add your thoughts or reflections..."
                        className="mt-2 w-full rounded-xl border border-[#b0a99b] bg-[#efece4] px-3.5 py-2.5 text-sm sm:text-base font-medium text-[#121614] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0]"
                      />
                      <div className="mt-3 flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            onUpdateBookmarkNote(bm.id, editDraft.trim());
                            setEditingId(null);
                            onNotice?.('Note updated');
                          }}
                          className="folio-btn inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border-transparent bg-[#1a3b2b] px-4 py-2 text-xs sm:text-sm font-semibold text-[#fcfbf8] dark:border-transparent dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer"
                        >
                          <Check className="h-4 w-4" strokeWidth={2.5} />
                          Save Note
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#b0a99b] bg-[#f1ede4] px-4 py-2 text-xs sm:text-sm font-semibold text-[#121614] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#eae7e0] cursor-pointer"
                        >
                          <X className="h-4 w-4" strokeWidth={2.35} />
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    bm.note && (
                      <div className="mt-4 border-t border-[#cfc9bb] pt-3 dark:border-[#2a302c]">
                        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#5d2833] dark:text-[#c9a4aa]">
                          Personal Note
                        </p>
                        <p className="mt-1 max-w-prose whitespace-pre-line text-sm sm:text-base font-medium leading-relaxed text-[#222824] dark:text-[#d8dcd7]">
                          {bm.note}
                        </p>
                      </div>
                    )
                  )}
                </div>

                {/* Action Footer */}
                <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[#cfc9bb] px-4 py-3 sm:px-6 dark:border-[#2a302c]">
                  <div className="flex flex-wrap items-center gap-2">
                    {book && (
                      <button
                        type="button"
                        onClick={() => onJumpToBookmark(bm)}
                        className="folio-btn inline-flex min-h-[42px] items-center gap-2 rounded-xl border-transparent bg-[#1a3b2b] px-4 py-2 text-xs sm:text-sm font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:border-transparent dark:bg-[#b8cfc0] dark:text-[#141f19] dark:hover:bg-[#a6c2af] cursor-pointer whitespace-nowrap"
                      >
                        <Play className="h-[18px] w-[18px] fill-current" strokeWidth={2.35} />
                        Listen from here
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setShareTarget(bm)}
                      className="folio-btn inline-flex min-h-[42px] items-center gap-2 rounded-xl border-[#8fae9a] bg-[#dce8df] px-4 py-2 text-xs sm:text-sm font-semibold text-[#163626] hover:bg-[#cfe0d4] dark:border-[#2c322e] dark:bg-[#1f2b24] dark:text-[#b8cfc0] dark:hover:bg-[#27362d] cursor-pointer whitespace-nowrap"
                    >
                      <Share2 className="h-[18px] w-[18px]" strokeWidth={2.35} />
                      Share
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(bm.id);
                        setEditDraft(bm.note);
                      }}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#b0a99b] bg-[#f1ede4] px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#121614] hover:bg-[#e6e0d3] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#eae7e0] dark:hover:bg-[#2d332f] cursor-pointer whitespace-nowrap"
                    >
                      <Pencil className="h-4 w-4" strokeWidth={2.35} />
                      {bm.note ? 'Edit Note' : 'Add Note'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteBookmark(bm.id)}
                      aria-label="Delete bookmark"
                      className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#b0a99b] bg-[#f1ede4] text-[#49524b] hover:border-[#b57a7a] hover:bg-[#f9eded] hover:text-[#8f2e2e] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#a4aba5] dark:hover:bg-[#2e1e1e] dark:hover:text-[#e4aaaa] cursor-pointer"
                    >
                      <Trash2 className="h-5 w-5" strokeWidth={2.35} />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <BookmarkShareModal
        bookmark={shareTarget}
        book={shareTarget ? bookMap.get(shareTarget.bookId) : null}
        onClose={() => setShareTarget(null)}
        onNotice={onNotice}
      />
    </div>
  );
}
