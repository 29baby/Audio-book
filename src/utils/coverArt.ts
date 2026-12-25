export interface CoverColorPreset {
  id: string;
  label: string;
  kind: 'solid' | 'gradient';
  gradient: [string, string];
  accent: string;
  textColor: string;
}

export const COVER_SOLID_PRESETS: CoverColorPreset[] = [
  {
    id: 'solid-forest',
    label: 'Forest',
    kind: 'solid',
    gradient: ['#1a3b2b', '#1a3b2b'],
    accent: '#d6e6dc',
    textColor: '#fcfbf8',
  },
  {
    id: 'solid-burgundy',
    label: 'Burgundy',
    kind: 'solid',
    gradient: ['#5d2833', '#5d2833'],
    accent: '#f0d7dc',
    textColor: '#fcfbf8',
  },
  {
    id: 'solid-midnight',
    label: 'Midnight',
    kind: 'solid',
    gradient: ['#1d2d44', '#1d2d44'],
    accent: '#d4e0ee',
    textColor: '#fcfbf8',
  },
  {
    id: 'solid-espresso',
    label: 'Espresso',
    kind: 'solid',
    gradient: ['#3d281f', '#3d281f'],
    accent: '#eadad0',
    textColor: '#fcfbf8',
  },
  {
    id: 'solid-plum',
    label: 'Plum',
    kind: 'solid',
    gradient: ['#4a2545', '#4a2545'],
    accent: '#ebd6e8',
    textColor: '#fcfbf8',
  },
  {
    id: 'solid-ochre',
    label: 'Ochre',
    kind: 'solid',
    gradient: ['#8a5a2b', '#8a5a2b'],
    accent: '#f5e4d2',
    textColor: '#fcfbf8',
  },
  {
    id: 'solid-slate',
    label: 'Slate',
    kind: 'solid',
    gradient: ['#344048', '#344048'],
    accent: '#dae2e8',
    textColor: '#fcfbf8',
  },
  {
    id: 'solid-rose',
    label: 'Dusty Rose',
    kind: 'solid',
    gradient: ['#8f4a5a', '#8f4a5a'],
    accent: '#f8dfe5',
    textColor: '#fcfbf8',
  },
];

export const COVER_GRADIENT_PRESETS: CoverColorPreset[] = [
  {
    id: 'grad-pine-dusk',
    label: 'Pine Dusk',
    kind: 'gradient',
    gradient: ['#112d21', '#3d7057'],
    accent: '#dbeade',
    textColor: '#fcfbf8',
  },
  {
    id: 'grad-velvet-rose',
    label: 'Velvet Rose',
    kind: 'gradient',
    gradient: ['#4a1f2b', '#b87d8a'],
    accent: '#f9e2e7',
    textColor: '#fcfbf8',
  },
  {
    id: 'grad-twilight-sea',
    label: 'Twilight Sea',
    kind: 'gradient',
    gradient: ['#162a3f', '#4b7585'],
    accent: '#d8e8ee',
    textColor: '#fcfbf8',
  },
  {
    id: 'grad-amber-moss',
    label: 'Amber Moss',
    kind: 'gradient',
    gradient: ['#20382b', '#9d723e'],
    accent: '#f3e5cf',
    textColor: '#fcfbf8',
  },
  {
    id: 'grad-dusk-plum',
    label: 'Dusk Plum',
    kind: 'gradient',
    gradient: ['#2e1b35', '#8f5a75'],
    accent: '#f1dce7',
    textColor: '#fcfbf8',
  },
  {
    id: 'grad-terracotta',
    label: 'Terracotta',
    kind: 'gradient',
    gradient: ['#4c231c', '#b66c4b'],
    accent: '#f7e1d5',
    textColor: '#fcfbf8',
  },
  {
    id: 'grad-sage-clay',
    label: 'Sage & Clay',
    kind: 'gradient',
    gradient: ['#2c433a', '#9c8373'],
    accent: '#efe7e0',
    textColor: '#fcfbf8',
  },
  {
    id: 'grad-ink-stone',
    label: 'Ink Stone',
    kind: 'gradient',
    gradient: ['#191d20', '#545e66'],
    accent: '#dde3e8',
    textColor: '#fcfbf8',
  },
];

