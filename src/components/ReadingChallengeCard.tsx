import React, { useMemo, useState } from 'react';
import {
  ChevronRight,
  Info,
  Minus,
  Plus,
  Share,
  Check,
  BookOpen,
} from 'lucide-react';
import type { Audiobook, BookProgress } from '../types/audiobook';
import { resolveBookCoverColors } from '../utils/coverArt';
import { formatCleanBookTitle } from '../utils/textAndTime';

interface ReadingChallengeCardProps {
  userId: string;
  books: Audiobook[];
  progressByBookId: Record<string, BookProgress>;
  onOpenBook?: (book: Audiobook) => void;
  onMarkBookFinished?: (bookId: string) => void;
  onShowToast: (message: string) => void;
}

const MONTH_LABELS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const DEFAULT_YEARLY_GOAL = 15;
const GOAL_PRESETS = [12, 15, 24, 36, 52];

function loadSavedGoal(userId: string, year: number): number {
  if (typeof window === 'undefined') return DEFAULT_YEARLY_GOAL;
  try {
    const raw = window.localStorage.getItem(`folio_reading_goal_${userId}_${year}`);
    if (!raw) return DEFAULT_YEARLY_GOAL;
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 500) {
      return parsed;
    }
  } catch {
    // Ignore storage access errors
  }
  return DEFAULT_YEARLY_GOAL;
}

function saveGoal(userId: string, year: number, goal: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`folio_reading_goal_${userId}_${year}`, String(goal));
  } catch {
    // Ignore storage access errors
  }
}

function getDaysLeftInYear(year: number): number {
  const now = new Date();
  const currentYear = now.getFullYear();
  if (year < currentYear) return 0;
  if (year > currentYear) {
    const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return isLeap ? 366 : 365;
  }
  const endOfYear = new Date(year, 11, 31);
  const startOfToday = new Date(year, now.getMonth(), now.getDate());
  const diffMs = endOfYear.getTime() - startOfToday.getTime();
  return Math.max(0, Math.round(diffMs / 86_400_000));
}

interface FinishedBookEntry {
  book: Audiobook;
  progress: BookProgress;
  finishedAtMs: number;
  monthIndex: number;
  year: number;
}

function MiniCoverSpine({
  book,
  onClick,
}: {
  book: Audiobook;
  onClick?: () => void;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const colors = resolveBookCoverColors(book);
  const cleanTitle = formatCleanBookTitle(book.title, book.author);
  const hasImage = Boolean(book.coverUrl && !imgFailed);

  return (
    <button
      type="button"
      onClick={onClick}
      title={`${cleanTitle}${book.author ? ` — ${book.author}` : ''}`}
      aria-label={`Open ${cleanTitle}`}
      className="group/cover relative h-full shrink-0 overflow-hidden rounded-[2px] border border-black/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 cursor-pointer transition-transform duration-150 hover:z-10 hover:scale-[1.06]"
      style={{
        aspectRatio: '2 / 3',
        background: colors.isSolid
          ? colors.from
          : `linear-gradient(155deg, ${colors.from} 0%, ${colors.to} 100%)`,
      }}
    >
      {hasImage ? (
        <img
          src={book.coverUrl}
          alt={cleanTitle}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setImgFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <span
          className="flex h-full w-full flex-col items-center justify-center px-0.5 text-center leading-[1.05]"
          style={{ color: colors.textColor }}
        >
          <span className="font-display text-[8px] font-semibold uppercase tracking-tight line-clamp-3">
            {cleanTitle.slice(0, 12)}
          </span>
        </span>
      )}
    </button>
  );
}

function BadgeOpenBookIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 36"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M32 10.5C26.5 6.8 18.2 5.8 9.2 7.5L4.5 28.5C14.2 26.8 23.4 27.6 32 32.5C40.6 27.6 49.8 26.8 59.5 28.5L54.8 7.5C45.8 5.8 37.5 6.8 32 10.5Z"
        fill="#ECEFF9"
      />
      <path
        d="M32 10.5V32.5C23.4 27.6 14.2 26.8 4.5 28.5L4.8 31.4C14.3 29.7 23.4 30.6 32 35C40.6 30.6 49.7 29.7 59.2 31.4L59.5 28.5C49.8 26.8 40.6 27.6 32 32.5Z"
        fill="#C9D1EA"
      />
    </svg>
  );
}

