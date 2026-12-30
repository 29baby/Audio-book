import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  Check,
  Flame,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Target,
  X,
} from 'lucide-react';
import type { DailyListeningLog } from '../types/audiobook';
import { todayIsoDate } from '../utils/textAndTime';
import { ListeningRhythmYearView } from './ListeningRhythmYearView';

interface ListeningRhythmCardProps {
  listeningLog: DailyListeningLog;
  dailyGoalMinutes: number;
  weeklyGoalDays: number;
  celebrateGoals: boolean;
  lastCelebratedDailyDate?: string;
  lastCelebratedWeeklyKey?: string;
  onUpdateGoals: (patch: {
    dailyGoalMinutes?: number;
    weeklyGoalDays?: number;
    celebrateGoals?: boolean;
    lastCelebratedDailyDate?: string;
    lastCelebratedWeeklyKey?: string;
  }) => void;
  onNotice?: (message: string) => void;
  onGoalCelebrated?: () => void;
}

const DAILY_PRESETS = [15, 20, 30, 45, 60, 90, 120];
const DEFAULT_DAILY_GOAL = 30;
const DEFAULT_WEEKLY_DAYS = 5;

function toIsoKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Stable Sunday-start week identifier for weekly goal celebrations. */
function currentWeekKey(): string {
  const now = new Date();
  const sunday = new Date(now);
  sunday.setDate(now.getDate() - now.getDay());
  return toIsoKey(sunday);
}

const CONFETTI_PIECES = [
  { left: '8%', color: '#1a3b2b', delay: '0s', size: 'h-2.5 w-2.5', rot: 'rotate-12' },
  { left: '16%', color: '#c89b3c', delay: '0.08s', size: 'h-2 w-3', rot: '-rotate-45' },
  { left: '25%', color: '#6f8e7b', delay: '0.14s', size: 'h-2.5 w-2', rot: 'rotate-45' },
  { left: '34%', color: '#9c4b59', delay: '0.05s', size: 'h-2 w-2', rot: 'rotate-12' },
  { left: '43%', color: '#c89b3c', delay: '0.18s', size: 'h-3 w-2', rot: '-rotate-12' },
  { left: '52%', color: '#1a3b2b', delay: '0.02s', size: 'h-2 w-3', rot: 'rotate-45' },
  { left: '61%', color: '#6f8e7b', delay: '0.12s', size: 'h-2.5 w-2.5', rot: '-rotate-45' },
  { left: '70%', color: '#9c4b59', delay: '0.09s', size: 'h-2 w-3', rot: 'rotate-12' },
  { left: '79%', color: '#c89b3c', delay: '0.16s', size: 'h-2.5 w-2', rot: '-rotate-12' },
  { left: '88%', color: '#1a3b2b', delay: '0.04s', size: 'h-2 w-2.5', rot: 'rotate-45' },
  { left: '94%', color: '#6f8e7b', delay: '0.11s', size: 'h-2 w-2', rot: '-rotate-45' },
];

