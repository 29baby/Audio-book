import type { Audiobook, Bookmark } from '../types/audiobook';
import { buildCoverProxyUrl } from './coverArt';
import {
  buildEpicArtworkSvgDataUrl,
  extractBookmarkPalette,
} from './bookmarkPalette';
import {
  countWords,
  formatChapterDisplay,
  formatCleanBookTitle,
  formatTimeRange,
} from './textAndTime';

export type QuoteCardThemeId = 'adaptive' | 'paper' | 'forest' | 'burgundy' | 'midnight';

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
    id: 'adaptive',
    label: 'Match Cover',
    bgTop: '#161b26',
    bgBottom: '#0f131b',
    cardBg: '#283f78',
    cardGlow: 'rgba(229, 169, 60, 0.25)',
    border: 'rgba(255, 255, 255, 0.22)',
    ink: '#f9f6f0',
    muted: 'rgba(249, 246, 240, 0.78)',
    accent: '#e5a93c',
    quoteMark: 'rgba(229, 169, 60, 0.55)',
  },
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

async function resolveRealCoverImage(
  book: Audiobook | undefined | null
): Promise<HTMLImageElement | null> {
  if (!book) return null;
  const raw = book.coverUrl?.trim();
  if (!raw) return null;
  if (raw.startsWith('data:') || raw.startsWith('blob:') || raw.startsWith('/')) {
    return loadImageWithCors(raw);
  }
  if (/^https?:\/\//i.test(raw)) {
    return loadImageWithCors(buildCoverProxyUrl(raw));
  }
  return null;
}

