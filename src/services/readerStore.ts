export type ReaderThemeId =
  | 'original'
  | 'quiet'
  | 'paper'
  | 'bold'
  | 'calm'
  | 'night';

export type ReaderFontId = 'serif' | 'literary' | 'sans' | 'classic';

export type ReaderLayoutMode = 'paginated' | 'scroll';

export type ReaderMarginWidth = 'narrow' | 'medium' | 'wide';

export type ReaderTextAlign = 'left' | 'justify';

export type ReaderHighlightColor =
  | 'yellow'
  | 'green'
  | 'blue'
  | 'pink'
  | 'underline';

export interface ReaderThemeSpec {
  id: ReaderThemeId;
  label: string;
  isDark: boolean;
  pageBg: string;
  chromeBg: string;
  surfaceBg: string;
  ink: string;
  mutedInk: string;
  accent: string;
  accentInk: string;
  border: string;
  swatchBg: string;
  swatchInk: string;
  dropCapColor: string;
  progressTrack: string;
}

export const READER_THEMES: Record<ReaderThemeId, ReaderThemeSpec> = {
  original: {
    id: 'original',
    label: 'Original',
    isDark: false,
    pageBg: '#FFFFFF',
    chromeBg: 'rgba(255, 255, 255, 0.92)',
    surfaceBg: '#F4F4F6',
    ink: '#151517',
    mutedInk: '#6E6E73',
    accent: '#1A3B2B',
    accentInk: '#FFFFFF',
    border: 'rgba(0, 0, 0, 0.09)',
    swatchBg: '#FFFFFF',
    swatchInk: '#151517',
    dropCapColor: '#151517',
    progressTrack: 'rgba(0, 0, 0, 0.10)',
  },
  quiet: {
    id: 'quiet',
    label: 'Quiet',
    isDark: true,
    pageBg: '#46484C',
    chromeBg: 'rgba(60, 62, 66, 0.94)',
    surfaceBg: '#393B3F',
    ink: '#ECECEF',
    mutedInk: '#B6B7BE',
    accent: '#D6E2DA',
    accentInk: '#171E19',
    border: 'rgba(255, 255, 255, 0.12)',
    swatchBg: '#46484C',
    swatchInk: '#ECECEF',
    dropCapColor: '#FFFFFF',
    progressTrack: 'rgba(255, 255, 255, 0.16)',
  },
  paper: {
    id: 'paper',
    label: 'Paper',
    isDark: false,
    pageBg: '#F6F1E6',
    chromeBg: 'rgba(246, 241, 230, 0.94)',
    surfaceBg: '#ECE5D5',
    ink: '#26201A',
    mutedInk: '#6D6257',
    accent: '#5D2833',
    accentInk: '#FCFBF8',
    border: 'rgba(60, 44, 24, 0.12)',
    swatchBg: '#F6F1E6',
    swatchInk: '#26201A',
    dropCapColor: '#5D2833',
    progressTrack: 'rgba(60, 44, 24, 0.12)',
  },
  bold: {
    id: 'bold',
    label: 'Bold',
    isDark: false,
    pageBg: '#FFFDF7',
    chromeBg: 'rgba(255, 253, 247, 0.94)',
    surfaceBg: '#F2EFE6',
    ink: '#0B0B0C',
    mutedInk: '#525256',
    accent: '#121614',
    accentInk: '#FFFFFF',
    border: 'rgba(0, 0, 0, 0.14)',
    swatchBg: '#FFFDF7',
    swatchInk: '#0B0B0C',
    dropCapColor: '#0B0B0C',
    progressTrack: 'rgba(0, 0, 0, 0.14)',
  },
  calm: {
    id: 'calm',
    label: 'Calm',
    isDark: false,
    pageBg: '#EBF0EA',
    chromeBg: 'rgba(235, 240, 234, 0.94)',
    surfaceBg: '#DFE7DD',
    ink: '#1A241D',
    mutedInk: '#556459',
    accent: '#1A3B2B',
    accentInk: '#F6FAF7',
    border: 'rgba(26, 59, 43, 0.12)',
    swatchBg: '#EBF0EA',
    swatchInk: '#1A241D',
    dropCapColor: '#1A3B2B',
    progressTrack: 'rgba(26, 59, 43, 0.13)',
  },
  night: {
    id: 'night',
    label: 'Midnight',
    isDark: true,
    pageBg: '#0E0F12',
    chromeBg: 'rgba(18, 19, 23, 0.94)',
    surfaceBg: '#191B20',
    ink: '#DEDCD6',
    mutedInk: '#8C8B90',
    accent: '#B8CFC0',
    accentInk: '#111814',
    border: 'rgba(255, 255, 255, 0.11)',
    swatchBg: '#0E0F12',
    swatchInk: '#DEDCD6',
    dropCapColor: '#F3F1EC',
    progressTrack: 'rgba(255, 255, 255, 0.14)',
  },
};

