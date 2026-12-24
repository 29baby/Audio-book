import type { BookmarkPalette, EpicDesignId } from '../utils/bookmarkPalette';

interface BookmarkEpicArtProps {
  designId: EpicDesignId;
  palette: BookmarkPalette;
  variant: 'backdrop' | 'jacket';
  monogram?: string;
  className?: string;
}

/**
 * Custom editorial vector compositions for books without cover photography.
 * Doubles as an atmospheric backdrop motif and a crisp miniature book-jacket emblem.
 */
export function BookmarkEpicArt({
  designId,
  palette,
  variant,
  monogram,
  className = '',
}: BookmarkEpicArtProps) {
  const isBackdrop = variant === 'backdrop';
  const strokeMain = isBackdrop ? palette.highlight : palette.highlight;
  const strokeAccent = palette.accent;
  const fillPrimary = palette.primary;
  const fillSecondary = palette.secondary;
  const fillDeep = palette.deep;

  return (
    <svg
      viewBox={isBackdrop ? '0 0 800 500' : '0 0 180 240'}
      preserveAspectRatio={isBackdrop ? 'xMidYMid slice' : 'xMidYMid slice'}
      aria-hidden="true"
      className={className}
    >
      {!isBackdrop && (
        <defs>
          <linearGradient id={`epic-bg-${designId}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={fillDeep} />
            <stop offset="56%" stopColor={fillPrimary} />
            <stop offset="100%" stopColor={fillSecondary} />
          </linearGradient>
          <radialGradient id={`epic-glow-${designId}`} cx="62%" cy="28%" r="74%">
            <stop offset="0%" stopColor={strokeAccent} stopOpacity="0.45" />
            <stop offset="100%" stopColor={fillDeep} stopOpacity="0" />
          </radialGradient>
        </defs>
      )}

      {!isBackdrop && (
        <>
          <rect width="180" height="240" fill={`url(#epic-bg-${designId})`} />
          <rect width="180" height="240" fill={`url(#epic-glow-${designId})`} />
        </>
      )}

      {designId === 'solar-astrolabe' &&
        (isBackdrop ? (
          <g transform="translate(610, 210)">
            <circle r="215" fill="none" stroke={strokeAccent} strokeOpacity="0.32" strokeWidth="1.5" />
            <circle r="172" fill="none" stroke={strokeMain} strokeOpacity="0.22" strokeWidth="1.2" strokeDasharray="6 10" />
            <circle r="126" fill="none" stroke={strokeAccent} strokeOpacity="0.28" strokeWidth="1.2" />
            <ellipse rx="255" ry="76" transform="rotate(-22)" fill="none" stroke={strokeAccent} strokeOpacity="0.35" strokeWidth="1.6" />
            <ellipse rx="235" ry="56" transform="rotate(16)" fill="none" stroke={strokeMain} strokeOpacity="0.2" strokeWidth="1" />
            <line x1="-290" y1="0" x2="290" y2="0" stroke={strokeMain} strokeOpacity="0.18" strokeWidth="1" />
            <line x1="0" y1="-260" x2="0" y2="260" stroke={strokeMain} strokeOpacity="0.18" strokeWidth="1" />
            <circle r="58" fill={strokeAccent} fillOpacity="0.34" />
            <circle cx="24" cy="-14" r="52" fill={fillDeep} fillOpacity="0.65" />
            <circle cx="-138" cy="-108" r="5.5" fill={strokeMain} fillOpacity="0.55" />
            <circle cx="176" cy="96" r="4" fill={strokeAccent} fillOpacity="0.65" />
            <circle cx="-62" cy="148" r="3" fill={strokeMain} fillOpacity="0.45" />
          </g>
        ) : (
          <g transform="translate(90, 108)">
            <circle r="68" fill="none" stroke={strokeAccent} strokeOpacity="0.72" strokeWidth="1.4" />
            <circle r="48" fill="none" stroke={strokeMain} strokeOpacity="0.45" strokeWidth="1" strokeDasharray="4 6" />
            <ellipse rx="74" ry="22" transform="rotate(-24)" fill="none" stroke={strokeAccent} strokeOpacity="0.65" strokeWidth="1.3" />
            <line x1="-78" y1="0" x2="78" y2="0" stroke={strokeMain} strokeOpacity="0.3" strokeWidth="1" />
            <line x1="0" y1="-84" x2="0" y2="84" stroke={strokeMain} strokeOpacity="0.3" strokeWidth="1" />
            <circle r="24" fill={strokeAccent} fillOpacity="0.92" />
            <circle cx="9" cy="-6" r="21" fill={fillDeep} fillOpacity="0.88" />
            <circle cx="-46" cy="-38" r="3.2" fill={strokeMain} />
            <circle cx="52" cy="36" r="2.6" fill={strokeAccent} />
          </g>
        ))}

      {designId === 'terracotta-arch' &&
        (isBackdrop ? (
          <g>
            <circle cx="620" cy="195" r="98" fill={strokeAccent} fillOpacity="0.32" />
            <path d="M 445 500 V 210 A 175 175 0 0 1 795 210 V 500 Z" fill="none" stroke={strokeMain} strokeOpacity="0.26" strokeWidth="2" />
            <path d="M 505 500 V 230 A 115 115 0 0 1 735 230 V 500 Z" fill={fillPrimary} fillOpacity="0.28" stroke={strokeAccent} strokeOpacity="0.24" strokeWidth="1.4" />
            <path d="M 565 500 V 275 A 55 55 0 0 1 675 275 V 500 Z" fill={fillDeep} fillOpacity="0.52" />
            <line x1="0" y1="365" x2="800" y2="365" stroke={strokeAccent} strokeOpacity="0.2" strokeWidth="1.2" />
            <line x1="0" y1="408" x2="800" y2="408" stroke={strokeMain} strokeOpacity="0.14" strokeWidth="1" />
            <line x1="0" y1="448" x2="800" y2="448" stroke={strokeMain} strokeOpacity="0.1" strokeWidth="1" />
          </g>
        ) : (
          <g>
            <circle cx="90" cy="96" r="38" fill={strokeAccent} fillOpacity="0.9" />
            <path d="M 24 240 V 104 A 66 66 0 0 1 156 104 V 240 Z" fill="none" stroke={strokeMain} strokeOpacity="0.55" strokeWidth="1.8" />
            <path d="M 42 240 V 114 A 48 48 0 0 1 138 114 V 240 Z" fill={fillPrimary} fillOpacity="0.55" />
            <path d="M 64 240 V 138 A 26 26 0 0 1 116 138 V 240 Z" fill={fillDeep} fillOpacity="0.9" />
            <line x1="0" y1="184" x2="180" y2="184" stroke={strokeAccent} strokeOpacity="0.48" strokeWidth="1.2" />
            <line x1="0" y1="204" x2="180" y2="204" stroke={strokeMain} strokeOpacity="0.28" strokeWidth="1" />
          </g>
        ))}

      {designId === 'emerald-conservatory' &&
        (isBackdrop ? (
          <g>
            <path d="M 465 500 V 185 A 175 185 0 0 1 815 185 V 500" fill="none" stroke={strokeAccent} strokeOpacity="0.28" strokeWidth="2" />
            <path d="M 520 500 V 205 A 120 120 0 0 1 760 205 V 500" fill="none" stroke={strokeMain} strokeOpacity="0.2" strokeWidth="1.4" />
            <line x1="640" y1="10" x2="640" y2="500" stroke={strokeMain} strokeOpacity="0.18" strokeWidth="1.2" />
            <path d="M 640 430 C 510 355 505 205 640 120 C 775 205 770 355 640 430 Z" fill={fillSecondary} fillOpacity="0.28" stroke={strokeAccent} strokeOpacity="0.24" strokeWidth="1.3" />
            <path d="M 640 390 L 560 290 M 640 340 L 720 250 M 640 280 L 575 205 M 640 245 L 705 182" stroke={strokeMain} strokeOpacity="0.22" strokeWidth="1.1" />
            <circle cx="640" cy="128" r="34" fill={strokeAccent} fillOpacity="0.28" />
          </g>
        ) : (
          <g>
            <path d="M 22 240 V 96 A 68 74 0 0 1 158 96 V 240" fill="none" stroke={strokeAccent} strokeOpacity="0.65" strokeWidth="1.6" />
            <line x1="90" y1="22" x2="90" y2="240" stroke={strokeMain} strokeOpacity="0.28" strokeWidth="1.1" />
            <path d="M 52 54 Q 90 112 52 240 M 128 54 Q 90 112 128 240" fill="none" stroke={strokeAccent} strokeOpacity="0.4" strokeWidth="1.2" />
            <path d="M 90 198 C 42 162 40 98 90 62 C 140 98 138 162 90 198 Z" fill={fillSecondary} fillOpacity="0.58" />
            <circle cx="90" cy="70" r="14" fill={strokeMain} fillOpacity="0.88" />
          </g>
        ))}

      {designId === 'cobalt-brutalist' &&
        (isBackdrop ? (
          <g>
            <rect x="490" y="38" width="128" height="424" fill={fillPrimary} fillOpacity="0.34" />
            <path d="M 618 38 A 182 182 0 0 1 800 220 L 618 220 Z" fill={strokeAccent} fillOpacity="0.32" />
            <rect x="618" y="246" width="182" height="170" fill={fillDeep} fillOpacity="0.46" />
            <circle cx="554" cy="146" r="44" fill={strokeMain} fillOpacity="0.28" />
            <line x1="420" y1="233" x2="800" y2="233" stroke={strokeMain} strokeOpacity="0.24" strokeWidth="1.4" />
            <line x1="618" y1="0" x2="618" y2="500" stroke={strokeMain} strokeOpacity="0.18" strokeWidth="1.2" />
            <rect x="52" y="38" width="38" height="4" fill={strokeAccent} fillOpacity="0.45" />
          </g>
        ) : (
          <g>
            <rect x="22" y="30" width="60" height="168" fill={fillPrimary} fillOpacity="0.86" />
            <path d="M 82 30 A 76 76 0 0 1 158 106 L 82 106 Z" fill={strokeAccent} fillOpacity="0.88" />
            <rect x="82" y="114" width="76" height="84" fill={fillDeep} fillOpacity="0.92" />
            <circle cx="52" cy="76" r="19" fill={strokeMain} fillOpacity="0.94" />
            <line x1="22" y1="110" x2="158" y2="110" stroke={strokeMain} strokeOpacity="0.45" strokeWidth="1.2" />
          </g>
        ))}

      {designId === 'oxblood-monograph' &&
        (isBackdrop ? (
          <g transform="translate(625, 250)">
            <ellipse rx="158" ry="205" fill="none" stroke={strokeAccent} strokeOpacity="0.34" strokeWidth="1.6" />
            <ellipse rx="124" ry="164" fill={fillPrimary} fillOpacity="0.26" stroke={strokeMain} strokeOpacity="0.2" strokeWidth="1.2" />
            <polygon points="0,-118 82,0 0,118 -82,0" fill={strokeAccent} fillOpacity="0.26" stroke={strokeAccent} strokeOpacity="0.4" strokeWidth="1.3" />
            <polygon points="0,-68 48,0 0,68 -48,0" fill={fillDeep} fillOpacity="0.54" />
            <circle r="10" fill={strokeMain} fillOpacity="0.52" />
            <line x1="-220" y1="0" x2="220" y2="0" stroke={strokeMain} strokeOpacity="0.14" strokeWidth="1" />
          </g>
        ) : (
          <g transform="translate(90, 112)">
            <ellipse rx="60" ry="86" fill="none" stroke={strokeAccent} strokeOpacity="0.68" strokeWidth="1.5" />
            <ellipse rx="46" ry="68" fill={fillPrimary} fillOpacity="0.56" stroke={strokeMain} strokeOpacity="0.38" strokeWidth="1" />
            <polygon points="0,-46 32,0 0,46 -32,0" fill={strokeAccent} fillOpacity="0.88" />
            <polygon points="0,-26 18,0 0,26 -18,0" fill={fillDeep} fillOpacity="0.92" />
            <circle r="5" fill={strokeMain} />
          </g>
        ))}

      {designId === 'amber-horizon' &&
        (isBackdrop ? (
          <g>
            <circle cx="628" cy="175" r="104" fill={strokeAccent} fillOpacity="0.32" />
            <line x1="0" y1="175" x2="800" y2="175" stroke={strokeMain} strokeOpacity="0.18" strokeWidth="1.1" />
            <path d="M 0 320 Q 210 235 450 315 T 800 260 V 500 H 0 Z" fill={fillSecondary} fillOpacity="0.28" />
            <path d="M 0 385 Q 290 295 560 390 T 800 335 V 500 H 0 Z" fill={fillPrimary} fillOpacity="0.36" />
            <path d="M 0 442 Q 240 388 530 452 T 800 408 V 500 H 0 Z" fill={fillDeep} fillOpacity="0.52" />
          </g>
        ) : (
          <g>
            <circle cx="90" cy="86" r="38" fill={strokeAccent} fillOpacity="0.92" />
            <line x1="22" y1="86" x2="158" y2="86" stroke={strokeMain} strokeOpacity="0.38" strokeWidth="1.1" />
            <path d="M 0 136 Q 52 106 104 140 T 180 120 V 240 H 0 Z" fill={fillSecondary} fillOpacity="0.68" />
            <path d="M 0 166 Q 68 134 128 172 T 180 152 V 240 H 0 Z" fill={fillPrimary} fillOpacity="0.82" />
            <path d="M 0 198 Q 58 174 124 206 T 180 190 V 240 H 0 Z" fill={fillDeep} fillOpacity="0.94" />
          </g>
        ))}

      {!isBackdrop && monogram && (
        <text
          x="90"
          y="222"
          textAnchor="middle"
          fill={palette.highlight}
          fillOpacity="0.92"
          fontFamily="Fraunces, Georgia, serif"
          fontWeight="700"
          fontSize="16"
          letterSpacing="3"
        >
          {monogram.slice(0, 2).toUpperCase()}
        </text>
      )}
    </svg>
  );
}
