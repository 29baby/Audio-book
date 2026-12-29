import type { Audiobook, Bookmark } from '../types/audiobook';
import { buildCoverProxyUrl } from './coverArt';
import {
  buildEpicArtworkSvgDataUrl,
  extractBookmarkPalette,
  type BookmarkPalette,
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
  shortLabel: string;
  tagline: string;
  bgTop: string;
  bgBottom: string;
  cardBg: string;
  cardGlow: string;
  border: string;
  ink: string;
  muted: string;
  accent: string;
  highlight: string;
  quoteMark: string;
  swatchGradient: string;
}

export const ARCHIVAL_PALETTE: BookmarkPalette = {
  source: 'epic',
  epicId: 'amber-horizon',
  coverSrc: null,
  deep: '#140a04',
  primary: '#d97706',
  secondary: '#b45309',
  accent: '#f59e0b',
  highlight: '#fef08a',
  ink: '#fffdfa',
  muted: 'rgba(255, 253, 250, 0.82)',
  rule: 'rgba(245, 158, 11, 0.28)',
  buttonBg: 'rgba(245, 158, 11, 0.16)',
  buttonBorder: 'rgba(245, 158, 11, 0.35)',
  buttonHoverBg: 'rgba(245, 158, 11, 0.26)',
  primaryBtnBg: '#fef08a',
  primaryBtnInk: '#140a04',
  scrimTop: 'rgba(20, 10, 4, 0.46)',
  scrimMid: 'rgba(20, 10, 4, 0.32)',
  scrimBottom: 'rgba(20, 10, 4, 0.68)',
};

export const FOREST_PALETTE: BookmarkPalette = {
  source: 'epic',
  epicId: 'emerald-conservatory',
  coverSrc: null,
  deep: '#02160d',
  primary: '#059669',
  secondary: '#15803d',
  accent: '#84cc16',
  highlight: '#bef264',
  ink: '#f7fdf9',
  muted: 'rgba(247, 253, 249, 0.82)',
  rule: 'rgba(132, 204, 22, 0.28)',
  buttonBg: 'rgba(132, 204, 22, 0.16)',
  buttonBorder: 'rgba(132, 204, 22, 0.35)',
  buttonHoverBg: 'rgba(132, 204, 22, 0.26)',
  primaryBtnBg: '#bef264',
  primaryBtnInk: '#02160d',
  scrimTop: 'rgba(2, 22, 13, 0.46)',
  scrimMid: 'rgba(2, 22, 13, 0.32)',
  scrimBottom: 'rgba(2, 22, 13, 0.68)',
};

export const BURGUNDY_PALETTE: BookmarkPalette = {
  source: 'epic',
  epicId: 'oxblood-monograph',
  coverSrc: null,
  deep: '#17020a',
  primary: '#e11d48',
  secondary: '#9333ea',
  accent: '#f43f5e',
  highlight: '#fbcfe8',
  ink: '#fffafd',
  muted: 'rgba(255, 250, 253, 0.82)',
  rule: 'rgba(244, 63, 94, 0.28)',
  buttonBg: 'rgba(244, 63, 94, 0.16)',
  buttonBorder: 'rgba(244, 63, 94, 0.35)',
  buttonHoverBg: 'rgba(244, 63, 94, 0.26)',
  primaryBtnBg: '#fbcfe8',
  primaryBtnInk: '#17020a',
  scrimTop: 'rgba(23, 2, 10, 0.46)',
  scrimMid: 'rgba(23, 2, 10, 0.32)',
  scrimBottom: 'rgba(23, 2, 10, 0.68)',
};

export const MIDNIGHT_PALETTE: BookmarkPalette = {
  source: 'epic',
  epicId: 'cobalt-brutalist',
  coverSrc: null,
  deep: '#030717',
  primary: '#4338ca',
  secondary: '#7c3aed',
  accent: '#06b6d4',
  highlight: '#a5f3fc',
  ink: '#f8fafc',
  muted: 'rgba(248, 250, 252, 0.82)',
  rule: 'rgba(6, 182, 212, 0.28)',
  buttonBg: 'rgba(6, 182, 212, 0.16)',
  buttonBorder: 'rgba(6, 182, 212, 0.35)',
  buttonHoverBg: 'rgba(6, 182, 212, 0.26)',
  primaryBtnBg: '#a5f3fc',
  primaryBtnInk: '#030717',
  scrimTop: 'rgba(3, 7, 23, 0.46)',
  scrimMid: 'rgba(3, 7, 23, 0.32)',
  scrimBottom: 'rgba(3, 7, 23, 0.68)',
};

