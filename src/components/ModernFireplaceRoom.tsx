import { useEffect, useMemo, useRef, useState } from 'react';
import oakGrainV from '../assets/images/oak_shelf_back_panel_1798110642325.jpg';
import oakGrainH from '../assets/images/oak_shelf_horizontal_plank_1798110643180.jpg';
import shelfEmptyBayArt from '../assets/images/shelf_empty_oak_bay_1798114776681.jpg';
import shelfTopArt from '../assets/images/shelf_top_roman_flowers_1798109993602.jpg';
import { musicEngine, type MusicPlayerState } from '../services/musicEngine';
import {
  BUILT_IN_VINYL_DISCS,
  getVinylSongSpeedDegPerSec,
  getVinylState,
  subscribeVinylState,
  type VinylCollectionState,
} from '../services/vinylDiscStore';
import {
  ensureTrackCover,
  getCachedTrackCoverUrl,
  subscribeTrackCovers,
} from '../services/musicCoverStore';
import type { Audiobook, BookProgress } from '../types/audiobook';
import {
  buildCoverCssBackground,
  buildCoverProxyUrl,
  resolveBookCoverColors,
} from '../utils/coverArt';
import { formatCleanBookTitle } from '../utils/textAndTime';
import { RoomCompanion } from './RoomCompanion';

interface ModernFireplaceRoomProps {
  books?: Audiobook[];
  progressByBookId?: Record<string, BookProgress>;
  activeBookId?: string | null;
  activeChapterIndex?: number;
  activeChapterTitle?: string;
  activeSentenceIndex?: number;
  activeCurrentTime?: number;
  isPlaying?: boolean;
  audioVolume?: number;
  sleepTimerMinutesLeft?: number;
  dailyMinutes?: number;
  dailyGoalMinutes?: number;
  isGoalReached?: boolean;
  companionVisible?: boolean;
  noteActive?: boolean;
  noteSignal?: number;
  goalSignal?: number;
  onSelectBook?: (book: Audiobook) => void;
  onScrollToShelf?: () => void;
  onOpenImport?: () => void;
  onOpenCompanion?: () => void;
  onFocusNoteInput?: () => void;
}

/**
 * Clean matte miniature book cover for the wall-mounted shelf model.
 * Uses the book's real coverUrl (with proxy fallback) or its chosen solid color / gradient
 * with no glossy overlays or site-cover images.
 */
function MiniWallBookCover({ book }: { book: Audiobook }) {
  const coverColors = resolveBookCoverColors(book);
  const rawOriginal = book.coverUrl?.trim() || '';
  const isRemoteHttp = /^https?:\/\//i.test(rawOriginal);
  const [stage, setStage] = useState<'direct' | 'proxy' | 'color'>(
    rawOriginal ? 'direct' : 'color'
  );

  useEffect(() => {
    setStage(rawOriginal ? 'direct' : 'color');
  }, [book.id, rawOriginal]);

  const src =
    stage === 'direct' && rawOriginal
      ? rawOriginal
      : stage === 'proxy' && isRemoteHttp
      ? buildCoverProxyUrl(rawOriginal)
      : '';

  const showImg = Boolean(src) && stage !== 'color';

  return (
    <div
      className="relative h-full w-full overflow-hidden"
      style={{
        background: buildCoverCssBackground(coverColors.from, coverColors.to),
      }}
    >
      {showImg ? (
        <img
          src={src}
          alt={`${book.title} cover`}
          referrerPolicy="no-referrer"
          onError={() => {
            if (stage === 'direct' && isRemoteHttp) setStage('proxy');
            else setStage('color');
          }}
          className="h-full w-full object-cover object-center select-none pointer-events-none"
        />
      ) : (
        <div
          aria-hidden="true"
          className="flex h-full w-full items-center justify-center p-1 select-none pointer-events-none"
        >
          <span
            className="h-[1px] w-[42%] opacity-40"
            style={{ backgroundColor: coverColors.accent }}
          />
        </div>
      )}
    </div>
  );
}

