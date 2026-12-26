import React, { useMemo, useState, useRef, useEffect } from 'react';
import {
  Calendar,
  Flame,
  Target,
  Clock,
  Sparkles,
  Award,
  ChevronLeft,
  ChevronRight,
  SlidersHorizontal,
} from 'lucide-react';
import type { DailyListeningLog } from '../types/audiobook';
import { todayIsoDate } from '../utils/textAndTime';

interface ListeningRhythmYearViewProps {
  listeningLog: DailyListeningLog;
  dailyGoalMinutes?: number;
  weeklyGoalDays?: number;
  year?: number;
  onGoalChange?: (dailyMinutes: number) => void;
  className?: string;
}

/**
 * Signature vibrant color palette by month matching the user's uploaded design:
 * Jan: Bright Sky Blue
 * Feb: Warm Sand / Peach
 * Mar: Cobalt Royal Blue
 * Apr: Vibrant Crimson Red
 * May: Mint Aqua Teal
 * Jun: Deep Cyan
 * Jul: Bright Spring Green
 * Aug: Golden Amber
 * Sep: Sunset Orange
 * Oct: Warm Peach/Sand
 * Nov: Deep Indigo/Blue
 * Dec: Crimson/Ruby
 */
export const MONTH_PALETTE = [
  { name: 'Jan', color: '#38bdf8', glow: 'rgba(56, 189, 248, 0.4)' },
  { name: 'Feb', color: '#e6ba85', glow: 'rgba(230, 186, 133, 0.4)' },
  { name: 'Mar', color: '#3b82f6', glow: 'rgba(59, 130, 246, 0.4)' },
  { name: 'Apr', color: '#ef4444', glow: 'rgba(239, 68, 68, 0.4)' },
  { name: 'May', color: '#2dd4bf', glow: 'rgba(45, 212, 191, 0.4)' },
  { name: 'Jun', color: '#0ea5e9', glow: 'rgba(14, 165, 233, 0.4)' },
  { name: 'Jul', color: '#22c55e', glow: 'rgba(34, 197, 94, 0.4)' },
  { name: 'Aug', color: '#f59e0b', glow: 'rgba(245, 158, 11, 0.4)' },
  { name: 'Sep', color: '#ea580c', glow: 'rgba(234, 88, 12, 0.4)' },
  { name: 'Oct', color: '#e6ba85', glow: 'rgba(230, 186, 133, 0.4)' },
  { name: 'Nov', color: '#3b82f6', glow: 'rgba(59, 130, 246, 0.4)' },
  { name: 'Dec', color: '#ef4444', glow: 'rgba(239, 68, 68, 0.4)' },
];

const DAY_LABELS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

function padZero(num: number): string {
  return num < 10 ? `0${num}` : `${num}`;
}

function toIsoString(year: number, monthIndex: number, dayOfMonth: number): string {
  return `${year}-${padZero(monthIndex + 1)}-${padZero(dayOfMonth)}`;
}

interface DayCell {
  isoKey: string;
  date: Date;
  dayOfWeek: number; // 0 = Sun, 6 = Sat
  monthIndex: number;
  dayOfMonth: number;
  weekIndex: number;
  minutes: number;
  isActive: boolean;
  isToday: boolean;
  isFuture: boolean;
  color: string;
  glow: string;
}