export function resolveThemeExplosivePalette(
  themeId: QuoteCardThemeId,
  dynamicPalette: BookmarkPalette
): BookmarkPalette {
  switch (themeId) {
    case 'paper':
      return ARCHIVAL_PALETTE;
    case 'forest':
      return FOREST_PALETTE;
    case 'burgundy':
      return BURGUNDY_PALETTE;
    case 'midnight':
      return MIDNIGHT_PALETTE;
    case 'adaptive':
    default:
      return dynamicPalette;
  }
}

export const QUOTE_CARD_THEMES: QuoteCardTheme[] = [
  {
    id: 'adaptive',
    label: 'Match Dynamic',
    shortLabel: 'Match',
    tagline: 'Cover Chromatics · Dynamic Aura',
    bgTop: '#161b26',
    bgBottom: '#0f131b',
    cardBg: '#283f78',
    cardGlow: 'rgba(229, 169, 60, 0.35)',
    border: 'rgba(255, 255, 255, 0.26)',
    ink: '#fffdfa',
    muted: 'rgba(255, 253, 250, 0.82)',
    accent: '#e5a93c',
    highlight: '#fef3c7',
    quoteMark: '#e5a93c',
    swatchGradient:
      'radial-gradient(circle at 30% 25%, #fef3c7 0%, #e5a93c 38%, #283f78 72%, #101426 100%)',
  },
  {
    id: 'paper',
    label: 'Archival Molten',
    shortLabel: 'Archival',
    tagline: 'Solar Amber · Molten Gold',
    bgTop: '#241208',
    bgBottom: '#140a04',
    cardBg: '#140a04',
    cardGlow: 'rgba(245, 158, 11, 0.45)',
    border: 'rgba(245, 158, 11, 0.35)',
    ink: '#fffdfa',
    muted: 'rgba(255, 253, 250, 0.82)',
    accent: '#f59e0b',
    highlight: '#fef08a',
    quoteMark: '#f59e0b',
    swatchGradient:
      'radial-gradient(circle at 30% 25%, #fef08a 0%, #f59e0b 38%, #b45309 72%, #140a04 100%)',
  },
  {
    id: 'forest',
    label: 'Forest Neon',
    shortLabel: 'Forest',
    tagline: 'Neon Aurora · Electric Emerald',
    bgTop: '#082517',
    bgBottom: '#02160d',
    cardBg: '#02160d',
    cardGlow: 'rgba(132, 204, 22, 0.45)',
    border: 'rgba(132, 204, 22, 0.35)',
    ink: '#f7fdf9',
    muted: 'rgba(247, 253, 249, 0.82)',
    accent: '#84cc16',
    highlight: '#bef264',
    quoteMark: '#84cc16',
    swatchGradient:
      'radial-gradient(circle at 30% 25%, #bef264 0%, #84cc16 35%, #059669 70%, #02160d 100%)',
  },
  {
    id: 'burgundy',
    label: 'Burgundy Magma',
    shortLabel: 'Burgundy',
    tagline: 'Volcanic Ruby · Violet Nebula',
    bgTop: '#2b0514',
    bgBottom: '#17020a',
    cardBg: '#17020a',
    cardGlow: 'rgba(244, 63, 94, 0.45)',
    border: 'rgba(244, 63, 94, 0.35)',
    ink: '#fffafd',
    muted: 'rgba(255, 250, 253, 0.82)',
    accent: '#f43f5e',
    highlight: '#fbcfe8',
    quoteMark: '#f43f5e',
    swatchGradient:
      'radial-gradient(circle at 30% 25%, #fbcfe8 0%, #f43f5e 35%, #9333ea 70%, #17020a 100%)',
  },
  {
    id: 'midnight',
    label: 'Midnight Supernova',
    shortLabel: 'Midnight',
    tagline: 'Cosmic Void · Cyan Aurora',
    bgTop: '#09102b',
    bgBottom: '#030717',
    cardBg: '#030717',
    cardGlow: 'rgba(6, 182, 212, 0.45)',
    border: 'rgba(6, 182, 212, 0.35)',
    ink: '#f8fafc',
    muted: 'rgba(248, 250, 252, 0.82)',
    accent: '#06b6d4',
    highlight: '#a5f3fc',
    quoteMark: '#06b6d4',
    swatchGradient:
      'radial-gradient(circle at 30% 25%, #a5f3fc 0%, #06b6d4 35%, #4338ca 70%, #030717 100%)',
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

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function renderFlutedBookGradient(
  targetCtx: CanvasRenderingContext2D,
  plateX: number,
  plateY: number,
  plateW: number,
  plateH: number,
  seedKey: string,
  palette: {
    deep: string;
    primary: string;
    secondary: string;
    accent: string;
    highlight: string;
  },
  realCoverImg: HTMLImageElement | null,
  epicBackdropImg: HTMLImageElement | null
): void {
  const seed = hashSeed(seedKey || 'folio');
  const normA = ((seed & 0xff) / 255) - 0.5;
  const normB = (((seed >> 8) & 0xff) / 255) - 0.5;
  const normC = (((seed >> 16) & 0xff) / 255) - 0.5;

  // Step 1: Deep velvety base canvas with soft blurred, faded color clouds from the book's theme
  const baseCanvas = document.createElement('canvas');
  baseCanvas.width = plateW;
  baseCanvas.height = plateH;
  const bctx = baseCanvas.getContext('2d');
  if (!bctx) return;

  bctx.fillStyle = palette.deep;
  bctx.fillRect(0, 0, plateW, plateH);

  // Atmospheric faded wash
  const baseWash = bctx.createLinearGradient(0, 0, plateW, plateH);
  baseWash.addColorStop(0, palette.deep);
  baseWash.addColorStop(0.45, `${palette.primary}cc`);
  baseWash.addColorStop(0.8, `${palette.secondary}aa`);
  baseWash.addColorStop(1, palette.deep);
  bctx.fillStyle = baseWash;
  bctx.fillRect(0, 0, plateW, plateH);

  // Soft blurred book cover bloom blended gently into the ambient field
  if (realCoverImg) {
    bctx.save();
    try {
      bctx.filter = 'blur(72px) saturate(1.55)';
    } catch {
      // Proceed cleanly when canvas filter is unsupported
    }
    const scale = Math.max(plateW / realCoverImg.width, plateH / realCoverImg.height) * 1.3;
    const drawW = realCoverImg.width * scale;
    const drawH = realCoverImg.height * scale;
    bctx.globalAlpha = 0.52;
    bctx.drawImage(realCoverImg, (plateW - drawW) / 2, (plateH - drawH) / 2, drawW, drawH);
    bctx.restore();
  }

  // Heavily blurred organic chromatic swells that naturally feather and fade to transparent
  const drawBlurredWave = (
    drawPath: () => void,
    fillStyle: CanvasGradient | string,
    blurPx: number,
    alpha: number
  ) => {
    bctx.save();
    bctx.globalAlpha = alpha;
    try {
      bctx.filter = `blur(${blurPx}px)`;
    } catch {
      // Fallback smoothly
    }
    drawPath();
    bctx.fillStyle = fillStyle;
    bctx.fill();
    bctx.restore();
  };

  // Upper luminous faded cloud
  const topGrad = bctx.createRadialGradient(
    plateW * (0.22 + normA * 0.12),
    plateH * 0.16,
    20,
    plateW * (0.22 + normA * 0.12),
    plateH * 0.16,
    plateW * 0.68
  );
  topGrad.addColorStop(0, palette.secondary);
  topGrad.addColorStop(0.45, palette.primary);
  topGrad.addColorStop(1, 'transparent');
  drawBlurredWave(
    () => bctx.fillRect(0, 0, plateW, plateH),
    topGrad,
    72,
    0.88
  );

  // Soft radiant center swell
  const midCx = plateW * (0.52 + normB * 0.16);
  const midCy = plateH * (0.46 + normC * 0.08);
  const midGrad = bctx.createRadialGradient(
    midCx,
    midCy,
    24,
    midCx,
    midCy,
    plateW * 0.64
  );
  midGrad.addColorStop(0, palette.highlight);
  midGrad.addColorStop(0.32, palette.accent);
  midGrad.addColorStop(0.68, `${palette.primary}99`);
  midGrad.addColorStop(1, 'transparent');
  drawBlurredWave(
    () => bctx.fillRect(0, 0, plateW, plateH),
    midGrad,
    68,
    0.78
  );

  // Lower right warm/cool faded drift
  const lowGrad = bctx.createRadialGradient(
    plateW * (0.78 + normC * 0.12),
    plateH * 0.82,
    18,
    plateW * (0.78 + normC * 0.12),
    plateH * 0.82,
    plateW * 0.66
  );
  lowGrad.addColorStop(0, palette.secondary);
  lowGrad.addColorStop(0.5, `${palette.primary}88`);
  lowGrad.addColorStop(1, 'transparent');
  drawBlurredWave(
    () => bctx.fillRect(0, 0, plateW, plateH),
    lowGrad,
    82,
    0.82
  );

  // 4th intense explosive chromatic bloom (creates high-voltage contrast like the reference photo)
  const burstCx = plateW * (0.82 - normA * 0.14);
  const burstCy = plateH * (0.28 + normB * 0.12);
  const burstGrad = bctx.createRadialGradient(
    burstCx,
    burstCy,
    14,
    burstCx,
    burstCy,
    plateW * 0.58
  );
  burstGrad.addColorStop(0, palette.highlight);
  burstGrad.addColorStop(0.28, palette.accent);
  burstGrad.addColorStop(0.65, `${palette.primary}aa`);
  burstGrad.addColorStop(1, 'transparent');
  drawBlurredWave(
    () => bctx.fillRect(0, 0, plateW, plateH),
    burstGrad,
    76,
    0.85
  );

  // Subtle epic vector weave melted softly into the blurred colors
  if (epicBackdropImg) {
    bctx.save();
    bctx.globalAlpha = 0.16;
    try {
      bctx.filter = 'blur(8px)';
    } catch {
      // ignore
    }
    const scale = Math.max(plateW / epicBackdropImg.width, plateH / epicBackdropImg.height);
    const drawW = epicBackdropImg.width * scale;
    const drawH = epicBackdropImg.height * scale;
    bctx.drawImage(
      epicBackdropImg,
      (plateW - drawW) / 2,
      (plateH - drawH) / 2,
      drawW,
      drawH
    );
    bctx.restore();
  }

  // Paint soft blurred base first so zero harsh edges exist anywhere
  targetCtx.drawImage(baseCanvas, plateX, plateY);

  // Step 2: Soft-focus vertical fluted refraction composited and selectively faded out across parts of the card
  const fluteCanvas = document.createElement('canvas');
  fluteCanvas.width = plateW;
  fluteCanvas.height = plateH;
  const fctx = fluteCanvas.getContext('2d');

  if (fctx) {
    const ribCount = 36;
    const ribW = plateW / ribCount;
    const stripStep = 3;
    const verticalShear = Math.max(22, Math.round(plateH * 0.036));

    for (let i = 0; i < ribCount; i += 1) {
      const rx = i * ribW;
      const nextRx = (i + 1) * ribW;
      if (nextRx <= rx) continue;

      for (let dx = 0; dx < ribW; dx += stripStep) {
        const u = Math.min(1, Math.max(0, (dx + stripStep * 0.5) / ribW));
        const lensX =
          rx +
          ribW * 0.5 +
          (u - 0.5) * ribW * 0.72 +
          Math.sin((u - 0.5) * Math.PI) * ribW * 0.24;
        const sx = Math.max(0, Math.min(plateW - stripStep, Math.round(lensX)));
        const syShift = (u - 0.5) * verticalShear;
        const destX = rx + dx;

        if (syShift > 0) {
          fctx.drawImage(
            baseCanvas,
            sx,
            0,
            stripStep,
            Math.max(1, plateH - syShift),
            destX,
            syShift,
            stripStep + 1,
            Math.max(1, plateH - syShift)
          );
        } else {
          const absShift = Math.abs(syShift);
          fctx.drawImage(
            baseCanvas,
            sx,
            absShift,
            stripStep,
            Math.max(1, plateH - absShift),
            destX,
            0,
            stripStep + 1,
            Math.max(1, plateH - absShift)
          );
        }
      }

      // Very soft glass shimmer per flute (no harsh black bars)
      const ribShade = fctx.createLinearGradient(rx, 0, nextRx, 0);
      ribShade.addColorStop(0, 'rgba(0, 0, 0, 0.06)');
      ribShade.addColorStop(0.32, 'rgba(255, 255, 255, 0.075)');
      ribShade.addColorStop(0.65, 'rgba(255, 255, 255, 0.01)');
      ribShade.addColorStop(1, 'rgba(0, 0, 0, 0.06)');
      fctx.fillStyle = ribShade;
      fctx.fillRect(rx, 0, ribW + 0.5, plateH);
    }

    // Softly blur the fluted layer and fade some parts out cleanly
    targetCtx.save();
    targetCtx.globalAlpha = 0.62;
    try {
      targetCtx.filter = 'blur(8px)';
    } catch {
      // Fallback safely
    }
    targetCtx.drawImage(fluteCanvas, plateX, plateY);
    targetCtx.restore();
  }

  // Asymmetric faded vignette zones so portions gently dissolve into deep velvet darkness
  const fadeTopLeft = targetCtx.createRadialGradient(
    plateX + plateW * 0.14,
    plateY + plateH * 0.2,
    40,
    plateX + plateW * 0.14,
    plateY + plateH * 0.2,
    plateW * 0.92
  );
  fadeTopLeft.addColorStop(0, 'rgba(10, 12, 14, 0.58)');
  fadeTopLeft.addColorStop(0.55, 'rgba(10, 12, 14, 0.18)');
  fadeTopLeft.addColorStop(1, 'rgba(10, 12, 14, 0)');
  targetCtx.fillStyle = fadeTopLeft;
  targetCtx.fillRect(plateX, plateY, plateW, plateH);

  const fadeBottom = targetCtx.createLinearGradient(0, plateY + plateH * 0.42, 0, plateY + plateH);
  fadeBottom.addColorStop(0, 'rgba(10, 12, 14, 0)');
  fadeBottom.addColorStop(0.6, 'rgba(10, 12, 14, 0.26)');
  fadeBottom.addColorStop(1, 'rgba(10, 12, 14, 0.68)');
  targetCtx.fillStyle = fadeBottom;
  targetCtx.fillRect(plateX, plateY, plateW, plateH);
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
  const dynamicPalette = await extractBookmarkPalette(book, bm);
  const palette = resolveThemeExplosivePalette(themeId, dynamicPalette);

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

  const theme: QuoteCardTheme = {
    ...baseTheme,
    bgTop: palette.deep,
    bgBottom: palette.deep,
    cardBg: palette.deep,
    cardGlow: palette.primary,
    border: palette.rule || 'rgba(255, 255, 255, 0.24)',
    ink: palette.ink,
    muted: palette.muted,
    accent: palette.accent,
    highlight: palette.highlight,
    quoteMark: palette.accent,
  };

  const width = 1080;
  const outerPad = 36;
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

  // Bold monumental magazine editorial typography across all explosive themes
  const fontSize =
    displayQuote.length > 360
      ? 38
      : displayQuote.length > 220
      ? 48
      : displayQuote.length > 120
      ? 60
      : displayQuote.length > 60
      ? 72
      : 84;
  const lineHeight = Math.round(fontSize * 1.09);
  const quoteFont = `800 ${fontSize}px "Plus Jakarta Sans", "DM Sans", sans-serif`;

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
      mctx.font = '800 24px "Plus Jakarta Sans", "DM Sans", sans-serif';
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
  bgGrad.addColorStop(0, palette.deep);
  bgGrad.addColorStop(1, palette.deep);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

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

  // Elevated poster plate clip
  ctx.save();
  ctx.shadowColor = 'rgba(8, 10, 14, 0.44)';
  ctx.shadowBlur = 40;
  ctx.shadowOffsetY = 16;
  traceRoundedRect(ctx, plateX, plateY, plateW, plateH, 30);
  ctx.fillStyle = palette.deep;
  ctx.fill();
  ctx.restore();

  ctx.save();
  traceRoundedRect(ctx, plateX, plateY, plateW, plateH, 30);
  ctx.clip();

  // All themes get the explosive fluted gradient!
  renderFlutedBookGradient(
    ctx,
    plateX,
    plateY,
    plateW,
    plateH,
    `${bm.bookId || meta.title}-${themeId}`,
    palette,
    isAdaptive ? realCoverImg : null,
    isAdaptive ? epicBackdropImg : null
  );

  // Subtle editorial contrast scrim keeping lettering crisp over radiant colors
  const scrim = ctx.createLinearGradient(plateX, plateY, plateX + plateW, plateY + plateH);
  scrim.addColorStop(0, palette.scrimTop || 'rgba(9, 12, 11, 0.44)');
  scrim.addColorStop(0.48, palette.scrimMid || 'rgba(9, 12, 11, 0.32)');
  scrim.addColorStop(1, palette.scrimBottom || 'rgba(9, 12, 11, 0.56)');
  ctx.fillStyle = scrim;
  ctx.fillRect(plateX, plateY, plateW, plateH);
  ctx.restore();

  traceRoundedRect(ctx, plateX + 0.75, plateY + 0.75, plateW - 1.5, plateH - 1.5, 30);
  ctx.strokeStyle = theme.border;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Quiet top metadata line (small scale, unboxed)
  ctx.textBaseline = 'top';
  ctx.fillStyle = palette.highlight;
  ctx.font = '600 19px "DM Sans", system-ui, sans-serif';
  const topLeftLabel = `${meta.kicker}  ·  ${meta.timeLabel}${
    excerptWords > 0 ? `  ·  ${excerptWords} words` : ''
  }`;
  ctx.fillText(topLeftLabel, contentX, plateY + 48);

  ctx.fillStyle = palette.muted;
  ctx.font = '600 18px "Fraunces", Georgia, serif';
  ctx.textAlign = 'right';
  ctx.fillText('Folio', contentX + contentW, plateY + 48);
  ctx.textAlign = 'left';

  // Opening quote mark
  ctx.fillStyle = palette.accent;
  ctx.font = '800 84px "Plus Jakarta Sans", "DM Sans", sans-serif';
  ctx.fillText('“', contentX - 4, plateY + headerZoneH - 22);

  // Monumental bold quote
  ctx.fillStyle = palette.ink;
  ctx.font = quoteFont;
  let cursorY = plateY + headerZoneH + quoteMarkSpace;
  for (const line of quoteLines) {
    if (line) ctx.fillText(line, contentX, cursorY);
    cursorY += lineHeight;
  }

  // Quiet Margin Note
  if (noteLines.length > 0) {
    cursorY += 26;
    ctx.fillStyle = palette.rule || 'rgba(255, 255, 255, 0.22)';
    ctx.fillRect(contentX, cursorY, contentW, 1);
    cursorY += 20;
    ctx.fillStyle = palette.highlight;
    ctx.font = '600 15px "DM Sans", system-ui, sans-serif';
    ctx.fillText('Margin note', contentX, cursorY);
    cursorY += 24;
    ctx.fillStyle = palette.muted;
    ctx.font = '800 24px "Plus Jakarta Sans", "DM Sans", sans-serif';
    for (const nl of noteLines) {
      if (nl) ctx.fillText(nl, contentX, cursorY);
      cursorY += 32;
    }
  }

  // Attribution Footer
  const footerTop = plateY + plateH - footerZoneH;
  ctx.fillStyle = palette.rule || 'rgba(255, 255, 255, 0.2)';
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
    ctx.fillStyle = palette.accent;
    ctx.fillRect(thumbX, thumbY, thumbW, thumbH);
  }
  ctx.restore();

  traceRoundedRect(ctx, thumbX + 0.5, thumbY + 0.5, thumbW - 1, thumbH - 1, 9);
  ctx.strokeStyle = theme.border;
  ctx.lineWidth = 1;
  ctx.stroke();

  const textStartX = thumbX + thumbW + 24;
  const textMaxW = contentX + contentW - textStartX;

  ctx.fillStyle = palette.ink;
  ctx.font = '600 26px "Fraunces", Georgia, serif';
  const titleLines = wrapTextLines(ctx, meta.title, textMaxW).slice(0, 1);
  if (titleLines[0]) {
    ctx.fillText(titleLines[0], textStartX, thumbY + 12);
  }

  ctx.fillStyle = palette.muted;
  ctx.font = '500 20px "DM Sans", system-ui, sans-serif';
  const authorLines = wrapTextLines(ctx, meta.author, textMaxW).slice(0, 1);
  if (authorLines[0]) {
    ctx.fillText(authorLines[0], textStartX, thumbY + 46);
  }

  ctx.fillStyle = 'rgba(255, 253, 250, 0.62)';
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