export interface ReaderFontSpec {
  id: ReaderFontId;
  label: string;
  sample: string;
  cssFamily: string;
}

export const READER_FONTS: Record<ReaderFontId, ReaderFontSpec> = {
  serif: {
    id: 'serif',
    label: 'New York',
    sample: 'Aa',
    cssFamily: '"Source Serif 4", Georgia, "Times New Roman", serif',
  },
  literary: {
    id: 'literary',
    label: 'Palatino',
    sample: 'Aa',
    cssFamily: '"Fraunces", Palatino, Georgia, serif',
  },
  classic: {
    id: 'classic',
    label: 'Georgia',
    sample: 'Aa',
    cssFamily: 'Georgia, Cambria, "Times New Roman", serif',
  },
  sans: {
    id: 'sans',
    label: 'San Francisco',
    sample: 'Aa',
    cssFamily: '"DM Sans", -apple-system, BlinkMacSystemFont, sans-serif',
  },
};

export const READER_HIGHLIGHT_SWATCHES: Array<{
  id: ReaderHighlightColor;
  label: string;
  swatch: string;
  lightBg: string;
  darkBg: string;
}> = [
  {
    id: 'yellow',
    label: 'Yellow',
    swatch: '#F6D44C',
    lightBg: 'rgba(252, 224, 96, 0.44)',
    darkBg: 'rgba(232, 194, 62, 0.30)',
  },
  {
    id: 'green',
    label: 'Green',
    swatch: '#7FD18E',
    lightBg: 'rgba(155, 226, 168, 0.40)',
    darkBg: 'rgba(104, 196, 126, 0.28)',
  },
  {
    id: 'blue',
    label: 'Blue',
    swatch: '#74B8F7',
    lightBg: 'rgba(148, 203, 255, 0.40)',
    darkBg: 'rgba(92, 166, 240, 0.28)',
  },
  {
    id: 'pink',
    label: 'Pink',
    swatch: '#F192B4',
    lightBg: 'rgba(247, 173, 199, 0.42)',
    darkBg: 'rgba(229, 122, 161, 0.28)',
  },
  {
    id: 'underline',
    label: 'Underline',
    swatch: '#D45454',
    lightBg: 'transparent',
    darkBg: 'transparent',
  },
];

export interface ReaderPreferences {
  theme: ReaderThemeId;
  fontFamily: ReaderFontId;
  fontSizePx: number;
  lineHeight: number;
  marginWidth: ReaderMarginWidth;
  textAlign: ReaderTextAlign;
  layoutMode: ReaderLayoutMode;
  twoPageSpread: boolean;
  brightness: number;
}

export interface ReaderHighlight {
  id: string;
  bookId: string;
  chapterIndex: number;
  paragraphIndex: number;
  startOffset?: number;
  endOffset?: number;
  text: string;
  note: string;
  color: ReaderHighlightColor;
  createdAt: number;
}

export interface ReaderLocation {
  bookId: string;
  chapterIndex: number;
  paragraphIndex: number;
  pageIndex: number;
  completionRatio?: number;
  finished?: boolean;
  updatedAt: number;
}

const PREFS_KEY = 'folio.reader.prefs.v1';
const HIGHLIGHTS_KEY = 'folio.reader.highlights.v1';
const LOCATIONS_KEY = 'folio.reader.locations.v1';
const LAST_BOOK_KEY = 'folio.reader.lastBook.v1';