export function ReadingChallengeCard({
  userId,
  books,
  progressByBookId,
  onOpenBook,
  onMarkBookFinished,
  onShowToast,
}: ReadingChallengeCardProps) {
  const currentYear = new Date().getFullYear();
  const [selectedYear, setSelectedYear] = useState(currentYear);
  const [goal, setGoal] = useState(() => loadSavedGoal(userId, currentYear));
  const [showDetails, setShowDetails] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [selectedMonthIdx, setSelectedMonthIdx] = useState<number | null>(null);
  const [copiedShare, setCopiedShare] = useState(false);

  const handleChangeYear = (nextYear: number) => {
    setSelectedYear(nextYear);
    setGoal(loadSavedGoal(userId, nextYear));
    setSelectedMonthIdx(null);
  };

  const handleUpdateGoal = (nextGoal: number) => {
    const clamped = Math.max(1, Math.min(500, Math.round(nextGoal) || 1));
    setGoal(clamped);
    saveGoal(userId, selectedYear, clamped);
  };

  const { allFinished, availableYears } = useMemo(() => {
    const entries: FinishedBookEntry[] = [];
    const yearsSet = new Set<number>([currentYear]);

    for (const book of books) {
      const prog = progressByBookId[book.id];
      if (!prog) continue;
      if (!prog.finished && prog.completionRatio < 0.995) continue;

      const rawTs = prog.lastPlayedAt > 0 ? prog.lastPlayedAt : book.addedAt;
      const dt = new Date(rawTs);
      const validDt = Number.isNaN(dt.getTime()) ? new Date() : dt;
      const yr = validDt.getFullYear();
      yearsSet.add(yr);
      entries.push({
        book,
        progress: prog,
        finishedAtMs: validDt.getTime(),
        monthIndex: validDt.getMonth(),
        year: yr,
      });
    }

    entries.sort((a, b) => a.finishedAtMs - b.finishedAtMs);
    const years = Array.from(yearsSet).sort((a, b) => b - a);
    return { allFinished: entries, availableYears: years };
  }, [books, progressByBookId, currentYear]);

  const yearFinished = useMemo(
    () => allFinished.filter((e) => e.year === selectedYear),
    [allFinished, selectedYear]
  );

  const finishedByMonth = useMemo(() => {
    const buckets: FinishedBookEntry[][] = Array.from({ length: 12 }, () => []);
    for (const entry of yearFinished) {
      buckets[entry.monthIndex].push(entry);
    }
    return buckets;
  }, [yearFinished]);

  const unfinishedBooks = useMemo(() => {
    return books.filter((book) => {
      const prog = progressByBookId[book.id];
      return !prog || (!prog.finished && prog.completionRatio < 0.995);
    });
  }, [books, progressByBookId]);

  const finishedCount = yearFinished.length;
  const daysLeft = getDaysLeftInYear(selectedYear);
  const rawPct = goal > 0 ? Math.round((finishedCount / goal) * 100) : 0;
  const barWidthPct = Math.min(100, Math.max(0, rawPct));
  const goalReached = finishedCount >= goal && goal > 0;

  const statusLine = useMemo(() => {
    if (goalReached) {
      return "Congrats! You've reached your goal.";
    }
    if (finishedCount === 0) {
      return `Finish ${goal} ${goal === 1 ? 'book' : 'books'} this year to complete your challenge.`;
    }
    const remaining = goal - finishedCount;
    return `${remaining} more ${remaining === 1 ? 'book' : 'books'} to reach your goal.`;
  }, [finishedCount, goal, goalReached]);

  const maxMonthCount = useMemo(
    () => finishedByMonth.reduce((max, list) => Math.max(max, list.length), 0),
    [finishedByMonth]
  );

  const { scaleMax, ticks } = useMemo(() => {
    const baseMax = Math.max(25, Math.ceil(maxMonthCount / 5) * 5);
    const step = baseMax <= 25 ? 5 : baseMax <= 50 ? 10 : Math.ceil(baseMax / 5 / 5) * 5;
    const tickList: number[] = [];
    for (let t = 0; t <= baseMax; t += step) {
      tickList.push(t);
    }
    if (tickList[tickList.length - 1] !== baseMax) {
      tickList.push(baseMax);
    }
    return { scaleMax: baseMax, ticks: tickList };
  }, [maxMonthCount]);

  const elapsedMonths = useMemo(() => {
    if (selectedYear < currentYear) return 12;
    if (selectedYear > currentYear) return 1;
    return Math.max(1, new Date().getMonth() + 1);
  }, [currentYear, selectedYear]);

  const avgPerMonth = (finishedCount / elapsedMonths).toFixed(1);

  const handleShare = async () => {
    const summary = `${selectedYear} Reading Challenge — ${finishedCount} of ${goal} books read (${rawPct}%) · ${daysLeft} days left on Folio.`;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(summary);
      }
      setCopiedShare(true);
      onShowToast('Reading challenge summary copied');
      window.setTimeout(() => setCopiedShare(false), 1800);
    } catch {
      onShowToast(summary);
    }
  };

  const selectedMonthBooks =
    selectedMonthIdx !== null ? finishedByMonth[selectedMonthIdx] : [];

  return (
    <section
      aria-label="Reading Challenge"
      className="overflow-hidden rounded-2xl border border-white/10 text-[#faf8f5] shadow-[0_14px_34px_-16px_rgba(24,12,48,0.55)]"
      style={{
        background:
          'linear-gradient(178deg, #121216 0%, #161522 28%, #3c1e78 46%, #5f2fa3 76%, #6a36b0 100%)',
      }}
    >
      {/* Top Half: Reading Challenge Summary (Image 1) */}
      <div className="px-5 pt-6 pb-5 sm:px-7 sm:pt-7 sm:pb-6">
        <div className="flex items-center gap-4 sm:gap-5">
          {/* Royal Indigo Year Badge */}
          <div className="flex h-[82px] w-[82px] sm:h-[94px] sm:w-[94px] shrink-0 flex-col items-center justify-center rounded-xl bg-[#3c4eb8] px-2 pt-1.5 pb-2 shadow-[0_6px_18px_-8px_rgba(60,78,184,0.7)]">
            <span className="font-display text-[22px] sm:text-[26px] font-bold leading-none tracking-tight text-white tabular-nums">
              {selectedYear}
            </span>
            <BadgeOpenBookIcon className="mt-1.5 h-7 w-12 sm:h-8 sm:w-14" />
          </div>

          <div className="min-w-0 flex-1">
            <h2 className="font-display text-[26px] sm:text-[34px] font-semibold leading-[1.08] tracking-[-0.02em] text-white">
              Reading Challenge
            </h2>
            <p className="mt-1.5 text-sm sm:text-base font-normal text-white/85">
              {statusLine}
            </p>
          </div>
        </div>

        {/* Count line & Progress Bar */}
        <div className="mt-5 sm:mt-6 space-y-2.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm sm:text-[15px] tabular-nums">
            <span className="font-bold text-white">
              {finishedCount} of {goal} books read
            </span>
            <span aria-hidden="true" className="text-white/45">
              |
            </span>
            <span className="font-normal text-white/80">
              {daysLeft} {daysLeft === 1 ? 'day' : 'days'} left
            </span>
          </div>

          <div className="flex items-center gap-3">
            <div
              role="progressbar"
              aria-valuenow={Math.min(100, rawPct)}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`Reading challenge progress: ${rawPct}%`}
              className="relative h-6 flex-1 rounded-full border border-white/35 bg-white/5 p-[3px]"
            >
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  goalReached ? 'bg-[#8d8b90]' : 'bg-[#e3d7f6]'
                }`}
                style={{
                  width: `${barWidthPct}%`,
                  minWidth: finishedCount > 0 ? '14px' : '0px',
                }}
              />
            </div>
            <span className="min-w-[44px] text-right text-sm sm:text-[15px] font-medium text-white/75 tabular-nums">
              {rawPct}%
            </span>
          </div>
        </div>

        {/* Challenge Details Action */}
        <div className="mt-4 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setShowDetails((v) => !v)}
            aria-expanded={showDetails}
            className="inline-flex min-h-[38px] items-center gap-1.5 text-sm sm:text-[15px] font-semibold text-white hover:text-[#f4d7ba] transition-colors cursor-pointer"
          >
            <span>Challenge details</span>
            <ChevronRight
              className={`h-4 w-4 transition-transform duration-200 ${
                showDetails ? 'rotate-90' : ''
              }`}
              strokeWidth={2.5}
            />
          </button>

          {availableYears.length > 1 && (
            <div className="flex items-center gap-1.5">
              {availableYears.slice(0, 4).map((yr) => (
                <button
                  key={yr}
                  type="button"
                  onClick={() => handleChangeYear(yr)}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold tabular-nums transition-colors cursor-pointer ${
                    yr === selectedYear
                      ? 'bg-white/20 text-white'
                      : 'text-white/60 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  {yr}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Expandable Goal & Details Drawer */}
        {showDetails && (
          <div className="mt-4 border-t border-white/15 pt-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-sm font-semibold text-white">
                  {selectedYear} Book Goal
                </p>
                <p className="mt-0.5 text-xs text-white/70 tabular-nums">
                  {avgPerMonth} books/month average · {Math.max(0, goal - finishedCount)} remaining
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Decrease yearly book goal"
                  onClick={() => handleUpdateGoal(goal - 1)}
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/20 bg-white/10 text-white hover:bg-white/20 cursor-pointer"
                >
                  <Minus className="h-4 w-4" strokeWidth={2.4} />
                </button>
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={goal}
                  onChange={(e) => handleUpdateGoal(Number(e.target.value))}
                  aria-label="Yearly book goal"
                  className="h-9 w-16 rounded-lg border border-white/20 bg-black/25 text-center text-sm font-bold text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-[#f4d7ba]/70"
                />
                <button
                  type="button"
                  aria-label="Increase yearly book goal"
                  onClick={() => handleUpdateGoal(goal + 1)}
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/20 bg-white/10 text-white hover:bg-white/20 cursor-pointer"
                >
                  <Plus className="h-4 w-4" strokeWidth={2.4} />
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {GOAL_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => handleUpdateGoal(preset)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-semibold tabular-nums transition-colors cursor-pointer ${
                    goal === preset
                      ? 'border-[#f4d7ba] bg-[#f4d7ba] text-[#22103d]'
                      : 'border-white/20 bg-white/5 text-white/80 hover:bg-white/15 hover:text-white'
                  }`}
                >
                  {preset} books
                </button>
              ))}
            </div>

            {onMarkBookFinished && unfinishedBooks.length > 0 && (
              <div className="border-t border-white/10 pt-3.5">
                <p className="text-xs font-semibold text-white/80 mb-2">
                  Mark a library book as finished
                </p>
                <div className="flex flex-wrap gap-2 max-h-28 overflow-y-auto pr-1">
                  {unfinishedBooks.slice(0, 8).map((book) => {
                    const cleanTitle = formatCleanBookTitle(book.title, book.author);
                    return (
                      <button
                        key={book.id}
                        type="button"
                        onClick={() => {
                          onMarkBookFinished(book.id);
                          onShowToast(`Marked "${cleanTitle}" finished`);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-white/20 transition-colors cursor-pointer max-w-[220px]"
                      >
                        <BookOpen className="h-3 w-3 shrink-0 text-[#f4d7ba]" strokeWidth={2.2} />
                        <span className="truncate">{cleanTitle}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Half: Monthly Finished Books Cover Timeline (Image 2) */}
      <div className="border-t border-white/12 px-5 pt-6 pb-5 sm:px-7 sm:pt-7 sm:pb-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-sm sm:text-base font-medium text-white/90">
              Finished
            </p>
            <p className="mt-1 font-display text-[48px] sm:text-[60px] font-semibold leading-[0.95] tracking-[-0.03em] text-[#f4d7ba] tabular-nums">
              {finishedCount}
            </p>
            <div className="mt-1.5 flex items-center gap-1.5 text-sm sm:text-[17px] font-normal text-white/80">
              <span>
                {finishedCount === 1 ? 'book' : 'books'}{' '}
                {selectedYear === currentYear ? 'so far this year' : `in ${selectedYear}`}
              </span>
              <button
                type="button"
                onClick={() => setShowInfo((v) => !v)}
                aria-label="How finished books are counted"
                className="inline-flex h-6 w-6 items-center justify-center rounded-full text-white/75 hover:bg-white/15 hover:text-white transition-colors cursor-pointer"
              >
                <Info className="h-4 w-4" strokeWidth={2.2} />
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={handleShare}
            aria-label="Share reading challenge summary"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#15284c]/85 text-white hover:bg-[#1b3461] transition-colors cursor-pointer shadow-sm"
          >
            {copiedShare ? (
              <Check className="h-5 w-5 text-[#f4d7ba]" strokeWidth={2.4} />
            ) : (
              <Share className="h-5 w-5" strokeWidth={2.15} />
            )}
          </button>
        </div>

        {showInfo && (
          <p className="mt-3 rounded-xl bg-black/20 px-3.5 py-2.5 text-xs sm:text-sm leading-relaxed text-white/85">
            Shows every book completed in your Folio library during {selectedYear}, grouped by the month it was finished. Tap any month row with covers to inspect those books.
          </p>
        )}

        {/* Jan–Dec Monthly Book Cover Bars */}
        <div className="mt-6 space-y-2">
          {MONTH_LABELS.map((month, idx) => {
            const monthBooks = finishedByMonth[idx];
            const count = monthBooks.length;
            const rawBarPct = count > 0 ? (count / scaleMax) * 100 : 0;
            const barPct = count > 0 ? Math.min(100, Math.max(8, rawBarPct)) : 0;
            const isSelected = selectedMonthIdx === idx;

            return (
              <div key={month} className="flex items-center gap-2.5 sm:gap-3">
                <button
                  type="button"
                  disabled={count === 0}
                  onClick={() =>
                    setSelectedMonthIdx((prev) => (prev === idx ? null : idx))
                  }
                  className={`w-8 sm:w-9 shrink-0 text-left text-xs sm:text-[13px] font-medium tabular-nums transition-colors ${
                    count > 0
                      ? isSelected
                        ? 'text-[#f4d7ba] font-semibold cursor-pointer'
                        : 'text-white/85 hover:text-[#f4d7ba] cursor-pointer'
                      : 'text-white/55 cursor-default'
                  }`}
                >
                  {month}
                </button>

                <div
                  className={`relative h-[40px] sm:h-[46px] flex-1 overflow-hidden rounded-[9px] transition-colors ${
                    isSelected ? 'bg-[#2a124d]/75 ring-1 ring-[#f4d7ba]/65' : 'bg-[#2a124d]/45'
                  }`}
                >
                  {count > 0 && (
                    <div
                      className="flex h-full items-stretch gap-[2px] overflow-x-auto rounded-[9px] bg-[#f4d7ba] px-[2px] pt-[5px] pb-[2px]"
                      style={{
                        width: `${barPct}%`,
                        minWidth: 'fit-content',
                        maxWidth: '100%',
                        scrollbarWidth: 'none',
                      }}
                      onClick={() =>
                        setSelectedMonthIdx((prev) => (prev === idx ? null : idx))
                      }
                    >
                      {monthBooks.map((entry) => (
                        <MiniCoverSpine
                          key={entry.book.id}
                          book={entry.book}
                          onClick={() => {
                            if (onOpenBook) onOpenBook(entry.book);
                            else setSelectedMonthIdx(idx);
                          }}
                        />
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Bottom X-Axis Ticks */}
        <div className="mt-2.5 flex items-center gap-2.5 sm:gap-3">
          <span className="w-8 sm:w-9 shrink-0" aria-hidden="true" />
          <div className="flex flex-1 items-center justify-between text-[11px] sm:text-xs font-medium text-white/55 tabular-nums">
            {ticks.map((t) => (
              <span key={t}>{t}</span>
            ))}
          </div>
        </div>

        {/* Selected Month Book List */}
        {selectedMonthIdx !== null && selectedMonthBooks.length > 0 && (
          <div className="mt-4 border-t border-white/15 pt-4 space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-xs sm:text-sm font-semibold text-[#f4d7ba]">
                {MONTH_LABELS[selectedMonthIdx]} {selectedYear} · {selectedMonthBooks.length}{' '}
                {selectedMonthBooks.length === 1 ? 'book' : 'books'}
              </p>
              <button
                type="button"
                onClick={() => setSelectedMonthIdx(null)}
                className="text-xs font-medium text-white/70 hover:text-white cursor-pointer"
              >
                Close
              </button>
            </div>
            <ul className="divide-y divide-white/10">
              {selectedMonthBooks.map((entry) => {
                const cleanTitle = formatCleanBookTitle(
                  entry.book.title,
                  entry.book.author
                );
                return (
                  <li key={entry.book.id} className="flex items-center justify-between gap-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-white">
                        {cleanTitle}
                      </p>
                      {entry.book.author && (
                        <p className="truncate text-xs text-white/70">
                          {entry.book.author}
                        </p>
                      )}
                    </div>
                    {onOpenBook && (
                      <button
                        type="button"
                        onClick={() => onOpenBook(entry.book)}
                        className="shrink-0 rounded-lg bg-white/12 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/22 transition-colors cursor-pointer"
                      >
                        Open
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {finishedCount === 0 && (
          <p className="mt-3 text-center text-xs sm:text-sm font-normal text-white/70">
            Finish books in your library to see their covers line up here each month.
          </p>
        )}
      </div>
    </section>
  );
}
