import { useEffect, useMemo, useState } from 'react';
import type { Audiobook, Bookmark } from '../types/audiobook';
import { buildCoverProxyUrl } from './coverArt';

export type EpicDesignId =
  | 'solar-astrolabe'
  | 'terracotta-arch'
  | 'emerald-conservatory'
  | 'cobalt-brutalist'
  | 'oxblood-monograph'
  | 'amber-horizon';

export interface EpicDesignSpec {
  id: EpicDesignId;
  label: string;
  deep: string;
  primary: string;
  secondary: string;
  accent: string;
  highlight: string;
}

export const EPIC_DESIGNS: EpicDesignSpec[] = [
  {
    id: 'solar-astrolabe',
    label: 'Solar Astrolabe',
    deep: '#101426',
    primary: '#2d3f85',
    secondary: '#7a4f9d',
    accent: '#e5a93c',
    highlight: '#f7e4b9',
  },
  {
    id: 'terracotta-arch',
    label: 'Terracotta Arch',
    deep: '#24120e',
    primary: '#a34427',
    secondary: '#cf7440',
    accent: '#f0b878',
    highlight: '#fae6cc',
  },
  {
    id: 'emerald-conservatory',
    label: 'Emerald Conservatory',
    deep: '#0c211a',
    primary: '#1d5d46',
    secondary: '#2f856e',
    accent: '#8ed1b3',
    highlight: '#e0f2ea',
  },
  {
    id: 'cobalt-brutalist',
    label: 'Cobalt Brutalist',
    deep: '#0b162b',
    primary: '#1d4ed8',
    secondary: '#2282c8',
    accent: '#78b8ff',
    highlight: '#e0ecff',
  },
  {
    id: 'oxblood-monograph',
    label: 'Oxblood Monograph',
    deep: '#1f0d14',
    primary: '#7e2038',
    secondary: '#b3435e',
    accent: '#eb9aa8',
    highlight: '#fae3e7',
  },
  {
    id: 'amber-horizon',
    label: 'Amber Horizon',
    deep: '#1d150c',
    primary: '#874f18',
    secondary: '#c27b25',
    accent: '#f2c15a',
    highlight: '#fbf0cf',
  },
];

export interface BookmarkPalette {
  source: 'cover' | 'epic';
  epicId: EpicDesignId;
  coverSrc: string | null;
  deep: string;
  primary: string;
  secondary: string;
  accent: string;
  highlight: string;
  ink: string;
  muted: string;
  rule: string;
  buttonBg: string;
  buttonBorder: string;
  buttonHoverBg: string;
  primaryBtnBg: string;
  primaryBtnInk: string;
  scrimTop: string;
  scrimMid: string;
  scrimBottom: string;
}

interface Rgb {
  r: number;
  g: number;
  b: number;
}

const paletteCache = new Map<string, BookmarkPalette>();

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function rgbToHex({ r, g, b }: Rgb): string {
  const toHex = (v: number) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function hexToRgb(hex: string): Rgb {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

function rgbToHsl({ r, g, b }: Rgb): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      case bn:
        h = (rn - gn) / d + 4;
        break;
    }
    h /= 6;
  }

  return { h: h * 360, s, l };
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  const hn = ((h % 360) + 360) % 360 / 360;
  const sn = clamp(s, 0, 1);
  const ln = clamp(l, 0, 1);
  if (sn === 0) {
    const v = Math.round(ln * 255);
    return { r: v, g: v, b: v };
  }
  const q = ln < 0.5 ? ln * (1 + sn) : ln + sn - ln * sn;
  const p = 2 * ln - q;
  const hue2rgb = (t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return {
    r: Math.round(hue2rgb(hn + 1 / 3) * 255),
    g: Math.round(hue2rgb(hn) * 255),
    b: Math.round(hue2rgb(hn - 1 / 3) * 255),
  };
}

function mixRgb(a: Rgb, b: Rgb, ratio: number): Rgb {
  const t = clamp(ratio, 0, 1);
  return {
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t,
  };
}

