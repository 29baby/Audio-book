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
import { MUSIC_CATALOG, type MusicTrack } from '../data/musicCatalog';
import type { Audiobook, BookProgress, RoomMood } from '../types/audiobook';
import {
  buildCoverCssBackground,
  buildCoverProxyUrl,
  resolveBookCoverColors,
} from '../utils/coverArt';
import { formatCleanBookTitle } from '../utils/textAndTime';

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
  noteActive?: boolean;
  noteSignal?: number;
  goalSignal?: number;
  onSelectBook?: (book: Audiobook) => void;
  onScrollToShelf?: () => void;
  onOpenImport?: () => void;
  onOpenCompanion?: () => void;
  onFocusNoteInput?: () => void;
  roomMood?: RoomMood;
}

const LEFT_WINDOW_CLIP = 'polygon(89.6% 12.8%, 93.0% 10.0%, 93.0% 55.6%, 89.6% 54.5%)';
const RIGHT_WINDOW_CLIP = 'polygon(98.35% 5.4%, 100% 3.9%, 100% 58.2%, 98.35% 57.2%)';

// Deterministic outdoor rain streaks for both glass panes (natural wind-driven spacing)
const STORM_RAIN_STREAKS: Array<{
  left: string;
  height: string;
  delay: string;
  fast: boolean;
  opacity: number;
  width: string;
}> = [
  { left: '5%', height: '20%', delay: '-0.12s', fast: true, opacity: 0.64, width: '1px' },
  { left: '12%', height: '24%', delay: '-0.48s', fast: false, opacity: 0.48, width: '1px' },
  { left: '19%', height: '18%', delay: '-0.29s', fast: true, opacity: 0.68, width: '1.2px' },
  { left: '26%', height: '23%', delay: '-0.71s', fast: false, opacity: 0.44, width: '1px' },
  { left: '33%', height: '21%', delay: '-0.05s', fast: true, opacity: 0.62, width: '1px' },
  { left: '40%', height: '26%', delay: '-0.63s', fast: false, opacity: 0.52, width: '1.2px' },
  { left: '47%', height: '19%', delay: '-0.37s', fast: true, opacity: 0.6, width: '1px' },
  { left: '54%', height: '22%', delay: '-0.84s', fast: false, opacity: 0.46, width: '1px' },
  { left: '61%', height: '25%', delay: '-0.21s', fast: true, opacity: 0.66, width: '1.2px' },
  { left: '68%', height: '18%', delay: '-0.55s', fast: false, opacity: 0.45, width: '1px' },
  { left: '75%', height: '22%', delay: '-0.14s', fast: true, opacity: 0.64, width: '1px' },
  { left: '82%', height: '24%', delay: '-0.67s', fast: false, opacity: 0.5, width: '1.2px' },
  { left: '89%', height: '19%', delay: '-0.41s', fast: true, opacity: 0.58, width: '1px' },
  { left: '95%', height: '21%', delay: '-0.25s', fast: false, opacity: 0.46, width: '1px' },
];

const STORM_GLASS_RIVULETS: Array<{
  left: string;
  height: string;
  delay: string;
}> = [
  { left: '20%', height: '16%', delay: '-1.2s' },
  { left: '52%', height: '20%', delay: '-3.6s' },
  { left: '80%', height: '14%', delay: '-2.1s' },
];

const ROOM_IMAGE_FILTER_BY_MOOD: Record<Exclude<RoomMood, 'normal'>, string> = {
  storm: 'brightness(0.56) contrast(1.13) saturate(0.66) hue-rotate(-6deg)',
};

const ROOM_VINYL_FILTER_BY_MOOD: Record<Exclude<RoomMood, 'normal'>, string> = {
  storm: 'brightness(0.62) contrast(1.12) saturate(0.76)',
};

const ROOM_SHELF_FILTER_BY_MOOD: Record<Exclude<RoomMood, 'normal'>, string> = {
  storm: 'brightness(0.52) contrast(1.12) saturate(0.72)',
};

const ROOM_FRAMES_FILTER_BY_MOOD: Record<Exclude<RoomMood, 'normal'>, string> = {
  storm: 'brightness(0.56) contrast(1.13) saturate(0.76)',
};

interface WallFrameSpec {
  trackId: string;
  title: string;
  artist: string;
  fallbackArt: string;
  fallbackGradient: string;
}

const FIREPLACE_WALL_FRAME_SPECS: WallFrameSpec[] = [
  {
    trackId: 'hit-ia-tyler-the-creator-i-think',
    title: 'I THINK',
    artist: 'Tyler, The Creator',
    fallbackArt:
      'https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/0c/06/05/0c060581-6242-6a2a-a677-20170f2cf8da/886447710180.jpg/600x600bb.jpg',
    fallbackGradient: 'linear-gradient(135deg, #f3a6b8 0%, #c85c77 100%)',
  },
  {
    trackId: 'hit-ia-james-blake-lil-yachty-run-away-from-the-rabbit',
    title: 'Run Away From The Rabbit',
    artist: 'James Blake & Lil Yachty',
    fallbackArt:
      'https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/69/22/f9/6922f922-c3cd-9e7f-e924-05930c9789a1/24UMGIM50479.rgb.jpg/600x600bb.jpg',
    fallbackGradient: 'linear-gradient(135deg, #27323f 0%, #0f1419 100%)',
  },
  {
    trackId: 'hit-ia-drake-shabang',
    title: 'Shabang',
    artist: 'Drake',
    fallbackArt:
      'https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/7f/39/61/7f396123-be56-bc11-eaab-976441808e58/26UMGIM63622.rgb.jpg/600x600bb.jpg',
    fallbackGradient: 'linear-gradient(135deg, #433a35 0%, #1c1816 100%)',
  },
  {
    trackId: 'trd-13',
    title: 'Nikes',
    artist: 'Frank Ocean',
    fallbackArt:
      'https://cdn-images.dzcdn.net/images/cover/f798a866107715dd6dc1049e498ce21f/500x500-000000-80-0-0.jpg',
    fallbackGradient: 'linear-gradient(135deg, #d7dbd7 0%, #4b5d4e 100%)',
  },
];

