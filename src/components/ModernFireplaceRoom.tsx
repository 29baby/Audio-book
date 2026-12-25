import { useEffect, useMemo, useState } from 'react';
import oakGrainV from '../assets/images/oak_shelf_back_panel_1798110642325.jpg';
import oakGrainH from '../assets/images/oak_shelf_horizontal_plank_1798110643180.jpg';
import shelfEmptyBayArt from '../assets/images/shelf_empty_oak_bay_1798114776681.jpg';
import shelfTopArt from '../assets/images/shelf_top_roman_flowers_1798109993602.jpg';
import type { Audiobook, BookProgress } from '../types/audiobook';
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
  isPlaying?: boolean;
  onSelectBook?: (book: Audiobook) => void;
  onScrollToShelf?: () => void;
  onOpenImport?: () => void;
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
  isPlaying = false,
  onSelectBook,
  onScrollToShelf,
  onOpenImport,
}: ModernFireplaceRoomProps) {
  const [hoveredBook, setHoveredBook] = useState<{
    title: string;
    pct: number;
    isPlaying: boolean;
  } | null>(null);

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
                                  className="group/book relative flex items-end cursor-pointer focus-visible:outline-none shrink-0"
                                  style={{ width: maxWidthPct }}
                                >
                                  {/* Grounded soft plank contact shadow right under each book base */}
                                  <span
                                    aria-hidden="true"
                                    className="pointer-events-none absolute -bottom-[1.5px] -left-[12%] -right-[6%] h-[3.5px] rounded-full bg-[#24160a]/42 blur-[1.5px]"
                                  />
                                  {/* Matte seated hardcover book — no shiny edges */}
                                  <div
                                    className="relative aspect-[2/3] w-full overflow-hidden rounded-[0.5px] transition-transform duration-150 group-hover/book:-translate-y-[1.5px] group-hover/book:scale-[1.06] group-focus-visible/book:scale-[1.06]"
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
      </div>
    </section>
  );
}