export function ListeningRhythmCard({
  listeningLog,
  dailyGoalMinutes,
  weeklyGoalDays,
  celebrateGoals,
  lastCelebratedDailyDate,
  lastCelebratedWeeklyKey,
  onUpdateGoals,
  onNotice,
  onGoalCelebrated,
}: ListeningRhythmCardProps) {
  const safeDailyGoal = Math.max(5, Math.min(480, Math.round(dailyGoalMinutes || DEFAULT_DAILY_GOAL)));
  const safeWeeklyDays = Math.max(1, Math.min(7, Math.round(weeklyGoalDays || DEFAULT_WEEKLY_DAYS)));

  const [isEditingGoals, setIsEditingGoals] = useState(false);
  const [selectedDayKey, setSelectedDayKey] = useState<string | null>(null);
  const [celebrationBanner, setCelebrationBanner] = useState<{
    title: string;
    subtitle: string;
  } | null>(null);
  const [showConfetti, setShowConfetti] = useState(false);
  const confettiTimerRef = useRef<number | null>(null);

  const todayKey = todayIsoDate();
  const weekId = currentWeekKey();

  const metrics = useMemo(() => {
    const now = new Date();
    const days: Array<{
      key: string;
      short: string;
      label: string;
      minutes: number;
      isToday: boolean;
      goalMet: boolean;
    }> = [];

    for (let offset = 6; offset >= 0; offset -= 1) {
      const dt = new Date(now);
      dt.setDate(now.getDate() - offset);
      const key = toIsoKey(dt);
      const minutes = Math.round((listeningLog[key] ?? 0) / 60);
      days.push({
        key,
        short: dt.toLocaleDateString(undefined, { weekday: 'short' }).slice(0, 2),
        label: dt.toLocaleDateString(undefined, {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
        }),
        minutes,
        isToday: key === todayKey,
        goalMet: minutes >= safeDailyGoal,
      });
    }

    const todayMinutes = days[days.length - 1]?.minutes ?? 0;
    const totalWeekMin = days.reduce((sum, d) => sum + d.minutes, 0);
    const activeDays = days.filter((d) => d.minutes > 0).length;
    const goalsMetDays = days.filter((d) => d.goalMet).length;
    const bestDay = days.reduce(
      (best, d) => (d.minutes > best.minutes ? d : best),
      days[0]
    );
    const avgMin = Math.round(totalWeekMin / 7);

    // Real listening streak counting backwards from today (or yesterday if today not started yet)
    let streak = 0;
    const cursor = new Date(now);
    const todayHasListening = (listeningLog[todayKey] ?? 0) >= 60;
    if (!todayHasListening) {
      cursor.setDate(cursor.getDate() - 1);
    }
    for (let i = 0; i < 365; i += 1) {
      const key = toIsoKey(cursor);
      const mins = Math.round((listeningLog[key] ?? 0) / 60);
      if (mins > 0) {
        streak += 1;
        cursor.setDate(cursor.getDate() - 1);
      } else {
        break;
      }
    }

    const chartMax = Math.max(
      safeDailyGoal * 1.2,
      ...days.map((d) => d.minutes),
      30
    );

    const dailyProgressPct = Math.min(
      100,
      Math.round((todayMinutes / safeDailyGoal) * 100)
    );
    const dailyGoalReached = todayMinutes >= safeDailyGoal;
    const weeklyGoalReached = activeDays >= safeWeeklyDays;

    return {
      days,
      todayMinutes,
      totalWeekMin,
      activeDays,
      goalsMetDays,
      bestDay,
      avgMin,
      streak,
      chartMax,
      dailyProgressPct,
      dailyGoalReached,
      weeklyGoalReached,
    };
  }, [listeningLog, safeDailyGoal, safeWeeklyDays, todayKey]);

  const triggerCelebration = (title: string, subtitle: string) => {
    setCelebrationBanner({ title, subtitle });
    setShowConfetti(true);
    onGoalCelebrated?.();
    if (confettiTimerRef.current !== null) {
      window.clearTimeout(confettiTimerRef.current);
    }
    confettiTimerRef.current = window.setTimeout(() => {
      setShowConfetti(false);
      confettiTimerRef.current = null;
    }, 3200);
  };

  useEffect(() => {
    return () => {
      if (confettiTimerRef.current !== null) {
        window.clearTimeout(confettiTimerRef.current);
      }
    };
  }, []);

  // Automatically celebrate once when crossing today's daily goal or weekly goal
  useEffect(() => {
    if (!celebrateGoals) return;

    if (
      metrics.dailyGoalReached &&
      lastCelebratedDailyDate !== todayKey
    ) {
      onUpdateGoals({ lastCelebratedDailyDate: todayKey });
      triggerCelebration(
        'Daily listening goal reached!',
        `You crossed ${safeDailyGoal} min today (${metrics.todayMinutes} min logged). Keep the rhythm going.`
      );
      return;
    }

    if (
      metrics.weeklyGoalReached &&
      lastCelebratedWeeklyKey !== weekId
    ) {
      onUpdateGoals({ lastCelebratedWeeklyKey: weekId });
      triggerCelebration(
        'Weekly rhythm complete!',
        `You listened on ${metrics.activeDays} of ${safeWeeklyDays} target days this week.`
      );
    }
  }, [
    celebrateGoals,
    lastCelebratedDailyDate,
    lastCelebratedWeeklyKey,
    metrics.activeDays,
    metrics.dailyGoalReached,
    metrics.todayMinutes,
    metrics.weeklyGoalReached,
    onUpdateGoals,
    safeDailyGoal,
    safeWeeklyDays,
    todayKey,
    weekId,
  ]);

  const activeDay =
    metrics.days.find((d) => d.key === selectedDayKey) ??
    metrics.days[metrics.days.length - 1];

  const ringRadius = 40;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset =
    ringCircumference - (metrics.dailyProgressPct / 100) * ringCircumference;

  const goalLineBottomPct = Math.min(
    94,
    Math.max(8, Math.round((safeDailyGoal / metrics.chartMax) * 100))
  );

  const bonusMinutes = Math.max(0, metrics.todayMinutes - safeDailyGoal);
  const remainingMinutes = Math.max(0, safeDailyGoal - metrics.todayMinutes);

  return (
    <section
      aria-label="Listening rhythm and goals"
      className="folio-card relative overflow-hidden rounded-2xl bg-[#fcfbf8] p-5 sm:p-7 dark:bg-[#1c201d] space-y-6"
    >
      {/* Tasteful Celebration Confetti Layer */}
      {showConfetti && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden motion-reduce:hidden"
        >
          {CONFETTI_PIECES.map((piece, i) => (
            <span
              key={i}
              style={{
                left: piece.left,
                backgroundColor: piece.color,
                animationDelay: piece.delay,
              }}
              className={`absolute -top-3 rounded-xs opacity-90 animate-bounce ${piece.size} ${piece.rot}`}
            />
          ))}
        </div>
      )}

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3.5 border-b border-[#cfc9bb] pb-4 dark:border-[#2c322e]">
        <div className="flex items-center gap-3.5 min-w-0">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#b8b1a3] bg-[#f1ede4] text-[#1a3b2b] dark:border-[#353c37] dark:bg-[#232925] dark:text-[#b8cfc0]">
            <Target className="h-6 w-6" strokeWidth={2.35} />
          </span>
          <div className="min-w-0">
            <h2 className="font-magazine text-[34px] sm:text-[46px] font-extrabold leading-[1.0] tracking-[-0.038em] text-[#121614] dark:text-[#eae7e0]">
              Listening Rhythm
            </h2>
            <p className="text-sm font-medium text-[#49524b] dark:text-[#9ca59e] tabular-nums">
              {metrics.todayMinutes} / {safeDailyGoal} min today · {metrics.totalWeekMin} min last 7 days
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          {metrics.dailyGoalReached && (
            <button
              type="button"
              onClick={() =>
                triggerCelebration(
                  'Goal milestone achieved!',
                  `You hit ${metrics.todayMinutes} min today — ${
                    bonusMinutes > 0
                      ? `+${bonusMinutes} min above your ${safeDailyGoal} min goal.`
                      : `right on your ${safeDailyGoal} min target.`
                  }`
                )
              }
              className="folio-btn inline-flex min-h-[42px] items-center gap-2 rounded-xl border-[#c89b3c]/70 bg-[#fbf4e1] px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#6a4c0e] hover:bg-[#f6ead0] dark:border-[#80652b] dark:bg-[#2a2417] dark:text-[#ebd08a] cursor-pointer whitespace-nowrap"
            >
              <Sparkles className="h-[18px] w-[18px]" strokeWidth={2.4} />
              Goal Met
            </button>
          )}

          <button
            type="button"
            onClick={() => setIsEditingGoals((v) => !v)}
            className={`folio-btn inline-flex min-h-[42px] items-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap ${
              isEditingGoals
                ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                : 'border-[#b0a99b] bg-[#f4f0e7] text-[#121614] hover:bg-[#e8e2d5] dark:border-[#353c37] dark:bg-[#151a17] dark:text-[#eae7e0] dark:hover:bg-[#232925]'
            }`}
          >
            <SlidersHorizontal className="h-[18px] w-[18px]" strokeWidth={2.4} />
            {isEditingGoals ? 'Done' : 'Edit Goals'}
          </button>
        </div>
      </div>

      {/* Celebration Banner */}
      {celebrationBanner && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-start justify-between gap-3.5 rounded-xl border border-[#c89b3c] bg-[#fbf4e1] p-4 sm:p-5 dark:border-[#8b6d2e] dark:bg-[#292214]"
        >
          <div className="flex items-start gap-3.5 min-w-0">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#1a3b2b] text-[#fcfbf8] dark:bg-[#ebd08a] dark:text-[#1f180b]">
              <Award className="h-6 w-6" strokeWidth={2.35} />
            </span>
            <div className="min-w-0">
              <p className="font-display text-lg font-semibold text-[#121614] dark:text-[#f8eed2]">
                {celebrationBanner.title}
              </p>
              <p className="mt-0.5 text-sm font-medium text-[#4a3c1d] dark:text-[#e2cfa1]">
                {celebrationBanner.subtitle}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setCelebrationBanner(null)}
            aria-label="Dismiss celebration"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#6a4c0e] hover:bg-[#f0e3c0] dark:text-[#ebd08a] dark:hover:bg-[#3a301c] cursor-pointer"
          >
            <X className="h-5 w-5" strokeWidth={2.4} />
          </button>
        </div>
      )}

      {/* Inline Goal Editor */}
      {isEditingGoals && (
        <div className="rounded-xl border border-[#cfc9bb] bg-[#f4f0e7] p-4 sm:p-6 dark:border-[#2c322e] dark:bg-[#151a17] space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div>
              <h3 className="font-display text-lg font-semibold text-[#121614] dark:text-[#eae7e0]">
                Customize Your Listening Goals
              </h3>
              <p className="text-sm font-medium text-[#49524b] dark:text-[#9ca59e]">
                Starts with a balanced 30 min / 5 days baseline. Adjust freely to match your routine.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                onUpdateGoals({
                  dailyGoalMinutes: DEFAULT_DAILY_GOAL,
                  weeklyGoalDays: DEFAULT_WEEKLY_DAYS,
                  celebrateGoals: true,
                });
                onNotice?.('Reset listening goals to 30 min/day · 5 days/week');
              }}
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#5d2833] hover:underline dark:text-[#d4aeb4] cursor-pointer"
            >
              <RotateCcw className="h-4 w-4" strokeWidth={2.4} />
              Reset default
            </button>
          </div>

          <div className="grid gap-6 md:grid-cols-2">
            {/* Daily Target */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="daily-goal-input"
                  className="text-sm font-semibold text-[#121614] dark:text-[#eae7e0]"
                >
                  Daily Minutes Goal
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="daily-goal-input"
                    type="number"
                    min={5}
                    max={480}
                    step={5}
                    value={safeDailyGoal}
                    onChange={(e) => {
                      const val = Math.max(5, Math.min(480, Math.round(Number(e.target.value) || 5)));
                      onUpdateGoals({ dailyGoalMinutes: val });
                    }}
                    className="w-20 rounded-lg border border-[#b0a99b] bg-[#fcfbf8] px-2.5 py-1.5 text-right text-sm font-semibold text-[#121614] tabular-nums focus:border-[#1a3b2b] focus:outline-none dark:border-[#353c37] dark:bg-[#1e2420] dark:text-[#eae7e0]"
                  />
                  <span className="text-sm font-medium text-[#49524b] dark:text-[#9ca59e]">
                    min
                  </span>
                </div>
              </div>

              <input
                type="range"
                aria-label="Daily goal minutes"
                min={5}
                max={180}
                step={5}
                value={Math.min(180, safeDailyGoal)}
                onChange={(e) =>
                  onUpdateGoals({ dailyGoalMinutes: Number(e.target.value) })
                }
                className="h-2 w-full cursor-pointer appearance-none rounded-full bg-[#d6d0c3] accent-[#1a3b2b] dark:bg-[#2a312c] dark:accent-[#b8cfc0]"
              />

              <div className="flex flex-wrap gap-2">
                {DAILY_PRESETS.map((preset) => {
                  const active = safeDailyGoal === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => onUpdateGoals({ dailyGoalMinutes: preset })}
                      className={`rounded-lg border px-3 py-1.5 text-xs sm:text-sm font-semibold cursor-pointer tabular-nums transition-colors ${
                        active
                          ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                          : 'border-[#c4bdb0] bg-[#fcfbf8] text-[#353d37] hover:bg-[#eae4d8] dark:border-[#353c37] dark:bg-[#1e2420] dark:text-[#b2b9b3]'
                      }`}
                    >
                      {preset}m
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Weekly Days & Celebration Toggle */}
            <div className="space-y-4">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-[#121614] dark:text-[#eae7e0]">
                    Weekly Active Days Goal
                  </span>
                  <span className="text-sm font-semibold text-[#1a3b2b] dark:text-[#b8cfc0] tabular-nums">
                    {safeWeeklyDays} {safeWeeklyDays === 1 ? 'day' : 'days'} / week
                  </span>
                </div>
                <div className="grid grid-cols-7 gap-2">
                  {[1, 2, 3, 4, 5, 6, 7].map((d) => {
                    const active = safeWeeklyDays === d;
                    return (
                      <button
                        key={d}
                        type="button"
                        onClick={() => onUpdateGoals({ weeklyGoalDays: d })}
                        className={`rounded-lg border py-2 text-xs sm:text-sm font-semibold cursor-pointer tabular-nums transition-colors ${
                          active
                            ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                            : 'border-[#c4bdb0] bg-[#fcfbf8] text-[#353d37] hover:bg-[#eae4d8] dark:border-[#353c37] dark:bg-[#1e2420] dark:text-[#b2b9b3]'
                        }`}
                      >
                        {d}d
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="flex items-center justify-between gap-3 rounded-xl border border-[#d6d0c3] bg-[#fcfbf8] px-4 py-3 cursor-pointer dark:border-[#2c322e] dark:bg-[#1c211e]">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#121614] dark:text-[#eae7e0]">
                    Goal Celebrations
                  </p>
                  <p className="text-xs font-medium text-[#5a635c] dark:text-[#98a19a]">
                    Celebrate with a milestone banner when you cross your goal
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={celebrateGoals}
                  onChange={(e) =>
                    onUpdateGoals({ celebrateGoals: e.target.checked })
                  }
                  className="h-5 w-5 accent-[#1a3b2b] dark:accent-[#b8cfc0] cursor-pointer"
                />
              </label>
            </div>
          </div>
        </div>
      )}

      {/* Main Content: Goal Ring + Metrics + 7-Day Chart */}
      <div className="grid gap-6 lg:grid-cols-12 lg:items-center">
        {/* Left: Today's Daily Goal Ring */}
        <div className="flex items-center gap-5 lg:col-span-5">
          <div className="relative h-28 w-28 shrink-0">
            <svg className="h-28 w-28 -rotate-90" viewBox="0 0 96 96">
              <circle
                cx="48"
                cy="48"
                r={ringRadius}
                strokeWidth="8"
                fill="none"
                className="stroke-[#e2ddd0] dark:stroke-[#2b322d]"
              />
              <circle
                cx="48"
                cy="48"
                r={ringRadius}
                strokeWidth="8"
                fill="none"
                strokeLinecap="round"
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringOffset}
                className={`transition-all duration-500 ${
                  metrics.dailyGoalReached
                    ? 'stroke-[#c89b3c] dark:stroke-[#ebd08a]'
                    : 'stroke-[#1a3b2b] dark:stroke-[#b8cfc0]'
                }`}
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center tabular-nums">
              {metrics.dailyGoalReached ? (
                <Award className="h-7 w-7 text-[#c89b3c] dark:text-[#ebd08a]" strokeWidth={2.35} />
              ) : (
                <>
                  <span className="font-display text-2xl font-semibold text-[#121614] dark:text-[#f2efe9]">
                    {metrics.dailyProgressPct}%
                  </span>
                  <span className="text-xs font-medium text-[#5a635c] dark:text-[#98a19a]">
                    today
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="min-w-0 space-y-2.5">
            <div>
              <p className="text-xs sm:text-sm font-semibold text-[#5d2833] dark:text-[#d4aeb4]">
                {metrics.dailyGoalReached ? 'Daily goal crossed' : 'Daily listening goal'}
              </p>
              <p className="font-display text-3xl font-semibold text-[#121614] dark:text-[#f2efe9] tabular-nums">
                {metrics.todayMinutes}{' '}
                <span className="text-base font-medium text-[#5a635c] dark:text-[#98a19a]">
                  / {safeDailyGoal} min
                </span>
              </p>
              <p className="text-sm font-medium text-[#49524b] dark:text-[#a4aba5] tabular-nums">
                {metrics.dailyGoalReached
                  ? bonusMinutes > 0
                    ? `+${bonusMinutes} bonus min beyond your goal`
                    : 'Exact target reached today'
                  : `${remainingMinutes} min remaining today`}
              </p>
            </div>

            {/* Compact Habit Stat Readout */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs sm:text-sm font-semibold text-[#353d37] dark:text-[#cfd4cf] tabular-nums">
              <span className="inline-flex items-center gap-1.5">
                <Flame className="h-[18px] w-[18px] text-[#b45d2a] dark:text-[#e39b6e]" strokeWidth={2.4} />
                {metrics.streak}-day streak
              </span>
              <span>
                Week: {metrics.activeDays}/{safeWeeklyDays} days
              </span>
              <span>Best: {metrics.bestDay?.minutes ?? 0}m</span>
            </div>
          </div>
        </div>

        {/* Right: Upgraded 7-Day Rhythm Bar Chart with Goal Line */}
        <div className="lg:col-span-7 space-y-3">
          <div className="space-y-2 pt-5">
            <div className="relative h-32">
              {/* Horizontal Daily Goal Reference Line */}
              <div
                className="pointer-events-none absolute right-0 left-0 border-t border-dashed border-[#b88b2e] dark:border-[#c9a555] z-10"
                style={{ bottom: `${goalLineBottomPct}%` }}
              >
                <span className="absolute -top-5 right-0 rounded-md bg-[#fbf4e1] px-2 py-0.5 text-xs font-semibold text-[#6a4c0e] dark:bg-[#2a2417] dark:text-[#ebd08a] tabular-nums">
                  Goal {safeDailyGoal}m
                </span>
              </div>

              <div className="grid h-full grid-cols-7 gap-2.5 items-end">
                {metrics.days.map((day) => {
                  const heightPct =
                    day.minutes > 0
                      ? Math.max(8, Math.round((day.minutes / metrics.chartMax) * 100))
                      : 4;
                  const isSelected = activeDay?.key === day.key;
                  return (
                    <button
                      key={day.key}
                      type="button"
                      onClick={() => setSelectedDayKey(day.key)}
                      className="group relative flex h-full flex-col items-center justify-end cursor-pointer focus:outline-none"
                      title={`${day.label}: ${day.minutes} min (${Math.round(
                        (day.minutes / safeDailyGoal) * 100
                      )}% of goal)`}
                    >
                      <span className="mb-1 flex h-4 items-center text-xs font-semibold tabular-nums text-[#5a635c] dark:text-[#98a19a]">
                        {day.goalMet ? (
                          <Check className="h-4 w-4 text-[#c89b3c] dark:text-[#ebd08a]" strokeWidth={2.5} />
                        ) : day.minutes > 0 ? (
                          `${day.minutes}m`
                        ) : (
                          ''
                        )}
                      </span>
                      <div
                        className={`w-full rounded-t-md transition-all ${
                          day.goalMet
                            ? 'bg-[#1a3b2b] border-t-2 border-[#c89b3c] dark:bg-[#b8cfc0] dark:border-[#ebd08a]'
                            : day.isToday
                            ? 'bg-[#4f745e] dark:bg-[#7fa38c]'
                            : day.minutes > 0
                            ? 'bg-[#7d9c88] dark:bg-[#526e5c]'
                            : 'bg-[#dfd9cc] dark:bg-[#2a312c]'
                        } ${
                          isSelected
                            ? 'ring-2 ring-[#1a3b2b]/40 dark:ring-[#b8cfc0]/50'
                            : 'group-hover:opacity-90'
                        }`}
                        style={{ height: `${heightPct}%` }}
                      />
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-7 gap-2.5">
              {metrics.days.map((day) => {
                const isSelected = activeDay?.key === day.key;
                return (
                  <button
                    key={day.key}
                    type="button"
                    onClick={() => setSelectedDayKey(day.key)}
                    className={`text-center text-xs font-semibold cursor-pointer ${
                      day.isToday || isSelected
                        ? 'text-[#121614] dark:text-[#f2efe9]'
                        : 'text-[#6c746d] dark:text-[#8d968f]'
                    }`}
                  >
                    {day.short}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Selected Day Readout */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e0dbd0] pt-2.5 text-xs sm:text-sm font-medium text-[#49524b] dark:border-[#2a312c] dark:text-[#a4aba5] tabular-nums">
            <span>
              <strong className="font-semibold text-[#121614] dark:text-[#eae7e0]">
                {activeDay?.label}
              </strong>
              {' · '}
              {activeDay?.minutes ?? 0} min
              {activeDay?.goalMet ? ' · Goal reached' : ''}
            </span>
            <span>
              Avg {metrics.avgMin} min/day · {metrics.goalsMetDays}/7 goal days
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