const SIDE_WALL_FRAME_SPECS: WallFrameSpec[] = [
  {
    trackId: 'hit-ia-earl-sweatshirt-chum',
    title: 'Chum',
    artist: 'Earl Sweatshirt',
    fallbackArt:
      'https://cdn-images.dzcdn.net/images/cover/cdb4b70aedc8e36df31a54127f5b528d/500x500-000000-80-0-0.jpg',
    fallbackGradient: 'linear-gradient(135deg, #2d2d2d 0%, #101010 100%)',
  },
  {
    trackId: 'alt-freddie-gibbs-something-to-rap-about-feat-tyler-th',
    title: 'Something to Rap About',
    artist: 'Freddie Gibbs',
    fallbackArt:
      'https://cdn-images.dzcdn.net/images/cover/7d0ded017a9ef5ee44b30367c2dbe486/500x500-000000-80-0-0.jpg',
    fallbackGradient: 'linear-gradient(135deg, #dfd7c7 0%, #241f1c 100%)',
  },
  {
    trackId: 'pop-tyler-the-creator-glitter',
    title: 'Glitter',
    artist: 'Tyler, The Creator',
    fallbackArt:
      'https://cdn-images.dzcdn.net/images/cover/a7a16b8f63b1ec0e9fbd327619966737/500x500-000000-80-0-0.jpg',
    fallbackGradient: 'linear-gradient(135deg, #f19a38 0%, #7d4714 100%)',
  },
];