export const COVER_COLOR_PRESETS: CoverColorPreset[] = [
  ...COVER_SOLID_PRESETS,
  ...COVER_GRADIENT_PRESETS,
];

const HEX_COLOR_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

function normalizeHex(input?: string): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  if (!HEX_COLOR_RE.test(trimmed)) return null;
  if (trimmed.length === 4) {
    return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`.toLowerCase();
  }
  return trimmed.toLowerCase();
}

export function getLuminance(hex: string): number {
  const norm = normalizeHex(hex);
  if (!norm) return 0.15;
  const r = parseInt(norm.slice(1, 3), 16) / 255;
  const g = parseInt(norm.slice(3, 5), 16) / 255;
  const b = parseInt(norm.slice(5, 7), 16) / 255;
  const toLinear = (c: number) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

export function getReadableTextColors(
  from: string,
  to: string
): { textColor: string; accentColor: string; isLight: boolean } {
  const avgLum = (getLuminance(from) + getLuminance(to)) / 2;
  const isLight = avgLum > 0.56;
  return isLight
    ? { textColor: '#181c1a', accentColor: '#2c3530', isLight: true }
    : { textColor: '#fcfbf8', accentColor: 'rgba(252, 251, 248, 0.84)', isLight: false };
}

export function getCoverPresetById(id?: string): CoverColorPreset | null {
  if (!id) return null;
  return COVER_COLOR_PRESETS.find((c) => c.id === id) ?? null;
}

export function pickDefaultCoverPresetForSeed(seed: string): CoverColorPreset {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = ((hash << 5) - hash + seed.charCodeAt(i)) | 0;
  }
  return COVER_COLOR_PRESETS[Math.abs(hash) % COVER_COLOR_PRESETS.length];
}

export function buildCoverCssBackground(from: string, to: string): string {
  const a = normalizeHex(from) || '#1a3b2b';
  const b = normalizeHex(to) || a;
  if (a === b) return a;
  return `linear-gradient(155deg, ${a} 0%, ${b} 100%)`;
}

export function resolveBookCoverColors(book: {
  id: string;
  title: string;
  abstractCoverId?: string;
  coverGradient?: [string, string];
  coverAccent?: string;
}): {
  from: string;
  to: string;
  accent: string;
  textColor: string;
  isLight: boolean;
  isSolid: boolean;
} {
  const explicitPreset = getCoverPresetById(book.abstractCoverId);
  const g0 = normalizeHex(book.coverGradient?.[0]);
  const g1 = normalizeHex(book.coverGradient?.[1]);

  let from: string;
  let to: string;
  let presetAccent: string | null = null;

  if (explicitPreset) {
    from = explicitPreset.gradient[0];
    to = explicitPreset.gradient[1];
    presetAccent = explicitPreset.accent;
  } else if (g0 && g1) {
    from = g0;
    to = g1;
  } else if (g0) {
    from = g0;
    to = g0;
  } else {
    const fallback = pickDefaultCoverPresetForSeed(`${book.id}:${book.title}`);
    from = fallback.gradient[0];
    to = fallback.gradient[1];
    presetAccent = fallback.accent;
  }

  const contrast = getReadableTextColors(from, to);
  const savedAccent = normalizeHex(book.coverAccent);
  const accent = contrast.isLight
    ? contrast.accentColor
    : presetAccent || savedAccent || contrast.accentColor;

  return {
    from,
    to,
    accent,
    textColor: contrast.textColor,
    isLight: contrast.isLight,
    isSolid: from === to,
  };
}

export function buildCoverProxyUrl(remoteUrl: string): string {
  return `/api/cover-proxy?url=${encodeURIComponent(remoteUrl)}`;
}