export function getDefaultReaderPrefs(appTheme: 'light' | 'dark'): ReaderPreferences {
  return {
    theme: appTheme === 'dark' ? 'night' : 'paper',
    fontFamily: 'serif',
    fontSizePx: 19,
    lineHeight: 1.72,
    marginWidth: 'medium',
    textAlign: 'left',
    layoutMode: 'paginated',
    twoPageSpread: true,
    brightness: 1,
  };
}

function scopedKey(base: string, uid?: string | null): string {
  return uid ? `${base}.${uid}` : base;
}

export function loadReaderPrefs(
  appTheme: 'light' | 'dark',
  uid?: string | null
): ReaderPreferences {
  const defaults = getDefaultReaderPrefs(appTheme);
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(scopedKey(PREFS_KEY, uid));
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<ReaderPreferences>;
    return {
      theme: parsed.theme && parsed.theme in READER_THEMES ? parsed.theme : defaults.theme,
      fontFamily:
        parsed.fontFamily && parsed.fontFamily in READER_FONTS
          ? parsed.fontFamily
          : defaults.fontFamily,
      fontSizePx:
        typeof parsed.fontSizePx === 'number'
          ? Math.max(14, Math.min(28, parsed.fontSizePx))
          : defaults.fontSizePx,
      lineHeight:
        typeof parsed.lineHeight === 'number'
          ? Math.max(1.35, Math.min(2.1, parsed.lineHeight))
          : defaults.lineHeight,
      marginWidth:
        parsed.marginWidth === 'narrow' ||
        parsed.marginWidth === 'medium' ||
        parsed.marginWidth === 'wide'
          ? parsed.marginWidth
          : defaults.marginWidth,
      textAlign: parsed.textAlign === 'justify' ? 'justify' : 'left',
      layoutMode: parsed.layoutMode === 'scroll' ? 'scroll' : 'paginated',
      twoPageSpread:
        typeof parsed.twoPageSpread === 'boolean'
          ? parsed.twoPageSpread
          : defaults.twoPageSpread,
      brightness:
        typeof parsed.brightness === 'number'
          ? Math.max(0.55, Math.min(1, parsed.brightness))
          : defaults.brightness,
    };
  } catch {
    return defaults;
  }
}

export function saveReaderPrefs(
  prefs: ReaderPreferences,
  uid?: string | null
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(scopedKey(PREFS_KEY, uid), JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadReaderHighlights(uid?: string | null): ReaderHighlight[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(scopedKey(HIGHLIGHTS_KEY, uid));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ReaderHighlight =>
        Boolean(
          item &&
            typeof item === 'object' &&
            typeof (item as ReaderHighlight).id === 'string' &&
            typeof (item as ReaderHighlight).bookId === 'string' &&
            typeof (item as ReaderHighlight).chapterIndex === 'number' &&
            typeof (item as ReaderHighlight).paragraphIndex === 'number' &&
            typeof (item as ReaderHighlight).text === 'string'
        )
    );
  } catch {
    return [];
  }
}

export function saveReaderHighlights(
  highlights: ReaderHighlight[],
  uid?: string | null
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      scopedKey(HIGHLIGHTS_KEY, uid),
      JSON.stringify(highlights)
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function loadReaderLocations(
  uid?: string | null
): Record<string, ReaderLocation> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(scopedKey(LOCATIONS_KEY, uid));
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as Record<string, ReaderLocation>;
  } catch {
    return {};
  }
}

export function saveReaderLocations(
  locations: Record<string, ReaderLocation>,
  uid?: string | null
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      scopedKey(LOCATIONS_KEY, uid),
      JSON.stringify(locations)
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function loadLastReadBookId(uid?: string | null): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(scopedKey(LAST_BOOK_KEY, uid)) || null;
  } catch {
    return null;
  }
}

export function saveLastReadBookId(
  bookId: string | null,
  uid?: string | null
): void {
  if (typeof window === 'undefined') return;
  try {
    const key = scopedKey(LAST_BOOK_KEY, uid);
    if (bookId) {
      window.localStorage.setItem(key, bookId);
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage errors
  }
}

