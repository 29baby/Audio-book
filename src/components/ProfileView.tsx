import React, { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  sendEmailVerification,
  sendPasswordResetEmail,
  signOut,
  updateProfile,
} from 'firebase/auth';
import {
  BookOpen,
  Check,
  Clock,
  Cloud,
  CloudLightning,
  Loader2,
  LogOut,
  Mail,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Sun,
  Target,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import type { ListeningEventRecord } from '../services/accountSyncService';
import { auth } from '../services/firebase';
import {
  formatAuthProviderLabel,
  updateUserProfile,
  type FavoriteGenre,
  type UserProfileRecord,
} from '../services/userProfileService';
import type { DailyListeningLog, RoomMood, VoiceEngine } from '../types/audiobook';
import { formatDuration } from '../utils/textAndTime';
import { AuthPanel } from './AuthPanel';
import { ListeningRhythmYearView } from './ListeningRhythmYearView';
import { VinylCollectionCard } from './VinylCollectionCard';

interface ProfileViewProps {
  authReady: boolean;
  user: User | null;
  profile: UserProfileRecord | null;
  profileLoading: boolean;
  profileError: string | null;
  cloudSyncError?: string | null;
  onRetrySync?: () => void;
  listeningEvents?: ListeningEventRecord[];
  importedCount: number;
  bookmarkCount: number;
  minutesToday: number;
  listeningLog?: DailyListeningLog;
  dailyGoalMinutes?: number;
  weeklyGoalDays?: number;
  celebrateGoals?: boolean;
  lastCelebratedDailyDate?: string;
  lastCelebratedWeeklyKey?: string;
  onUpdateGoals?: (patch: {
    dailyGoalMinutes?: number;
    weeklyGoalDays?: number;
    celebrateGoals?: boolean;
    lastCelebratedDailyDate?: string;
    lastCelebratedWeeklyKey?: string;
  }) => void;
  onProfileUpdated: (next: Partial<UserProfileRecord>) => void;
  onApplySyncedPreferences: (prefs: {
    theme: 'light' | 'dark';
    voiceEngine: VoiceEngine;
  }) => void;
  roomMood?: RoomMood;
  onChangeRoomMood?: (mood: RoomMood) => void;
  onShowToast: (message: string) => void;
}

const ATMOSPHERE_OPTIONS: Array<{
  id: RoomMood;
  label: string;
  description: string;
  swatch: string;
  toast: string;
}> = [
  {
    id: 'normal',
    label: 'Default',
    description: 'Follows Light / Dark Mode',
    swatch: 'linear-gradient(135deg, #efe9dc 0%, #cfc6b5 50%, #242926 100%)',
    toast: 'Fireplace room set to Default',
  },
  {
    id: 'storm',
    label: 'Storm',
    description: 'Rain, clouds & lightning flashes',
    swatch: 'linear-gradient(180deg, #1b2735 0%, #374b5e 54%, #6a8298 100%)',
    toast: 'Fireplace room set to Storm',
  },
];

const GENRE_OPTIONS: FavoriteGenre[] = [
  'Books',
  'Articles',
  'Study & Notes',
  'Audio Files',
];

export function ProfileView({
  authReady,
  user,
  profile,
  profileLoading,
  profileError,
  cloudSyncError = null,
  onRetrySync,
  listeningEvents = [],
  importedCount,
  bookmarkCount,
  minutesToday,
  listeningLog = {},
  dailyGoalMinutes: initialDailyGoal = 30,
  weeklyGoalDays = 5,
  celebrateGoals = true,
  lastCelebratedDailyDate,
  lastCelebratedWeeklyKey,
  onUpdateGoals,
  onProfileUpdated,
  onApplySyncedPreferences,
  roomMood = 'normal',
  onChangeRoomMood,
  onShowToast,
}: ProfileViewProps) {
  const [displayName, setDisplayName] = useState('');
  const [bio, setBio] = useState('');
  const [favoriteGenre, setFavoriteGenre] = useState<FavoriteGenre>('Books');
  const [dailyGoalMinutes, setDailyGoalMinutes] = useState(initialDailyGoal);
  const [activeWeeklyGoalDays, setActiveWeeklyGoalDays] = useState(weeklyGoalDays);
  const [showGoalEditor, setShowGoalEditor] = useState(false);
  const [preferredVoiceEngine, setPreferredVoiceEngine] = useState<VoiceEngine>('browser');
  const [preferredTheme, setPreferredTheme] = useState<'light' | 'dark'>('light');

  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const { isInstallable, isInstalled, install, openPopup } = usePWAInstall();
  const [installingApp, setInstallingApp] = useState(false);

  useEffect(() => {
    if (initialDailyGoal && initialDailyGoal !== dailyGoalMinutes && !profile) {
      setDailyGoalMinutes(initialDailyGoal);
    }
  }, [initialDailyGoal]);

  useEffect(() => {
    setActiveWeeklyGoalDays(weeklyGoalDays);
  }, [weeklyGoalDays]);

  useEffect(() => {
    if (!profile) return;
    setDisplayName(profile.displayName);
    setBio(profile.bio);
    setFavoriteGenre(profile.favoriteGenre);
    setDailyGoalMinutes(profile.dailyGoalMinutes);
    setPreferredVoiceEngine(profile.preferredVoiceEngine);
    setPreferredTheme(profile.preferredTheme);
    setAvatarFailed(false);
  }, [profile]);

  if (!authReady || profileLoading) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <div className="inline-flex items-center gap-2.5 text-sm font-semibold text-[#49524b] dark:text-[#a4aba5]">
          <Loader2 className="h-5 w-5 animate-spin text-[#1a3b2b] dark:text-[#b8cfc0]" />
          Loading profile...
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthPanel onSuccessMessage={onShowToast} />;
  }

  const initials = (profile?.displayName || user.displayName || user.email || 'F')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase() || '')
    .join('');

  const providerLabel = formatAuthProviderLabel(
    profile?.authProvider || user.providerData?.[0]?.providerId || 'password'
  );
  const goalPct =
    dailyGoalMinutes > 0
      ? Math.min(100, Math.round((minutesToday / dailyGoalMinutes) * 100))
      : 0;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setActionNotice(null);
    setSaveSuccess(false);

    const cleanName = displayName.trim().slice(0, 80);
    if (!cleanName) {
      setFormError('Display name is required.');
      return;
    }

    const clampedGoal = Math.max(5, Math.min(480, Math.round(Number(dailyGoalMinutes) || 30)));
    const cleanBio = bio.trim().slice(0, 300);

    setIsSaving(true);
    try {
      await updateUserProfile(user.uid, {
        displayName: cleanName,
        bio: cleanBio,
        favoriteGenre,
        dailyGoalMinutes: clampedGoal,
        preferredVoiceEngine,
        preferredTheme,
      });

      if (user.displayName !== cleanName) {
        await updateProfile(user, { displayName: cleanName }).catch(() => {});
      }

      onProfileUpdated({
        displayName: cleanName,
        bio: cleanBio,
        favoriteGenre,
        dailyGoalMinutes: clampedGoal,
        preferredVoiceEngine,
        preferredTheme,
      });
      onApplySyncedPreferences({
        theme: preferredTheme,
        voiceEngine: preferredVoiceEngine,
      });

      setSaveSuccess(true);
      onShowToast('Profile saved');
      window.setTimeout(() => setSaveSuccess(false), 2000);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Could not save your profile right now.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleSendPasswordReset = async () => {
    if (!user.email) return;
    setFormError(null);
    setActionNotice(null);
    try {
      await sendPasswordResetEmail(auth, user.email);
      setActionNotice(`Password reset link sent to ${user.email}.`);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Could not send reset email right now.'
      );
    }
  };

  const handleResendVerification = async () => {
    setFormError(null);
    setActionNotice(null);
    try {
      await sendEmailVerification(user);
      setActionNotice(`Verification link sent to ${user.email}.`);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Could not send verification email right now.'
      );
    }
  };

  const handleSignOut = async () => {
    try {
      await signOut(auth);
      onShowToast('Signed out');
    } catch {
      setFormError('Could not sign out right now.');
    }
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-7 sm:px-8 sm:py-10 space-y-8">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-[#cfc9bb] pb-6 dark:border-[#2c322e]">
        <div className="flex items-center gap-4">
          {profile?.photoURL && !avatarFailed ? (
            <img
              src={profile.photoURL}
              alt={profile.displayName}
              referrerPolicy="no-referrer"
              onError={() => setAvatarFailed(true)}
              className="h-16 w-16 rounded-2xl border border-[#b0a99b] object-cover dark:border-[#353c37]"
            />
          ) : (
            <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-[#1a3b2b] bg-[#1a3b2b] font-display text-2xl font-semibold text-[#fcfbf8] dark:border-[#353c37] dark:bg-[#24342a] dark:text-[#eae7e0]">
              {initials}
            </div>
          )}
          <div className="min-w-0">
            <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-[#121614] dark:text-[#eae7e0] truncate">
              {profile?.displayName || user.displayName || 'Reader Profile'}
            </h1>
            <p className="mt-0.5 text-sm font-medium text-[#49524b] dark:text-[#a4aba5] truncate">
              {user.email} · Signed in via {providerLabel}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {!isInstalled && (
            <button
              type="button"
              disabled={installingApp}
              onClick={async () => {
                if (isInstallable) {
                  setInstallingApp(true);
                  try {
                    const outcome = await install();
                    if (outcome === 'accepted') {
                      onShowToast('Folio installed as an app');
                    }
                  } finally {
                    setInstallingApp(false);
                  }
                  return;
                }
                openPopup();
              }}
              className="folio-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl border-transparent bg-[#1a3b2b] px-4 py-2 text-xs sm:text-sm font-semibold text-[#fcfbf8] hover:bg-[#122a1e] disabled:opacity-65 dark:border-transparent dark:bg-[#b8cfc0] dark:text-[#141f19] dark:hover:bg-[#a6c2af] cursor-pointer whitespace-nowrap shrink-0"
            >
              {installingApp ? (
                <Loader2 className="h-[18px] w-[18px] animate-spin" strokeWidth={2.35} />
              ) : (
                <Smartphone className="h-[18px] w-[18px]" strokeWidth={2.35} />
              )}
              <span>{installingApp ? 'Installing...' : 'Install App'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleSignOut}
            className="folio-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#fcfbf8] px-4 py-2 text-xs sm:text-sm font-semibold text-[#121614] hover:border-[#c98e8e] hover:bg-[#f9eded] hover:text-[#8c2727] dark:bg-[#1c201d] dark:text-[#eae7e0] dark:hover:bg-[#2e1e1e] dark:hover:text-[#e4aaaa] cursor-pointer whitespace-nowrap shrink-0"
          >
            <LogOut className="h-[18px] w-[18px]" strokeWidth={2.35} />
            Sign Out
          </button>
        </div>
      </div>

      {profileError && (
        <div
          role="alert"
          className="rounded-xl border border-[#c98e8e] bg-[#f9eded] p-4 text-sm font-semibold text-[#8c2727] dark:border-[#523232] dark:bg-[#2e1e1e] dark:text-[#e4aaaa]"
        >
          {profileError}
        </div>
      )}

      {cloudSyncError && (
        <div
          role="alert"
          className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-[#c98e8e] bg-[#f9eded] p-4 text-sm font-semibold text-[#8c2727] dark:border-[#523232] dark:bg-[#2e1e1e] dark:text-[#e4aaaa]"
        >
          <span>{cloudSyncError}</span>
          {onRetrySync && (
            <button
              type="button"
              onClick={onRetrySync}
              className="folio-btn inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#fcfbf8] px-3 py-1.5 text-xs font-semibold text-[#8c2727] hover:bg-[#f2e2e2] dark:bg-[#1c201d] dark:text-[#e4aaaa] cursor-pointer shrink-0"
            >
              <RefreshCw className="h-3.5 w-3.5" strokeWidth={2.4} />
              Retry Sync
            </button>
          )}
        </div>
      )}

      <div className="folio-card-sm flex items-start gap-3 rounded-xl border-[#8fae9a] bg-[#dce8df] p-4 text-sm font-medium text-[#163626] dark:border-[#32463a] dark:bg-[#1f2b24] dark:text-[#b8cfc0]">
        <Cloud className="mt-0.5 h-5 w-5 shrink-0" strokeWidth={2.3} />
        <p className="leading-relaxed">
          Your uploaded books (full text for EPUB, PDF, text, and links), chapter and sentence progress, bookmarks, listening history, music favorites, offline list, and studio settings are synced under this account. Raw uploaded audio files stay on the device where they were added, while their progress and history carry over everywhere.
        </p>
      </div>

      {/* Reading Summary Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="folio-card-sm rounded-xl border-[#c8a5ad] bg-[#f4e8eb] p-5 dark:bg-[#2a2224]">
          <p className="text-xs sm:text-sm font-semibold text-[#5d2833] dark:text-[#c9a4aa]">
            Library Items
          </p>
          <p className="mt-1 font-display text-3xl sm:text-4xl font-semibold text-[#121614] dark:text-[#eae7e0] tabular-nums">
            {importedCount}
          </p>
        </div>

        <div className="folio-card-sm rounded-xl border-[#8fae9a] bg-[#dce8df] p-5 dark:bg-[#1f2b24]">
          <p className="text-xs sm:text-sm font-semibold text-[#163626] dark:text-[#b8cfc0]">
            Saved Bookmarks
          </p>
          <p className="mt-1 font-display text-3xl sm:text-4xl font-semibold text-[#121614] dark:text-[#eae7e0] tabular-nums">
            {bookmarkCount}
          </p>
        </div>

        <div className="folio-card-sm rounded-xl bg-[#fcfbf8] p-5 dark:bg-[#1c201d]">
          <div className="flex items-center justify-between gap-2 text-xs sm:text-sm font-semibold text-[#49524b] dark:text-[#a4aba5]">
            <span>Daily Goal</span>
            <span className="tabular-nums text-[#121614] dark:text-[#eae7e0]">
              {minutesToday} / {dailyGoalMinutes} min
            </span>
          </div>
          <div className="mt-3.5 h-2.5 w-full overflow-hidden rounded-full bg-[#d6d0c3] dark:bg-[#2a302c]">
            <div
              className="h-full rounded-full bg-[#1a3b2b] dark:bg-[#b8cfc0]"
              style={{ width: `${goalPct}%` }}
            />
          </div>
        </div>
      </div>

      {/* Listening Rhythm Section with User's Uploaded Capsule Design */}
      <section className="space-y-4" aria-label="Listening Rhythm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#cfc9bb] pb-3.5 dark:border-[#2c322e]">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#b8b1a3] bg-[#f1ede4] text-[#1a3b2b] dark:border-[#353c37] dark:bg-[#232925] dark:text-[#b8cfc0]">
              <Target className="h-6 w-6" strokeWidth={2.35} />
            </span>
            <div>
              <h2 className="font-magazine text-[34px] sm:text-[46px] font-extrabold leading-[1.0] tracking-[-0.038em] text-[#121614] dark:text-[#eae7e0]">
                Listening Rhythm
              </h2>
              <p className="text-xs sm:text-sm font-medium text-[#49524b] dark:text-[#9ca59e] tabular-nums">
                {minutesToday} / {dailyGoalMinutes} min today · Annual cadence and streaks
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowGoalEditor((v) => !v)}
            className={`folio-btn inline-flex min-h-[42px] items-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap ${
              showGoalEditor
                ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                : 'border-[#b0a99b] bg-[#f4f0e7] text-[#121614] hover:bg-[#e8e2d5] dark:border-[#353c37] dark:bg-[#151a17] dark:text-[#eae7e0] dark:hover:bg-[#232925]'
            }`}
          >
            <SlidersHorizontal className="h-4 w-4" strokeWidth={2.3} />
            {showGoalEditor ? 'Done Editing' : 'Adjust Rhythm Goals'}
          </button>
        </div>

        {/* Goal Customization Drawer */}
        {showGoalEditor && (
          <div className="rounded-2xl border border-[#cfc9bb] bg-[#f4f0e7] p-5 sm:p-6 dark:border-[#2c322e] dark:bg-[#151a17] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-lg font-semibold text-[#121614] dark:text-[#eae7e0]">
                  Customize Listening Goals
                </h3>
                <p className="text-xs sm:text-sm font-medium text-[#49524b] dark:text-[#9ca59e]">
                  Set your daily target and weekly active days to guide your reading streak.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDailyGoalMinutes(30);
                  setActiveWeeklyGoalDays(5);
                  onUpdateGoals?.({ dailyGoalMinutes: 30, weeklyGoalDays: 5, celebrateGoals: true });
                  onProfileUpdated({ dailyGoalMinutes: 30 });
                  onShowToast('Reset goals to 30 min / 5 days');
                }}
                className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-[#5d2833] hover:underline dark:text-[#d4aeb4] cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" strokeWidth={2.4} />
                Reset defaults
              </button>
            </div>

            <div className="grid gap-5 md:grid-cols-2">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-[#121614] dark:text-[#eae7e0]">
                    Daily Target
                  </span>
                  <span className="text-sm font-bold text-[#1a3b2b] dark:text-[#b8cfc0] tabular-nums">
                    {dailyGoalMinutes} min/day
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {[15, 20, 30, 45, 60, 90, 120].map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => {
                        setDailyGoalMinutes(mins);
                        onUpdateGoals?.({ dailyGoalMinutes: mins });
                        onProfileUpdated({ dailyGoalMinutes: mins });
                      }}
                      className={`rounded-lg border px-3 py-1.5 text-xs sm:text-sm font-semibold cursor-pointer tabular-nums transition-colors ${
                        dailyGoalMinutes === mins
                          ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                          : 'border-[#c4bdb0] bg-[#fcfbf8] text-[#353d37] hover:bg-[#eae4d8] dark:border-[#353c37] dark:bg-[#1e2420] dark:text-[#b2b9b3]'
                      }`}
                    >
                      {mins}m
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-[#121614] dark:text-[#eae7e0]">
                    Weekly Active Days
                  </span>
                  <span className="text-sm font-bold text-[#1a3b2b] dark:text-[#b8cfc0] tabular-nums">
                    {activeWeeklyGoalDays} days/week
                  </span>
                </div>
                <div className="grid grid-cols-7 gap-1.5">
                  {[1, 2, 3, 4, 5, 6, 7].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => {
                        setActiveWeeklyGoalDays(d);
                        onUpdateGoals?.({ weeklyGoalDays: d });
                      }}
                      className={`rounded-lg border py-1.5 text-xs sm:text-sm font-semibold cursor-pointer tabular-nums transition-colors ${
                        activeWeeklyGoalDays === d
                          ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                          : 'border-[#c4bdb0] bg-[#fcfbf8] text-[#353d37] hover:bg-[#eae4d8] dark:border-[#353c37] dark:bg-[#1e2420] dark:text-[#b2b9b3]'
                      }`}
                    >
                      {d}d
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* The Exact Capsule Heatmap from the User's Image */}
        <ListeningRhythmYearView
          listeningLog={listeningLog}
          dailyGoalMinutes={dailyGoalMinutes}
          weeklyGoalDays={activeWeeklyGoalDays}
          onGoalChange={(mins) => {
            setDailyGoalMinutes(mins);
            onUpdateGoals?.({ dailyGoalMinutes: mins });
            onProfileUpdated({ dailyGoalMinutes: mins });
          }}
        />
      </section>

      {/* Vinyl Collection & Custom Uploads */}
      <VinylCollectionCard onShowToast={onShowToast} />

      {/* Fireplace Room Atmosphere Selector (instant, scoped exclusively to the fireplace room) */}
      <section className="folio-card-sm rounded-2xl bg-[#fcfbf8] p-6 sm:p-7 dark:bg-[#1c201d] space-y-5">
        <div className="flex items-center gap-3 border-b border-[#cfc9bb] pb-3.5 dark:border-[#2c322e]">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#b0a99b] bg-[#f1ede4] text-[#1a3b2b] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#b8cfc0]">
            {roomMood === 'storm' ? (
              <CloudLightning className="h-5 w-5" strokeWidth={2.25} />
            ) : (
              <Sun className="h-5 w-5" strokeWidth={2.25} />
            )}
          </span>
          <div>
            <h2 className="font-display text-xl sm:text-2xl font-semibold text-[#121614] dark:text-[#eae7e0]">
              Fireplace Room Atmosphere
            </h2>
            <p className="mt-0.5 text-xs sm:text-sm font-medium text-[#49524b] dark:text-[#a4aba5]">
              Changes the weather and reflective light strictly inside the fireplace room.
            </p>
          </div>
        </div>

        <div
          role="radiogroup"
          aria-label="Fireplace room atmosphere"
          className="grid grid-cols-1 gap-3 sm:grid-cols-2"
        >
          {ATMOSPHERE_OPTIONS.map((option) => {
            const isSelected = roomMood === option.id;
            const Icon = option.id === 'storm' ? CloudLightning : Sun;

            return (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={isSelected}
                onClick={() => {
                  if (roomMood === option.id) return;
                  onChangeRoomMood?.(option.id);
                  onShowToast(option.toast);
                }}
                className={`group flex flex-col overflow-hidden rounded-xl border text-left transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1a3b2b]/60 dark:focus-visible:ring-[#b8cfc0]/60 ${
                  isSelected
                    ? 'border-[#1a3b2b] bg-[#f1ede4] shadow-sm dark:border-[#b8cfc0] dark:bg-[#232b26]'
                    : 'border-[#c8c1b4] bg-[#f6f3ec] hover:border-[#8fae9a] hover:bg-[#efeae0] dark:border-[#323934] dark:bg-[#151a17] dark:hover:border-[#495c50] dark:hover:bg-[#1e2521]'
                }`}
              >
                <div
                  className="relative h-14 w-full"
                  style={{ background: option.swatch }}
                >
                  <span
                    className={`absolute left-2.5 top-2.5 flex h-7 w-7 items-center justify-center rounded-lg backdrop-blur-sm ${
                      option.id === 'normal'
                        ? 'bg-[#141715]/75 text-[#fcfbf8]'
                        : 'bg-black/35 text-white'
                    }`}
                  >
                    <Icon className="h-4 w-4" strokeWidth={2.2} />
                  </span>
                  {isSelected && (
                    <span className="absolute right-2.5 top-2.5 flex h-6 w-6 items-center justify-center rounded-full bg-[#1a3b2b] text-[#fcfbf8] shadow-sm dark:bg-[#b8cfc0] dark:text-[#141f19]">
                      <Check className="h-3.5 w-3.5" strokeWidth={2.8} />
                    </span>
                  )}
                </div>
                <div className="p-3">
                  <p className="text-sm font-semibold text-[#121614] dark:text-[#eae7e0]">
                    {option.label}
                  </p>
                  <p className="mt-0.5 text-[11px] sm:text-xs font-medium leading-snug text-[#49524b] dark:text-[#9ca59e]">
                    {option.description}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Saved Profile Form */}
      <form
        onSubmit={handleSave}
        className="folio-card rounded-2xl bg-[#fcfbf8] p-6 sm:p-7 dark:bg-[#1c201d] space-y-5"
      >
        <div className="border-b border-[#cfc9bb] pb-3.5 dark:border-[#2c322e]">
          <h2 className="font-display text-xl sm:text-2xl font-semibold text-[#121614] dark:text-[#eae7e0]">
            Saved Profile Information
          </h2>
          <p className="mt-1 text-xs sm:text-sm font-medium text-[#49524b] dark:text-[#a4aba5]">
            Stored privately under your account — only you can read or edit these details.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="text-xs sm:text-sm font-semibold text-[#121614] dark:text-[#eae7e0]">
              Display Name
            </span>
            <input
              type="text"
              maxLength={80}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-[#b0a99b] bg-[#f1ede4] px-3.5 py-2.5 text-sm sm:text-base font-medium text-[#121614] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0]"
            />
          </label>

          <label className="block">
            <span className="text-xs sm:text-sm font-semibold text-[#121614] dark:text-[#eae7e0]">
              Account Email
            </span>
            <input
              type="email"
              readOnly
              value={user.email || ''}
              className="mt-1.5 w-full rounded-xl border border-[#cfc9bb] bg-[#e9e4d9] px-3.5 py-2.5 text-sm sm:text-base font-medium text-[#49524b] dark:border-[#2c322e] dark:bg-[#141715]/60 dark:text-[#8d968f]"
            />
          </label>
        </div>

        <label className="block">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs sm:text-sm font-semibold text-[#121614] dark:text-[#eae7e0]">
              Short Bio
            </span>
            <span className="text-xs font-medium text-[#49524b] dark:text-[#a4aba5] tabular-nums">
              {bio.length}/300
            </span>
          </div>
          <textarea
            rows={3}
            maxLength={300}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            placeholder="Share what kinds of books, essays, or podcasts you love listening to..."
            className="mt-1.5 w-full resize-y rounded-xl border border-[#b0a99b] bg-[#f1ede4] px-3.5 py-2.5 text-sm sm:text-base leading-relaxed text-[#121614] placeholder:text-[#636b64] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0]"
          />
        </label>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block">
            <span className="text-xs sm:text-sm font-semibold text-[#121614] dark:text-[#eae7e0]">
              Favorite Category
            </span>
            <select
              value={favoriteGenre}
              onChange={(e) => setFavoriteGenre(e.target.value as FavoriteGenre)}
              className="mt-1.5 w-full rounded-xl border border-[#b0a99b] bg-[#f1ede4] px-3.5 py-2.5 text-sm font-semibold text-[#121614] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0] cursor-pointer"
            >
              {GENRE_OPTIONS.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="text-xs sm:text-sm font-semibold text-[#121614] dark:text-[#eae7e0]">
              Daily Goal (minutes)
            </span>
            <input
              type="number"
              min={5}
              max={480}
              value={dailyGoalMinutes}
              onChange={(e) => setDailyGoalMinutes(Number(e.target.value))}
              className="mt-1.5 w-full rounded-xl border border-[#b0a99b] bg-[#f1ede4] px-3.5 py-2.5 text-sm font-semibold text-[#121614] tabular-nums dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0]"
            />
          </label>

          <label className="block">
            <span className="text-xs sm:text-sm font-semibold text-[#121614] dark:text-[#eae7e0]">
              Default Voice Engine
            </span>
            <select
              value={preferredVoiceEngine}
              onChange={(e) => setPreferredVoiceEngine(e.target.value as VoiceEngine)}
              className="mt-1.5 w-full rounded-xl border border-[#b0a99b] bg-[#f1ede4] px-3.5 py-2.5 text-sm font-semibold text-[#121614] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0] cursor-pointer"
            >
              <option value="deepgram">Deepgram Aura</option>
              <option value="elevenlabs">ElevenLabs</option>
              <option value="browser">Free Voices (Background Ready)</option>
            </select>
          </label>

          <label className="block">
            <span className="text-xs sm:text-sm font-semibold text-[#121614] dark:text-[#eae7e0]">
              Preferred Theme
            </span>
            <select
              value={preferredTheme}
              onChange={(e) => setPreferredTheme(e.target.value as 'light' | 'dark')}
              className="mt-1.5 w-full rounded-xl border border-[#b0a99b] bg-[#f1ede4] px-3.5 py-2.5 text-sm font-semibold text-[#121614] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0] cursor-pointer"
            >
              <option value="light">Light Paper</option>
              <option value="dark">Evening Study</option>
            </select>
          </label>
        </div>

        {formError && (
          <p
            role="alert"
            className="rounded-xl border border-[#c98e8e] bg-[#f9eded] px-4 py-2.5 text-xs sm:text-sm font-semibold text-[#8c2727] dark:border-[#523232] dark:bg-[#2e1e1e] dark:text-[#e4aaaa]"
          >
            {formError}
          </p>
        )}

        {actionNotice && (
          <p
            role="status"
            className="rounded-xl border border-[#8fae9a] bg-[#dce8df] px-4 py-2.5 text-xs sm:text-sm font-semibold text-[#163626] dark:border-[#32463a] dark:bg-[#1f2b24] dark:text-[#b8cfc0]"
          >
            {actionNotice}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
          <button
            type="submit"
            disabled={isSaving}
            className="folio-btn inline-flex min-h-[46px] items-center gap-2 rounded-xl border-transparent bg-[#1a3b2b] px-6 py-2.5 text-sm font-semibold text-[#fcfbf8] hover:bg-[#122a1e] disabled:opacity-60 dark:border-transparent dark:bg-[#b8cfc0] dark:text-[#141f19] dark:hover:bg-[#a6c2af] cursor-pointer"
          >
            {isSaving ? (
              <Loader2 className="h-5 w-5 animate-spin" strokeWidth={2.4} />
            ) : saveSuccess ? (
              <Check className="h-5 w-5" strokeWidth={2.5} />
            ) : (
              <Save className="h-5 w-5" strokeWidth={2.35} />
            )}
            {saveSuccess ? 'Saved' : isSaving ? 'Saving...' : 'Save Profile'}
          </button>
        </div>
      </form>

      {/* Account Security */}
      <section className="folio-card-sm rounded-2xl bg-[#fcfbf8] p-6 dark:bg-[#1c201d] space-y-4">
        <div className="flex items-center gap-3 border-b border-[#cfc9bb] pb-3.5 dark:border-[#2c322e]">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#b0a99b] bg-[#f1ede4] text-[#1a3b2b] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#b8cfc0]">
            <ShieldCheck className="h-6 w-6" strokeWidth={2.35} />
          </span>
          <h2 className="font-display text-xl sm:text-2xl font-semibold text-[#121614] dark:text-[#eae7e0]">
            Account Security
          </h2>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm sm:text-base font-semibold text-[#121614] dark:text-[#eae7e0]">
              Email verification: {user.emailVerified ? 'Verified' : 'Not verified yet'}
            </p>
            <p className="text-xs sm:text-sm text-[#49524b] dark:text-[#a4aba5]">
              Sign-in provider: {providerLabel}
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            {!user.emailVerified && user.email && (
              <button
                type="button"
                onClick={handleResendVerification}
                className="folio-btn inline-flex min-h-[42px] items-center gap-2 rounded-xl border-[#c8a5ad] bg-[#f4e8eb] px-4 py-2 text-xs sm:text-sm font-semibold text-[#5d2833] hover:bg-[#ecdbe0] dark:bg-[#2a2224] dark:text-[#c9a4aa] cursor-pointer"
              >
                <Mail className="h-4 w-4" strokeWidth={2.35} />
                Verify Email
              </button>
            )}
            {user.email && (
              <button
                type="button"
                onClick={handleSendPasswordReset}
                className="folio-btn inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#f1ede4] px-4 py-2 text-xs sm:text-sm font-semibold text-[#121614] hover:bg-[#e6e0d3] dark:bg-[#242926] dark:text-[#eae7e0] cursor-pointer"
              >
                Send Password Reset
              </button>
            )}
          </div>
        </div>
      </section>
      {/* Synced Chronological Book Listening History */}
      <section className="folio-card-sm rounded-2xl bg-[#fcfbf8] p-6 dark:bg-[#1c201d] space-y-4">
        <div className="flex items-center gap-3 border-b border-[#cfc9bb] pb-3.5 dark:border-[#2c322e]">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#b0a99b] bg-[#f1ede4] text-[#1a3b2b] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#b8cfc0]">
            <Clock className="h-5 w-5" strokeWidth={2.35} />
          </span>
          <div>
            <h2 className="font-display text-xl sm:text-2xl font-semibold text-[#121614] dark:text-[#eae7e0]">
              Listening History
            </h2>
            <p className="text-xs sm:text-sm font-medium text-[#49524b] dark:text-[#a4aba5]">
              Your book sessions synced chronologically across devices
            </p>
          </div>
        </div>

        {(() => {
          const bookEvents = listeningEvents.filter((ev) => ev.kind === 'book');
          if (bookEvents.length === 0) {
            return (
              <p className="py-6 text-center text-sm font-medium text-[#49524b] dark:text-[#a4aba5]">
                No book listening sessions recorded yet. Start a book to build your history.
              </p>
            );
          }

          return (
            <ul className="divide-y divide-[#dfd9cc] dark:divide-[#2c322e]">
              {bookEvents.slice(0, 40).map((ev) => {
                const playedDate = new Date(ev.playedAtMs);
                const timestamp = Number.isNaN(playedDate.getTime())
                  ? ''
                  : playedDate.toLocaleString(undefined, {
                      month: 'short',
                      day: 'numeric',
                      hour: 'numeric',
                      minute: '2-digit',
                    });
                const posLabel =
                  ev.durationSeconds > 0
                    ? `${formatDuration(ev.positionSeconds)} / ${formatDuration(ev.durationSeconds)}`
                    : ev.positionSeconds > 0
                    ? formatDuration(ev.positionSeconds)
                    : '';

                return (
                  <li key={ev.id} className="flex items-start gap-3.5 py-3.5">
                    <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#8fae9a] bg-[#dce8df] text-[#163626] dark:border-[#32463a] dark:bg-[#1f2b24] dark:text-[#b8cfc0]">
                      <BookOpen className="h-4 w-4" strokeWidth={2.35} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm sm:text-base font-semibold text-[#121614] dark:text-[#eae7e0]">
                        {ev.title}
                      </p>
                      <p className="truncate text-xs sm:text-sm font-medium text-[#49524b] dark:text-[#a4aba5]">
                        {[
                          ev.subtitle,
                          ev.chapterTitle
                            ? `Ch ${ev.chapterIndex + 1} · ${ev.chapterTitle}`
                            : '',
                        ]
                          .filter(Boolean)
                          .join(' — ') || 'Book session'}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      {timestamp && (
                        <p className="text-xs font-semibold text-[#49524b] dark:text-[#a4aba5] tabular-nums">
                          {timestamp}
                        </p>
                      )}
                      {posLabel && (
                        <p className="mt-0.5 text-xs font-medium text-[#636b64] dark:text-[#8d968f] tabular-nums">
                          {posLabel}
                        </p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          );
        })()}
      </section>
    </div>
  );
}
