import type { Audiobook, Bookmark } from '../types/audiobook';
import { buildCoverProxyUrl, pickAbstractCoverForBook } from './coverArt';
import { formatChapterDisplay, formatCleanBookTitle, formatTimeRange } from './textAndTime';

export type QuoteCardThemeId = 'paper' | 'forest' | 'burgundy' | 'midnight';

export interface QuoteCardTheme {
  id: QuoteCardThemeId;
  label: string;
  bgTop: string;
  bgBottom: string;
  cardBg: string;
  cardGlow: string;
  border: string;
  ink: string;
  muted: string;
  accent: string;
  quoteMark: string;
}

export const QUOTE_CARD_THEMES: QuoteCardTheme[] = [
  {
    id: 'paper',
    label: 'Archival Paper',
    bgTop: '#ece6da',
    bgBottom: '#dfd7c8',
    cardBg: '#fbf9f4',
    cardGlow: 'rgba(255, 255, 255, 0.7)',
    border: '#d5cdc0',
    ink: '#1f2421',
    muted: '#5e655f',
    accent: '#254636',
    quoteMark: 'rgba(37, 70, 54, 0.16)',
  },
  {
    id: 'forest',
    label: 'Forest Linen',
    bgTop: '#162c22',
    bgBottom: '#0f1f18',
    cardBg: '#213f31',
    cardGlow: 'rgba(184, 207, 192, 0.08)',
    border: '#375d4b',
    ink: '#f6f4ef',
    muted: '#c5d8cc',
    accent: '#d8e7dd',
    quoteMark: 'rgba(216, 231, 221, 0.18)',
  },
  {
    id: 'burgundy',
    label: 'Burgundy Study',
    bgTop: '#361b21',
    bgBottom: '#241014',
    cardBg: '#4c2830',
    cardGlow: 'rgba(243, 214, 220, 0.08)',
    border: '#6d3f49',
    ink: '#faf5f6',
    muted: '#e2c7cc',
    accent: '#f0d5da',
    quoteMark: 'rgba(240, 213, 218, 0.18)',
  },
  {
    id: 'midnight',
    label: 'Midnight Ink',
    bgTop: '#0d100e',
    bgBottom: '#080a09',
    cardBg: '#161a17',
    cardGlow: 'rgba(184, 207, 192, 0.06)',
    border: '#2d3430',
    ink: '#eae7e0',
    muted: '#9ca59e',
    accent: '#b8cfc0',
    quoteMark: 'rgba(184, 207, 192, 0.16)',
  },
];

export function resolveBookmarkMetadata(bm: Bookmark, book?: Audiobook | null) {
  const author = book?.author || bm.bookAuthor || 'Personal Library';
  const title = formatCleanBookTitle(book?.title || bm.bookTitle || 'Imported Book', author);
  const chapterNumber = bm.chapterNumber ?? bm.chapterIndex + 1;
  const totalChapters = bm.totalChapters ?? book?.chapters.length;
  const chapterDisplay = formatChapterDisplay(
    chapterNumber,
    bm.chapterTitle,
    totalChapters
  );
  const timeLabel = formatTimeRange(bm.timeSeconds, bm.endTimeSeconds);

  return {
    title,
    author,
    chapterNumber,
    totalChapters,
    kicker: chapterDisplay.kicker,
    compactChapter: chapterDisplay.compact,
    cleanChapterTitle: chapterDisplay.cleanTitle,
    timeLabel,
  };
}

export function formatBookmarkCitationText(
  bm: Bookmark,
  book?: Audiobook | null,
  includeNote = true
): string {
  const meta = resolveBookmarkMetadata(bm, book);
  const lines: string[] = [];

  if (bm.excerpt.trim()) {
    lines.push(`“${bm.excerpt.trim()}”`);
    lines.push('');
  }

  lines.push(`— ${meta.title} (${meta.author})`);
  lines.push(`${meta.kicker} · ${meta.cleanChapterTitle} · ${meta.timeLabel}`);

  if (includeNote && bm.note.trim()) {
    lines.push('');
    lines.push(`Note: ${bm.note.trim()}`);
  }

  return lines.join('\n');
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const paragraphs = text.split(/\n+/);
  const lines: string[] = [];

  for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
    const words = paragraphs[pIdx].trim().split(/\s+/).filter(Boolean);
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
    if (pIdx < paragraphs.length - 1) lines.push('');
  }

  return lines;
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function loadImageWithCors(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timeout = window.setTimeout(() => resolve(null), 2600);
    img.onload = () => {
      window.clearTimeout(timeout);
      resolve(img.naturalWidth > 0 ? img : null);
    };
    img.onerror = () => {
      window.clearTimeout(timeout);
      resolve(null);
    };
    img.src = src;
  });
}

