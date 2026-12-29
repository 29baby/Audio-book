import { useMemo, useState } from 'react';
import {
  ArrowDownUp,
  Download,
  Search,
} from 'lucide-react';
import type { Audiobook, Bookmark } from '../types/audiobook';
import { countWords } from '../utils/textAndTime';
import {
  QUOTE_CARD_THEMES,
  formatBookmarkCitationText,
  resolveBookmarkMetadata,
  type QuoteCardThemeId,
} from '../utils/bookmarkShare';
import { EPIC_DESIGNS, type BookmarkPalette } from '../utils/bookmarkPalette';
import { BookmarkShareModal } from './BookmarkShareModal';
import { BookmarkPosterCard } from './BookmarkPosterCard';
import { BookmarkEpicArt } from './BookmarkEpicArt';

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

function makeShowcasePalette(specIndex: number): BookmarkPalette {
  const spec = EPIC_DESIGNS[specIndex % EPIC_DESIGNS.length];
  return {
    source: 'epic',
    epicId: spec.id,
    coverSrc: null,
    deep: spec.deep,
    primary: spec.primary,
    secondary: spec.secondary,
    accent: spec.accent,
    highlight: spec.highlight,
    ink: '#f9f6f0',
    muted: 'rgba(249,246,240,0.78)',
    rule: 'rgba(249,246,240,0.18)',
    buttonBg: 'rgba(249,246,240,0.12)',
    buttonBorder: 'rgba(249,246,240,0.22)',
    buttonHoverBg: 'rgba(249,246,240,0.2)',
    primaryBtnBg: '#f9f6f0',
    primaryBtnInk: spec.deep,
    scrimTop: 'rgba(12,14,18,0.45)',
    scrimMid: 'rgba(12,14,18,0.4)',
    scrimBottom: 'rgba(12,14,18,0.75)',
  };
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
  const [galleryTheme, setGalleryTheme] = useState<QuoteCardThemeId>('adaptive');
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
    () => filtered.reduce((sum, bm) => sum + countWords(bm.excerpt || ''), 0),
    [filtered]
  );

  // Determine editorial spread spans so cards form a balanced magazine gallery
  const spanMap = useMemo(() => {
    const spans: boolean[] = new Array(filtered.length).fill(false);
    let i = 0;
    while (i < filtered.length) {
      const bm = filtered[i];
      const len = bm.excerpt.trim().length;
      const isHeroFirst = i === 0 && filtered.length >= 2;
      const isLongPassage = len > 250;

      if (isHeroFirst || isLongPassage) {
        spans[i] = true;
        i += 1;
        continue;
      }

      const next = filtered[i + 1];
      if (!next || next.excerpt.trim().length > 250) {
        spans[i] = true;
        i += 1;
      } else {
        spans[i] = false;
        spans[i + 1] = false;
        i += 2;
      }
    }
    return spans;
  }, [filtered]);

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
    <div className="mx-auto max-w-6xl px-4 pt-7 pb-28 sm:px-8 sm:pt-10 sm:pb-32 space-y-7">
      {/* Bold Magazine Editorial Masthead */}
      <header className="flex flex-col gap-5 border-t-2 border-b border-[#121614] border-b-[#c7c0b2] pt-5 pb-6 sm:flex-row sm:items-end sm:justify-between dark:border-t-[#eae7e0] dark:border-b-[#2c322e]">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#5d2833] dark:text-[#d4aeb4]">
            Commonplace Notes &amp; Highlights
          </p>
          <h1 className="mt-1.5 font-magazine text-[46px] font-extrabold leading-[0.98] tracking-[-0.04em] text-[#121614] dark:text-[#eae7e0] sm:text-[66px]">
            Notes &amp; Margins
          </h1>
          <p className="mt-3 text-[13px] font-medium text-[#49524b] dark:text-[#a4aba5] tabular-nums">
            <span>
              {filtered.length} {filtered.length === 1 ? 'entry' : 'entries'}
            </span>
            {booksWithBookmarks.length > 0 && (
              <>
                <span className="mx-2 opacity-40">·</span>
                <span>
                  {booksWithBookmarks.length}{' '}
                  {booksWithBookmarks.length === 1 ? 'book' : 'books'}
                </span>
              </>
            )}
            {totalWordsCaptured > 0 && (
              <>
                <span className="mx-2 opacity-40">·</span>
                <span>{totalWordsCaptured.toLocaleString()} words collected</span>
              </>
            )}
          </p>
        </div>

        {filtered.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleExportMarkdown}
              className="folio-btn inline-flex min-h-[42px] items-center gap-2 rounded-xl border-[#b0a99b] bg-[#fcfbf8] px-4 py-2 text-[13px] font-semibold text-[#121614] hover:bg-[#f0ece3] dark:border-[#353c37] dark:bg-[#1c201d] dark:text-[#eae7e0] dark:hover:bg-[#252b27] cursor-pointer whitespace-nowrap"
            >
              <Download className="h-4 w-4" strokeWidth={2.35} />
              Export Markdown
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              className="folio-btn inline-flex min-h-[42px] items-center gap-2 rounded-xl border-[#b0a99b] bg-[#fcfbf8] px-4 py-2 text-[13px] font-semibold text-[#121614] hover:bg-[#f0ece3] dark:border-[#353c37] dark:bg-[#1c201d] dark:text-[#eae7e0] dark:hover:bg-[#252b27] cursor-pointer whitespace-nowrap"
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
              className="pointer-events-none absolute top-1/2 left-3.5 h-[18px] w-[18px] -translate-y-1/2 text-[#49524b] dark:text-[#8d968f]"
              strokeWidth={2.35}
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search quotes, notes, titles, authors, or chapters..."
              className="w-full rounded-xl border border-[#b0a99b] bg-[#fcfbf8] py-2.5 pr-3.5 pl-10 text-sm font-medium text-[#121614] placeholder:text-[#636b64] dark:border-[#2c322e] dark:bg-[#1c201d] dark:text-[#eae7e0]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={filterBookId}
              onChange={(e) => setFilterBookId(e.target.value)}
              aria-label="Filter bookmarks by book"
              className="min-h-[42px] flex-1 sm:flex-none rounded-xl border border-[#b0a99b] bg-[#fcfbf8] px-3.5 py-2 text-[13px] font-semibold text-[#121614] dark:border-[#2c322e] dark:bg-[#1c201d] dark:text-[#eae7e0] sm:w-56 cursor-pointer"
            >
              <option value="all">All books &amp; articles</option>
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
              className="folio-btn inline-flex min-h-[42px] items-center gap-2 rounded-xl border-[#b0a99b] bg-[#fcfbf8] px-4 py-2 text-[13px] font-semibold text-[#121614] hover:bg-[#f0ece3] dark:border-[#353c37] dark:bg-[#1c201d] dark:text-[#eae7e0] dark:hover:bg-[#252b27] cursor-pointer whitespace-nowrap"
            >
              <ArrowDownUp
                className="h-4 w-4 text-[#1a3b2b] dark:text-[#b8cfc0]"
                strokeWidth={2.35}
              />
              {sortMode === 'recent' ? 'Newest first' : 'Reading order'}
            </button>
          </div>
        </div>
      )}

      {/* Explosive Edition Switcher Ribbon */}
      {bookmarks.length > 0 && (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-[#cfc9bb] bg-[#f7f5ef] px-3.5 py-2.5 dark:border-[#2c322e] dark:bg-[#161a18]">
          <div className="flex items-center gap-2 overflow-x-auto scrollbar-none py-0.5">
            <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#59625b] dark:text-[#9ea6a0] shrink-0 mr-1">
              Edition:
            </span>
            {QUOTE_CARD_THEMES.map((t) => {
              const active = galleryTheme === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setGalleryTheme(t.id)}
                  className={`group flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold cursor-pointer transition-all shrink-0 ${
                    active
                      ? 'border-[#121614] bg-[#121614] text-[#fcfbf8] shadow-sm ring-1 ring-black/20 dark:border-white/50 dark:bg-white dark:text-[#121614]'
                      : 'border-[#b0a99b] bg-[#fcfbf8] text-[#353d37] hover:bg-[#ede8dd] dark:border-[#353c37] dark:bg-[#1f2420] dark:text-[#a4aba5] dark:hover:bg-[#29302b]'
                  }`}
                >
                  <span
                    className="h-3 w-3 shrink-0 rounded-full shadow-xs ring-1 ring-white/30 transition-transform group-hover:scale-110"
                    style={{ backgroundImage: t.swatchGradient }}
                  />
                  <span>{t.shortLabel}</span>
                </button>
              );
            })}
          </div>
          <span className="text-[11px] font-medium text-[#59625b] dark:text-[#9ea6a0] sm:text-right shrink-0">
            {QUOTE_CARD_THEMES.find((t) => t.id === galleryTheme)?.tagline}
          </span>
        </div>
      )}

      {/* Poster Gallery Grid */}
      {filtered.length === 0 ? (
        <div className="relative overflow-hidden rounded-[24px] bg-[#14191b] px-6 py-14 text-center shadow-[0_14px_40px_-14px_rgba(12,15,13,0.45)] sm:px-12 sm:py-20">
          {/* Atmospheric blurred color washes */}
          <div className="pointer-events-none absolute inset-0" aria-hidden="true">
            <div className="absolute -left-20 -top-24 h-72 w-72 rounded-full bg-[#2d3f85]/70 blur-[72px]" />
            <div className="absolute -bottom-24 left-[38%] h-72 w-72 rounded-full bg-[#a34427]/55 blur-[76px]" />
            <div className="absolute -right-16 top-6 h-64 w-64 rounded-full bg-[#1d5d46]/65 blur-[70px]" />
          </div>

          <div className="relative z-10 mx-auto max-w-lg">
            {/* Fanned preview of bespoke custom no-cover designs */}
            <div
              className="mx-auto mb-8 flex items-center justify-center"
              aria-hidden="true"
            >
              {[0, 1, 2, 3].map((idx) => {
                const pal = makeShowcasePalette(idx);
                const rotateClasses = [
                  '-rotate-12 translate-y-2',
                  '-rotate-4 -translate-y-1',
                  'rotate-4 -translate-y-1',
                  'rotate-12 translate-y-2',
                ];
                return (
                  <div
                    key={pal.epicId}
                    className={`-mx-2.5 h-[108px] w-[80px] overflow-hidden rounded-[9px] shadow-[0_12px_26px_rgba(0,0,0,0.48)] ring-1 ring-white/25 transition-transform duration-500 ${rotateClasses[idx]}`}
                  >
                    <BookmarkEpicArt
                      designId={pal.epicId}
                      palette={pal}
                      variant="jacket"
                      className="h-full w-full"
                    />
                  </div>
                );
              })}
            </div>

            <h2 className="font-display text-3xl font-bold leading-tight tracking-[-0.025em] text-[#f9f6f0] sm:text-4xl">
              {bookmarks.length === 0
                ? 'Save a line worth remembering'
                : 'No matching passages'}
            </h2>
            <p className="mx-auto mt-3 max-w-md text-[14px] leading-relaxed text-[#f9f6f0]/75">
              {bookmarks.length === 0
                ? 'Highlight any line or passage while listening or reading. Each bookmark becomes a custom poster infused with your book’s colors — or bespoke artwork when there’s no cover.'
                : 'Try adjusting your search keywords or clearing the book filter.'}
            </p>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {filtered.map((bm, index) => {
            const book = bookMap.get(bm.bookId);
            const isWide = spanMap[index] ?? true;
            const entryNumber = String(filtered.length - index).padStart(2, '0');

            return (
              <div
                key={bm.id}
                className={isWide ? 'lg:col-span-12' : 'lg:col-span-6'}
              >
                <BookmarkPosterCard
                  bookmark={bm}
                  book={book}
                  entryNumber={entryNumber}
                  featuredWide={isWide}
                  themeId={galleryTheme}
                  isEditing={editingId === bm.id}
                  editDraft={editDraft}
                  isExpanded={Boolean(expandedIds[bm.id])}
                  onJump={() => onJumpToBookmark(bm)}
                  onShare={() => setShareTarget(bm)}
                  onStartEdit={() => {
                    setEditingId(bm.id);
                    setEditDraft(bm.note);
                  }}
                  onEditDraftChange={setEditDraft}
                  onSaveEdit={() => {
                    onUpdateBookmarkNote(bm.id, editDraft.trim());
                    setEditingId(null);
                    onNotice?.('Note updated');
                  }}
                  onCancelEdit={() => setEditingId(null)}
                  onDelete={() => onDeleteBookmark(bm.id)}
                  onToggleExpand={() => toggleExpand(bm.id)}
                />
              </div>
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
