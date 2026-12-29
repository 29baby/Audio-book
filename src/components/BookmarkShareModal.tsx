import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Download, Share2, X } from 'lucide-react';
import type { Audiobook, Bookmark } from '../types/audiobook';
import {
  QUOTE_CARD_THEMES,
  canvasToPngBlob,
  formatBookmarkCitationText,
  renderQuoteCardToCanvas,
  resolveBookmarkMetadata,
  type QuoteCardThemeId,
} from '../utils/bookmarkShare';
import { useBookmarkPalette } from '../utils/bookmarkPalette';

interface BookmarkShareModalProps {
  bookmark: Bookmark | null;
  book?: Audiobook | null;
  onClose: () => void;
  onNotice?: (message: string) => void;
}

export function BookmarkShareModal({
  bookmark,
  book,
  onClose,
  onNotice,
}: BookmarkShareModalProps) {
  const [themeId, setThemeId] = useState<QuoteCardThemeId>('adaptive');
  const [includeNote, setIncludeNote] = useState(true);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [sharing, setSharing] = useState(false);

  const meta = useMemo(
    () => (bookmark ? resolveBookmarkMetadata(bookmark, book) : null),
    [bookmark, book]
  );
  const palette = useBookmarkPalette(book ?? undefined, bookmark ?? undefined);

  useEffect(() => {
    if (!bookmark) {
      setPreviewUrl('');
      return;
    }
    let cancelled = false;
    renderQuoteCardToCanvas(bookmark, book, themeId, includeNote).then((canvas) => {
      if (!cancelled) {
        setPreviewUrl(canvas.toDataURL('image/png'));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [bookmark, book, themeId, includeNote]);

  if (!bookmark || !meta) return null;

  const citationText = formatBookmarkCitationText(bookmark, book, includeNote);

  const handleCopyText = async () => {
    try {
      await navigator.clipboard.writeText(citationText);
      setCopied(true);
      onNotice?.('Quote & citation copied');
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      onNotice?.('Unable to access clipboard');
    }
  };

  const handleDownloadCard = async () => {
    const canvas = await renderQuoteCardToCanvas(bookmark, book, themeId, includeNote);
    const blob = await canvasToPngBlob(canvas);
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeTitle =
      meta.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'folio';
    a.href = url;
    a.download = `${safeTitle}-ch${meta.chapterNumber}.png`;
    a.click();
    URL.revokeObjectURL(url);
    onNotice?.('Quote card image saved');
  };

  const handleNativeShare = async () => {
    setSharing(true);
    try {
      const canvas = await renderQuoteCardToCanvas(bookmark, book, themeId, includeNote);
      const blob = await canvasToPngBlob(canvas);
      const file =
        blob && typeof File !== 'undefined'
          ? new File([blob], `folio-quote-ch${meta.chapterNumber}.png`, {
              type: 'image/png',
            })
          : null;

      if (navigator.share) {
        if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
          await navigator.share({
            title: `${meta.title} — ${meta.compactChapter}`,
            text: citationText,
            files: [file],
          });
          onNotice?.('Shared quote card');
          return;
        }
        await navigator.share({
          title: `${meta.title} — ${meta.compactChapter}`,
          text: citationText,
        });
        onNotice?.('Passage shared');
        return;
      }

      await navigator.clipboard.writeText(citationText);
      setCopied(true);
      onNotice?.('Quote copied to clipboard for sharing');
      window.setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        await handleCopyText();
      }
    } finally {
      setSharing(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-bookmark-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#141715]/60 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <div
        className="folio-card w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-[#fcfbf8] p-5 sm:p-6 dark:bg-[#1c201d]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Compact Dialog Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#cfc9bb] pb-4 dark:border-[#2c322e]">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#5d2833] dark:text-[#c9a4aa] tabular-nums">
              {meta.kicker} · {meta.timeLabel}
            </p>
            <h2
              id="share-bookmark-title"
              className="mt-0.5 font-display text-xl sm:text-2xl font-semibold text-[#121614] dark:text-[#eae7e0] truncate"
            >
              Share Quote Card
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share dialog"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#b0a99b] bg-[#f1ede4] text-[#121614] hover:bg-[#e6e0d3] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#eae7e0] cursor-pointer"
          >
            <X className="h-5 w-5" strokeWidth={2.4} />
          </button>
        </div>

        {/* Dynamic Proportional Preview */}
        <div className="mt-4 flex justify-center rounded-xl border border-[#cfc9bb] bg-[#ebe7de] p-3.5 dark:border-[#2c322e] dark:bg-[#141715]">
          {previewUrl ? (
            <img
              src={previewUrl}
              alt={`Shareable quote card from ${meta.title}`}
              className="max-h-[300px] w-auto rounded-lg object-contain shadow-md"
            />
          ) : (
            <div className="h-48 w-full animate-pulse rounded-lg bg-[#d6d0c3] dark:bg-[#222724]" />
          )}
        </div>

        {/* Compact Edition Picker & Note Toggle */}
        <div className="mt-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#59625b] dark:text-[#9ea6a0]">
              Card Edition
            </span>
            <span className="text-[11px] font-semibold text-[#1a3b2b] dark:text-[#b8cfc0] truncate max-w-[260px]">
              {QUOTE_CARD_THEMES.find((t) => t.id === themeId)?.tagline}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {QUOTE_CARD_THEMES.map((t) => {
              const active = themeId === t.id;
              const swatchStyle =
                t.id === 'adaptive'
                  ? {
                      backgroundImage: `radial-gradient(circle at 30% 25%, ${palette.highlight} 0%, ${palette.accent} 35%, ${palette.primary} 70%, ${palette.deep} 100%)`,
                    }
                  : {
                      backgroundImage: t.swatchGradient,
                    };

              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setThemeId(t.id)}
                  className={`group relative flex min-h-[44px] items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold cursor-pointer transition-all ${
                    active
                      ? 'border-[#121614] bg-[#121614] text-[#fcfbf8] shadow-md ring-2 ring-black/20 dark:border-white/50 dark:bg-white dark:text-[#121614] dark:ring-white/30'
                      : 'border-[#b0a99b] bg-[#f1ede4] text-[#353d37] hover:bg-[#e6e0d3] hover:border-[#8e8778] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#a4aba5] dark:hover:bg-[#1f2420]'
                  }`}
                >
                  <span
                    className="h-4 w-4 shrink-0 rounded-full shadow-[0_0_8px_rgba(0,0,0,0.35)] ring-1 ring-white/30 transition-transform duration-200 group-hover:scale-110"
                    style={swatchStyle}
                  />
                  <span className="truncate">{t.shortLabel}</span>
                </button>
              );
            })}
          </div>

          {bookmark.note.trim() && bookmark.excerpt.trim() && (
            <label className="flex items-center gap-2.5 text-sm font-semibold text-[#121614] dark:text-[#eae7e0] cursor-pointer">
              <input
                type="checkbox"
                checked={includeNote}
                onChange={(e) => setIncludeNote(e.target.checked)}
                className="h-5 w-5 accent-[#1a3b2b]"
              />
              Include personal note on quote card
            </label>
          )}
        </div>

        {/* Crisp Action Row */}
        <div className="mt-5 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <button
            type="button"
            disabled={sharing}
            onClick={handleNativeShare}
            className="folio-btn sm:col-span-3 inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl border-transparent bg-[#1a3b2b] px-4 py-2.5 text-sm font-semibold text-[#fcfbf8] hover:bg-[#122a1e] disabled:opacity-60 dark:border-transparent dark:bg-[#b8cfc0] dark:text-[#141f19] dark:hover:bg-[#a6c2af] cursor-pointer"
          >
            <Share2 className="h-5 w-5" strokeWidth={2.4} />
            {sharing ? 'Preparing...' : 'Share Card & Quote'}
          </button>

          <button
            type="button"
            onClick={handleCopyText}
            className="folio-btn sm:col-span-2 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border-[#b0a99b] bg-[#f1ede4] px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#121614] hover:bg-[#e6e0d3] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#eae7e0] dark:hover:bg-[#2d332f] cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="h-[18px] w-[18px] text-[#1a3b2b] dark:text-[#b8cfc0]" strokeWidth={2.45} />
                Copied Text
              </>
            ) : (
              <>
                <Copy className="h-[18px] w-[18px]" strokeWidth={2.35} />
                Copy Citation Text
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleDownloadCard}
            className="folio-btn inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border-[#b0a99b] bg-[#f1ede4] px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#121614] hover:bg-[#e6e0d3] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#eae7e0] dark:hover:bg-[#2d332f] cursor-pointer"
          >
            <Download className="h-[18px] w-[18px]" strokeWidth={2.35} />
            Save PNG
          </button>
        </div>
      </div>
    </div>
  );
}