async function resolveCoverImage(
  book: Audiobook | undefined | null
): Promise<HTMLImageElement | null> {
  if (!book) return null;
  const raw = book.coverUrl?.trim();
  if (raw) {
    if (raw.startsWith('data:') || raw.startsWith('blob:') || raw.startsWith('/')) {
      const localImg = await loadImageWithCors(raw);
      if (localImg) return localImg;
    } else if (/^https?:\/\//i.test(raw)) {
      const proxied = await loadImageWithCors(buildCoverProxyUrl(raw));
      if (proxied) return proxied;
    }
  }
  const abstractCover = pickAbstractCoverForBook(book);
  return loadImageWithCors(abstractCover.src);
}

export async function renderQuoteCardToCanvas(
  bm: Bookmark,
  book: Audiobook | undefined | null,
  themeId: QuoteCardThemeId,
  includeNote: boolean
): Promise<HTMLCanvasElement> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Proceed cleanly with loaded fonts
    }
  }

  const theme =
    QUOTE_CARD_THEMES.find((t) => t.id === themeId) ?? QUOTE_CARD_THEMES[0];
  const meta = resolveBookmarkMetadata(bm, book);
  const coverImg = await resolveCoverImage(book);

  const width = 1080;
  const outerPad = 48;
  const plateX = outerPad;
  const plateY = outerPad;
  const plateW = width - outerPad * 2;
  const innerPadX = 68;
  const contentX = plateX + innerPadX;
  const contentW = plateW - innerPadX * 2;

  // Measure copy dynamically so short quotes stay compact & long passages expand gracefully
  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d');

  const rawExcerpt = (bm.excerpt || bm.note || meta.cleanChapterTitle).trim();
  const displayQuote =
    rawExcerpt.length > 560 ? `${rawExcerpt.slice(0, 557).trimEnd()}…` : rawExcerpt;

  const fontSize =
    displayQuote.length > 380
      ? 33
      : displayQuote.length > 220
      ? 38
      : displayQuote.length > 100
      ? 44
      : 50;
  const lineHeight = Math.round(fontSize * 1.48);

  let quoteLines: string[] = [displayQuote];
  let noteLines: string[] = [];

  if (mctx) {
    mctx.font = `italic 400 ${fontSize}px "Source Serif 4", Georgia, serif`;
    quoteLines = wrapTextLines(mctx, `“${displayQuote}”`, contentW).slice(0, 12);
    if (quoteLines.length === 12) {
      const last = quoteLines[11];
      if (!last.endsWith('”')) {
        quoteLines[11] = `${last.replace(/[”".,;:\s]+$/, '')}…”`;
      }
    }

    if (includeNote && bm.note.trim() && bm.excerpt.trim()) {
      mctx.font = '500 24px "DM Sans", system-ui, sans-serif';
      noteLines = wrapTextLines(mctx, bm.note.trim(), contentW).slice(0, 3);
    }
  }

  const headerZoneH = 128;
  const quoteZoneH = quoteLines.length * lineHeight;
  const noteZoneH = noteLines.length > 0 ? 48 + noteLines.length * 36 : 0;
  const footerZoneH = 166;
  const bodyGap = 44;

  const plateH = Math.max(
    520,
    Math.min(1320, headerZoneH + quoteZoneH + noteZoneH + bodyGap + footerZoneH)
  );
  const height = plateH + outerPad * 2;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  // Soft studio backdrop gradient
  const bgGrad = ctx.createLinearGradient(0, 0, width, height);
  bgGrad.addColorStop(0, theme.bgTop);
  bgGrad.addColorStop(1, theme.bgBottom);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // Subtle ambient vignette behind plate
  const glowGrad = ctx.createRadialGradient(
    width * 0.5,
    height * 0.28,
    40,
    width * 0.5,
    height * 0.4,
    width * 0.72
  );
  glowGrad.addColorStop(0, theme.cardGlow);
  glowGrad.addColorStop(1, 'transparent');
  ctx.fillStyle = glowGrad;
  ctx.fillRect(0, 0, width, height);

  // Elevated rounded editorial plate
  ctx.save();
  ctx.shadowColor = 'rgba(12, 16, 14, 0.22)';
  ctx.shadowBlur = 34;
  ctx.shadowOffsetY = 14;
  traceRoundedRect(ctx, plateX, plateY, plateW, plateH, 26);
  ctx.fillStyle = theme.cardBg;
  ctx.fill();
  ctx.restore();

  traceRoundedRect(ctx, plateX + 0.5, plateY + 0.5, plateW - 1, plateH - 1, 26);
  ctx.strokeStyle = theme.border;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Top Header Kicker
  ctx.fillStyle = theme.accent;
  ctx.font = '600 20px "DM Sans", system-ui, sans-serif';
  ctx.textBaseline = 'top';
  const topLeftLabel = `${meta.kicker.toUpperCase()}  ·  ${meta.timeLabel}`;
  ctx.fillText(topLeftLabel, contentX, plateY + 52);

  ctx.fillStyle = theme.muted;
  ctx.font = '600 18px "Fraunces", Georgia, serif';
  ctx.textAlign = 'right';
  ctx.fillText('FOLIO', contentX + contentW, plateY + 52);
  ctx.textAlign = 'left';

  // Crisp 1px top hairline divider
  ctx.fillStyle = theme.border;
  ctx.fillRect(contentX, plateY + 94, contentW, 1.5);

  // Subtle decorative quote mark tucked unobtrusively
  ctx.fillStyle = theme.quoteMark;
  ctx.font = '600 140px "Fraunces", Georgia, serif';
  ctx.fillText('“', contentX - 10, plateY + 104);

  // Render Quote Prose
  ctx.fillStyle = theme.ink;
  ctx.font = `italic 400 ${fontSize}px "Source Serif 4", Georgia, serif`;
  let cursorY = plateY + headerZoneH + 14;
  for (const line of quoteLines) {
    if (line) ctx.fillText(line, contentX, cursorY);
    cursorY += lineHeight;
  }

  // Optional Personal Note
  if (noteLines.length > 0) {
    cursorY += 20;
    ctx.fillStyle = theme.accent;
    ctx.fillRect(contentX, cursorY, 44, 2);
    cursorY += 18;
    ctx.fillStyle = theme.muted;
    ctx.font = '500 24px "DM Sans", system-ui, sans-serif';
    for (const nl of noteLines) {
      if (nl) ctx.fillText(nl, contentX, cursorY);
      cursorY += 36;
    }
  }

  // Attribution Footer with Miniature Book Jacket
  const footerTop = plateY + plateH - footerZoneH;
  ctx.fillStyle = theme.border;
  ctx.fillRect(contentX, footerTop, contentW, 1.5);

  const thumbW = 76;
  const thumbH = 102;
  const thumbX = contentX;
  const thumbY = footerTop + 30;

  ctx.save();
  traceRoundedRect(ctx, thumbX, thumbY, thumbW, thumbH, 8);
  ctx.clip();
  if (coverImg) {
    const scale = Math.max(thumbW / coverImg.width, thumbH / coverImg.height);
    const drawW = coverImg.width * scale;
    const drawH = coverImg.height * scale;
    ctx.drawImage(
      coverImg,
      thumbX + (thumbW - drawW) / 2,
      thumbY + (thumbH - drawH) * 0.2,
      drawW,
      drawH
    );
  } else {
    ctx.fillStyle = theme.accent;
    ctx.fillRect(thumbX, thumbY, thumbW, thumbH);
    ctx.fillStyle = theme.cardBg;
    ctx.font = '700 32px "Fraunces", Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(meta.title.charAt(0).toUpperCase(), thumbX + thumbW / 2, thumbY + thumbH / 2);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
  }
  ctx.restore();

  traceRoundedRect(ctx, thumbX + 0.5, thumbY + 0.5, thumbW - 1, thumbH - 1, 8);
  ctx.strokeStyle = theme.border;
  ctx.lineWidth = 1;
  ctx.stroke();

  const textStartX = thumbX + thumbW + 24;
  const textMaxW = contentX + contentW - textStartX;

  ctx.fillStyle = theme.ink;
  ctx.font = '600 30px "Fraunces", Georgia, serif';
  const titleLines = wrapTextLines(ctx, meta.title, textMaxW).slice(0, 2);
  let titleY = thumbY + (titleLines.length === 1 ? 16 : 4);
  for (const tl of titleLines) {
    ctx.fillText(tl, textStartX, titleY);
    titleY += 38;
  }

  ctx.fillStyle = theme.muted;
  ctx.font = '500 22px "DM Sans", system-ui, sans-serif';
  const subText = `${meta.author}  ·  ${meta.cleanChapterTitle}`;
  const subLines = wrapTextLines(ctx, subText, textMaxW).slice(0, 1);
  if (subLines[0]) {
    ctx.fillText(subLines[0], textStartX, titleY + 6);
  }

  return canvas;
}

export function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/png', 0.96);
  });
}
