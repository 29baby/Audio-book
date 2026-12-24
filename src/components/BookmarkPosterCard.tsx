import { useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Pencil,
  Play,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import type { Audiobook, Bookmark } from '../types/audiobook';
import { resolveBookmarkMetadata } from '../utils/bookmarkShare';
import { useBookmarkPalette } from '../utils/bookmarkPalette';
import { countWords } from '../utils/textAndTime';
import { BookmarkEpicArt } from './BookmarkEpicArt';

interface BookmarkPosterCardProps {
  bookmark: Bookmark;
  book?: Audiobook;
  entryNumber: string;
  featuredWide?: boolean;
  isEditing: boolean;
  editDraft: string;
  isExpanded: boolean;
  onJump: () => void;
  onShare: () => void;
  onStartEdit: () => void;
  onEditDraftChange: (value: string) => void;
  onSaveEdit: () => void;
  onCancelEdit: () => void;
  onDelete: () => void;
  onToggleExpand: () => void;
}

const GRAIN_DATA_URL =
  "url(\"data:image/svg+xml,%3Csvg viewBox='0 0 180 180' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.82' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='0.9'/%3E%3C/svg%3E\")";

function getQuoteScaleClasses(length: number, featuredWide: boolean): string {
  if (length <= 58) {
    return featuredWide
      ? 'text-[32px] sm:text-[46px] lg:text-[56px] leading-[1.03] tracking-[-0.03em]'
      : 'text-[28px] sm:text-[38px] lg:text-[42px] leading-[1.06] tracking-[-0.025em]';
  }
  if (length <= 130) {
    return featuredWide
      ? 'text-[26px] sm:text-[36px] lg:text-[42px] leading-[1.09] tracking-[-0.024em]'
      : 'text-[24px] sm:text-[30px] lg:text-[33px] leading-[1.12] tracking-[-0.02em]';
  }
  if (length <= 240) {
    return featuredWide
      ? 'text-[22px] sm:text-[28px] lg:text-[32px] leading-[1.18] tracking-[-0.018em]'
      : 'text-[20px] sm:text-[24px] lg:text-[26px] leading-[1.2] tracking-[-0.015em]';
  }
  return 'text-[18px] sm:text-[22px] lg:text-[24px] leading-[1.32] tracking-[-0.012em]';
}

function getBookMonogram(title: string): string {
  const words = title
    .replace(/^(the|a|an)\s+/i, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0] ?? ''}${words[1][0] ?? ''}`.toUpperCase();
  }
  return title.slice(0, 2).toUpperCase() || 'FO';
}

export function BookmarkPosterCard({
  bookmark,
  book,
  entryNumber,
  featuredWide = false,
  isEditing,
  editDraft,
  isExpanded,
  onJump,
  onShare,
  onStartEdit,
  onEditDraftChange,
  onSaveEdit,
  onCancelEdit,
  onDelete,
  onToggleExpand,
}: BookmarkPosterCardProps) {
  const [coverFailed, setCoverFailed] = useState(false);
  const meta = resolveBookmarkMetadata(bookmark, book);
  const palette = useBookmarkPalette(book, bookmark);

  const hasCoverImage = Boolean(palette.coverSrc && !coverFailed);
  const excerpt = bookmark.excerpt.trim();
  const excerptWords = countWords(excerpt);
  const isLongExcerpt = excerpt.length > 320;
  const savedDate = new Date(bookmark.createdAt).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const monogram = getBookMonogram(meta.title);
  const quoteScale = getQuoteScaleClasses(excerpt.length, featuredWide);

  return (
    <article
      className="group relative flex h-full flex-col justify-between overflow-hidden rounded-[22px] shadow-[0_14px_38px_-14px_rgba(12,15,13,0.42)] ring-1 ring-white/15 transition-transform duration-300 ease-out hover:-translate-y-0.5"
      style={{ backgroundColor: palette.deep }}
    >
      {/* Layer 1: Full-bleed blurred color backdrop */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
        {hasCoverImage && palette.coverSrc && (
          <img
            src={palette.coverSrc}
            alt=""
            onError={() => setCoverFailed(true)}
            className="absolute inset-0 h-full w-full scale-[1.42] object-cover opacity-80 blur-[44px] saturate-[1.55] transition-transform duration-700 ease-out group-hover:scale-[1.48]"
          />
        )}

        {/* Diffused atmospheric color orbs derived from the cover or epic design */}
        <div
          className="absolute -left-16 -top-20 h-[300px] w-[300px] rounded-full opacity-90 blur-[64px] transition-transform duration-700 ease-out group-hover:translate-x-4 sm:h-[380px] sm:w-[380px]"
          style={{ backgroundColor: palette.primary }}
        />
        <div
          className="absolute -bottom-24 -right-12 h-[320px] w-[320px] rounded-full opacity-85 blur-[72px] transition-transform duration-700 ease-out group-hover:-translate-y-3 sm:h-[420px] sm:w-[420px]"
          style={{ backgroundColor: palette.secondary }}
        />
        <div
          className="absolute right-[16%] top-[10%] h-[220px] w-[220px] rounded-full opacity-55 blur-[68px]"
          style={{ backgroundColor: palette.accent }}
        />

        {/* Bespoke epic graphic composition woven seamlessly behind no-cover books */}
        {!hasCoverImage && (
          <BookmarkEpicArt
            designId={palette.epicId}
            palette={palette}
            variant="backdrop"
            className="absolute inset-0 h-full w-full opacity-95 transition-transform duration-700 ease-out group-hover:scale-[1.03]"
          />
        )}

        {/* Subtle matte print grain */}
        <div
          className="absolute inset-0 opacity-[0.065] mix-blend-overlay"
          style={{ backgroundImage: GRAIN_DATA_URL }}
        />

        {/* Calibrated velvet contrast scrim ensuring crisp AA+ text legibility */}
        <div
          className="absolute inset-0"
          style={{
            backgroundImage: `linear-gradient(155deg, ${palette.scrimTop} 0%, ${palette.scrimMid} 44%, ${palette.scrimBottom} 100%)`,
          }}
        />
      </div>

      {/* Layer 2: Poster Content */}
      <div className="relative z-10 flex h-full flex-col justify-between p-5 sm:p-7 lg:p-8">
        {/* Top micro metadata line — unboxed, varying quiet scale */}
        <div className="flex items-baseline justify-between gap-4">
          <p
            className="min-w-0 truncate text-[11px] font-medium tracking-[0.03em] tabular-nums sm:text-[12px]"
            style={{ color: palette.highlight }}
          >
            <span>{meta.kicker}</span>
            {meta.timeLabel && (
              <>
                <span className="mx-1.5 opacity-45">·</span>
                <span className="opacity-85">{meta.timeLabel}</span>
              </>
            )}
            {excerptWords > 0 && (
              <>
                <span className="mx-1.5 opacity-45">·</span>
                <span className="opacity-70">
                  {excerptWords} {excerptWords === 1 ? 'word' : 'words'}
                </span>
              </>
            )}
          </p>

          <span
            className="shrink-0 whitespace-nowrap text-[10.5px] font-medium tracking-[0.02em] opacity-65 tabular-nums sm:text-[11px]"
            style={{ color: palette.ink }}
          >
            #{entryNumber} · {savedDate}
          </span>
        </div>

        {/* Hero Quote — dramatically large & bold */}
        <div className={`my-6 sm:my-8 ${featuredWide ? 'max-w-[920px]' : 'max-w-[680px]'}`}>
          {excerpt ? (
            <div>
              <span
                aria-hidden="true"
                className="mb-1 block select-none font-display text-[40px] leading-[0.55] sm:text-[52px]"
                style={{ color: palette.accent }}
              >
                “
              </span>
              <blockquote
                className={`whitespace-pre-line font-display font-bold [text-wrap:balance] ${quoteScale} ${
                  isLongExcerpt && !isExpanded ? 'line-clamp-5' : ''
                }`}
                style={{ color: palette.ink }}
              >
                {excerpt}
              </blockquote>

              {isLongExcerpt && (
                <button
                  type="button"
                  onClick={onToggleExpand}
                  className="mt-3.5 inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 text-[12px] font-semibold tracking-[0.01em] underline-offset-4 transition-opacity hover:underline"
                  style={{ color: palette.accent }}
                >
                  {isExpanded ? (
                    <>
                      <ChevronUp className="h-3.5 w-3.5" strokeWidth={2.5} />
                      Collapse passage
                    </>
                  ) : (
                    <>
                      <ChevronDown className="h-3.5 w-3.5" strokeWidth={2.5} />
                      Read full passage ({excerptWords} words)
                    </>
                  )}
                </button>
              )}
            </div>
          ) : (
            <p
              className="font-display text-[22px] font-bold leading-snug tracking-[-0.015em] sm:text-[26px]"
              style={{ color: palette.ink }}
            >
              Saved moment at {meta.timeLabel}
              <span
                className="mt-1.5 block font-sans text-[13px] font-medium opacity-75"
                style={{ color: palette.ink }}
              >
                {meta.compactChapter}
              </span>
            </p>
          )}

          {/* Margin Note — calm secondary smaller tier, clean hairline separation */}
          {isEditing ? (
            <div
              className="mt-6 border-t pt-4"
              style={{ borderColor: palette.rule }}
            >
              <label
                htmlFor={`note-edit-${bookmark.id}`}
                className="block text-[11px] font-semibold tracking-[0.04em] opacity-80"
                style={{ color: palette.highlight }}
              >
                Margin note
              </label>
              <textarea
                id={`note-edit-${bookmark.id}`}
                rows={3}
                value={editDraft}
                onChange={(e) => onEditDraftChange(e.target.value)}
                autoFocus
                placeholder="Write a reflection or thought..."
                className="mt-2 w-full rounded-xl border border-white/25 bg-black/35 px-3.5 py-2.5 text-[13.5px] font-medium text-[#f9f6f0] placeholder:text-white/45 backdrop-blur-md focus:border-white/60 focus:outline-none"
              />
              <div className="mt-2.5 flex items-center gap-2">
                <button
                  type="button"
                  onClick={onSaveEdit}
                  className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl px-4 py-2 text-[12px] font-semibold transition-opacity hover:opacity-90"
                  style={{
                    backgroundColor: palette.primaryBtnBg,
                    color: palette.primaryBtnInk,
                  }}
                >
                  <Check className="h-3.5 w-3.5" strokeWidth={2.6} />
                  Save note
                </button>
                <button
                  type="button"
                  onClick={onCancelEdit}
                  className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl border px-3.5 py-2 text-[12px] font-semibold text-[#f9f6f0] backdrop-blur-md transition-colors hover:bg-white/20"
                  style={{
                    backgroundColor: palette.buttonBg,
                    borderColor: palette.buttonBorder,
                  }}
                >
                  <X className="h-3.5 w-3.5" strokeWidth={2.5} />
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            bookmark.note.trim() && (
              <div
                className="mt-6 max-w-prose border-t pt-3.5"
                style={{ borderColor: palette.rule }}
              >
                <p
                  className="text-[10.5px] font-semibold tracking-[0.06em] opacity-70"
                  style={{ color: palette.highlight }}
                >
                  Margin note
                </p>
                <p
                  className="mt-1 whitespace-pre-line text-[13px] font-normal leading-[1.55] opacity-90 sm:text-[13.5px]"
                  style={{ color: palette.ink }}
                >
                  {bookmark.note}
                </p>
              </div>
            )
          )}
        </div>

        {/* Footer Attribution + Action Controls — smaller varied hierarchy */}
        <div
          className={`flex flex-col gap-4 border-t pt-4 ${
            featuredWide ? 'sm:flex-row sm:items-end sm:justify-between' : 'items-stretch'
          }`}
          style={{ borderColor: palette.rule }}
        >
          {/* Book Cover / Epic Jacket + Varied Smaller Metadata */}
          <div className="flex min-w-0 items-center gap-3.5">
            <button
              type="button"
              onClick={onJump}
              aria-label={`Open ${meta.title}`}
              className="relative h-[62px] w-[46px] shrink-0 cursor-pointer overflow-hidden rounded-[7px] shadow-[0_8px_18px_rgba(0,0,0,0.4)] ring-1 ring-white/25 transition-transform duration-200 hover:scale-[1.04]"
            >
              {hasCoverImage && palette.coverSrc ? (
                <img
                  src={palette.coverSrc}
                  alt={meta.title}
                  onError={() => setCoverFailed(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <BookmarkEpicArt
                  designId={palette.epicId}
                  palette={palette}
                  variant="jacket"
                  monogram={monogram}
                  className="h-full w-full"
                />
              )}
            </button>

            <div className="min-w-0">
              <h2
                className="truncate font-display text-[15px] font-semibold leading-tight tracking-[-0.01em] sm:text-[16.5px]"
                style={{ color: palette.ink }}
              >
                {meta.title}
              </h2>
              <p
                className="mt-0.5 truncate text-[12px] font-medium opacity-85 sm:text-[12.5px]"
                style={{ color: palette.ink }}
              >
                {meta.author}
              </p>
              {meta.cleanChapterTitle &&
                meta.cleanChapterTitle.toLowerCase() !== meta.title.toLowerCase() && (
                  <p
                    className="mt-0.5 truncate text-[10.5px] font-normal opacity-65 sm:text-[11px]"
                    style={{ color: palette.highlight }}
                  >
                    {meta.cleanChapterTitle}
                  </p>
                )}
            </div>
          </div>

          {/* Sleek translucent controls */}
          <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0 sm:flex-nowrap">
            {book && (
              <button
                type="button"
                onClick={onJump}
                className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-2 text-[12px] font-semibold transition-opacity hover:opacity-90"
                style={{
                  backgroundColor: palette.primaryBtnBg,
                  color: palette.primaryBtnInk,
                }}
              >
                <Play className="h-3.5 w-3.5 fill-current" strokeWidth={2.4} />
                Listen
              </button>
            )}

            <button
              type="button"
              onClick={onShare}
              className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-2 text-[12px] font-semibold text-[#f9f6f0] backdrop-blur-md transition-colors hover:bg-white/20"
              style={{
                backgroundColor: palette.buttonBg,
                borderColor: palette.buttonBorder,
              }}
            >
              <Share2 className="h-3.5 w-3.5" strokeWidth={2.35} />
              Share
            </button>

            <button
              type="button"
              onClick={onStartEdit}
              aria-label={bookmark.note ? 'Edit note' : 'Add note'}
              title={bookmark.note ? 'Edit note' : 'Add note'}
              className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl border text-[#f9f6f0] backdrop-blur-md transition-colors hover:bg-white/20"
              style={{
                backgroundColor: palette.buttonBg,
                borderColor: palette.buttonBorder,
              }}
            >
              <Pencil className="h-4 w-4" strokeWidth={2.3} />
            </button>

            <button
              type="button"
              onClick={onDelete}
              aria-label="Delete bookmark"
              title="Delete bookmark"
              className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl border text-[#f9f6f0]/80 backdrop-blur-md transition-colors hover:border-[#f09a9a]/50 hover:bg-[#a63434]/40 hover:text-white"
              style={{
                backgroundColor: palette.buttonBg,
                borderColor: palette.buttonBorder,
              }}
            >
              <Trash2 className="h-4 w-4" strokeWidth={2.3} />
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}