function getMonogram(title: string): string {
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

  const isAdaptive = themeId === 'adaptive';
  const baseTheme =
    QUOTE_CARD_THEMES.find((t) => t.id === themeId) ?? QUOTE_CARD_THEMES[0];
  const meta = resolveBookmarkMetadata(bm, book);
  const realCoverImg = await resolveRealCoverImage(book);
  const palette = await extractBookmarkPalette(book, bm);

  const epicJacketUrl = !realCoverImg
    ? buildEpicArtworkSvgDataUrl(
        palette.epicId,
        palette,
        240,
        320,
        getMonogram(meta.title)
      )
    : null;
  const epicJacketImg = epicJacketUrl ? await loadImageWithCors(epicJacketUrl) : null;
  const epicBackdropUrl =
    isAdaptive && !realCoverImg
      ? buildEpicArtworkSvgDataUrl(palette.epicId, palette, 984, 760)
      : null;
  const epicBackdropImg = epicBackdropUrl
    ? await loadImageWithCors(epicBackdropUrl)
    : null;

  const theme: QuoteCardTheme = isAdaptive
    ? {
        ...baseTheme,
        bgTop: palette.deep,
        bgBottom: palette.deep,
        cardBg: palette.deep,
        cardGlow: palette.primary,
        border: 'rgba(249, 246, 240, 0.22)',
        ink: '#f9f6f0',
        muted: 'rgba(249, 246, 240, 0.78)',
        accent: palette.accent,
        quoteMark: palette.accent,
      }
    : baseTheme;

  const width = 1080;
  const outerPad = isAdaptive ? 36 : 48;
  const plateX = outerPad;
  const plateY = outerPad;
  const plateW = width - outerPad * 2;
  const innerPadX = 72;
  const contentX = plateX + innerPadX;
  const contentW = plateW - innerPadX * 2;

  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d');

  const rawExcerpt = (bm.excerpt || bm.note || meta.cleanChapterTitle).trim();
  const excerptWords = countWords(rawExcerpt);
  const displayQuote =
    rawExcerpt.length > 560 ? `${rawExcerpt.slice(0, 557).trimEnd()}…` : rawExcerpt;

  const fontSize = isAdaptive
    ? displayQuote.length > 360
      ? 36
      : displayQuote.length > 220
      ? 44
      : displayQuote.length > 120
      ? 54
      : displayQuote.length > 60
      ? 64
      : 74
    : displayQuote.length > 380
    ? 34
    : displayQuote.length > 220
    ? 40
    : displayQuote.length > 100
    ? 48
    : 56;
  const lineHeight = Math.round(fontSize * (isAdaptive ? 1.18 : 1.38));

  const quoteFont = isAdaptive
    ? `700 ${fontSize}px "Fraunces", Georgia, serif`
    : `italic 500 ${fontSize}px "Source Serif 4", Georgia, serif`;

  let quoteLines: string[] = [displayQuote];
  let noteLines: string[] = [];

  if (mctx) {
    mctx.font = quoteFont;
    quoteLines = wrapTextLines(mctx, displayQuote, contentW).slice(0, 11);
    if (quoteLines.length === 11) {
      const last = quoteLines[10];
      if (!last.endsWith('…')) {
        quoteLines[10] = `${last.replace(/[”".,;:\s]+$/, '')}…`;
      }
    }

    if (includeNote && bm.note.trim() && bm.excerpt.trim()) {
      mctx.font = '400 22px "DM Sans", system-ui, sans-serif';
      noteLines = wrapTextLines(mctx, bm.note.trim(), contentW).slice(0, 3);
    }
  }

  const headerZoneH = 114;
  const quoteMarkSpace = 44;
  const quoteZoneH = quoteMarkSpace + quoteLines.length * lineHeight;
  const noteZoneH = noteLines.length > 0 ? 64 + noteLines.length * 32 : 0;
  const footerZoneH = 152;
  const bodyGap = 48;

  const plateH = Math.max(
    620,
    Math.min(1360, headerZoneH + quoteZoneH + noteZoneH + bodyGap + footerZoneH)
  );
  const height = plateH + outerPad * 2;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  // Outer canvas backdrop
  const bgGrad = ctx.createLinearGradient(0, 0, width, height);
  bgGrad.addColorStop(0, theme.bgTop);
  bgGrad.addColorStop(1, theme.bgBottom);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  if (isAdaptive) {
    const outerOrb = ctx.createRadialGradient(
      width * 0.25,
      height * 0.2,
      40,
      width * 0.25,
      height * 0.2,
      width * 0.85
    );
    outerOrb.addColorStop(0, `${palette.primary}88`);
    outerOrb.addColorStop(1, 'transparent');
    ctx.fillStyle = outerOrb;
    ctx.fillRect(0, 0, width, height);
  }

  // Elevated poster plate clip
  ctx.save();
  ctx.shadowColor = 'rgba(8, 10, 14, 0.34)';
  ctx.shadowBlur = 40;
  ctx.shadowOffsetY = 16;
  traceRoundedRect(ctx, plateX, plateY, plateW, plateH, 30);
  ctx.fillStyle = theme.cardBg;
  ctx.fill();
  ctx.restore();

  ctx.save();
  traceRoundedRect(ctx, plateX, plateY, plateW, plateH, 30);
  ctx.clip();

  if (isAdaptive) {
    // Rich blurred cover photo or bespoke epic vector backdrop
    if (realCoverImg) {
      ctx.save();
      try {
        ctx.filter = 'blur(52px) saturate(1.55)';
      } catch {
        // Fallback smoothly if browser lacks CanvasRenderingContext2D.filter
      }
      const scale = Math.max(plateW / realCoverImg.width, plateH / realCoverImg.height) * 1.3;
      const drawW = realCoverImg.width * scale;
      const drawH = realCoverImg.height * scale;
      ctx.globalAlpha = 0.78;
      ctx.drawImage(
        realCoverImg,
        plateX + (plateW - drawW) / 2,
        plateY + (plateH - drawH) / 2,
        drawW,
        drawH
      );
      ctx.restore();
    }

    // Layered diffused color-wash orbs
    const drawOrb = (cx: number, cy: number, radius: number, color: string, alpha: number) => {
      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
      grad.addColorStop(0, color);
      grad.addColorStop(1, 'transparent');
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = grad;
      ctx.fillRect(plateX, plateY, plateW, plateH);
      ctx.restore();
    };

    drawOrb(plateX + plateW * 0.16, plateY + plateH * 0.16, plateW * 0.7, palette.primary, 0.72);
    drawOrb(plateX + plateW * 0.88, plateY + plateH * 0.82, plateW * 0.76, palette.secondary, 0.65);
    drawOrb(plateX + plateW * 0.78, plateY + plateH * 0.22, plateW * 0.45, palette.accent, 0.34);

    if (epicBackdropImg) {
      ctx.save();
      ctx.globalAlpha = 0.38;
      const scale = Math.max(plateW / epicBackdropImg.width, plateH / epicBackdropImg.height);
      const drawW = epicBackdropImg.width * scale;
      const drawH = epicBackdropImg.height * scale;
      ctx.drawImage(
        epicBackdropImg,
        plateX + (plateW - drawW) / 2,
        plateY + (plateH - drawH) / 2,
        drawW,
        drawH
      );
      ctx.restore();
    }

    // Velvet scrim for crisp WCAG AA+ contrast
    const scrim = ctx.createLinearGradient(plateX, plateY, plateX + plateW, plateY + plateH);
    scrim.addColorStop(0, palette.scrimTop);
    scrim.addColorStop(0.45, palette.scrimMid);
    scrim.addColorStop(1, palette.scrimBottom);
    ctx.fillStyle = scrim;
    ctx.fillRect(plateX, plateY, plateW, plateH);
  }
  ctx.restore();

  traceRoundedRect(ctx, plateX + 0.75, plateY + 0.75, plateW - 1.5, plateH - 1.5, 30);
  ctx.strokeStyle = theme.border;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Quiet top metadata line (small scale, unboxed)
  ctx.textBaseline = 'top';
  ctx.fillStyle = isAdaptive ? palette.highlight : theme.accent;
  ctx.font = '500 19px "DM Sans", system-ui, sans-serif';
  const topLeftLabel = `${meta.kicker}  ·  ${meta.timeLabel}${
    excerptWords > 0 ? `  ·  ${excerptWords} words` : ''
  }`;
  ctx.fillText(topLeftLabel, contentX, plateY + 48);

  ctx.fillStyle = theme.muted;
  ctx.font = '600 18px "Fraunces", Georgia, serif';
  ctx.textAlign = 'right';
  ctx.fillText('Folio', contentX + contentW, plateY + 48);
  ctx.textAlign = 'left';

  // Opening quote mark
  ctx.fillStyle = theme.quoteMark;
  ctx.font = '700 96px "Fraunces", Georgia, serif';
  ctx.fillText('“', contentX - 6, plateY + headerZoneH - 26);

  // Monumental bold quote
  ctx.fillStyle = theme.ink;
  ctx.font = quoteFont;
  let cursorY = plateY + headerZoneH + quoteMarkSpace;
  for (const line of quoteLines) {
    if (line) ctx.fillText(line, contentX, cursorY);
    cursorY += lineHeight;
  }

  // Quiet Margin Note
  if (noteLines.length > 0) {
    cursorY += 26;
    ctx.fillStyle = theme.border;
    ctx.fillRect(contentX, cursorY, contentW, 1);
    cursorY += 20;
    ctx.fillStyle = isAdaptive ? palette.highlight : theme.muted;
    ctx.font = '600 15px "DM Sans", system-ui, sans-serif';
    ctx.fillText('Margin note', contentX, cursorY);
    cursorY += 24;
    ctx.fillStyle = theme.muted;
    ctx.font = '400 22px "DM Sans", system-ui, sans-serif';
    for (const nl of noteLines) {
      if (nl) ctx.fillText(nl, contentX, cursorY);
      cursorY += 32;
    }
  }

  // Attribution Footer
  const footerTop = plateY + plateH - footerZoneH;
  ctx.fillStyle = theme.border;
  ctx.fillRect(contentX, footerTop, contentW, 1);

  const thumbW = 68;
  const thumbH = 92;
  const thumbX = contentX;
  const thumbY = footerTop + 28;
  const jacketToDraw = realCoverImg ?? epicJacketImg;

  ctx.save();
  traceRoundedRect(ctx, thumbX, thumbY, thumbW, thumbH, 9);
  ctx.clip();
  if (jacketToDraw) {
    const scale = Math.max(thumbW / jacketToDraw.width, thumbH / jacketToDraw.height);
    const drawW = jacketToDraw.width * scale;
    const drawH = jacketToDraw.height * scale;
    ctx.drawImage(
      jacketToDraw,
      thumbX + (thumbW - drawW) / 2,
      thumbY + (thumbH - drawH) * 0.25,
      drawW,
      drawH
    );
  } else {
    ctx.fillStyle = theme.accent;
    ctx.fillRect(thumbX, thumbY, thumbW, thumbH);
  }
  ctx.restore();

  traceRoundedRect(ctx, thumbX + 0.5, thumbY + 0.5, thumbW - 1, thumbH - 1, 9);
  ctx.strokeStyle = theme.border;
  ctx.lineWidth = 1;
  ctx.stroke();

  const textStartX = thumbX + thumbW + 24;
  const textMaxW = contentX + contentW - textStartX;

  ctx.fillStyle = theme.ink;
  ctx.font = '600 26px "Fraunces", Georgia, serif';
  const titleLines = wrapTextLines(ctx, meta.title, textMaxW).slice(0, 1);
  if (titleLines[0]) {
    ctx.fillText(titleLines[0], textStartX, thumbY + 12);
  }

  ctx.fillStyle = theme.muted;
  ctx.font = '500 20px "DM Sans", system-ui, sans-serif';
  const authorLines = wrapTextLines(ctx, meta.author, textMaxW).slice(0, 1);
  if (authorLines[0]) {
    ctx.fillText(authorLines[0], textStartX, thumbY + 46);
  }

  ctx.fillStyle = isAdaptive ? 'rgba(249, 246, 240, 0.58)' : theme.muted;
  ctx.font = '400 17px "DM Sans", system-ui, sans-serif';
  const savedDate = new Date(bm.createdAt).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const chSub =
    meta.cleanChapterTitle &&
    meta.cleanChapterTitle.toLowerCase() !== meta.title.toLowerCase()
      ? `${meta.cleanChapterTitle}  ·  ${savedDate}`
      : savedDate;
  const subLines = wrapTextLines(ctx, chSub, textMaxW).slice(0, 1);
  if (subLines[0]) {
    ctx.fillText(subLines[0], textStartX, thumbY + 73);
  }

  return canvas;
}

export function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/png', 0.96);
  });
}