function rgba(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${alpha})`;
}

function colorDistance(a: Rgb, b: Rgb): number {
  const dr = a.r - b.r;
  const dg = a.g - b.g;
  const db = a.b - b.b;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

export function getEpicDesignById(id: EpicDesignId): EpicDesignSpec {
  return EPIC_DESIGNS.find((d) => d.id === id) ?? EPIC_DESIGNS[0];
}

export function pickEpicDesignForBook(
  book?: Pick<Audiobook, 'id' | 'title' | 'author' | 'genre'> | null,
  fallbackSeed = ''
): EpicDesignSpec {
  const seed = `${book?.id ?? ''}:${book?.title ?? ''}:${book?.author ?? ''}:${fallbackSeed}`;
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const index = Math.abs(hash) % EPIC_DESIGNS.length;
  return EPIC_DESIGNS[index];
}

export function resolveSafeCoverSrc(book?: Audiobook | null): string | null {
  const raw = book?.coverUrl?.trim();
  if (!raw) return null;
  if (raw.startsWith('data:') || raw.startsWith('blob:') || raw.startsWith('/')) {
    return raw;
  }
  if (/^https?:\/\//i.test(raw)) {
    return raw;
  }
  return null;
}

export function resolveCorsCoverSrc(book?: Audiobook | null): string | null {
  const raw = book?.coverUrl?.trim();
  if (!raw) return null;
  if (raw.startsWith('data:') || raw.startsWith('blob:') || raw.startsWith('/')) {
    return raw;
  }
  if (/^https?:\/\//i.test(raw)) {
    return buildCoverProxyUrl(raw);
  }
  return null;
}

function buildPaletteObject(
  source: 'cover' | 'epic',
  epicId: EpicDesignId,
  coverSrc: string | null,
  rawDeep: string,
  rawPrimary: string,
  rawSecondary: string,
  rawAccent: string,
  rawHighlight: string
): BookmarkPalette {
  const deepRgb = hexToRgb(rawDeep);
  const deepHsl = rgbToHsl(deepRgb);
  // Guarantee a rich velvety anchor tone so white/cream typography always hits crisp WCAG AA+ contrast
  const deepAnchored = hslToRgb(
    deepHsl.h,
    clamp(deepHsl.s * 0.92, 0.16, 0.58),
    clamp(deepHsl.l, 0.08, 0.17)
  );
  const deep = rgbToHex(deepAnchored);

  const primaryHsl = rgbToHsl(hexToRgb(rawPrimary));
  const primary = rgbToHex(
    hslToRgb(primaryHsl.h, clamp(primaryHsl.s, 0.28, 0.85), clamp(primaryHsl.l, 0.28, 0.56))
  );

  const secondaryHsl = rgbToHsl(hexToRgb(rawSecondary));
  const secondary = rgbToHex(
    hslToRgb(
      secondaryHsl.h,
      clamp(secondaryHsl.s, 0.25, 0.82),
      clamp(secondaryHsl.l, 0.28, 0.6)
    )
  );

  const accentHsl = rgbToHsl(hexToRgb(rawAccent));
  const accent = rgbToHex(
    hslToRgb(accentHsl.h, clamp(accentHsl.s, 0.35, 0.9), clamp(accentHsl.l, 0.62, 0.82))
  );

  const highlight = rgbToHex(mixRgb(hexToRgb(rawHighlight), { r: 252, g: 249, b: 242 }, 0.45));

  return {
    source,
    epicId,
    coverSrc,
    deep,
    primary,
    secondary,
    accent,
    highlight,
    ink: '#f9f6f0',
    muted: 'rgba(249, 246, 240, 0.78)',
    rule: 'rgba(249, 246, 240, 0.18)',
    buttonBg: 'rgba(249, 246, 240, 0.11)',
    buttonBorder: 'rgba(249, 246, 240, 0.22)',
    buttonHoverBg: 'rgba(249, 246, 240, 0.2)',
    primaryBtnBg: '#f9f6f0',
    primaryBtnInk: deep,
    scrimTop: rgba(deep, 0.42),
    scrimMid: rgba(deep, 0.32),
    scrimBottom: rgba(deep, 0.78),
  };
}

export function getSeedPalette(
  book?: Audiobook | null,
  bookmark?: Pick<Bookmark, 'bookId' | 'bookTitle' | 'bookAuthor'> | null
): BookmarkPalette {
  const epic = pickEpicDesignForBook(
    book ?? {
      id: bookmark?.bookId ?? 'folio',
      title: bookmark?.bookTitle ?? 'Folio',
      author: bookmark?.bookAuthor ?? '',
      genre: 'Books',
    },
    bookmark?.bookId ?? ''
  );
  const coverSrc = resolveSafeCoverSrc(book);

  if (coverSrc && book?.coverGradient) {
    const [g1, g2] = book.coverGradient;
    const accent = book.coverAccent || epic.accent;
    return buildPaletteObject('cover', epic.id, coverSrc, g1, g1, g2, accent, accent);
  }

  return buildPaletteObject(
    'epic',
    epic.id,
    null,
    epic.deep,
    epic.primary,
    epic.secondary,
    epic.accent,
    epic.highlight
  );
}

function loadCorsImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timeout = window.setTimeout(() => resolve(null), 2800);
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

function extractSwatchesFromImage(img: HTMLImageElement): {
  deep: string;
  primary: string;
  secondary: string;
  accent: string;
  highlight: string;
} | null {
  try {
    const size = 48;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.drawImage(img, 0, 0, size, size);
    const { data } = ctx.getImageData(0, 0, size, size);

    interface Bucket {
      rSum: number;
      gSum: number;
      bSum: number;
      weight: number;
      count: number;
      satSum: number;
      lumSum: number;
    }

    const buckets = new Map<string, Bucket>();
    let darkRSum = 0;
    let darkGSum = 0;
    let darkBSum = 0;
    let darkCount = 0;

    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a < 180) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const { s, l } = rgbToHsl({ r, g, b });

      if (l < 0.28) {
        darkRSum += r;
        darkGSum += g;
        darkBSum += b;
        darkCount++;
      }

      // Skip near-pure white/black for chromatic buckets
      if (l < 0.08 || l > 0.94) continue;

      const key = `${r >> 5}-${g >> 5}-${b >> 5}`;
      // Reward vivid, mid-range colors that look stunning when blurred
      const midBonus = 1 - Math.abs(l - 0.5) * 1.1;
      const weight = 0.35 + s * 2.2 + Math.max(0, midBonus) * 0.7;

      const existing = buckets.get(key);
      if (existing) {
        existing.rSum += r * weight;
        existing.gSum += g * weight;
        existing.bSum += b * weight;
        existing.weight += weight;
        existing.count += 1;
        existing.satSum += s;
        existing.lumSum += l;
      } else {
        buckets.set(key, {
          rSum: r * weight,
          gSum: g * weight,
          bSum: b * weight,
          weight,
          count: 1,
          satSum: s,
          lumSum: l,
        });
      }
    }

    if (buckets.size === 0) return null;

    const candidates = Array.from(buckets.values())
      .map((b) => {
        const rgb: Rgb = {
          r: b.rSum / b.weight,
          g: b.gSum / b.weight,
          b: b.bSum / b.weight,
        };
        return {
          rgb,
          score: b.weight * (1 + b.satSum / b.count),
          hsl: rgbToHsl(rgb),
        };
      })
      .sort((a, b) => b.score - a.score);

    const primaryObj = candidates[0];
    let secondaryObj = candidates.find(
      (c) => colorDistance(c.rgb, primaryObj.rgb) > 62
    );
    if (!secondaryObj) {
      // Synthesize a rich analogous harmonic shift when a cover is monochromatic
      const shifted = hslToRgb(
        primaryObj.hsl.h + 34,
        clamp(primaryObj.hsl.s + 0.08, 0.32, 0.8),
        clamp(primaryObj.hsl.l * 0.92, 0.28, 0.56)
      );
      secondaryObj = { rgb: shifted, score: 0, hsl: rgbToHsl(shifted) };
    }

    let accentObj = candidates.find(
      (c) =>
        colorDistance(c.rgb, primaryObj.rgb) > 72 &&
        colorDistance(c.rgb, secondaryObj!.rgb) > 52 &&
        c.hsl.l > 0.38
    );
    if (!accentObj) {
      const lifted = hslToRgb(
        primaryObj.hsl.h + (primaryObj.hsl.s > 0.25 ? 24 : 0),
        clamp(primaryObj.hsl.s + 0.14, 0.38, 0.85),
        0.72
      );
      accentObj = { rgb: lifted, score: 0, hsl: rgbToHsl(lifted) };
    }

    const deepRgb: Rgb =
      darkCount > 12
        ? {
            r: darkRSum / darkCount,
            g: darkGSum / darkCount,
            b: darkBSum / darkCount,
          }
        : hslToRgb(
            primaryObj.hsl.h,
            clamp(primaryObj.hsl.s * 0.72, 0.2, 0.52),
            0.11
          );

    const highlightRgb = mixRgb(accentObj.rgb, { r: 255, g: 250, b: 242 }, 0.58);

    return {
      deep: rgbToHex(deepRgb),
      primary: rgbToHex(primaryObj.rgb),
      secondary: rgbToHex(secondaryObj.rgb),
      accent: rgbToHex(accentObj.rgb),
      highlight: rgbToHex(highlightRgb),
    };
  } catch {
    return null;
  }
}

export async function extractBookmarkPalette(
  book?: Audiobook | null,
  bookmark?: Pick<Bookmark, 'bookId' | 'bookTitle' | 'bookAuthor'> | null
): Promise<BookmarkPalette> {
  const safeCover = resolveSafeCoverSrc(book);
  const corsCover = resolveCorsCoverSrc(book);
  const epic = pickEpicDesignForBook(
    book ?? {
      id: bookmark?.bookId ?? 'folio',
      title: bookmark?.bookTitle ?? 'Folio',
      author: bookmark?.bookAuthor ?? '',
      genre: 'Books',
    },
    bookmark?.bookId ?? ''
  );

  const cacheKey = safeCover ? `cover:${safeCover}` : `epic:${epic.id}`;
  const cached = paletteCache.get(cacheKey);
  if (cached) return cached;

  if (!safeCover || !corsCover) {
    const epicPalette = buildPaletteObject(
      'epic',
      epic.id,
      null,
      epic.deep,
      epic.primary,
      epic.secondary,
      epic.accent,
      epic.highlight
    );
    paletteCache.set(cacheKey, epicPalette);
    return epicPalette;
  }

  const img = await loadCorsImage(corsCover);
  const swatches = img ? extractSwatchesFromImage(img) : null;

  const result = swatches
    ? buildPaletteObject(
        'cover',
        epic.id,
        safeCover,
        swatches.deep,
        swatches.primary,
        swatches.secondary,
        swatches.accent,
        swatches.highlight
      )
    : getSeedPalette(book, bookmark);

  paletteCache.set(cacheKey, result);
  return result;
}

export function useBookmarkPalette(
  book?: Audiobook | null,
  bookmark?: Pick<Bookmark, 'bookId' | 'bookTitle' | 'bookAuthor'> | null
): BookmarkPalette {
  const seed = useMemo(() => getSeedPalette(book, bookmark), [book, bookmark]);
  const [palette, setPalette] = useState<BookmarkPalette>(seed);

  useEffect(() => {
    setPalette(seed);
    if (!seed.coverSrc) return;

    let cancelled = false;
    extractBookmarkPalette(book, bookmark).then((resolved) => {
      if (!cancelled) {
        setPalette(resolved);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [book, bookmark, seed]);

  return palette;
}

/**
 * Generates self-contained SVG markup for the Share Card canvas so books without
 * cover photography still export with crisp, bespoke graphic-design artwork.
 */
export function buildEpicArtworkSvgDataUrl(
  designId: EpicDesignId,
  palette: {
    deep: string;
    primary: string;
    secondary: string;
    accent: string;
    highlight: string;
  },
  width = 360,
  height = 480,
  monogram?: string
): string {
  const { deep, primary, secondary, accent, highlight } = palette;
  const cx = width / 2;
  const cy = height / 2;

  let motif = '';
  switch (designId) {
    case 'solar-astrolabe':
      motif = `
        <circle cx="${cx}" cy="${cy * 0.9}" r="${width * 0.42}" fill="none" stroke="${accent}" stroke-opacity="0.7" stroke-width="1.6"/>
        <circle cx="${cx}" cy="${cy * 0.9}" r="${width * 0.31}" fill="none" stroke="${highlight}" stroke-opacity="0.45" stroke-width="1.2" stroke-dasharray="6 8"/>
        <circle cx="${cx}" cy="${cy * 0.9}" r="${width * 0.16}" fill="${accent}" fill-opacity="0.92"/>
        <circle cx="${cx + width * 0.06}" cy="${cy * 0.85}" r="${width * 0.14}" fill="${deep}" fill-opacity="0.88"/>
        <line x1="${cx}" y1="24" x2="${cx}" y2="${height - 24}" stroke="${highlight}" stroke-opacity="0.32" stroke-width="1.2"/>
        <line x1="28" y1="${cy * 0.9}" x2="${width - 28}" y2="${cy * 0.9}" stroke="${highlight}" stroke-opacity="0.32" stroke-width="1.2"/>
        <ellipse cx="${cx}" cy="${cy * 0.9}" rx="${width * 0.45}" ry="${width * 0.16}" transform="rotate(-24 ${cx} ${cy * 0.9})" fill="none" stroke="${accent}" stroke-opacity="0.6" stroke-width="1.5"/>
        <circle cx="${cx - width * 0.3}" cy="${cy * 0.56}" r="5" fill="${highlight}"/>
        <circle cx="${cx + width * 0.34}" cy="${cy * 1.15}" r="4" fill="${accent}"/>
      `;
      break;
    case 'terracotta-arch':
      motif = `
        <circle cx="${cx}" cy="${height * 0.44}" r="${width * 0.24}" fill="${accent}" fill-opacity="0.92"/>
        <path d="M ${width * 0.14} ${height} V ${height * 0.44} A ${width * 0.36} ${width * 0.36} 0 0 1 ${width * 0.86} ${height * 0.44} V ${height} Z" fill="none" stroke="${highlight}" stroke-opacity="0.55" stroke-width="2"/>
        <path d="M ${width * 0.24} ${height} V ${height * 0.48} A ${width * 0.26} ${width * 0.26} 0 0 1 ${width * 0.76} ${height * 0.48} V ${height} Z" fill="${primary}" fill-opacity="0.62"/>
        <path d="M ${width * 0.36} ${height} V ${height * 0.58} A ${width * 0.14} ${width * 0.14} 0 0 1 ${width * 0.64} ${height * 0.58} V ${height} Z" fill="${deep}" fill-opacity="0.9"/>
        <line x1="0" y1="${height * 0.76}" x2="${width}" y2="${height * 0.76}" stroke="${accent}" stroke-opacity="0.45" stroke-width="1.5"/>
        <line x1="0" y1="${height * 0.83}" x2="${width}" y2="${height * 0.83}" stroke="${highlight}" stroke-opacity="0.28" stroke-width="1"/>
      `;
      break;
    case 'emerald-conservatory':
      motif = `
        <path d="M ${width * 0.12} ${height} V ${height * 0.42} A ${width * 0.38} ${width * 0.42} 0 0 1 ${width * 0.88} ${height * 0.42} V ${height}" fill="none" stroke="${accent}" stroke-opacity="0.65" stroke-width="2"/>
        <path d="M ${cx} ${height * 0.08} V ${height}" stroke="${highlight}" stroke-opacity="0.28" stroke-width="1.2"/>
        <path d="M ${width * 0.28} ${height * 0.22} Q ${cx} ${height * 0.46} ${width * 0.28} ${height}" fill="none" stroke="${accent}" stroke-opacity="0.4" stroke-width="1.4"/>
        <path d="M ${width * 0.72} ${height * 0.22} Q ${cx} ${height * 0.46} ${width * 0.72} ${height}" fill="none" stroke="${accent}" stroke-opacity="0.4" stroke-width="1.4"/>
        <path d="M ${cx} ${height * 0.82} C ${width * 0.24} ${height * 0.68} ${width * 0.2} ${height * 0.42} ${cx} ${height * 0.28} C ${width * 0.8} ${height * 0.42} ${width * 0.76} ${height * 0.68} ${cx} ${height * 0.82} Z" fill="${secondary}" fill-opacity="0.55"/>
        <circle cx="${cx}" cy="${height * 0.32}" r="${width * 0.09}" fill="${highlight}" fill-opacity="0.88"/>
      `;
      break;
    case 'cobalt-brutalist':
      motif = `
        <rect x="${width * 0.12}" y="${height * 0.14}" width="${width * 0.34}" height="${height * 0.72}" fill="${primary}" fill-opacity="0.85"/>
        <path d="M ${width * 0.46} ${height * 0.14} A ${width * 0.42} ${width * 0.42} 0 0 1 ${width * 0.88} ${height * 0.56} L ${width * 0.46} ${height * 0.56} Z" fill="${accent}" fill-opacity="0.88"/>
        <rect x="${width * 0.46}" y="${height * 0.6}" width="${width * 0.42}" height="${height * 0.26}" fill="${deep}" fill-opacity="0.92"/>
        <circle cx="${width * 0.29}" cy="${height * 0.34}" r="${width * 0.11}" fill="${highlight}" fill-opacity="0.94"/>
        <line x1="${width * 0.12}" y1="${height * 0.58}" x2="${width * 0.88}" y2="${height * 0.58}" stroke="${highlight}" stroke-opacity="0.45" stroke-width="1.5"/>
      `;
      break;
    case 'oxblood-monograph':
      motif = `
        <ellipse cx="${cx}" cy="${cy}" rx="${width * 0.34}" ry="${height * 0.38}" fill="none" stroke="${accent}" stroke-opacity="0.65" stroke-width="1.8"/>
        <ellipse cx="${cx}" cy="${cy}" rx="${width * 0.27}" ry="${height * 0.3}" fill="${primary}" fill-opacity="0.62" stroke="${highlight}" stroke-opacity="0.38" stroke-width="1.2"/>
        <polygon points="${cx},${cy - height * 0.2} ${cx + width * 0.15},${cy} ${cx},${cy + height * 0.2} ${cx - width * 0.15},${cy}" fill="${accent}" fill-opacity="0.88"/>
        <polygon points="${cx},${cy - height * 0.12} ${cx + width * 0.09},${cy} ${cx},${cy + height * 0.12} ${cx - width * 0.09},${cy}" fill="${deep}" fill-opacity="0.9"/>
        <circle cx="${cx}" cy="${cy}" r="7" fill="${highlight}"/>
      `;
      break;
    case 'amber-horizon':
      motif = `
        <circle cx="${cx}" cy="${height * 0.38}" r="${width * 0.22}" fill="${accent}" fill-opacity="0.9"/>
        <path d="M 0 ${height * 0.56} Q ${width * 0.28} ${height * 0.44} ${width * 0.56} ${height * 0.58} T ${width} ${height * 0.5} V ${height} H 0 Z" fill="${secondary}" fill-opacity="0.68"/>
        <path d="M 0 ${height * 0.68} Q ${width * 0.36} ${height * 0.56} ${width * 0.68} ${height * 0.72} T ${width} ${height * 0.64} V ${height} H 0 Z" fill="${primary}" fill-opacity="0.82"/>
        <path d="M 0 ${height * 0.8} Q ${width * 0.3} ${height * 0.72} ${width * 0.7} ${height * 0.84} T ${width} ${height * 0.78} V ${height} H 0 Z" fill="${deep}" fill-opacity="0.94"/>
        <line x1="${width * 0.16}" y1="${height * 0.38}" x2="${width * 0.84}" y2="${height * 0.38}" stroke="${highlight}" stroke-opacity="0.35" stroke-width="1.2"/>
      `;
      break;
  }

  const monogramSvg = monogram
    ? `<text x="${cx}" y="${height - 44}" text-anchor="middle" fill="${highlight}" fill-opacity="0.9" font-family="Georgia, serif" font-weight="700" font-size="22" letter-spacing="4">${monogram
        .slice(0, 2)
        .toUpperCase()}</text>`
    : '';

  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${deep}"/>
          <stop offset="52%" stop-color="${primary}"/>
          <stop offset="100%" stop-color="${secondary}"/>
        </linearGradient>
        <radialGradient id="glow" cx="65%" cy="28%" r="72%">
          <stop offset="0%" stop-color="${accent}" stop-opacity="0.48"/>
          <stop offset="100%" stop-color="${deep}" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <rect width="${width}" height="${height}" fill="url(#bg)"/>
      <rect width="${width}" height="${height}" fill="url(#glow)"/>
      ${motif}
      ${monogramSvg}
    </svg>
  `.trim();

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