export function ListeningRhythmYearView({
  listeningLog,
  dailyGoalMinutes = 30,
  weeklyGoalDays = 5,
  year: initialYear,
  onGoalChange,
  className = '',
}: ListeningRhythmYearViewProps) {
  const currentRealYear = new Date().getFullYear();
  const [selectedYear, setSelectedYear] = useState<number>(initialYear || currentRealYear);
  const [hoveredDay, setHoveredDay] = useState<DayCell | null>(null);
  const [selectedDay, setSelectedDay] = useState<DayCell | null>(null);
  const [useSampleData, setUseSampleData] = useState<boolean>(false);
  const [labelMode, setLabelMode] = useState<'reading' | 'listening'>('reading');

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const todayKey = todayIsoDate();

  // Synthetic realistic 238-day sample generator matching the user's screenshot
  const sampleLog = useMemo<DailyListeningLog>(() => {
    const log: DailyListeningLog = {};
    const yr = selectedYear;
    let seed = 42;
    const random = () => {
      seed = (seed * 9301 + 49297) % 233280;
      return seed / 233280;
    };

    const startDate = new Date(yr, 0, 1);
    const endDate = new Date(yr, 11, 31);
    let daysCount = 0;

    for (let dt = new Date(startDate); dt <= endDate; dt.setDate(dt.getDate() + 1)) {
      const iso = toIsoString(dt.getFullYear(), dt.getMonth(), dt.getDate());
      // Aim for around 238 days out of 365 (65% active probability)
      const r = random();
      if (r > 0.34 && daysCount < 238) {
        // Active reading day (15 to 90 minutes)
        const mins = Math.floor(15 + random() * 75);
        log[iso] = mins * 60;
        daysCount += 1;
      }
    }
    return log;
  }, [selectedYear]);

  const activeLog = useSampleData ? sampleLog : listeningLog;

  // Build the 53-week x 7-day capsule grid
  const { weeks, monthHeaders, stats, daysInYear } = useMemo(() => {
    const yr = selectedYear;
    const jan1 = new Date(yr, 0, 1);
    const jan1DayOfWeek = jan1.getDay(); // 0 = Sun
    const dec31 = new Date(yr, 11, 31);

    const todayDate = new Date();
    todayDate.setHours(0, 0, 0, 0);

    const weekCols: Array<Array<DayCell | null>> = [];
    const allDays: DayCell[] = [];
    const monthFirstWeekMap: Record<number, number> = {};

    let totalMinutes = 0;
    let activeDaysCount = 0;
    let goalMetCount = 0;

    // Calculate total days from Sunday before Jan 1 to Saturday after Dec 31
    const startDate = new Date(yr, 0, 1 - jan1DayOfWeek);
    let curDate = new Date(startDate);
    let curWeek = 0;

    while (curDate <= dec31 || curDate.getDay() !== 0) {
      const col: Array<DayCell | null> = [];

      for (let dayRow = 0; dayRow < 7; dayRow += 1) {
        const isCurrentYear = curDate.getFullYear() === yr;

        if (!isCurrentYear) {
          col.push(null);
        } else {
          const monthIdx = curDate.getMonth();
          const dayNum = curDate.getDate();
          const iso = toIsoString(yr, monthIdx, dayNum);

          if (!(monthIdx in monthFirstWeekMap)) {
            monthFirstWeekMap[monthIdx] = curWeek;
          }

          const seconds = activeLog[iso] ?? 0;
          const minutes = Math.round(seconds / 60);
          const isActive = minutes >= 1;
          const isToday = iso === todayKey;

          const checkDate = new Date(curDate);
          checkDate.setHours(0, 0, 0, 0);
          const isFuture = checkDate > todayDate && yr === currentRealYear;

          const pal = MONTH_PALETTE[monthIdx] || MONTH_PALETTE[0];

          const cell: DayCell = {
            isoKey: iso,
            date: new Date(curDate),
            dayOfWeek: dayRow,
            monthIndex: monthIdx,
            dayOfMonth: dayNum,
            weekIndex: curWeek,
            minutes,
            isActive,
            isToday,
            isFuture,
            color: pal.color,
            glow: pal.glow,
          };

          col.push(cell);
          allDays.push(cell);

          if (isActive) {
            activeDaysCount += 1;
            totalMinutes += minutes;
            if (minutes >= dailyGoalMinutes) {
              goalMetCount += 1;
            }
          }
        }

        curDate.setDate(curDate.getDate() + 1);
      }

      weekCols.push(col);
      curWeek += 1;

      // Safety break
      if (curWeek > 54) break;
    }

    // Streaks calculation
    let currentStreak = 0;
    let longestStreak = 0;
    let runningStreak = 0;

    for (let i = 0; i < allDays.length; i += 1) {
      const d = allDays[i];
      if (d.isActive) {
        runningStreak += 1;
        if (runningStreak > longestStreak) {
          longestStreak = runningStreak;
        }
      } else {
        runningStreak = 0;
      }
    }

    // Current streak working backwards from today
    const now = new Date();
    if (yr === currentRealYear) {
      const todayCell = allDays.find((d) => d.isoKey === todayKey);
      const startIdx = allDays.findIndex((d) => d.isoKey === todayKey);
      if (startIdx >= 0) {
        let cursor = startIdx;
        // If today not yet listened, check from yesterday
        if (todayCell && !todayCell.isActive && cursor > 0) {
          cursor -= 1;
        }
        while (cursor >= 0 && allDays[cursor].isActive) {
          currentStreak += 1;
          cursor -= 1;
        }
      }
    } else {
      currentStreak = longestStreak;
    }

    // Build month header labels positions
    const headers = Object.entries(monthFirstWeekMap).map(([mIdx, weekNum]) => {
      const m = Number(mIdx);
      return {
        month: MONTH_PALETTE[m].name,
        weekIndex: weekNum,
        color: MONTH_PALETTE[m].color,
      };
    });

    return {
      weeks: weekCols,
      monthHeaders: headers,
      daysInYear: allDays,
      stats: {
        activeDaysCount,
        totalMinutes,
        totalHours: Math.floor(totalMinutes / 60),
        remainingMinutes: totalMinutes % 60,
        currentStreak,
        longestStreak,
        goalMetCount,
        avgMinutes: activeDaysCount > 0 ? Math.round(totalMinutes / activeDaysCount) : 0,
      },
    };
  }, [selectedYear, activeLog, todayKey, currentRealYear, dailyGoalMinutes]);

  // Center scroll to current month on initial mount
  useEffect(() => {
    if (scrollContainerRef.current) {
      const curMonth = new Date().getMonth();
      const approxOffset = Math.max(0, (curMonth / 12) * scrollContainerRef.current.scrollWidth - 120);
      scrollContainerRef.current.scrollTo({ left: approxOffset, behavior: 'smooth' });
    }
  }, []);

  const activeInspection = hoveredDay || selectedDay;

  return (
    <div
      className={`relative overflow-hidden rounded-3xl bg-[#0e1113] p-5 sm:p-7 md:p-8 text-white shadow-2xl border border-[#20252b] ${className}`}
      aria-label="Yearly Listening Rhythm"
    >
      {/* Top Banner: Exact match to user's attached design */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-baseline sm:justify-between mb-6 md:mb-8">
        <div className="flex flex-wrap items-baseline gap-x-3.5 gap-y-1">
          {/* Big bold white number */}
          <span className="font-display text-5xl sm:text-6xl md:text-7xl font-extrabold tracking-tight text-white tabular-nums">
            {stats.activeDaysCount}
          </span>
          {/* Exact label from user's image */}
          <span className="text-lg sm:text-xl md:text-2xl font-medium text-[#9da5b4] tracking-normal">
            {labelMode} days this year
          </span>
        </div>

        {/* Quiet controls for user flexibility */}
        <div className="flex items-center gap-2 self-start sm:self-auto">
          {/* Switch label reading vs listening */}
          <button
            type="button"
            onClick={() => setLabelMode((m) => (m === 'reading' ? 'listening' : 'reading'))}
            className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-[#181d22] text-[#8e97a4] hover:text-white border border-[#252c34] transition-colors cursor-pointer"
            title="Toggle wording between reading and listening"
          >
            {labelMode === 'reading' ? 'Listening label' : 'Reading label'}
          </button>

          {/* Sample preview toggle so the user can see the 238-day visual immediately if their real log is small */}
          <button
            type="button"
            onClick={() => setUseSampleData((v) => !v)}
            className={`text-xs font-semibold px-2.5 py-1 rounded-lg border transition-colors cursor-pointer ${
              useSampleData
                ? 'bg-[#e6ba85] text-[#121614] border-[#e6ba85]'
                : 'bg-[#181d22] text-[#8e97a4] border-[#252c34] hover:text-white'
            }`}
            title="Toggle 238-day demo preview matching user attachment"
          >
            {useSampleData ? 'Showing 238-Day Demo' : 'Preview 238 Days'}
          </button>

          {/* Year selector if needed */}
          <div className="flex items-center rounded-lg bg-[#181d22] border border-[#252c34] p-0.5">
            <button
              type="button"
              onClick={() => setSelectedYear((y) => y - 1)}
              className="p-1 text-[#8e97a4] hover:text-white rounded-md cursor-pointer transition-colors"
              aria-label="Previous year"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <span className="px-2 text-xs font-semibold text-white tabular-nums">
              {selectedYear}
            </span>
            <button
              type="button"
              onClick={() => setSelectedYear((y) => y + 1)}
              disabled={selectedYear >= currentRealYear}
              className="p-1 text-[#8e97a4] hover:text-white disabled:opacity-30 disabled:pointer-events-none rounded-md cursor-pointer transition-colors"
              aria-label="Next year"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Capsule Matrix Container */}
      <div className="relative">
        {/* Month tick headers */}
        <div
          ref={scrollContainerRef}
          className="overflow-x-auto pb-4 scrollbar-thin scrollbar-thumb-[#252c34] scrollbar-track-transparent"
        >
          <div className="min-w-[680px] sm:min-w-[760px] md:min-w-full">
            {/* Month Labels Bar */}
            <div className="relative h-6 mb-2 flex items-center text-xs font-semibold select-none">
              {monthHeaders.map((hdr) => {
                const leftPercent = (hdr.weekIndex / weeks.length) * 100;
                return (
                  <span
                    key={hdr.month}
                    className="absolute text-[11px] font-medium tracking-wider uppercase transition-colors"
                    style={{
                      left: `${leftPercent}%`,
                      color: hdr.color,
                    }}
                  >
                    {hdr.month}
                  </span>
                );
              })}
            </div>

            {/* The 7x53 Capsule Grid */}
            <div className="flex gap-[3px] sm:gap-1 items-center justify-between">
              {weeks.map((week, wIdx) => (
                <div key={wIdx} className="flex flex-col gap-[3px] sm:gap-1 flex-1">
                  {week.map((cell, rIdx) => {
                    if (!cell) {
                      // Padding day outside current year
                      return (
                        <div
                          key={`empty-${rIdx}`}
                          className="w-full h-5 sm:h-6 md:h-7 rounded-full opacity-0 pointer-events-none"
                        />
                      );
                    }

                    const isHovered = hoveredDay?.isoKey === cell.isoKey;
                    const isSelected = selectedDay?.isoKey === cell.isoKey;

                    return (
                      <button
                        key={cell.isoKey}
                        type="button"
                        onClick={() => setSelectedDay(cell)}
                        onMouseEnter={() => setHoveredDay(cell)}
                        onMouseLeave={() => setHoveredDay(null)}
                        onFocus={() => setHoveredDay(cell)}
                        onBlur={() => setHoveredDay(null)}
                        aria-label={`${cell.isoKey}: ${cell.minutes} minutes`}
                        className={`group relative w-full h-5 sm:h-6 md:h-7 rounded-full transition-all duration-150 cursor-pointer focus:outline-none ${
                          cell.isActive
                            ? 'shadow-xs hover:scale-125 hover:z-20'
                            : 'bg-[#1b2026] hover:bg-[#28303a]'
                        } ${
                          cell.isToday
                            ? 'ring-2 ring-white/80 ring-offset-1 ring-offset-[#0e1113]'
                            : ''
                        } ${
                          isSelected || isHovered
                            ? 'scale-125 z-20 brightness-125'
                            : ''
                        }`}
                        style={
                          cell.isActive
                            ? {
                                backgroundColor: cell.color,
                                boxShadow: isHovered || isSelected ? `0 0 10px ${cell.glow}` : undefined,
                              }
                            : undefined
                        }
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Floating / Docked Day Details Inspector */}
      <div className="mt-5 pt-4 border-t border-[#1d2229] flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm">
        {activeInspection ? (
          <div className="flex items-center gap-3 animate-fade-in">
            <span
              className="w-3 h-3 rounded-full shrink-0 shadow-sm"
              style={{
                backgroundColor: activeInspection.isActive
                  ? activeInspection.color
                  : '#28303a',
              }}
            />
            <div>
              <span className="font-semibold text-white">
                {activeInspection.date.toLocaleDateString(undefined, {
                  weekday: 'short',
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
                })}
              </span>
              <span className="text-[#8e97a4] ml-2">
                {activeInspection.isActive
                  ? `${activeInspection.minutes} min logged ${
                      activeInspection.minutes >= dailyGoalMinutes
                        ? '· Goal met ✓'
                        : `(${dailyGoalMinutes - activeInspection.minutes}m to goal)`
                    }`
                  : activeInspection.isFuture
                  ? 'Upcoming day'
                  : 'Rest day (no listening recorded)'}
              </span>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2 text-[#7d8694]">
            <Calendar className="h-4 w-4" />
            <span>Hover or tap any capsule to view day listening details</span>
          </div>
        )}

        {/* Quick Habit Highlights */}
        <div className="flex items-center gap-4 text-xs font-medium text-[#9da5b4]">
          <span className="flex items-center gap-1.5">
            <Flame className="h-4 w-4 text-[#ea580c]" />
            <strong className="text-white tabular-nums">{stats.currentStreak}</strong> day streak
          </span>
          <span className="flex items-center gap-1.5">
            <Award className="h-4 w-4 text-[#e6ba85]" />
            <strong className="text-white tabular-nums">{stats.longestStreak}</strong> best
          </span>
          <span className="flex items-center gap-1.5">
            <Clock className="h-4 w-4 text-[#38bdf8]" />
            <strong className="text-white tabular-nums">
              {stats.totalHours > 0 ? `${stats.totalHours}h ` : ''}
              {stats.remainingMinutes}m
            </strong> total
          </span>
        </div>
      </div>

      {/* Month Palette Color Bar at Bottom matching the design's signature bands */}
      <div className="mt-4 pt-3 border-t border-[#181c22] flex items-center justify-between gap-2 overflow-x-auto text-[11px] text-[#6d7582] select-none">
        <span className="shrink-0 uppercase font-medium tracking-wider">Palette</span>
        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          {MONTH_PALETTE.map((p) => (
            <div key={p.name} className="flex items-center gap-1">
              <span
                className="w-2 h-2 rounded-full"
                style={{ backgroundColor: p.color }}
              />
              <span className="hidden sm:inline text-[10px]">{p.name}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