export function ModernFireplaceRoom({
  books = [],
  progressByBookId = {},
  activeBookId = null,
  activeChapterIndex = 0,
  activeChapterTitle,
  activeSentenceIndex,
  activeCurrentTime,
  isPlaying = false,
  audioVolume = 0.92,
  sleepTimerMinutesLeft,
  dailyMinutes = 0,
  dailyGoalMinutes = 30,
  isGoalReached = false,
  companionVisible = false,
  noteActive = false,
  noteSignal = 0,
  goalSignal = 0,
  onSelectBook,
  onScrollToShelf,
  onOpenImport,
  onOpenCompanion,
  onFocusNoteInput,
}: ModernFireplaceRoomProps) {
  const [hoveredBook, setHoveredBook] = useState<{
    title: string;
    pct: number;
    isPlaying: boolean;
  } | null>(null);
  const [musicState, setMusicState] = useState<MusicPlayerState>(() =>
    musicEngine.getState()
  );
  const shelfScrollRef = useRef<HTMLDivElement | null>(null);
  const [sissyHighlightedBookId, setSissyHighlightedBookId] = useState<string | null>(null);
  const [sissyTakenBookId, setSissyTakenBookId] = useState<string | null>(null);

  useEffect(() => {
    if (!companionVisible) {
      setSissyHighlightedBookId(null);
      setSissyTakenBookId(null);
    }
  }, [companionVisible]);

  const [vinylState, setVinylState] = useState<VinylCollectionState>(() =>
    getVinylState()
  );
  const activeVinyl = vinylState.activeDisc;

  const vinylActive = musicState.isPlaying || musicState.previewPlaying;
  const activeTrack =
    musicState.previewPlaying && musicState.previewTrack
      ? musicState.previewTrack
      : musicState.currentTrack;

  // Weighted belt-drive turntable inertia refs (unbroken silky spin, zero clock ticks)
  const vinylDiscRef = useRef<HTMLDivElement | null>(null);
  const angleRef = useRef(0);
  const velocityRef = useRef(0);
  const targetSpeedRef = useRef(0);
  const tapTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return musicEngine.subscribe(setMusicState);
  }, []);

  useEffect(() => {
    return subscribeVinylState(setVinylState);
  }, []);

  const [coverVersion, setCoverVersion] = useState(0);
  const [failedCoverUrl, setFailedCoverUrl] = useState<string | null>(null);

  useEffect(() => {
    return subscribeTrackCovers(() => setCoverVersion((v) => v + 1));
  }, []);

  const activeTrackId = activeTrack?.id ?? null;

  useEffect(() => {
    if (!activeTrackId) return;
    void ensureTrackCover(activeTrackId);
  }, [activeTrackId]);

  const rawSongCoverUrl = useMemo(() => {
    void coverVersion;
    return activeTrackId ? getCachedTrackCoverUrl(activeTrackId) : null;
  }, [activeTrackId, coverVersion]);

  const accountDefaultImageUrl = BUILT_IN_VINYL_DISCS[0]?.imageUrl;
  const rawPersonalCoverUrl =
    activeVinyl.kind === 'photo'
      ? activeVinyl.imageUrl || accountDefaultImageUrl
      : activeVinyl.builtIn
      ? undefined
      : accountDefaultImageUrl;
  const songCoverUrl =
    rawSongCoverUrl && rawSongCoverUrl !== failedCoverUrl ? rawSongCoverUrl : null;
  const displayVinylImageUrl = songCoverUrl ?? rawPersonalCoverUrl;
  const grooveDark = songCoverUrl ? 'rgba(18, 12, 8, 0.28)' : activeVinyl.grooveDark;
  const grooveLight = songCoverUrl ? 'rgba(255, 246, 224, 0.18)' : activeVinyl.grooveLight;
  const trackGapColor = songCoverUrl ? 'rgba(20, 13, 8, 0.34)' : activeVinyl.trackGapColor;
  const deadWaxFill = songCoverUrl ? 'rgba(22, 14, 8, 0.28)' : activeVinyl.deadWaxFill;

  useEffect(() => {
    targetSpeedRef.current = vinylActive
      ? getVinylSongSpeedDegPerSec(activeTrack?.id, activeTrack?.genre)
      : 0;
  }, [vinylActive, activeTrack?.id, activeTrack?.genre]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      // Smooth continuous frame delta clamped against tab sleep spikes
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const target = targetSpeedRef.current;
      // Steady weighted inertia: gentle glide up to the song's RPM, smooth coast down on pause
      const rate = target > velocityRef.current ? 1.8 : 1.35;
      const alpha = 1 - Math.exp(-rate * dt);
      velocityRef.current += (target - velocityRef.current) * alpha;

      if (target === 0 && velocityRef.current < 0.08) {
        velocityRef.current = 0;
      }

      if (velocityRef.current > 0) {
        angleRef.current = (angleRef.current + velocityRef.current * dt) % 360;
        if (vinylDiscRef.current) {
          vinylDiscRef.current.style.transform = `translate3d(0, 0, 0) rotate(${angleRef.current.toFixed(4)}deg)`;
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  useEffect(() => {
    return () => {
      if (tapTimerRef.current !== null) {
        window.clearTimeout(tapTimerRef.current);
      }
    };
  }, []);

  // Pre-compute razor-sharp concentric LP micro-grooves + exact evenly spaced track dividers
  const vinylGrooves = useMemo(() => {
    const rings: Array<{ r: number; stroke: string; width: number }> = [];
    const trackGaps = [171, 147, 123, 99];
    for (let r = 194; r >= 80; r -= 2.2) {
      if (trackGaps.some((gap) => Math.abs(r - gap) < 1.3)) continue;
      const idx = Math.round((194 - r) / 2.2);
      const isDark = idx % 2 === 0;
      rings.push({
        r,
        stroke: isDark ? grooveDark : grooveLight,
        width: isDark ? 0.65 : 0.4,
      });
    }
    for (const gap of trackGaps) {
      rings.push({ r: gap, stroke: trackGapColor, width: 1.7 });
    }
    return rings;
  }, [grooveDark, grooveLight, trackGapColor]);

  // Tonearm rests smoothly on the grooves when playing and parks cleanly off the rim when paused
  const tonearmAngleDeg = vinylActive ? 28 : -6;

  const handleVinylClick = () => {
    if (tapTimerRef.current !== null) {
      window.clearTimeout(tapTimerRef.current);
      tapTimerRef.current = null;
      // Double-tap / double-click skips cleanly to next track
      musicEngine.next();
      return;
    }
    tapTimerRef.current = window.setTimeout(() => {
      tapTimerRef.current = null;
      musicEngine.togglePlayPause();
    }, 190);
  };

  const orderedBooks = useMemo(() => {
    return [...books].sort(
      (a, b) =>
        (progressByBookId[b.id]?.lastPlayedAt ?? b.addedAt) -
        (progressByBookId[a.id]?.lastPlayedAt ?? a.addedAt)
    );
  }, [books, progressByBookId]);

  const booksPerRow = orderedBooks.length > 12 ? 5 : 4;

  const shelfRows = useMemo(() => {
    const rows: Audiobook[][] = [];
    for (let i = 0; i < orderedBooks.length; i += booksPerRow) {
      rows.push(orderedBooks.slice(i, i + booksPerRow));
    }
    // Keep at least 2 full oak bays beneath the top decor bay so the
    // wall-mounted bookcase maintains balanced proportions
    while (rows.length < 2) {
      rows.push([]);
    }
    return rows;
  }, [orderedBooks, booksPerRow]);

  const bayFlexClass =
    shelfRows.length <= 2 ? 'flex-1 min-h-0' : 'h-[34%] min-h-[16px] sm:min-h-[26px] shrink-0';

  return (
    <section
      aria-label="Modern Fireplace Living Room"
      className="relative mb-6 sm:mb-8 w-full overflow-hidden rounded-none border-b border-[#b8b1a3] bg-[#0d0d0d] dark:border-[#2c322e]"
    >
      {/* Keep strict 16:9 ratio matching IMG_6258_40a1f191.png (1344x756) so hearth & wall shelf align exactly across mobile and desktop widths */}
      <div className="relative w-full aspect-[16/9] overflow-hidden bg-[#12100e]">
        {/* Room photograph: crisp daylight in Light Mode, deeply dimmed twilight in Dark Mode */}
        <img
          src="/assets/aistudio/IMG_6258_40a1f191.png"
          alt="Modern living room with glowing fireplace and green velvet sofa"
          className="absolute inset-0 h-full w-full object-cover object-center select-none pointer-events-none transition-[filter] duration-300 dark:brightness-[0.36] dark:contrast-[1.16] dark:saturate-[0.82]"
        />

        {/* Evening shadow & window-cooling vignette in Dark Mode */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 dark:opacity-100"
          style={{
            background:
              'radial-gradient(ellipse 52% 48% at 49.3% 62%, rgba(255, 138, 42, 0.14) 0%, rgba(180, 74, 18, 0.06) 36%, rgba(10, 12, 15, 0.56) 72%, rgba(6, 8, 10, 0.78) 100%)',
          }}
        />

        {/* Warm amber firelight spill across the hearth & center living room in Dark Mode */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-0 mix-blend-screen transition-opacity duration-300 dark:opacity-100"
          style={{
            background:
              'radial-gradient(ellipse 36% 24% at 49.3% 69%, rgba(255, 132, 36, 0.24) 0%, rgba(255, 92, 16, 0.09) 55%, transparent 100%)',
          }}
        />

        {/* ====================================================================
            WALL-MOUNTED REALISTIC PICTURE-DISC VINYL RECORD PLAYER
            Centered squarely in the left alcove space (no wall contact),
            dark obsidian rim matching the black center, sharp SVG grooves,
            and smooth inertia spin
           ==================================================================== */}
        <div
          className="absolute z-10 aspect-square"
          style={{
            left: '25.9%',
            top: '30.6%',
            width: '11.4%',
            transform: 'translate(-50%, -50%)',
          }}
        >
          {/* Soft diffuse directional wall shadow matching the right-side window light (deep pure black in dark mode) */}
          <div
            aria-hidden="true"
            className="folio-vinyl-wall-shadow pointer-events-none absolute -inset-[5%] rounded-full blur-[8px] sm:blur-[13px] transition-[background] duration-300"
            style={{
              transform: 'translate(-9px, 6px)',
            }}
          />

          {/* Tighter perimeter contact ambient occlusion & depth shadow cast onto the plaster wall */}
          <div
            aria-hidden="true"
            className="folio-vinyl-wall-ao pointer-events-none absolute inset-0 rounded-full transition-shadow duration-300"
          />

          {/* Dark obsidian outer backing rim matching the black center circle */}
          <div
            aria-hidden="true"
            className="folio-vinyl-rim pointer-events-none absolute -inset-[2.4%] rounded-full transition-[background,box-shadow] duration-300"
          />

          {/* Clickable Vinyl Record Disk (#f6385c Crimson-Rose with sharp SVG grooves & black center circle) */}
          <button
            type="button"
            onClick={handleVinylClick}
            aria-label={
              musicState.currentTrack
                ? `${vinylActive ? 'Pause' : 'Play'} ${musicState.currentTrack.title} on vinyl player`
                : 'Play music on vinyl player'
            }
            aria-pressed={vinylActive}
            className="group/vinyl relative isolate block h-full w-full overflow-hidden rounded-full cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1a3b2b]/70 transition-[filter,transform] duration-200 active:scale-[0.98] dark:brightness-[0.42] dark:contrast-[1.15] dark:saturate-[0.92]"
            style={{
              WebkitMaskImage: '-webkit-radial-gradient(white, black)',
              boxShadow:
                'inset 0 0 0 1.5px rgba(10, 10, 12, 0.85), inset 1.5px -1px 3px rgba(26, 16, 10, 0.45), inset -1.5px 1px 3px rgba(255, 240, 214, 0.28)',
            }}
          >
            {/* Rotating LP Disk driven by smooth GPU-composited rAF angular inertia */}
            <div
              ref={vinylDiscRef}
              className="relative h-full w-full rounded-full will-change-transform transform-gpu"
              style={{
                transform: 'translate3d(0, 0, 0) rotate(0deg)',
                backfaceVisibility: 'hidden',
                WebkitBackfaceVisibility: 'hidden',
                background: activeVinyl.fallbackGradient,
              }}
            >
              {/* Song album cover or pressed picture-disc artwork rotating in lockstep with the grooves */}
              {displayVinylImageUrl && (
                <img
                  key={displayVinylImageUrl}
                  src={displayVinylImageUrl}
                  alt=""
                  aria-hidden="true"
                  draggable={false}
                  onError={() => {
                    if (songCoverUrl && displayVinylImageUrl === songCoverUrl) {
                      setFailedCoverUrl(songCoverUrl);
                    }
                  }}
                  className="pointer-events-none absolute inset-0 h-full w-full rounded-full object-cover object-center select-none transition-opacity duration-300"
                />
              )}

              {/* Crisp high-resolution SVG grooves + track dividers + black small center circle */}
              <svg
                viewBox="0 0 400 400"
                className="pointer-events-none relative block h-full w-full"
                aria-hidden="true"
              >
                <defs>
                  <radialGradient id="folioBlackCenterGrad" cx="42%" cy="38%" r="65%">
                    <stop offset="0%" stopColor="#2a2a2f" />
                    <stop offset="55%" stopColor="#121215" />
                    <stop offset="100%" stopColor="#070708" />
                  </radialGradient>
                </defs>

                {/* Crisp dark obsidian outer rim lip matching the black center */}
                <circle
                  cx="200"
                  cy="200"
                  r="197.5"
                  fill="none"
                  stroke="#0e0e10"
                  strokeWidth="4.5"
                />
                {/* Subtle rotating glint on the outer dark rim so the entire disc turns as one piece */}
                <path
                  d="M 200 3 A 197 197 0 0 1 322 46"
                  fill="none"
                  stroke="rgba(255, 255, 255, 0.22)"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
                <path
                  d="M 200 397 A 197 197 0 0 1 78 354"
                  fill="none"
                  stroke="rgba(255, 255, 255, 0.16)"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                />

                {/* Razor-sharp concentric LP micro-grooves & track separator bands */}
                {vinylGrooves.map((g, i) => (
                  <circle
                    key={i}
                    cx="200"
                    cy="200"
                    r={g.r}
                    fill="none"
                    stroke={g.stroke}
                    strokeWidth={g.width}
                  />
                ))}

                {/* Delicate pressed-vinyl shimmer arcs across tracks so groove rotation reads crisply */}
                <path
                  d="M 200 18 A 182 182 0 0 1 318 62"
                  fill="none"
                  stroke="rgba(255, 250, 236, 0.28)"
                  strokeWidth="1.05"
                  strokeLinecap="round"
                />
                <path
                  d="M 200 382 A 182 182 0 0 1 82 338"
                  fill="none"
                  stroke="rgba(255, 250, 236, 0.22)"
                  strokeWidth="0.95"
                  strokeLinecap="round"
                />
                <path
                  d="M 42 200 A 158 158 0 0 1 102 76"
                  fill="none"
                  stroke="rgba(255, 250, 238, 0.24)"
                  strokeWidth="0.95"
                  strokeLinecap="round"
                />
                <path
                  d="M 358 200 A 158 158 0 0 1 298 324"
                  fill="none"
                  stroke="rgba(255, 250, 238, 0.18)"
                  strokeWidth="0.9"
                  strokeLinecap="round"
                />
                <path
                  d="M 118 112 A 120 120 0 0 1 244 88"
                  fill="none"
                  stroke="rgba(20, 14, 8, 0.34)"
                  strokeWidth="1.1"
                  strokeLinecap="round"
                />
                <path
                  d="M 282 288 A 120 120 0 0 1 156 312"
                  fill="none"
                  stroke="rgba(20, 14, 8, 0.28)"
                  strokeWidth="1.0"
                  strokeLinecap="round"
                />

                {/* Smooth glossy dead-wax run-out zone right outside black center */}
                <circle
                  cx="200"
                  cy="200"
                  r="76"
                  fill={deadWaxFill}
                  stroke="rgba(16, 10, 6, 0.48)"
                  strokeWidth="1.2"
                />
                <circle
                  cx="200"
                  cy="200"
                  r="69"
                  fill="none"
                  stroke="rgba(255, 244, 218, 0.28)"
                  strokeWidth="0.65"
                />
                <path
                  d="M 152 152 A 68 68 0 0 1 232 140"
                  fill="none"
                  stroke="rgba(255, 248, 230, 0.36)"
                  strokeWidth="1.2"
                  strokeLinecap="round"
                />

                {/* Matte solid black small center circle */}
                <circle
                  cx="200"
                  cy="200"
                  r="48"
                  fill="url(#folioBlackCenterGrad)"
                  stroke="#050506"
                  strokeWidth="1.5"
                />
                {/* Crisp subtle groove ring etched inside the black center */}
                <circle
                  cx="200"
                  cy="200"
                  r="38"
                  fill="none"
                  stroke="rgba(255, 255, 255, 0.14)"
                  strokeWidth="0.9"
                />
                {/* Delicate partial highlight arc etched inside the black label so spin is unmistakable */}
                <path
                  d="M 173 173 A 38 38 0 0 1 224 171"
                  fill="none"
                  stroke="rgba(255, 255, 255, 0.32)"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                />
                {/* Minimal rotation index dot harmonized with the active vinyl disc */}
                <circle
                  cx="200"
                  cy="169"
                  r="4.2"
                  fill={activeVinyl.dotColor}
                  stroke="rgba(255, 244, 224, 0.55)"
                  strokeWidth="0.8"
                />

                {/* Tiny center spindle hole */}
                <circle
                  cx="200"
                  cy="200"
                  r="8"
                  fill="#040405"
                  stroke="rgba(255, 255, 255, 0.32)"
                  strokeWidth="1.1"
                />
              </svg>

              {/* Rotating pressed-vinyl bow-tie sheen (subtly dimmed in dark mode so it never glows) */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-full mix-blend-screen transition-opacity duration-300 dark:opacity-20"
                style={{
                  background:
                    'conic-gradient(from 12deg, rgba(255,252,244,0.0) 0deg, rgba(255,252,244,0.24) 28deg, rgba(255,232,196,0.07) 58deg, rgba(255,255,255,0.0) 96deg, rgba(255,255,255,0.0) 172deg, rgba(255,250,238,0.22) 208deg, rgba(255,228,192,0.07) 240deg, rgba(255,255,255,0.0) 282deg, rgba(255,255,255,0.0) 360deg)',
                }}
              />
              {/* Complementary soft shadow troughs moving with the disc for rich 3D groove depth */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-full mix-blend-multiply"
                style={{
                  background:
                    'conic-gradient(from 68deg, rgba(28,18,10,0.0) 0deg, rgba(28,18,10,0.18) 44deg, rgba(28,18,10,0.0) 92deg, rgba(28,18,10,0.0) 182deg, rgba(28,18,10,0.16) 226deg, rgba(28,18,10,0.0) 276deg, rgba(28,18,10,0.0) 360deg)',
                }}
              />
            </div>

            {/* Subtle stationary room-light edge wrap: dimmed in dark mode so shadow stays deep */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-full mix-blend-screen transition-opacity duration-300 dark:opacity-10"
              style={{
                background:
                  'conic-gradient(from 28deg, rgba(255,252,248,0.0) 0deg, rgba(255,252,246,0.15) 36deg, rgba(255,238,210,0.04) 70deg, rgba(255,255,255,0.0) 136deg, rgba(255,255,255,0.0) 204deg, rgba(255,240,218,0.07) 232deg, rgba(255,255,255,0.0) 272deg, rgba(255,255,255,0.0) 360deg)',
              }}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-full transition-opacity duration-300 dark:opacity-0"
              style={{
                background:
                  'linear-gradient(232deg, rgba(255,250,238,0.14) 0%, transparent 32%, transparent 66%, rgba(24, 16, 10, 0.24) 100%)',
              }}
            />
          </button>

          {/* Minimalist Intelligent Wall Tonearm (rests at 28deg when playing, parks cleanly at -6deg when paused) */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-[11%] -top-[4%] h-[21%] w-[21%] z-20 transition-[filter] duration-300 dark:brightness-[0.42]"
          >
            {/* Soft cast shadow of the pivot mount down-left */}
            <div
              className="folio-vinyl-pivot-shadow absolute -inset-[8%] rounded-full blur-[4px] sm:blur-[5px]"
              style={{
                transform: 'translate(-4px, 4px)',
              }}
            />
            {/* Matte obsidian-bronze circular pivot housing */}
            <div
              className="relative h-full w-full rounded-full"
              style={{
                background:
                  'radial-gradient(circle at 38% 34%, #d6ccc2 0%, #7d6d5e 52%, #29221d 100%)',
                boxShadow:
                  'inset 0 0.5px 1px rgba(255,250,244,0.45), -3px 2px 6px rgba(34,27,20,0.24), 0 1px 2px rgba(20,14,8,0.42)',
              }}
            >
              {/* Pivoting tonearm wand + cartridge needle */}
              <div
                className="absolute left-1/2 top-1/2 w-[14%] origin-top transition-transform duration-700 ease-out"
                style={{
                  height: '295%',
                  transform: `translateX(-50%) rotate(${tonearmAngleDeg.toFixed(1)}deg)`,
                }}
              >
                {/* Arm drop shadow onto wall/vinyl */}
                <span
                  className="folio-vinyl-arm-shadow absolute inset-0 rounded-full blur-[2px]"
                  style={{
                    transform: 'translate(-2.5px, 2.5px)',
                  }}
                />
                {/* Brushed silver-steel slender arm shaft */}
                <span
                  className="relative block h-full w-full rounded-full"
                  style={{
                    background:
                      'linear-gradient(90deg, #4b423b 0%, #f4eee8 45%, #817469 100%)',
                  }}
                />
                {/* Matte black cartridge headshell resting on the vinyl grooves */}
                <span
                  className="absolute -bottom-[6%] left-1/2 h-[17%] w-[260%] rounded-[1px] bg-[#141416]"
                  style={{
                    transform: 'translateX(-50%) rotate(16deg)',
                    boxShadow: '-2px 2px 4px rgba(28, 22, 16, 0.42)',
                  }}
                />
              </div>
              {/* Center pivot cap screw */}
              <span className="absolute inset-[28%] rounded-full bg-[#1a1816] shadow-inner" />
            </div>
          </div>
        </div>

        {/* ====================================================================
            WALL-MOUNTED SCALE MODEL OF THE MAIN OAK BOOKSHELF
            Matte white-oak cabinet nestled in the right alcove wall above the sofa
           ==================================================================== */}
        <div
          className="absolute z-10"
          style={{
            left: '64.6%',
            top: '11.2%',
            width: '17.2%',
            height: '38.8%',
          }}
          aria-label={`Wall-mounted bookshelf model (${orderedBooks.length} ${
            orderedBooks.length === 1 ? 'volume' : 'volumes'
          })`}
        >
          {/* Light directional wall shadow: windows on the right cast a soft shadow down-left, plus faint perimeter wall-contact AO */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-[2px] rounded-[4px] blur-[5px] sm:blur-[8px] transition-opacity duration-300 dark:opacity-90"
            style={{
              transform: 'translate(-5px, 3px)',
              background:
                'linear-gradient(232deg, rgba(44, 37, 28, 0.06) 0%, rgba(44, 37, 28, 0.14) 52%, rgba(44, 37, 28, 0.18) 100%)',
            }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-[2px] transition-opacity duration-300 dark:opacity-95"
            style={{
              boxShadow:
                '-12px 7px 22px -2px rgba(42, 35, 27, 0.18), -6px 4px 10px -1px rgba(42, 35, 27, 0.14), 0 8px 16px -4px rgba(40, 33, 25, 0.12), 0 0 7px 1px rgba(48, 40, 31, 0.10)',
            }}
          />

          {/* Matte white-oak cabinet body — no shiny highlights or harsh borders */}
          <div
            className="relative flex h-full w-full flex-col overflow-hidden rounded-[1px] brightness-[0.95] contrast-[0.96] saturate-[0.88] transition-[filter] duration-300 dark:brightness-[0.27] dark:contrast-[1.14] dark:saturate-[0.78]"
            style={{
              backgroundColor: '#9c7850',
              border: '1px solid rgba(72, 50, 28, 0.22)',
            }}
          >
            {/* Matte Top Oak Rail (click to jump straight to the full Bookshelf below) */}
            <button
              type="button"
              onClick={onScrollToShelf}
              title="View full Bookshelf"
              aria-label="Scroll to main Bookshelf"
              className="relative h-[5.2%] min-h-[4px] w-full shrink-0 cursor-pointer focus-visible:outline-none"
              style={{
                backgroundColor: '#9e7a52',
                backgroundImage: `linear-gradient(180deg, rgba(66, 44, 22, 0.06) 0%, rgba(56, 36, 18, 0.16) 100%), url("${oakGrainH}")`,
                backgroundSize: '100% 100%, cover',
                backgroundPosition: 'center, center',
              }}
            />

            {/* Cabinet Interior Shell: Left Stile + Recessed Bays + Right Stile */}
            <div className="relative flex min-h-0 flex-1 w-full">
              {/* Left Matte Vertical Oak Stile */}
              <div
                aria-hidden="true"
                className="relative h-full w-[3.8%] min-w-[2.5px] shrink-0"
                style={{
                  backgroundColor: '#96724a',
                  backgroundImage: `linear-gradient(90deg, rgba(54, 35, 18, 0.10) 0%, rgba(54, 35, 18, 0.18) 100%), url("${oakGrainV}")`,
                  backgroundSize: '100% 100%, cover',
                  backgroundPosition: 'center, center',
                }}
              />

              {/* Recessed Shelf Bays — scrollable without visible scrollbar when user has many books */}
              <div
                ref={shelfScrollRef}
                className="relative flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden bg-[#9a754c]"
                style={{ scrollbarWidth: 'none' }}
                onClick={(e) => {
                  if (e.target === e.currentTarget) {
                    if (orderedBooks.length === 0 && onOpenImport) onOpenImport();
                    else onScrollToShelf?.();
                  }
                }}
              >
                {/* TOP DECOR BAY — exact scale model of shelfTopArt (flowers & Roman sculptures, clean wall) */}
                <div className="relative flex-[1.06] min-h-[16px] sm:min-h-[24px] w-full overflow-hidden bg-[#ab8356]">
                  <img
                    src={shelfTopArt}
                    alt="Miniature oak top shelf holding jars of flowers and carved stone sculptures"
                    referrerPolicy="no-referrer"
                    className="pointer-events-none absolute inset-0 h-full w-full scale-[1.15] object-cover object-[49.5%_80%] select-none"
                  />
                  {/* Soft light recess shadow inside the bay */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0"
                    style={{
                      background:
                        'linear-gradient(180deg, rgba(38, 24, 12, 0.16) 0%, transparent 24%, transparent 82%, rgba(38, 24, 12, 0.06) 100%), linear-gradient(90deg, transparent 58%, rgba(38, 24, 12, 0.12) 100%)',
                    }}
                  />
                </div>

                {/* Matte Horizontal Shelf Lip under Top Bay */}
                <div
                  aria-hidden="true"
                  className="relative h-[2px] sm:h-[3.5px] lg:h-[4px] w-full shrink-0"
                  style={{
                    backgroundColor: '#9c7850',
                    backgroundImage: `linear-gradient(180deg, rgba(64, 42, 22, 0.06) 0%, rgba(48, 30, 14, 0.20) 100%), url("${oakGrainH}")`,
                    backgroundSize: '100% 100%, cover',
                    backgroundPosition: 'center, center',
                  }}
                />

                {/* BOOK BAYS — all main library books seated flush on the oak plank like the decors above */}
                {shelfRows.map((row, rowIdx) => (
                  <div key={`room-shelf-${rowIdx}`} className={`flex flex-col ${bayFlexClass}`}>
                    <div
                      className="relative flex-1 min-h-0 w-full overflow-hidden bg-[#ab8356]"
                      onClick={() => {
                        if (row.length === 0) {
                          if (orderedBooks.length === 0 && onOpenImport) onOpenImport();
                          else onScrollToShelf?.();
                        }
                      }}
                    >
                      <img
                        src={shelfEmptyBayArt}
                        alt=""
                        aria-hidden="true"
                        referrerPolicy="no-referrer"
                        className="pointer-events-none absolute inset-0 h-full w-full scale-[1.15] object-cover object-[49.5%_80%] select-none"
                      />
                      {/* Soft light recess shadow inside the bay */}
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0"
                        style={{
                          background:
                            'linear-gradient(180deg, rgba(38, 24, 12, 0.18) 0%, transparent 24%, transparent 82%, rgba(38, 24, 12, 0.06) 100%), linear-gradient(90deg, transparent 58%, rgba(38, 24, 12, 0.14) 100%)',
                        }}
                      />

                      {row.length > 0 && (
                        /* Height-relative bottom offset seats every book squarely on the flat oak plank surface matching the decors above */
                        <div className="absolute inset-x-[7.5%] top-[8%] bottom-[4.5%] z-10 flex items-end justify-center">
                          <div
                            className="flex h-full w-full items-end justify-center"
                            style={{ gap: orderedBooks.length > 12 ? '5%' : '6.5%' }}
                          >
                            {row.map((book) => {
                              const prog = progressByBookId[book.id];
                              const pct = prog ? Math.round(prog.completionRatio * 100) : 0;
                              const isThisPlaying = activeBookId === book.id && isPlaying;
                              const cleanTitle = formatCleanBookTitle(book.title, book.author);
                              const maxWidthPct =
                                booksPerRow === 5 ? '16.5%' : '19.5%';

                                const isTakenBySissy = sissyTakenBookId === book.id;

                                return (
                                <button
                                  key={book.id}
                                  type="button"
                                  data-room-book-id={book.id}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onSelectBook?.(book);
                                  }}
                                  onMouseEnter={() =>
                                    setHoveredBook({
                                      title: cleanTitle,
                                      pct,
                                      isPlaying: isThisPlaying,
                                    })
                                  }
                                  onMouseLeave={() => setHoveredBook(null)}
                                  onFocus={() =>
                                    setHoveredBook({
                                      title: cleanTitle,
                                      pct,
                                      isPlaying: isThisPlaying,
                                    })
                                  }
                                  onBlur={() => setHoveredBook(null)}
                                  aria-label={`Open ${cleanTitle} from wall shelf`}
                                  className={`group/book relative flex items-end cursor-pointer focus-visible:outline-none shrink-0 transition-all duration-300 ${
                                    isTakenBySissy ? 'opacity-0 scale-75 pointer-events-none' : 'opacity-100 scale-100'
                                  }`}
                                  style={{ width: maxWidthPct }}
                                >
                                  {/* Grounded soft plank contact shadow right under each book base */}
                                  <span
                                    aria-hidden="true"
                                    className="pointer-events-none absolute -bottom-[1.5px] -left-[12%] -right-[6%] h-[3.5px] rounded-full bg-[#24160a]/42 blur-[1.5px]"
                                  />
                                  {/* Matte seated hardcover book — no shiny edges */}
                                  <div
                                    className={`relative aspect-[2/3] w-full overflow-hidden rounded-[0.5px] transition-transform duration-300 group-hover/book:-translate-y-[1.5px] group-hover/book:scale-[1.06] group-focus-visible/book:scale-[1.06] ${
                                      sissyHighlightedBookId === book.id
                                        ? '-translate-y-[4px] scale-[1.14] ring-2 ring-[#fff6d6]'
                                        : ''
                                    }`}
                                    style={{
                                      boxShadow:
                                        '-2px 1px 3px rgba(34, 22, 11, 0.24), 0 1px 1.5px rgba(34, 22, 11, 0.20)',
                                    }}
                                  >
                                    <MiniWallBookCover book={book} />
                                    {/* Very subtle matte ambient crease along the left binding */}
                                    <span
                                      aria-hidden="true"
                                      className="pointer-events-none absolute inset-y-0 left-0 w-[10%]"
                                      style={{
                                        background:
                                          'linear-gradient(90deg, rgba(24,16,8,0.18) 0%, transparent 100%)',
                                      }}
                                    />
                                    {/* Tiny bookmark ribbon for active/in-progress books */}
                                    {(pct > 0 || isThisPlaying) && (
                                      <span
                                        aria-hidden="true"
                                        className="absolute right-[12%] top-0 h-[19%] w-[11%] bg-[#1a3b2b]"
                                        style={{
                                          clipPath:
                                            'polygon(0 0, 100% 0, 100% 100%, 50% 72%, 0 100%)',
                                        }}
                                      />
                                    )}
                                    {/* Muted bottom progress line (kept dark/matte so book base stays grounded on oak) */}
                                    {pct > 0 && (
                                      <span
                                        aria-hidden="true"
                                        className="absolute inset-x-0 bottom-0 h-[1px] bg-black/45"
                                      >
                                        <span
                                          className="block h-full bg-[#9eb3a2]/80"
                                          style={{ width: `${pct}%` }}
                                        />
                                      </span>
                                    )}
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Matte Horizontal Shelf Lip */}
                    {rowIdx < shelfRows.length - 1 && (
                      <div
                        aria-hidden="true"
                        className="relative h-[2px] sm:h-[3.5px] lg:h-[4px] w-full shrink-0"
                        style={{
                          backgroundColor: '#9c7850',
                          backgroundImage: `linear-gradient(180deg, rgba(64, 42, 22, 0.06) 0%, rgba(48, 30, 14, 0.20) 100%), url("${oakGrainH}")`,
                          backgroundSize: '100% 100%, cover',
                          backgroundPosition: 'center, center',
                        }}
                      />
                    )}
                  </div>
                ))}
              </div>

              {/* Right Matte Vertical Oak Stile */}
              <div
                aria-hidden="true"
                className="relative h-full w-[3.8%] min-w-[2.5px] shrink-0"
                style={{
                  backgroundColor: '#9c7850',
                  backgroundImage: `linear-gradient(90deg, rgba(50, 32, 14, 0.18) 0%, rgba(50, 32, 14, 0.04) 100%), url("${oakGrainV}")`,
                  backgroundSize: '100% 100%, cover',
                  backgroundPosition: 'center, center',
                }}
              />
            </div>

            {/* Matte Bottom Oak Sill */}
            <button
              type="button"
              onClick={onScrollToShelf}
              aria-label="Scroll to main Bookshelf"
              className="relative h-[4.5%] min-h-[4px] w-full shrink-0 cursor-pointer focus-visible:outline-none"
              style={{
                backgroundColor: '#96724a',
                backgroundImage: `linear-gradient(180deg, rgba(60, 40, 20, 0.06) 0%, rgba(46, 28, 12, 0.22) 100%), url("${oakGrainH}")`,
                backgroundSize: '100% 100%, cover',
                backgroundPosition: 'center, center',
              }}
            />
          </div>

          {/* Gentle evening warm amber firelight bounce cast on the shelf's left chimney-facing edge */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-y-1 -left-2 right-[40%] opacity-0 mix-blend-screen transition-opacity duration-300 dark:opacity-100"
            style={{
              background:
                'radial-gradient(ellipse 68% 72% at 6% 80%, rgba(255, 136, 42, 0.20) 0%, rgba(220, 92, 24, 0.06) 44%, transparent 76%)',
              animation: 'fireHearthFlickerGlow 2.4s infinite alternate ease-in-out',
            }}
          />

          {/* Crisp non-clipped floating title label */}
          {hoveredBook && (
            <div
              role="tooltip"
              className="pointer-events-none absolute top-full mt-1.5 sm:top-auto sm:-top-8 sm:mt-0 left-1/2 z-20 -translate-x-1/2 whitespace-nowrap rounded-lg bg-[#14261c]/95 px-2.5 py-1 text-[10px] sm:text-[11px] font-semibold text-[#fcfbf8] shadow-md dark:bg-[#fcfbf8]/95 dark:text-[#141f19]"
            >
              {hoveredBook.title}
              {hoveredBook.isPlaying
                ? ' · Playing'
                : hoveredBook.pct > 0
                ? ` · ${hoveredBook.pct}%`
                : ''}
            </div>
          )}
        </div>

        {/* THE FIREPLACE EFFECT: Positioned right over the fireplace hearth in the image */}
        <div
          className="absolute pointer-events-none mix-blend-screen opacity-85 dark:opacity-100 overflow-hidden"
          style={{
            left: '49.3%',
            top: '57.5%',
            width: '11.5%',
            height: '11%',
            transform: 'translate(-50%, -50%)',
          }}
          aria-hidden="true"
        >
          {/* Dynamic flickering fire glow layer */}
          <div
            className="absolute bottom-0 left-[10%] right-[10%] h-[90%]"
            style={{
              background:
                'radial-gradient(circle at bottom, rgba(255, 120, 10, 0.8) 10%, rgba(255, 60, 0, 0.4) 40%, rgba(255, 30, 0, 0) 80%)',
              filter: 'blur(8px)',
              animation: 'fireHearthFlickerGlow 1.4s infinite alternate ease-in-out',
            }}
          />

          {/* Rising moving embers & flame sparks inside the firebox */}
          <div
            className="absolute bottom-[5%] rounded-full"
            style={{
              left: '20%',
              width: '4px',
              height: '4px',
              background: '#ffaa33',
              boxShadow: '0 0 8px #ff5500',
              animation: 'fireHearthRiseEmber 2.2s infinite ease-out',
            }}
          />
          <div
            className="absolute bottom-[5%] rounded-full"
            style={{
              left: '35%',
              width: '5px',
              height: '5px',
              background: '#ffaa33',
              boxShadow: '0 0 8px #ff5500',
              animation: 'fireHearthRiseEmber 1.8s infinite ease-out 0.4s',
            }}
          />
          <div
            className="absolute bottom-[5%] rounded-full"
            style={{
              left: '55%',
              width: '3px',
              height: '3px',
              background: '#ffaa33',
              boxShadow: '0 0 8px #ff5500',
              animation: 'fireHearthRiseEmber 2.5s infinite ease-out 0.8s',
            }}
          />
          <div
            className="absolute bottom-[5%] rounded-full"
            style={{
              left: '68%',
              width: '4px',
              height: '4px',
              background: '#ffaa33',
              boxShadow: '0 0 8px #ff5500',
              animation: 'fireHearthRiseEmber 2s infinite ease-out 1.2s',
            }}
          />
          <div
            className="absolute bottom-[5%] rounded-full"
            style={{
              left: '45%',
              width: '6px',
              height: '5px',
              background: '#ffaa33',
              boxShadow: '0 0 8px #ff5500',
              animation: 'fireHearthRiseEmber 1.5s infinite ease-out 0.2s',
            }}
          />
        </div>

        {/* Sissy — default OFF until switched ON in header, sits inside the green chair */}
        {companionVisible && (
          <RoomCompanion
            isReading={isPlaying}
            isMusicPlaying={vinylActive}
            activeBook={
              activeBookId
                ? orderedBooks.find((b) => b.id === activeBookId) ?? null
                : null
            }
            activeBookId={activeBookId}
            availableBooks={orderedBooks}
            activeChapterIndex={activeChapterIndex}
            activeChapterTitle={activeChapterTitle}
            activeSentenceIndex={activeSentenceIndex}
            activeCurrentTime={activeCurrentTime}
            audioVolume={audioVolume}
            sleepTimerMinutesLeft={sleepTimerMinutesLeft}
            dailyMinutes={dailyMinutes}
            dailyGoalMinutes={dailyGoalMinutes}
            isGoalReached={isGoalReached}
            shelfScrollRef={shelfScrollRef}
            onHighlightBook={setSissyHighlightedBookId}
            onTakeBook={setSissyTakenBookId}
            onOpenCompanion={onOpenCompanion}
            onFocusNoteInput={onFocusNoteInput}
            noteActive={noteActive}
            noteSignal={noteSignal}
            goalSignal={goalSignal}
            visible={companionVisible}
          />
        )}

        {/* Foreground emerald velvet chair armrest ("handle") overlay so companion visibly sits inside the chair */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-[25] select-none"
          style={{
            clipPath:
              'polygon(81.6% 69.2%, 83.2% 66.8%, 87.2% 66.0%, 94.5% 66.3%, 100% 67.5%, 100% 98.5%, 83.2% 98.5%, 81.6% 82.5%, 81.2% 74.5%)',
          }}
        >
          <img
            src="/assets/aistudio/IMG_6258_40a1f191.png"
            alt=""
            className="absolute inset-0 h-full w-full object-cover object-center select-none pointer-events-none transition-[filter] duration-300 dark:brightness-[0.36] dark:contrast-[1.16] dark:saturate-[0.82]"
          />
          <div
            className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 dark:opacity-100"
            style={{
              background:
                'radial-gradient(ellipse 52% 48% at 49.3% 62%, rgba(255, 138, 42, 0.14) 0%, rgba(180, 74, 18, 0.06) 36%, rgba(10, 12, 15, 0.56) 72%, rgba(6, 8, 10, 0.78) 100%)',
            }}
          />
        </div>
      </div>
    </section>
  );
}