function WallArtFrame({
  spec,
  track,
  cachedUrl,
  isPlayingThis,
  isBottomRow,
  isNormalMood,
  activeMood,
  shadowVariant = 'back-wall',
  onActivate,
}: {
  spec: WallFrameSpec;
  track?: MusicTrack;
  cachedUrl: string | null;
  isPlayingThis: boolean;
  isBottomRow: boolean;
  isNormalMood: boolean;
  activeMood: Exclude<RoomMood, 'normal'> | null;
  shadowVariant?: 'back-wall' | 'side-wall';
  onActivate: () => void;
}) {
  const directRemote = track?.artworkUrl || spec.fallbackArt;
  const preferredSrc = cachedUrl || directRemote;
  const [stage, setStage] = useState<'primary' | 'proxy' | 'fallback'>('primary');
  const isSideWall = shadowVariant === 'side-wall';

  useEffect(() => {
    setStage('primary');
  }, [preferredSrc]);

  const imgSrc =
    stage === 'primary'
      ? preferredSrc
      : stage === 'proxy' && /^https?:\/\//i.test(directRemote)
      ? buildCoverProxyUrl(directRemote)
      : '';

  return (
    <div className="relative aspect-square w-full">
      {/* Soft diffuse directional wall shadow (strictly left-side & crisp on side wall, diagonal down-left on back wall) */}
      <div
        aria-hidden="true"
        className={`${
          isSideWall
            ? 'folio-side-frame-wall-shadow inset-y-[2px] left-0 w-[44%] rounded-[1px] blur-[1.5px] sm:blur-[2px]'
            : 'folio-frame-wall-shadow -inset-[3%] rounded-[2px] blur-[4px] sm:blur-[7px]'
        } pointer-events-none absolute transition-[background] duration-300`}
        style={{
          transform: isSideWall ? 'translate(-4px, 0px)' : 'translate(-5px, 3.5px)',
        }}
      />

      {/* Tighter perimeter contact ambient occlusion & depth shadow cast onto the plaster wall */}
      <div
        aria-hidden="true"
        className={`${
          isSideWall ? 'folio-side-frame-wall-ao' : 'folio-frame-wall-ao'
        } pointer-events-none absolute inset-0 rounded-[1px] transition-shadow duration-300`}
      />

      <button
        type="button"
        onClick={onActivate}
        title={`${spec.title} — ${spec.artist}`}
        aria-label={`${isPlayingThis ? 'Pause' : 'Play'} ${spec.title} by ${spec.artist}`}
        aria-pressed={isPlayingThis}
        className={`group/frame relative block h-full w-full overflow-hidden rounded-[1px] cursor-pointer transition-[transform,filter,box-shadow] duration-300 hover:scale-[1.035] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1a3b2b]/80 ${
          isSideWall ? 'pointer-events-auto border-r-[2px] border-r-[#221e1a]' : ''
        } ${
          isNormalMood ? 'dark:brightness-[0.38] dark:contrast-[1.16] dark:saturate-[0.84]' : ''
        }`}
        style={{
          padding: '6.2%',
          background:
            'linear-gradient(228deg, #1b1815 0%, #0e0c0b 52%, #070606 100%)',
          boxShadow: isPlayingThis
            ? 'inset -1px 1px 0 rgba(255, 240, 216, 0.16), inset 1px -1px 0 rgba(0, 0, 0, 0.9), 0 0 0 1.5px rgba(255, 168, 76, 0.55)'
            : 'inset -1px 1px 0 rgba(255, 242, 224, 0.10), inset 1px -1px 0 rgba(0, 0, 0, 0.92), 0 0 0 0.5px rgba(0, 0, 0, 0.72)',
          filter: activeMood ? ROOM_FRAMES_FILTER_BY_MOOD[activeMood] : undefined,
        }}
      >
        {/* Sculpted mitered dark-wood moulding bevel & subtle timber sheen */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'conic-gradient(from 45deg, rgba(255, 246, 234, 0.08) 0deg, rgba(255, 246, 234, 0.05) 90deg, rgba(0, 0, 0, 0.36) 90deg, rgba(0, 0, 0, 0.48) 180deg, rgba(0, 0, 0, 0.54) 270deg, rgba(255, 246, 234, 0.04) 270deg, rgba(255, 246, 234, 0.08) 360deg)',
          }}
        />

        {/* Stepped inner dark rabbet & chamfered charcoal lip (zero white mat!) */}
        <div
          className="relative h-full w-full overflow-hidden"
          style={{
            padding: '2.4%',
            background: 'linear-gradient(225deg, #171412 0%, #090807 100%)',
            boxShadow:
              'inset -1px 1px 1.5px rgba(0, 0, 0, 0.85), inset 1px -1px 1px rgba(255, 242, 222, 0.07), 0 0 0 0.5px rgba(0, 0, 0, 0.85)',
          }}
        >
          {/* Full-bleed album artwork recessed inside the dark frame */}
          <div
            className="relative h-full w-full overflow-hidden"
            style={{
              background: spec.fallbackGradient,
            }}
          >
            {imgSrc && (
              <img
                src={imgSrc}
                alt={`${spec.title} cover art`}
                referrerPolicy="no-referrer"
                draggable={false}
                onError={() => {
                  if (stage === 'primary' && /^https?:\/\//i.test(directRemote)) {
                    setStage('proxy');
                  } else {
                    setStage('fallback');
                  }
                }}
                className="h-full w-full object-cover object-center select-none pointer-events-none"
              />
            )}

            {/* Subtle glass daylight glint across the recessed cover */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  'linear-gradient(224deg, rgba(255, 252, 245, 0.14) 0%, rgba(255, 252, 245, 0.03) 32%, transparent 54%)',
              }}
            />
          </div>
        </div>

        {/* Warm hearth firelight grazing the lower frame edge in evening/storm mode */}
        {isBottomRow && (activeMood === 'storm' || isNormalMood) && (
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-0 mix-blend-screen transition-opacity duration-300 ${
              activeMood === 'storm' ? 'opacity-100' : 'opacity-0 dark:opacity-100'
            }`}
            style={{
              background:
                'linear-gradient(0deg, rgba(255, 134, 42, 0.16) 0%, transparent 38%)',
            }}
          />
        )}

        {/* Synchronized storm lightning bounce on dark frame & glass */}
        {activeMood === 'storm' && (
          <div
            aria-hidden="true"
            className="room-anim-lightning-bounce pointer-events-none absolute inset-0 mix-blend-screen"
            style={{
              background:
                'linear-gradient(240deg, rgba(230, 244, 255, 0.36) 0%, rgba(164, 204, 248, 0.12) 36%, transparent 68%)',
            }}
          />
        )}
      </button>
    </div>
  );
}

function WindowPaneAtmosphere({
  mood,
  pane,
  clipPath,
  box,
}: {
  mood: Exclude<RoomMood, 'normal'>;
  pane: 'left' | 'right';
  clipPath: string;
  box: { left: string; top: string; width: string; height: string };
}) {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-[4] overflow-hidden"
      style={{ clipPath }}
    >
      {/* Keep outdoor trees/fence softly visible by blending atmospheric sky over glass */}
      {mood === 'storm' && (
        <>
          <div
            className="absolute mix-blend-multiply opacity-90"
            style={{
              ...box,
              background:
                'linear-gradient(180deg, #1a2531 0%, #2c3c4c 34%, #405364 68%, #526473 100%)',
            }}
          />
          <div
            className="absolute opacity-75"
            style={{
              ...box,
              background:
                'linear-gradient(180deg, rgba(22, 33, 45, 0.88) 0%, rgba(44, 59, 73, 0.72) 45%, rgba(78, 95, 110, 0.42) 82%, rgba(92, 108, 122, 0.28) 100%)',
            }}
          />
          {/* Drifting storm cloud banks scoped to the glass pane width */}
          <div className="absolute overflow-hidden" style={box}>
            <div className="room-anim-clouds flex h-[78%] w-[240%]">
              <div
                className="h-full w-1/2"
                style={{
                  background:
                    'radial-gradient(ellipse 68% 36% at 24% 22%, rgba(16, 24, 34, 0.88) 0%, transparent 72%), radial-gradient(ellipse 62% 30% at 74% 38%, rgba(28, 39, 52, 0.78) 0%, transparent 70%), radial-gradient(ellipse 58% 24% at 45% 58%, rgba(132, 152, 172, 0.28) 0%, transparent 70%)',
                }}
              />
              <div
                className="h-full w-1/2"
                style={{
                  background:
                    'radial-gradient(ellipse 68% 36% at 24% 22%, rgba(16, 24, 34, 0.88) 0%, transparent 72%), radial-gradient(ellipse 62% 30% at 74% 38%, rgba(28, 39, 52, 0.78) 0%, transparent 70%), radial-gradient(ellipse 58% 24% at 45% 58%, rgba(132, 152, 172, 0.28) 0%, transparent 70%)',
                }}
              />
            </div>
          </div>

          {/* Synchronized frequent lightning sky illumination */}
          <div
            className="room-anim-lightning-sky absolute mix-blend-screen"
            style={{
              ...box,
              background:
                'radial-gradient(ellipse 140% 85% at 62% 28%, rgba(246, 250, 255, 0.98) 0%, rgba(190, 218, 255, 0.82) 38%, rgba(118, 162, 224, 0.45) 75%, transparent 100%)',
            }}
          />

          {/* Jagged forked cloud-to-ground lightning bolts */}
          <div className="absolute overflow-hidden" style={box}>
            {pane === 'left' ? (
              <>
                <svg
                  viewBox="0 0 60 160"
                  preserveAspectRatio="none"
                  className="room-anim-lightning-bolt-a absolute inset-0 h-full w-full"
                >
                  <defs>
                    <filter id="bolt-glow-left-a" x="-40%" y="-10%" width="180%" height="120%">
                      <feGaussianBlur stdDeviation="2.2" result="blur" />
                      <feMerge>
                        <feMergeNode in="blur" />
                        <feMergeNode in="SourceGraphic" />
                      </feMerge>
                    </filter>
                  </defs>
                  <g fill="none" strokeLinecap="round" strokeLinejoin="round">
                    {/* Wide atmospheric electric glow */}
                    <path
                      d="M36 0 L30 22 L39 28 L25 56 L34 62 L21 94 L27 100 L16 146 M30 22 L17 42 L20 53 M25 56 L42 75 L46 92"
                      stroke="rgba(135, 195, 255, 0.78)"
                      strokeWidth="4.2"
                      filter="url(#bolt-glow-left-a)"
                    />
                    {/* Incandescent white-blue core */}
                    <path
                      d="M36 0 L30 22 L39 28 L25 56 L34 62 L21 94 L27 100 L16 146"
                      stroke="#f6fbff"
                      strokeWidth="1.55"
                    />
                    <path
                      d="M30 22 L17 42 L20 53 M25 56 L42 75 L46 92"
                      stroke="#dceeff"
                      strokeWidth="0.95"
                    />
                  </g>
                </svg>

                <svg
                  viewBox="0 0 60 160"
                  preserveAspectRatio="none"
                  className="room-anim-lightning-bolt-b absolute inset-0 h-full w-full"
                >
                  <g fill="none" strokeLinecap="round" strokeLinejoin="round">
                    <path
                      d="M20 0 L26 24 L18 32 L32 60 L23 68 L36 102 L29 109 L42 150 M26 24 L41 44 M32 60 L14 82 L11 98"
                      stroke="rgba(148, 204, 255, 0.76)"
                      strokeWidth="3.8"
                    />
                    <path
                      d="M20 0 L26 24 L18 32 L32 60 L23 68 L36 102 L29 109 L42 150"
                      stroke="#f6fbff"
                      strokeWidth="1.5"
                    />
                    <path
                      d="M26 24 L41 44 M32 60 L14 82 L11 98"
                      stroke="#d7ebff"
                      strokeWidth="0.9"
                    />
                  </g>
                </svg>
              </>
            ) : (
              <>
                <svg
                  viewBox="0 0 40 160"
                  preserveAspectRatio="none"
                  className="room-anim-lightning-bolt-b absolute inset-0 h-full w-full"
                >
                  <g fill="none" strokeLinecap="round" strokeLinejoin="round">
                    <path
                      d="M24 0 L18 26 L26 35 L14 68 L22 76 L11 114 L17 121 L9 154 M18 26 L8 48 M14 68 L28 91"
                      stroke="rgba(140, 198, 255, 0.78)"
                      strokeWidth="3.6"
                    />
                    <path
                      d="M24 0 L18 26 L26 35 L14 68 L22 76 L11 114 L17 121 L9 154"
                      stroke="#f5faff"
                      strokeWidth="1.45"
                    />
                    <path
                      d="M18 26 L8 48 M14 68 L28 91"
                      stroke="#d8ecff"
                      strokeWidth="0.85"
                    />
                  </g>
                </svg>

                <svg
                  viewBox="0 0 40 160"
                  preserveAspectRatio="none"
                  className="room-anim-lightning-bolt-a absolute inset-0 h-full w-full"
                >
                  <g fill="none" strokeLinecap="round" strokeLinejoin="round">
                    <path
                      d="M12 4 L19 30 L11 40 L23 72 L15 84 L26 122 M19 30 L30 52"
                      stroke="rgba(145, 200, 255, 0.72)"
                      strokeWidth="3.2"
                    />
                    <path
                      d="M12 4 L19 30 L11 40 L23 72 L15 84 L26 122"
                      stroke="#f4f9ff"
                      strokeWidth="1.35"
                    />
                    <path d="M19 30 L30 52" stroke="#d8ecff" strokeWidth="0.8" />
                  </g>
                </svg>
              </>
            )}
          </div>

          {/* Diagonal wind-driven outdoor rain streaks inside 100%-height lanes so drops reach the ground */}
          <div className="absolute overflow-hidden" style={box}>
            {STORM_RAIN_STREAKS.map((drop, i) => (
              <span
                key={`${pane}-rain-${i}`}
                className={drop.fast ? 'room-anim-rain-fast' : 'room-anim-rain-slow'}
                style={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  left: drop.left,
                  width: drop.width,
                  animationDelay: drop.delay,
                }}
              >
                <span
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    right: 0,
                    height: drop.height,
                    background: `linear-gradient(180deg, rgba(220, 236, 252, 0) 0%, rgba(220, 236, 252, ${drop.opacity}) 62%, rgba(244, 249, 255, ${Math.min(0.96, drop.opacity + 0.18)}) 100%)`,
                  }}
                />
              </span>
            ))}

            {/* Wet glass water rivulets sliding all the way down to the bottom sill */}
            {STORM_GLASS_RIVULETS.map((riv, i) => (
              <span
                key={`${pane}-riv-${i}`}
                className="room-anim-rivulet"
                style={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  left: riv.left,
                  width: '1.5px',
                  animationDelay: riv.delay,
                }}
              >
                <span
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    right: 0,
                    height: riv.height,
                    background:
                      'linear-gradient(180deg, rgba(235, 244, 255, 0) 0%, rgba(226, 238, 250, 0.36) 72%, rgba(255, 255, 255, 0.65) 100%)',
                    borderRadius: '999px',
                  }}
                />
              </span>
            ))}

            {/* Subtle rain-impact mist & wet splash shimmer right at ground level */}
            <div
              className="room-anim-ground-mist absolute inset-x-0 bottom-0 h-[9%]"
              style={{
                background:
                  'linear-gradient(0deg, rgba(202, 224, 246, 0.32) 0%, rgba(168, 198, 228, 0.12) 48%, transparent 100%)',
              }}
            />
          </div>

          {/* Subtle glass reflection sheen separating storm outside from warm room */}
          <div
            className="absolute"
            style={{
              ...box,
              background:
                'linear-gradient(112deg, rgba(220, 236, 255, 0.12) 0%, transparent 28%, transparent 74%, rgba(18, 26, 36, 0.24) 100%)',
            }}
          />
        </>
      )}
    </div>
  );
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
  noteActive = false,
  noteSignal = 0,
  goalSignal = 0,
  onSelectBook,
  onScrollToShelf,
  onOpenImport,
  onOpenCompanion,
  onFocusNoteInput,
  roomMood = 'normal',
}: ModernFireplaceRoomProps) {
  const isNormalMood = roomMood === 'normal';
  const activeMood = roomMood === 'normal' ? null : roomMood;
  const [hoveredBook, setHoveredBook] = useState<{
    title: string;
    pct: number;
    isPlaying: boolean;
  } | null>(null);
  const [musicState, setMusicState] = useState<MusicPlayerState>(() =>
    musicEngine.getState()
  );
  const roomBoxRef = useRef<HTMLDivElement | null>(null);
  const [roomWidthPx, setRoomWidthPx] = useState(1100);
  const shelfScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = roomBoxRef.current;
    if (!el || typeof window === 'undefined') return;
    const syncWidth = () => {
      const next = el.getBoundingClientRect().width;
      if (next > 0) setRoomWidthPx(next);
    };
    syncWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(syncWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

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

  useEffect(() => {
    FIREPLACE_WALL_FRAME_SPECS.forEach((spec) => {
      void ensureTrackCover(spec.trackId);
    });
    SIDE_WALL_FRAME_SPECS.forEach((spec) => {
      void ensureTrackCover(spec.trackId);
    });
  }, []);

  const { wallFrameTracks, sideWallFrameTracks } = useMemo(() => {
    const byId = new Map<string, MusicTrack>();
    for (const t of MUSIC_CATALOG) {
      byId.set(t.id, t);
    }
    return {
      wallFrameTracks: FIREPLACE_WALL_FRAME_SPECS.map((spec) => ({
        spec,
        track: byId.get(spec.trackId),
      })),
      sideWallFrameTracks: SIDE_WALL_FRAME_SPECS.map((spec) => ({
        spec,
        track: byId.get(spec.trackId),
      })),
    };
  }, []);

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
      data-room-mood={roomMood}
      className="relative mb-6 sm:mb-8 w-full overflow-hidden rounded-none border-b border-[#b8b1a3] bg-[#0d0d0d] dark:border-b-0 dark:bg-[#141715]"
    >
      {/* Keep strict 16:9 ratio matching IMG_6258_40a1f191.png (1344x756) so hearth & wall shelf align exactly across mobile and desktop widths */}
      <div
        ref={roomBoxRef}
        className="relative w-full aspect-[16/9] overflow-hidden bg-[#12100e] dark:bg-[#141715]"
      >
        {/* Room photograph: follows Light/Dark mode in Default, or natural weather/sky lighting when a mood is active */}
        <img
          src="/assets/aistudio/IMG_6258_40a1f191.png"
          alt="Modern living room with glowing fireplace and green velvet sofa"
          className={`absolute inset-0 h-full w-full object-cover object-center select-none pointer-events-none transition-[filter] duration-500 ${
            isNormalMood ? 'dark:brightness-[0.36] dark:contrast-[1.16] dark:saturate-[0.82]' : ''
          }`}
          style={activeMood ? { filter: ROOM_IMAGE_FILTER_BY_MOOD[activeMood] } : undefined}
        />

        {/* Default mode: evening shadow & warm firelight spill in Dark Mode */}
        {isNormalMood && (
          <>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 dark:opacity-100"
              style={{
                background:
                  'radial-gradient(ellipse 52% 48% at 49.3% 62%, rgba(255, 138, 42, 0.14) 0%, rgba(180, 74, 18, 0.06) 36%, rgba(10, 12, 15, 0.56) 72%, rgba(6, 8, 10, 0.78) 100%)',
              }}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 opacity-0 mix-blend-screen transition-opacity duration-300 dark:opacity-100"
              style={{
                background:
                  'radial-gradient(ellipse 36% 24% at 49.3% 69%, rgba(255, 132, 36, 0.24) 0%, rgba(255, 92, 16, 0.09) 55%, transparent 100%)',
              }}
            />
          </>
        )}

        {/* Outdoor window weather & sky effects clipped strictly to both perspective glass panes */}
        {activeMood && (
          <>
            <WindowPaneAtmosphere
              mood={activeMood}
              pane="left"
              clipPath={LEFT_WINDOW_CLIP}
              box={{ left: '89.4%', top: '9.6%', width: '3.9%', height: '46.6%' }}
            />
            <WindowPaneAtmosphere
              mood={activeMood}
              pane="right"
              clipPath={RIGHT_WINDOW_CLIP}
              box={{ left: '98.2%', top: '3.6%', width: '2.1%', height: '55.2%' }}
            />
          </>
        )}

        {/* STORM: Natural overcast shadows, cool window light spill, jamb reflections, lightning bounce, warm hearth contrast */}
        {activeMood === 'storm' && (
          <>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-[5] transition-opacity duration-500"
              style={{
                background:
                  'radial-gradient(ellipse 68% 64% at 94% 38%, rgba(112, 148, 184, 0.16) 0%, rgba(26, 40, 56, 0.34) 48%, rgba(10, 16, 24, 0.62) 100%)',
              }}
            />
            {/* Cool overcast daylight bouncing leftward across right wall, ceiling, sofa & floor */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-[5] mix-blend-screen"
              style={{
                background:
                  'linear-gradient(252deg, rgba(164, 196, 228, 0.24) 0%, rgba(118, 152, 188, 0.10) 24%, transparent 56%), radial-gradient(ellipse 32% 46% at 95% 42%, rgba(168, 202, 236, 0.18) 0%, transparent 72%)',
              }}
            />
            {/* Specular cool bounce along the three inner window jambs/reveals */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute z-[5] mix-blend-screen"
              style={{
                left: '86.2%',
                top: '11%',
                width: '1.9%',
                height: '44%',
                background:
                  'linear-gradient(90deg, transparent 0%, rgba(182, 212, 240, 0.26) 65%, rgba(208, 228, 248, 0.34) 100%)',
                filter: 'blur(2px)',
              }}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute z-[5] mix-blend-screen"
              style={{
                left: '93.1%',
                top: '7.5%',
                width: '3.0%',
                height: '49%',
                background:
                  'linear-gradient(90deg, rgba(190, 218, 244, 0.26) 0%, rgba(152, 184, 214, 0.12) 55%, rgba(206, 228, 250, 0.30) 100%)',
                filter: 'blur(2px)',
              }}
            />
            {/* Cozy warm fireplace contrast glowing richer against cool storm shadows */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-[6] mix-blend-screen"
              style={{
                background:
                  'radial-gradient(ellipse 36% 26% at 49.3% 68%, rgba(255, 134, 38, 0.28) 0%, rgba(255, 92, 16, 0.11) 52%, transparent 100%)',
              }}
            />
            {/* Synchronized rare lightning interior bounce over walls, ceiling, sofa, bookshelf & floor */}
            <div
              aria-hidden="true"
              className="room-anim-lightning-bounce pointer-events-none absolute inset-0 z-[7] mix-blend-screen"
              style={{
                background:
                  'radial-gradient(ellipse 76% 68% at 96% 36%, rgba(226, 240, 255, 0.68) 0%, rgba(164, 202, 246, 0.34) 36%, rgba(108, 152, 212, 0.12) 66%, transparent 90%), linear-gradient(248deg, rgba(212, 232, 255, 0.36) 0%, rgba(146, 188, 238, 0.12) 38%, transparent 72%)',
              }}
            />
          </>
        )}

        {/* ====================================================================
            THREE PERSPECTIVE GALLERY FRAMES ON THE LEFT SIDE WALL
            Mounted flat along the receding left wall facing the emerald chair beside the vinyl
           ==================================================================== */}
        <div
          className="pointer-events-none absolute inset-0 z-10"
          style={{
            perspective: `${Math.max(220, roomWidthPx * 0.72).toFixed(1)}px`,
            perspectiveOrigin: '50.5% 43.5%',
          }}
        >
          <div
            aria-label="Framed album covers on side wall facing the chair"
            className="pointer-events-none absolute"
            style={{
              left: '1.70%',
              top: '0%',
              width: '15.34%',
              height: '100%',
              transformOrigin: '100% 50%',
              transform: 'rotateY(89.5deg)',
            }}
          >
            <div
              className="pointer-events-none absolute flex flex-col"
              style={{
                left: '27.25%',
                top: '12.0%',
                width: '43.5%',
              }}
            >
              {sideWallFrameTracks.map(({ spec, track }, idx) => {
                void coverVersion;
                const cachedUrl = getCachedTrackCoverUrl(spec.trackId);
                const isPlayingThis = Boolean(
                  vinylActive && activeTrack?.id === spec.trackId
                );
                return (
                  <div
                    key={spec.trackId}
                    className="w-full"
                    style={idx > 0 ? { marginTop: '24%' } : undefined}
                  >
                    <WallArtFrame
                      spec={spec}
                      track={track}
                      cachedUrl={cachedUrl}
                      isPlayingThis={isPlayingThis}
                      isBottomRow={idx === sideWallFrameTracks.length - 1}
                      isNormalMood={isNormalMood}
                      activeMood={activeMood}
                      shadowVariant="side-wall"
                      onActivate={() => {
                        if (activeTrack?.id === spec.trackId) {
                          musicEngine.togglePlayPause();
                          return;
                        }
                        if (track) {
                          musicEngine.playTrack(track);
                        }
                      }}
                    />
                  </div>
                );
              })}
            </div>
          </div>
        </div>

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
            className={`group/vinyl relative isolate block h-full w-full overflow-hidden rounded-full cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1a3b2b]/70 transition-[filter,transform] duration-500 active:scale-[0.98] ${
              isNormalMood ? 'dark:brightness-[0.42] dark:contrast-[1.15] dark:saturate-[0.92]' : ''
            }`}
            style={{
              WebkitMaskImage: '-webkit-radial-gradient(white, black)',
              filter: activeMood ? ROOM_VINYL_FILTER_BY_MOOD[activeMood] : undefined,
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

              {/* Rotating pressed-vinyl bow-tie sheen */}
              <div
                aria-hidden="true"
                className={`pointer-events-none absolute inset-0 rounded-full mix-blend-screen transition-opacity duration-300 ${
                  isNormalMood ? 'dark:opacity-20' : 'opacity-30'
                }`}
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

            {/* Subtle stationary room-light edge wrap matched to outdoor mood */}
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute inset-0 rounded-full mix-blend-screen transition-opacity duration-300 ${
                isNormalMood ? 'dark:opacity-10' : 'opacity-40'
              }`}
              style={{
                background:
                  activeMood === 'storm'
                    ? 'conic-gradient(from 28deg, transparent 0deg, rgba(182, 214, 248, 0.24) 36deg, rgba(130, 174, 218, 0.08) 76deg, transparent 142deg, transparent 210deg, rgba(255, 162, 74, 0.14) 242deg, transparent 285deg, transparent 360deg)'
                    : 'conic-gradient(from 28deg, rgba(255,252,248,0.0) 0deg, rgba(255,252,246,0.15) 36deg, rgba(255,238,210,0.04) 70deg, rgba(255,255,255,0.0) 136deg, rgba(255,255,255,0.0) 204deg, rgba(255,240,218,0.07) 232deg, rgba(255,255,255,0.0) 272deg, rgba(255,255,255,0.0) 360deg)',
              }}
            />
            {activeMood === 'storm' && (
              <div
                aria-hidden="true"
                className="room-anim-lightning-bounce pointer-events-none absolute inset-0 rounded-full mix-blend-screen"
                style={{
                  background:
                    'linear-gradient(242deg, rgba(232, 244, 255, 0.56) 0%, rgba(168, 206, 250, 0.18) 34%, transparent 66%)',
                }}
              />
            )}
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute inset-0 rounded-full transition-opacity duration-300 ${
                isNormalMood ? 'dark:opacity-0' : 'opacity-45'
              }`}
              style={{
                background:
                  'linear-gradient(232deg, rgba(255,250,238,0.14) 0%, transparent 32%, transparent 66%, rgba(24, 16, 10, 0.24) 100%)',
              }}
            />
          </button>

          {/* Minimalist Intelligent Wall Tonearm (rests at 28deg when playing, parks cleanly at -6deg when paused) */}
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute -right-[11%] -top-[4%] h-[21%] w-[21%] z-20 transition-[filter] duration-500 ${
              isNormalMood ? 'dark:brightness-[0.42]' : ''
            }`}
            style={activeMood ? { filter: ROOM_VINYL_FILTER_BY_MOOD[activeMood] } : undefined}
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
            ARCHITECTURAL 2x2 GALLERY WALL FRAMES ABOVE THE FIREPLACE
            Centered squarely on the chimney breast plaster wall above the mantle
           ==================================================================== */}
        <div
          aria-label="Framed album covers above the fireplace"
          className="absolute z-10 aspect-square grid grid-cols-2 grid-rows-2 gap-[9.5%]"
          style={{
            left: '49.95%',
            top: '7.4%',
            width: '16.4%',
            transform: 'translateX(-50%)',
          }}
        >
          {wallFrameTracks.map(({ spec, track }, idx) => {
            void coverVersion;
            const cachedUrl = getCachedTrackCoverUrl(spec.trackId);
            const isPlayingThis = Boolean(
              vinylActive && activeTrack?.id === spec.trackId
            );
            return (
              <WallArtFrame
                key={spec.trackId}
                spec={spec}
                track={track}
                cachedUrl={cachedUrl}
                isPlayingThis={isPlayingThis}
                isBottomRow={idx >= 2}
                isNormalMood={isNormalMood}
                activeMood={activeMood}
                onActivate={() => {
                  if (activeTrack?.id === spec.trackId) {
                    musicEngine.togglePlayPause();
                    return;
                  }
                  if (track) {
                    musicEngine.playTrack(track);
                  }
                }}
              />
            );
          })}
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
            className={`pointer-events-none absolute -inset-[2px] rounded-[4px] blur-[5px] sm:blur-[8px] transition-opacity duration-300 ${
              isNormalMood ? 'dark:opacity-90' : ''
            }`}
            style={{
              transform: 'translate(-5px, 3px)',
              background:
                'linear-gradient(232deg, rgba(44, 37, 28, 0.06) 0%, rgba(44, 37, 28, 0.14) 52%, rgba(44, 37, 28, 0.18) 100%)',
            }}
          />
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-0 rounded-[2px] transition-opacity duration-300 ${
              isNormalMood ? 'dark:opacity-95' : ''
            }`}
            style={{
              boxShadow:
                '-12px 7px 22px -2px rgba(42, 35, 27, 0.18), -6px 4px 10px -1px rgba(42, 35, 27, 0.14), 0 8px 16px -4px rgba(40, 33, 25, 0.12), 0 0 7px 1px rgba(48, 40, 31, 0.10)',
            }}
          />

          {/* Matte white-oak cabinet body — no shiny highlights or harsh borders */}
          <div
            className={`relative flex h-full w-full flex-col overflow-hidden rounded-[1px] transition-[filter] duration-500 ${
              isNormalMood
                ? 'brightness-[0.95] contrast-[0.96] saturate-[0.88] dark:brightness-[0.27] dark:contrast-[1.14] dark:saturate-[0.78]'
                : ''
            }`}
            style={{
              backgroundColor: '#9c7850',
              border: '1px solid rgba(72, 50, 28, 0.22)',
              filter: activeMood ? ROOM_SHELF_FILTER_BY_MOOD[activeMood] : undefined,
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
                                  className="group/book relative flex items-end cursor-pointer focus-visible:outline-none shrink-0 transition-all duration-300 opacity-100 scale-100"
                                  style={{ width: maxWidthPct }}
                                >
                                  {/* Grounded soft plank contact shadow right under each book base */}
                                  <span
                                    aria-hidden="true"
                                    className="pointer-events-none absolute -bottom-[1.5px] -left-[12%] -right-[6%] h-[3.5px] rounded-full bg-[#24160a]/42 blur-[1.5px]"
                                  />
                                  {/* Matte seated hardcover book — no shiny edges */}
                                  <div
                                    className="relative aspect-[2/3] w-full overflow-hidden rounded-[0.5px] transition-transform duration-300 group-hover/book:-translate-y-[1.5px] group-hover/book:scale-[1.06] group-focus-visible/book:scale-[1.06]"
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

          {/* Gentle warm amber firelight bounce cast on the shelf's left chimney-facing edge */}
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute -inset-y-1 -left-2 right-[40%] mix-blend-screen transition-opacity duration-300 ${
              isNormalMood ? 'opacity-0 dark:opacity-100' : 'opacity-100'
            }`}
            style={{
              background:
                'radial-gradient(ellipse 68% 72% at 6% 80%, rgba(255, 136, 42, 0.28) 0%, rgba(220, 92, 24, 0.10) 46%, transparent 78%)',
              animation: 'fireHearthFlickerGlow 2.4s infinite alternate ease-in-out',
            }}
          />

          {/* Natural outdoor light reflection catching the right window-facing edge of the oak bookshelf */}
          {activeMood && (
            <>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-[55%] -right-[2px] mix-blend-screen transition-opacity duration-500"
                style={{
                  background:
                    'linear-gradient(270deg, rgba(168, 204, 240, 0.24) 0%, rgba(122, 160, 198, 0.08) 46%, transparent 100%)',
                }}
              />
              {activeMood === 'storm' && (
                <div
                  aria-hidden="true"
                  className="room-anim-lightning-bounce pointer-events-none absolute inset-0 mix-blend-screen"
                  style={{
                    background:
                      'linear-gradient(270deg, rgba(226, 242, 255, 0.42) 0%, rgba(154, 196, 244, 0.12) 48%, transparent 86%)',
                  }}
                />
              )}
            </>
          )}

          {/* Crisp non-clipped floating title label */}
          {hoveredBook && (
            <div
              role="tooltip"
              className={`pointer-events-none absolute top-full mt-1.5 sm:top-auto sm:-top-8 sm:mt-0 left-1/2 z-20 -translate-x-1/2 whitespace-nowrap rounded-lg bg-[#14261c]/95 px-2.5 py-1 text-[10px] sm:text-[11px] font-semibold text-[#fcfbf8] shadow-md ${
                isNormalMood ? 'dark:bg-[#fcfbf8]/95 dark:text-[#141f19]' : ''
              }`}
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
          className={`absolute z-[12] pointer-events-none mix-blend-screen overflow-hidden ${
            isNormalMood ? 'opacity-85 dark:opacity-100' : 'opacity-100'
          }`}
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

        {/* Foreground emerald velvet chair armrest overlay (synchronized with active room mood & lightning bounce) */}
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
            className={`absolute inset-0 h-full w-full object-cover object-center select-none pointer-events-none transition-[filter] duration-500 ${
              isNormalMood ? 'dark:brightness-[0.36] dark:contrast-[1.16] dark:saturate-[0.82]' : ''
            }`}
            style={activeMood ? { filter: ROOM_IMAGE_FILTER_BY_MOOD[activeMood] } : undefined}
          />
          {isNormalMood && (
            <div
              className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 dark:opacity-100"
              style={{
                background:
                  'radial-gradient(ellipse 52% 48% at 49.3% 62%, rgba(255, 138, 42, 0.14) 0%, rgba(180, 74, 18, 0.06) 36%, rgba(10, 12, 15, 0.56) 72%, rgba(6, 8, 10, 0.78) 100%)',
              }}
            />
          )}
          {activeMood === 'storm' && (
            <>
              <div
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    'radial-gradient(ellipse 68% 64% at 94% 38%, rgba(112, 148, 184, 0.18) 0%, rgba(20, 32, 46, 0.42) 60%, rgba(10, 16, 24, 0.62) 100%)',
                }}
              />
              <div
                className="room-anim-lightning-bounce pointer-events-none absolute inset-0 mix-blend-screen"
                style={{
                  background:
                    'linear-gradient(246deg, rgba(226, 242, 255, 0.62) 0%, rgba(152, 196, 244, 0.24) 40%, transparent 78%)',
                }}
              />
            </>
          )}
        </div>

        {/* Seamless dark-mode transition blending the bottom edge of the room into #141715 & the shelf below */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 z-[26] h-5 opacity-0 transition-opacity duration-300 dark:opacity-100"
          style={{
            background:
              'linear-gradient(to bottom, rgba(20, 23, 21, 0) 0%, rgba(20, 23, 21, 0.72) 68%, #141715 100%)',
          }}
        />
      </div>
    </section>
  );
}
