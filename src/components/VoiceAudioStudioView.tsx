import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Sliders,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  ALL_ACCENTS,
  EQ_PRESETS,
  getVoiceProfileById,
  matchBestVoice,
  VOICE_PROFILES,
} from '../data/voices';
import { ambientEngine } from '../services/ambientAudio';
import type {
  AmbientSound,
  AudioEqSettings,
  ElevenLabsModelId,
  ElevenLabsVoice,
  UserPreferences,
  VoiceAccent,
  VoiceEngine,
  VoiceGender,
  VoiceProfile,
} from '../types/audiobook';

interface VoiceAudioStudioViewProps {
  preferences: UserPreferences;
  rawVoices: SpeechSynthesisVoice[];
  isBookPlaying: boolean;
  elevenLabsConfigured: boolean | null;
  elevenLabsVoices: ElevenLabsVoice[];
  elevenLabsLoading: boolean;
  elevenLabsError: string | null;
  onRefreshElevenLabs: () => void;
  onPauseBook: () => void;
  onUpdatePrefs: (patch: Partial<UserPreferences>) => void;
  onApplyProfile: (profile: VoiceProfile) => void;
  onResetDefaults: () => void;
}

const AMBIENT_OPTIONS: { id: AmbientSound; label: string; note: string }[] = [
  { id: 'off', label: 'Off', note: 'Pure voice' },
  { id: 'rain', label: 'Soft Rain', note: 'Gentle drizzle' },
  { id: 'fireplace', label: 'Fireplace', note: 'Warm crackle' },
  { id: 'brown-noise', label: 'Library Hush', note: 'Deep focus bed' },
];

const ELEVENLABS_MODELS: { id: ElevenLabsModelId; label: string; note: string }[] = [
  {
    id: 'eleven_flash_v2_5',
    label: 'Flash v2.5',
    note: 'Fastest streaming & lowest latency for long books',
  },
  {
    id: 'eleven_multilingual_v2',
    label: 'Multilingual v2',
    note: 'Richest storytelling emotion & natural cadence',
  },
];

const AVATAR_PALETTE = [
  { bg: '#dbeafe', ink: '#1e3a8a' },
  { bg: '#fef3c7', ink: '#78350f' },
  { bg: '#dcfce7', ink: '#14532d' },
  { bg: '#fce7f3', ink: '#831843' },
  { bg: '#e0e7ff', ink: '#312e81' },
  { bg: '#ffedd5', ink: '#7c2d12' },
];

function getAvatarColors(seed: string): { bg: string; ink: string } {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
}

function titleCase(value: string): string {
  if (!value) return '';
  return value
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function VoiceAudioStudioView({
  preferences,
  rawVoices,
  isBookPlaying,
  elevenLabsConfigured,
  elevenLabsVoices,
  elevenLabsLoading,
  elevenLabsError,
  onRefreshElevenLabs,
  onPauseBook,
  onUpdatePrefs,
  onApplyProfile,
  onResetDefaults,
}: VoiceAudioStudioViewProps) {
  const [genderFilter, setGenderFilter] = useState<'all' | VoiceGender>('all');
  const [accentFilter, setAccentFilter] = useState<'All' | VoiceAccent>('All');
  const [elGenderFilter, setElGenderFilter] = useState<'all' | 'female' | 'male'>('all');
  const [elAccentFilter, setElAccentFilter] = useState<string>('All');
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const [previewLoadingId, setPreviewLoadingId] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [sampleText, setSampleText] = useState(
    'Rain tapped gently against the window as the story unfolded, clear and unhurried, like a friend reading aloud by lamplight.'
  );

  const previewUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewBlobUrlRef = useRef<string | null>(null);
  const previewAbortRef = useRef<AbortController | null>(null);

  const isElevenLabsMode = preferences.voiceEngine === 'elevenlabs';

  const stopPreview = () => {
    setPreviewingId(null);
    setPreviewLoadingId(null);
    previewUtteranceRef.current = null;
    if (previewAbortRef.current) {
      previewAbortRef.current.abort();
      previewAbortRef.current = null;
    }
    if (previewAudioRef.current) {
      const el = previewAudioRef.current;
      try {
        el.onended = null;
        el.onerror = null;
        el.pause();
        el.removeAttribute('src');
        el.load();
      } catch {
        // Ignore
      }
    }
    if (previewBlobUrlRef.current) {
      try {
        URL.revokeObjectURL(previewBlobUrlRef.current);
      } catch {
        // Ignore
      }
      previewBlobUrlRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }
    if (!isBookPlaying) {
      ambientEngine.stop();
    }
  };

  useEffect(() => {
    return () => {
      stopPreview();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const previewBrowserVoice = (profile: VoiceProfile, useCurrentTuning = false) => {
    setPreviewError(null);
    if (previewingId === profile.id) {
      stopPreview();
      return;
    }
    if (isBookPlaying) onPauseBook();
    stopPreview();

    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;

    const text = sampleText.trim() || `Hello, I am ${profile.name}.`;
    const utterance = new SpeechSynthesisUtterance(text);
    const chosen = matchBestVoice(
      rawVoices.length > 0 ? rawVoices : window.speechSynthesis.getVoices(),
      profile,
      useCurrentTuning ? preferences.voiceURI : ''
    );
    if (chosen) {
      utterance.voice = chosen;
      utterance.lang = chosen.lang;
    }
    utterance.pitch = useCurrentTuning ? preferences.voicePitch : profile.defaultPitch;
    utterance.rate = useCurrentTuning ? preferences.playbackRate : profile.defaultRate;
    utterance.volume = preferences.audioVolume;

    if (useCurrentTuning && preferences.ambientSound !== 'off') {
      ambientEngine.play(preferences.ambientSound, preferences.ambientVolume);
    }

    utterance.onend = () => {
      setPreviewingId(null);
      previewUtteranceRef.current = null;
      if (!isBookPlaying) ambientEngine.stop();
    };
    utterance.onerror = () => {
      setPreviewingId(null);
      previewUtteranceRef.current = null;
      if (!isBookPlaying) ambientEngine.stop();
    };

    previewUtteranceRef.current = utterance;
    setPreviewingId(profile.id);
    window.speechSynthesis.speak(utterance);
  };

  const previewElevenLabsVoice = async (
    voice: ElevenLabsVoice,
    useCustomScript = false
  ) => {
    const key = useCustomScript ? `custom-${voice.voice_id}` : voice.voice_id;
    setPreviewError(null);
    if (previewingId === key || previewLoadingId === key) {
      stopPreview();
      return;
    }
    if (isBookPlaying) onPauseBook();
    stopPreview();

    // Free instant preview via ElevenLabs preview_url when not testing custom script
    if (!useCustomScript && voice.preview_url && voice.preview_url.startsWith('https://')) {
      const audio = previewAudioRef.current;
      if (!audio) {
        setPreviewError('Audio player is not ready. Please try again.');
        return;
      }
      audio.volume = Math.max(0, Math.min(1, preferences.audioVolume));
      audio.playbackRate = 1;
      audio.src = voice.preview_url;
      setPreviewingId(key);
      audio.onended = () => {
        setPreviewingId(null);
      };
      audio.onerror = () => {
        setPreviewingId(null);
        setPreviewError('Could not load the sample preview clip for this voice.');
      };
      try {
        await audio.play();
      } catch {
        setPreviewingId(null);
        setPreviewError('Playback was blocked. Click Hear again to play the sample.');
      }
      return;
    }

    // Custom test script or missing preview_url -> synthesize via server proxy
    const text = (sampleText.trim() || `Hello, I am ${voice.name}.`).slice(0, 400);
    const controller = new AbortController();
    previewAbortRef.current = controller;
    setPreviewLoadingId(key);

    try {
      const apiSpeed = Math.max(0.7, Math.min(1.2, preferences.playbackRate));
      const res = await fetch('/api/elevenlabs/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          text,
          voiceId: voice.voice_id,
          modelId: preferences.elevenLabsModelId,
          speed: apiSpeed,
          stability: preferences.elevenLabsStability,
          similarityBoost: preferences.elevenLabsSimilarity,
          style: preferences.elevenLabsStyle,
        }),
      });
      if (!res.ok) {
        let msg = 'Could not generate preview audio.';
        try {
          const data = (await res.json()) as { error?: string };
          if (data?.error) msg = data.error;
        } catch {
          // Ignore
        }
        throw new Error(msg);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      previewBlobUrlRef.current = url;

      const audio = previewAudioRef.current;
      if (!audio) {
        setPreviewLoadingId(null);
        if (previewBlobUrlRef.current) {
          URL.revokeObjectURL(previewBlobUrlRef.current);
          previewBlobUrlRef.current = null;
        }
        setPreviewError('Audio player is not ready. Please try again.');
        return;
      }
      audio.src = url;
      audio.volume = Math.max(0, Math.min(1, preferences.audioVolume));
      audio.playbackRate = Math.max(
        0.5,
        Math.min(2.2, preferences.playbackRate / apiSpeed)
      );

      if (useCustomScript && preferences.ambientSound !== 'off') {
        ambientEngine.play(preferences.ambientSound, preferences.ambientVolume);
      }

      audio.onended = () => {
        setPreviewingId(null);
        if (previewBlobUrlRef.current) {
          URL.revokeObjectURL(previewBlobUrlRef.current);
          previewBlobUrlRef.current = null;
        }
        if (!isBookPlaying) ambientEngine.stop();
      };
      audio.onerror = () => {
        setPreviewingId(null);
        if (!isBookPlaying) ambientEngine.stop();
        setPreviewError('Unable to play the generated preview audio.');
      };

      setPreviewLoadingId(null);
      setPreviewingId(key);
      await audio.play();
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setPreviewLoadingId(null);
      setPreviewingId(null);
      if (!isBookPlaying) ambientEngine.stop();
      setPreviewError(
        err instanceof Error ? err.message : 'Unable to generate voice preview.'
      );
    }
  };

  const filteredProfiles = useMemo(() => {
    return VOICE_PROFILES.filter((p) => {
      if (genderFilter !== 'all' && p.gender !== genderFilter) return false;
      if (accentFilter !== 'All' && p.accent !== accentFilter) return false;
      return true;
    });
  }, [accentFilter, genderFilter]);

  const elevenLabsAccents = useMemo(() => {
    const set = new Set<string>();
    for (const v of elevenLabsVoices) {
      const acc = v.labels?.accent?.trim();
      if (acc) set.add(acc.toLowerCase());
    }
    return ['All', ...Array.from(set).sort()];
  }, [elevenLabsVoices]);

  const filteredElevenLabsVoices = useMemo(() => {
    return elevenLabsVoices.filter((v) => {
      const gender = (v.labels?.gender ?? '').toLowerCase();
      const accent = (v.labels?.accent ?? '').toLowerCase();
      if (elGenderFilter !== 'all' && gender !== elGenderFilter) return false;
      if (elAccentFilter !== 'All' && accent !== elAccentFilter) return false;
      return true;
    });
  }, [elAccentFilter, elGenderFilter, elevenLabsVoices]);

  const activeProfile = getVoiceProfileById(preferences.voiceProfileId);
  const activeElevenLabsVoice = useMemo(
    () =>
      elevenLabsVoices.find((v) => v.voice_id === preferences.elevenLabsVoiceId) ?? null,
    [elevenLabsVoices, preferences.elevenLabsVoiceId]
  );
  const matchedActiveVoice = useMemo(
    () => matchBestVoice(rawVoices, activeProfile, preferences.voiceURI),
    [activeProfile, preferences.voiceURI, rawVoices]
  );

  const handleEngineSwitch = (engine: VoiceEngine) => {
    stopPreview();
    setPreviewError(null);
    onUpdatePrefs({ voiceEngine: engine });
  };

  const handleTestMix = () => {
    if (isElevenLabsMode && activeElevenLabsVoice) {
      previewElevenLabsVoice(activeElevenLabsVoice, true);
    } else if (isElevenLabsMode && !activeElevenLabsVoice) {
      setPreviewError('Select an ElevenLabs voice first, or switch to Browser Voices.');
    } else {
      previewBrowserVoice(activeProfile, true);
    }
  };

  const isTestingActive = isElevenLabsMode
    ? Boolean(
        activeElevenLabsVoice &&
          (previewingId === `custom-${activeElevenLabsVoice.voice_id}` ||
            previewLoadingId === `custom-${activeElevenLabsVoice.voice_id}`)
      )
    : previewingId === activeProfile.id;

  const updateEq = (patch: Partial<AudioEqSettings>) => {
    onUpdatePrefs({
      eqPreset: 'custom',
      eq: { ...preferences.eq, ...patch },
    });
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-7 sm:px-8 sm:py-10 space-y-8">
      <audio ref={previewAudioRef} preload="auto" playsInline className="hidden" />
      {/* Section Heading */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b-2 border-[#141518] pb-6 dark:border-[#e7e5df]">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-[#141518] dark:text-[#f3f2ed] sm:text-4xl">
            Voice &amp; Audio Studio
          </h1>
          <p className="mt-2 max-w-2xl text-sm sm:text-base font-medium text-stone-600 dark:text-stone-300">
            Choose lifelike ElevenLabs narrators or unlimited free browser voices, tune pacing and pauses so speech sounds human, and shape warmth with the built-in equalizer.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={handleTestMix}
            className="folio-btn inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#1d4ed8] px-4 py-2 text-sm font-bold text-white dark:bg-[#fbbf24] dark:text-[#141518] cursor-pointer whitespace-nowrap"
          >
            {isTestingActive ? (
              <>
                {previewLoadingId ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Square className="h-4 w-4 fill-current" />
                )}
                Stop Test
              </>
            ) : (
              <>
                <Play className="h-4 w-4 fill-current" />
                Test My Mix
              </>
            )}
          </button>
          <button
            type="button"
            onClick={onResetDefaults}
            className="folio-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-white px-4 py-2 text-sm font-bold text-[#141518] dark:bg-[#1a1f28] dark:text-white cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="h-4 w-4" />
            Reset
          </button>
        </div>
      </div>

      {/* VOICE ENGINE SWITCHER */}
      <div
        role="tablist"
        aria-label="Choose voice engine"
        className="grid grid-cols-1 gap-3 sm:grid-cols-2"
      >
        <button
          role="tab"
          type="button"
          aria-selected={isElevenLabsMode}
          onClick={() => handleEngineSwitch('elevenlabs')}
          className={`folio-card-sm flex items-center justify-between gap-3 rounded-xl px-5 py-4 text-left transition-colors cursor-pointer ${
            isElevenLabsMode
              ? 'bg-[#dbeafe] dark:bg-[#1e2d4a]'
              : 'bg-white hover:bg-stone-50 dark:bg-[#171b22] dark:hover:bg-[#1e2430]'
          }`}
        >
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border-2 border-[#141518] bg-[#1d4ed8] text-white dark:border-[#f3f2ed] dark:bg-[#fbbf24] dark:text-[#141518]">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <p className="font-display text-lg font-bold text-[#141518] dark:text-white">
                ElevenLabs Voices
              </p>
              <p className="text-xs font-semibold text-stone-600 dark:text-stone-300">
                Ultra-natural human narration · Lock-screen playback ready
              </p>
            </div>
          </div>
          {isElevenLabsMode && (
            <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 border-[#141518] bg-[#f59e0b] text-[#141518]">
              <Check className="h-4 w-4" strokeWidth={3} />
            </span>
          )}
        </button>

        <button
          role="tab"
          type="button"
          aria-selected={!isElevenLabsMode}
          onClick={() => handleEngineSwitch('browser')}
          className={`folio-card-sm flex items-center justify-between gap-3 rounded-xl px-5 py-4 text-left transition-colors cursor-pointer ${
            !isElevenLabsMode
              ? 'bg-[#fef3c7] dark:bg-[#2a2415]'
              : 'bg-white hover:bg-stone-50 dark:bg-[#171b22] dark:hover:bg-[#1e2430]'
          }`}
        >
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border-2 border-[#141518] bg-[#f59e0b] text-[#141518] dark:border-[#f3f2ed]">
              <Volume2 className="h-5 w-5" />
            </div>
            <div>
              <p className="font-display text-lg font-bold text-[#141518] dark:text-white">
                Browser Voices
              </p>
              <p className="text-xs font-semibold text-stone-600 dark:text-stone-300">
                Free, unlimited &amp; works offline for 15+ hours
              </p>
            </div>
          </div>
          {!isElevenLabsMode && (
            <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 border-[#141518] bg-[#1d4ed8] text-white">
              <Check className="h-4 w-4" strokeWidth={3} />
            </span>
          )}
        </button>
      </div>

      {/* ACTIVE VOICE BANNER */}
      <div className="folio-card rounded-xl bg-[#fef3c7] p-5 sm:p-6 dark:bg-[#1e2430]">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-4">
            {isElevenLabsMode ? (
              (() => {
                const displayName =
                  activeElevenLabsVoice?.name ||
                  preferences.elevenLabsVoiceName ||
                  'None Selected';
                const colors = getAvatarColors(displayName);
                return (
                  <>
                    <div
                      className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border-2 border-[#141518] font-display text-2xl font-bold dark:border-[#f3f2ed]"
                      style={{ backgroundColor: colors.bg, color: colors.ink }}
                    >
                      {displayName[0]}
                    </div>
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wider text-stone-700 dark:text-[#fbbf24]">
                        Active Narrator · ElevenLabs
                      </p>
                      <h2 className="font-display text-2xl font-bold text-[#141518] dark:text-white">
                        {displayName}
                        {activeElevenLabsVoice?.labels?.accent && (
                          <span className="capitalize font-medium text-lg">
                            {' '}
                            · {titleCase(activeElevenLabsVoice.labels.accent)}
                          </span>
                        )}
                      </h2>
                      <p className="text-xs font-semibold text-stone-700 dark:text-stone-300">
                        {preferences.elevenLabsModelId === 'eleven_multilingual_v2'
                          ? 'Model: Multilingual v2 (Rich Storytelling)'
                          : 'Model: Flash v2.5 (Fastest Streaming)'}
                      </p>
                    </div>
                  </>
                );
              })()
            ) : (
              <>
                <div
                  className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border-2 border-[#141518] font-display text-2xl font-bold dark:border-[#f3f2ed]"
                  style={{
                    backgroundColor: activeProfile.avatarBg,
                    color: activeProfile.avatarInk,
                  }}
                >
                  {activeProfile.name[0]}
                </div>
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-stone-700 dark:text-[#fbbf24]">
                    Active Narrator · Browser Voice
                  </p>
                  <h2 className="font-display text-2xl font-bold text-[#141518] dark:text-white">
                    {activeProfile.name} ·{' '}
                    <span className="capitalize font-medium text-lg">
                      {activeProfile.gender}, {activeProfile.accent}
                    </span>
                  </h2>
                  <p className="text-xs font-semibold text-stone-700 dark:text-stone-300">
                    {matchedActiveVoice
                      ? `Paired with device voice: ${matchedActiveVoice.name} (${matchedActiveVoice.lang})`
                      : 'Will use your browser’s default English voice'}
                  </p>
                </div>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs font-bold text-[#141518] dark:text-stone-200 tabular-nums">
            <span>Speed {preferences.playbackRate.toFixed(2)}×</span>
            <span>·</span>
            {isElevenLabsMode ? (
              <>
                <span>Stability {Math.round(preferences.elevenLabsStability * 100)}%</span>
                <span>·</span>
                <span>Clarity {Math.round(preferences.elevenLabsSimilarity * 100)}%</span>
              </>
            ) : (
              <>
                <span>Pitch {preferences.voicePitch.toFixed(2)}</span>
                <span>·</span>
                <span>
                  Pauses {preferences.sentencePauseMs}ms / {preferences.paragraphPauseMs}ms
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {previewError && (
        <div
          role="alert"
          className="folio-card-sm flex items-start gap-3 rounded-xl bg-[#fee2e2] p-4 text-sm font-semibold text-[#991b1b] dark:bg-[#3a1616] dark:text-[#fecaca]"
        >
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
          <p className="flex-1">{previewError}</p>
        </div>
      )}

      {/* SECTION 1: VOICE LIBRARY */}
      {isElevenLabsMode ? (
        <section aria-label="ElevenLabs voice library" className="space-y-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <h2 className="font-display text-2xl font-bold text-[#141518] dark:text-white">
              1. Choose an ElevenLabs Voice
            </h2>

            {elevenLabsConfigured && elevenLabsVoices.length > 0 && (
              <div className="flex flex-wrap items-center gap-3">
                <div
                  role="tablist"
                  aria-label="Filter ElevenLabs voices by gender"
                  className="inline-flex rounded-lg border-2 border-[#141518] bg-white p-1 dark:border-[#e7e5df] dark:bg-[#171b22]"
                >
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'female', label: 'Female' },
                      { id: 'male', label: 'Male' },
                    ] as const
                  ).map(({ id, label }) => {
                    const active = elGenderFilter === id;
                    return (
                      <button
                        key={id}
                        role="tab"
                        type="button"
                        aria-selected={active}
                        onClick={() => setElGenderFilter(id)}
                        className={`rounded-md px-3.5 py-1.5 text-xs font-bold cursor-pointer transition-colors ${
                          active
                            ? 'bg-[#141518] text-white dark:bg-[#fbbf24] dark:text-[#141518]'
                            : 'text-stone-700 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-stone-800'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>

                <select
                  value={elAccentFilter}
                  onChange={(e) => setElAccentFilter(e.target.value)}
                  aria-label="Filter ElevenLabs voices by accent"
                  className="min-h-[42px] rounded-lg border-2 border-[#141518] bg-white px-3 py-2 text-xs font-bold text-[#141518] dark:border-[#e7e5df] dark:bg-[#171b22] dark:text-white cursor-pointer"
                >
                  {elevenLabsAccents.map((acc) => (
                    <option key={acc} value={acc}>
                      {acc === 'All' ? 'All Accents' : `${titleCase(acc)} Accent`}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={onRefreshElevenLabs}
                  disabled={elevenLabsLoading}
                  aria-label="Refresh ElevenLabs voices"
                  className="folio-btn inline-flex min-h-[42px] items-center gap-1.5 rounded-lg bg-white px-3 py-2 text-xs font-bold text-[#141518] dark:bg-[#171b22] dark:text-white cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${elevenLabsLoading ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>
            )}
          </div>

          {elevenLabsConfigured === false && (
            <div className="folio-card rounded-xl bg-white p-6 dark:bg-[#171b22] space-y-4">
              <div className="flex items-start gap-3">
                <AlertCircle className="mt-0.5 h-6 w-6 shrink-0 text-[#d97706]" />
                <div>
                  <h3 className="font-display text-xl font-bold text-[#141518] dark:text-white">
                    ElevenLabs key isn’t active on the server yet
                  </h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-stone-600 dark:text-stone-300">
                    Add <span className="font-bold text-[#141518] dark:text-white">ELEVENLABS_API_KEY</span> in Settings → Secrets, then restart or refresh the app preview so the server loads it. Your key stays private on the server and is never exposed in the browser.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={onRefreshElevenLabs}
                  disabled={elevenLabsLoading}
                  className="folio-btn inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#1d4ed8] px-4 py-2 text-xs font-bold text-white dark:bg-[#fbbf24] dark:text-[#141518] cursor-pointer"
                >
                  <RefreshCw className={`h-4 w-4 ${elevenLabsLoading ? 'animate-spin' : ''}`} />
                  Check Connection
                </button>
                <button
                  type="button"
                  onClick={() => handleEngineSwitch('browser')}
                  className="folio-btn inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#fef3c7] px-4 py-2 text-xs font-bold text-[#141518] cursor-pointer"
                >
                  Use Browser Voices Instead
                </button>
              </div>
            </div>
          )}

          {elevenLabsConfigured !== false && elevenLabsLoading && elevenLabsVoices.length === 0 && (
            <div className="folio-card flex items-center justify-center gap-3 rounded-xl bg-white p-10 text-sm font-bold text-stone-600 dark:bg-[#171b22] dark:text-stone-300">
              <Loader2 className="h-5 w-5 animate-spin text-[#1d4ed8] dark:text-[#fbbf24]" />
              Loading your ElevenLabs voices...
            </div>
          )}

          {elevenLabsConfigured !== false && elevenLabsError && (
            <div className="folio-card rounded-xl bg-[#fee2e2] p-6 dark:bg-[#3a1616] space-y-3">
              <p className="text-sm font-bold text-[#991b1b] dark:text-[#fecaca]">
                {elevenLabsError}
              </p>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={onRefreshElevenLabs}
                  className="folio-btn inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-white px-4 py-2 text-xs font-bold text-[#141518] cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry
                </button>
                <button
                  type="button"
                  onClick={() => handleEngineSwitch('browser')}
                  className="folio-btn inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#fef3c7] px-4 py-2 text-xs font-bold text-[#141518] cursor-pointer"
                >
                  Switch to Browser Voices
                </button>
              </div>
            </div>
          )}

          {elevenLabsConfigured && filteredElevenLabsVoices.length > 0 && (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {filteredElevenLabsVoices.map((voice) => {
                const isSelected = preferences.elevenLabsVoiceId === voice.voice_id;
                const isPreviewing = previewingId === voice.voice_id;
                const isLoadingPreview = previewLoadingId === voice.voice_id;
                const colors = getAvatarColors(voice.name);
                const gender = titleCase(voice.labels?.gender ?? '');
                const accent = titleCase(voice.labels?.accent ?? '');
                const meta = [gender, accent].filter(Boolean).join(' · ') || titleCase(voice.category || 'Voice');
                const desc =
                  voice.description?.trim() ||
                  [
                    titleCase(voice.labels?.age ?? ''),
                    titleCase(voice.labels?.description ?? ''),
                    titleCase(voice.labels?.use_case ?? ''),
                  ]
                    .filter(Boolean)
                    .join(' · ') ||
                  'Expressive human-sounding narrator ready for audiobooks.';

                return (
                  <div
                    key={voice.voice_id}
                    className={`folio-card-sm flex flex-col justify-between rounded-xl p-5 transition-colors ${
                      isSelected
                        ? 'bg-[#dbeafe] dark:bg-[#1e2d4a]'
                        : 'bg-white dark:bg-[#171b22]'
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border-2 border-[#141518] font-display text-xl font-bold dark:border-[#f3f2ed]"
                            style={{ backgroundColor: colors.bg, color: colors.ink }}
                          >
                            {voice.name[0]}
                          </div>
                          <div className="min-w-0">
                            <h3 className="truncate font-display text-xl font-bold leading-tight text-[#141518] dark:text-white">
                              {voice.name}
                            </h3>
                            <p className="truncate text-xs font-bold text-stone-700 dark:text-stone-300">
                              {meta}
                            </p>
                          </div>
                        </div>
                        {isSelected && (
                          <span className="inline-flex h-7 w-7 items-center justify-center rounded-full border-2 border-[#141518] bg-[#f59e0b] text-[#141518] shrink-0">
                            <Check className="h-4 w-4" strokeWidth={3} />
                          </span>
                        )}
                      </div>

                      <p className="mt-3 line-clamp-3 text-sm leading-relaxed text-stone-700 dark:text-stone-300">
                        {desc}
                      </p>
                    </div>

                    <div className="mt-5 flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() =>
                          onUpdatePrefs({
                            voiceEngine: 'elevenlabs',
                            elevenLabsVoiceId: voice.voice_id,
                            elevenLabsVoiceName: voice.name,
                          })
                        }
                        className={`folio-btn flex-1 min-h-[42px] rounded-lg px-3 py-2 text-xs font-bold cursor-pointer ${
                          isSelected
                            ? 'bg-[#141518] text-white dark:bg-[#fbbf24] dark:text-[#141518]'
                            : 'bg-white text-[#141518] hover:bg-stone-100 dark:bg-[#232934] dark:text-white'
                        }`}
                      >
                        {isSelected ? 'Selected' : 'Use Voice'}
                      </button>
                      <button
                        type="button"
                        onClick={() => previewElevenLabsVoice(voice, false)}
                        aria-label={isPreviewing ? `Stop ${voice.name} preview` : `Preview ${voice.name}`}
                        className="folio-btn inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg bg-[#fef3c7] px-3.5 py-2 text-xs font-bold text-[#141518] hover:bg-[#fde68a] cursor-pointer"
                      >
                        {isLoadingPreview ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : isPreviewing ? (
                          <>
                            <Square className="h-3.5 w-3.5 fill-current" />
                            Stop
                          </>
                        ) : (
                          <>
                            <Play className="h-3.5 w-3.5 fill-current" />
                            Hear
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {elevenLabsConfigured &&
            !elevenLabsLoading &&
            !elevenLabsError &&
            elevenLabsVoices.length > 0 &&
            filteredElevenLabsVoices.length === 0 && (
              <div className="folio-card-sm rounded-xl bg-white p-6 text-center text-sm font-semibold text-stone-600 dark:bg-[#171b22] dark:text-stone-300">
                No ElevenLabs voices match that filter. Try choosing All Accents or All genders.
              </div>
            )}
        </section>
      ) : (
        <section aria-label="Browser voice library" className="space-y-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <h2 className="font-display text-2xl font-bold text-[#141518] dark:text-white">
              1. Choose a Browser Voice
            </h2>

            {/* Gender + Accent Filters */}
            <div className="flex flex-wrap items-center gap-3">
              <div
                role="tablist"
                aria-label="Filter by gender"
                className="inline-flex rounded-lg border-2 border-[#141518] bg-white p-1 dark:border-[#e7e5df] dark:bg-[#171b22]"
              >
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'female', label: 'Female' },
                    { id: 'male', label: 'Male' },
                  ] as const
                ).map(({ id, label }) => {
                  const active = genderFilter === id;
                  return (
                    <button
                      key={id}
                      role="tab"
                      type="button"
                      aria-selected={active}
                      onClick={() => setGenderFilter(id)}
                      className={`rounded-md px-3.5 py-1.5 text-xs font-bold cursor-pointer transition-colors ${
                        active
                          ? 'bg-[#141518] text-white dark:bg-[#fbbf24] dark:text-[#141518]'
                          : 'text-stone-700 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-stone-800'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              <select
                value={accentFilter}
                onChange={(e) => setAccentFilter(e.target.value as 'All' | VoiceAccent)}
                aria-label="Filter by accent"
                className="min-h-[42px] rounded-lg border-2 border-[#141518] bg-white px-3 py-2 text-xs font-bold text-[#141518] dark:border-[#e7e5df] dark:bg-[#171b22] dark:text-white cursor-pointer"
              >
                {ALL_ACCENTS.map((acc) => (
                  <option key={acc} value={acc}>
                    {acc === 'All' ? 'All Accents' : `${acc} Accent`}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {filteredProfiles.map((profile) => {
              const isSelected = preferences.voiceProfileId === profile.id;
              const isPreviewing = previewingId === profile.id;
              const matched = matchBestVoice(rawVoices, profile);

              return (
                <div
                  key={profile.id}
                  className={`folio-card-sm flex flex-col justify-between rounded-xl p-5 transition-colors ${
                    isSelected
                      ? 'bg-[#dbeafe] dark:bg-[#1e2d4a]'
                      : 'bg-white dark:bg-[#171b22]'
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div
                          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border-2 border-[#141518] font-display text-xl font-bold dark:border-[#f3f2ed]"
                          style={{
                            backgroundColor: profile.avatarBg,
                            color: profile.avatarInk,
                          }}
                        >
                          {profile.name[0]}
                        </div>
                        <div>
                          <h3 className="font-display text-xl font-bold leading-tight text-[#141518] dark:text-white">
                            {profile.name}
                          </h3>
                          <p className="text-xs font-bold text-stone-700 dark:text-stone-300 capitalize">
                            {profile.gender} · {profile.accent}
                          </p>
                        </div>
                      </div>

                      {isSelected && (
                        <span className="inline-flex h-7 w-7 items-center justify-center rounded-full border-2 border-[#141518] bg-[#f59e0b] text-[#141518] shrink-0">
                          <Check className="h-4 w-4" strokeWidth={3} />
                        </span>
                      )}
                    </div>

                    <p className="mt-3 text-sm leading-relaxed text-stone-700 dark:text-stone-300">
                      {profile.description}
                    </p>

                    {matched && (
                      <p className="mt-2.5 truncate text-[11px] font-semibold text-stone-500 dark:text-stone-400">
                        Device match: {matched.name}
                      </p>
                    )}
                  </div>

                  <div className="mt-5 flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => onApplyProfile(profile)}
                      className={`folio-btn flex-1 min-h-[42px] rounded-lg px-3 py-2 text-xs font-bold cursor-pointer ${
                        isSelected
                          ? 'bg-[#141518] text-white dark:bg-[#fbbf24] dark:text-[#141518]'
                          : 'bg-white text-[#141518] hover:bg-stone-100 dark:bg-[#232934] dark:text-white'
                      }`}
                    >
                      {isSelected ? 'Selected' : 'Use Voice'}
                    </button>
                    <button
                      type="button"
                      onClick={() => previewBrowserVoice(profile, false)}
                      aria-label={isPreviewing ? `Stop ${profile.name} preview` : `Preview ${profile.name}`}
                      className="folio-btn inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg bg-[#fef3c7] px-3.5 py-2 text-xs font-bold text-[#141518] hover:bg-[#fde68a] cursor-pointer"
                    >
                      {isPreviewing ? (
                        <>
                          <Square className="h-3.5 w-3.5 fill-current" />
                          Stop
                        </>
                      ) : (
                        <>
                          <Play className="h-3.5 w-3.5 fill-current" />
                          Hear
                        </>
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Optional direct OS voice override */}
          {rawVoices.length > 0 && (
            <div className="folio-card-sm rounded-xl bg-white p-5 dark:bg-[#171b22]">
              <label className="block">
                <span className="text-sm font-bold text-[#141518] dark:text-white">
                  Manual Browser Voice Override (Optional)
                </span>
                <p className="mt-0.5 text-xs text-stone-600 dark:text-stone-400">
                  Choose any specific voice installed on your phone or computer — Natural, Neural, Enhanced, and Siri voices sound the most human.
                </p>
                <select
                  value={preferences.voiceURI}
                  onChange={(e) => onUpdatePrefs({ voiceURI: e.target.value })}
                  className="mt-3 w-full rounded-lg border-2 border-[#141518] bg-[#faf9f5] px-3.5 py-2.5 text-sm font-semibold text-[#141518] dark:border-[#e7e5df] dark:bg-[#0f1116] dark:text-white cursor-pointer"
                >
                  <option value="">
                    Auto-match best voice for {activeProfile.name} ({activeProfile.gender}, {activeProfile.accent})
                  </option>
                  {rawVoices.map((v, idx) => (
                    <option key={`${v.voiceURI}-${v.lang}-${idx}`} value={v.voiceURI}>
                      {v.name} — {v.lang}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
        </section>
      )}

      {/* SECTION 2: VOICE & AUDIO EDITOR */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Human Cadence / ElevenLabs Tuning Editor */}
        <section
          aria-label="Voice tuning editor"
          className="folio-card rounded-xl bg-white p-6 dark:bg-[#171b22] space-y-5"
        >
          <div className="flex items-center gap-2.5 border-b-2 border-[#141518] pb-3 dark:border-[#e7e5df]">
            <Sliders className="h-5 w-5 text-[#1d4ed8] dark:text-[#60a5fa]" />
            <h2 className="font-display text-xl font-bold text-[#141518] dark:text-white">
              {isElevenLabsMode ? '2. ElevenLabs Voice Tuning' : '2. Human Cadence Editor'}
            </h2>
          </div>

          {isElevenLabsMode && (
            <>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {ELEVENLABS_MODELS.map((model) => {
                  const active = preferences.elevenLabsModelId === model.id;
                  return (
                    <button
                      key={model.id}
                      type="button"
                      onClick={() => onUpdatePrefs({ elevenLabsModelId: model.id })}
                      className={`rounded-lg border-2 border-[#141518] px-3 py-2.5 text-left transition-colors cursor-pointer dark:border-[#e7e5df] ${
                        active
                          ? 'bg-[#1d4ed8] text-white dark:bg-[#fbbf24] dark:text-[#141518]'
                          : 'bg-[#faf9f5] text-[#141518] hover:bg-stone-200 dark:bg-[#0f1116] dark:text-stone-200 dark:hover:bg-stone-800'
                      }`}
                    >
                      <p className="text-xs font-bold">{model.label}</p>
                      <p className="mt-0.5 text-[11px] opacity-85">{model.note}</p>
                    </button>
                  );
                })}
              </div>

              <SliderRow
                label="Stability (Consistent vs Expressive)"
                valueLabel={`${Math.round(preferences.elevenLabsStability * 100)}%`}
                min={0}
                max={1}
                step={0.05}
                value={preferences.elevenLabsStability}
                onChange={(v) => onUpdatePrefs({ elevenLabsStability: v })}
              />

              <SliderRow
                label="Similarity & Clarity Boost"
                valueLabel={`${Math.round(preferences.elevenLabsSimilarity * 100)}%`}
                min={0}
                max={1}
                step={0.05}
                value={preferences.elevenLabsSimilarity}
                onChange={(v) => onUpdatePrefs({ elevenLabsSimilarity: v })}
              />

              <SliderRow
                label="Style Exaggeration"
                valueLabel={`${Math.round(preferences.elevenLabsStyle * 100)}%`}
                min={0}
                max={1}
                step={0.05}
                value={preferences.elevenLabsStyle}
                onChange={(v) => onUpdatePrefs({ elevenLabsStyle: v })}
              />
            </>
          )}

          <SliderRow
            label="Speaking Speed"
            valueLabel={`${preferences.playbackRate.toFixed(2)}×`}
            min={0.6}
            max={2.2}
            step={0.05}
            value={preferences.playbackRate}
            onChange={(v) => onUpdatePrefs({ playbackRate: v })}
          />

          {!isElevenLabsMode && (
            <SliderRow
              label="Voice Pitch (Deeper / Brighter)"
              valueLabel={preferences.voicePitch.toFixed(2)}
              min={0.7}
              max={1.35}
              step={0.02}
              value={preferences.voicePitch}
              onChange={(v) => onUpdatePrefs({ voicePitch: v })}
            />
          )}

          <SliderRow
            label="Sentence Breath Pause"
            valueLabel={`${preferences.sentencePauseMs} ms`}
            min={0}
            max={900}
            step={20}
            value={preferences.sentencePauseMs}
            onChange={(v) => onUpdatePrefs({ sentencePauseMs: v })}
          />

          <SliderRow
            label="Paragraph Pause"
            valueLabel={`${preferences.paragraphPauseMs} ms`}
            min={150}
            max={1600}
            step={50}
            value={preferences.paragraphPauseMs}
            onChange={(v) => onUpdatePrefs({ paragraphPauseMs: v })}
          />

          <div className="flex items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() =>
                onUpdatePrefs({
                  audioVolume: preferences.audioVolume > 0 ? 0 : 0.92,
                })
              }
              aria-label={preferences.audioVolume > 0 ? 'Mute volume' : 'Unmute volume'}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border-2 border-[#141518] bg-[#faf9f5] text-[#141518] dark:border-[#e7e5df] dark:bg-[#0f1116] dark:text-white cursor-pointer"
            >
              {preferences.audioVolume === 0 ? (
                <VolumeX className="h-4 w-4" />
              ) : (
                <Volume2 className="h-4 w-4" />
              )}
            </button>
            <div className="flex-1">
              <SliderRow
                label="Narration Volume"
                valueLabel={`${Math.round(preferences.audioVolume * 100)}%`}
                min={0}
                max={1}
                step={0.05}
                value={preferences.audioVolume}
                onChange={(v) => onUpdatePrefs({ audioVolume: v })}
              />
            </div>
          </div>
        </section>

        {/* Audio EQ & Ambient Soundscape Editor */}
        <section
          aria-label="Audio equalizer and ambient mixer"
          className="folio-card rounded-xl bg-white p-6 dark:bg-[#171b22] space-y-5"
        >
          <div className="flex items-center gap-2.5 border-b-2 border-[#141518] pb-3 dark:border-[#e7e5df]">
            <Volume2 className="h-5 w-5 text-[#1d4ed8] dark:text-[#60a5fa]" />
            <h2 className="font-display text-xl font-bold text-[#141518] dark:text-white">
              3. Audio EQ &amp; Ambience
            </h2>
          </div>

          <p className="text-xs font-medium text-stone-600 dark:text-stone-400">
            Tone presets are saved with your profile. Book narration plays directly through native HTML5 audio so locked-screen and background playback stay uninterrupted on mobile.
          </p>

          {/* EQ Presets */}
          <div className="grid grid-cols-2 gap-2.5">
            {EQ_PRESETS.map((preset) => {
              const active = preferences.eqPreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() =>
                    onUpdatePrefs({
                      eqPreset: preset.id,
                      eq: { ...preset.eq },
                    })
                  }
                  className={`rounded-lg border-2 border-[#141518] px-3 py-2 text-left transition-colors cursor-pointer dark:border-[#e7e5df] ${
                    active
                      ? 'bg-[#1d4ed8] text-white dark:bg-[#fbbf24] dark:text-[#141518]'
                      : 'bg-[#faf9f5] text-[#141518] hover:bg-stone-200 dark:bg-[#0f1116] dark:text-stone-200 dark:hover:bg-stone-800'
                  }`}
                >
                  <p className="text-xs font-bold">{preset.label}</p>
                  <p className="mt-0.5 text-[11px] opacity-85 line-clamp-1">
                    {preset.description}
                  </p>
                </button>
              );
            })}
          </div>

          <SliderRow
            label="Bass / Warmth (180 Hz)"
            valueLabel={`${preferences.eq.bassGain > 0 ? '+' : ''}${preferences.eq.bassGain} dB`}
            min={-10}
            max={10}
            step={1}
            value={preferences.eq.bassGain}
            onChange={(v) => updateEq({ bassGain: v })}
          />

          <SliderRow
            label="Voice Clarity (1.2 kHz)"
            valueLabel={`${preferences.eq.midGain > 0 ? '+' : ''}${preferences.eq.midGain} dB`}
            min={-10}
            max={10}
            step={1}
            value={preferences.eq.midGain}
            onChange={(v) => updateEq({ midGain: v })}
          />

          <SliderRow
            label="Treble / Air (5.2 kHz)"
            valueLabel={`${preferences.eq.trebleGain > 0 ? '+' : ''}${preferences.eq.trebleGain} dB`}
            min={-10}
            max={10}
            step={1}
            value={preferences.eq.trebleGain}
            onChange={(v) => updateEq({ trebleGain: v })}
          />

          <label className="flex items-center justify-between gap-3 rounded-lg border-2 border-[#141518] bg-[#faf9f5] px-4 py-3 cursor-pointer dark:border-[#e7e5df] dark:bg-[#0f1116]">
            <div>
              <p className="text-xs font-bold text-[#141518] dark:text-white">
                Vocal Leveler &amp; Boost
              </p>
              <p className="text-[11px] text-stone-600 dark:text-stone-400">
                Evens out quiet and loud moments automatically
              </p>
            </div>
            <input
              type="checkbox"
              checked={preferences.eq.voiceBoost}
              onChange={(e) => updateEq({ voiceBoost: e.target.checked })}
              className="h-5 w-5 accent-[#1d4ed8] cursor-pointer"
            />
          </label>

          {/* Ambient Bed */}
          <div className="pt-2">
            <p className="text-xs font-bold text-[#141518] dark:text-white mb-2">
              Background Ambience
            </p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {AMBIENT_OPTIONS.map((opt) => {
                const active = preferences.ambientSound === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onUpdatePrefs({ ambientSound: opt.id })}
                    className={`rounded-lg border-2 border-[#141518] px-2.5 py-2 text-center text-xs font-bold cursor-pointer dark:border-[#e7e5df] ${
                      active
                        ? 'bg-[#f59e0b] text-[#141518]'
                        : 'bg-[#faf9f5] text-[#141518] hover:bg-stone-200 dark:bg-[#0f1116] dark:text-stone-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            {preferences.ambientSound !== 'off' && (
              <div className="mt-3">
                <SliderRow
                  label="Ambience Level"
                  valueLabel={`${Math.round(preferences.ambientVolume * 100)}%`}
                  min={0.05}
                  max={0.8}
                  step={0.05}
                  value={preferences.ambientVolume}
                  onChange={(v) => onUpdatePrefs({ ambientVolume: v })}
                />
              </div>
            )}
          </div>
        </section>
      </div>

      {/* SECTION 3: CUSTOM PREVIEW LINE */}
      <section className="folio-card rounded-xl bg-white p-6 dark:bg-[#171b22]">
        <label className="block">
          <span className="font-display text-lg font-bold text-[#141518] dark:text-white">
            Custom Voice Test Script
          </span>
          <textarea
            rows={2}
            value={sampleText}
            onChange={(e) => setSampleText(e.target.value)}
            className="mt-2.5 w-full resize-y rounded-lg border-2 border-[#141518] bg-[#faf9f5] px-4 py-3 text-sm leading-relaxed text-[#141518] focus:outline-none dark:border-[#e7e5df] dark:bg-[#0f1116] dark:text-white"
          />
        </label>
        <div className="mt-3 flex justify-end">
          <button
            type="button"
            onClick={handleTestMix}
            className="folio-btn inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#1d4ed8] px-5 py-2 text-xs font-bold text-white dark:bg-[#fbbf24] dark:text-[#141518] cursor-pointer"
          >
            {isTestingActive ? (
              <>
                {previewLoadingId ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Square className="h-3.5 w-3.5 fill-current" />
                )}
                Stop Preview
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5 fill-current" />
                Read This Line with{' '}
                {isElevenLabsMode
                  ? activeElevenLabsVoice?.name ||
                    preferences.elevenLabsVoiceName ||
                    'ElevenLabs'
                  : activeProfile.name}
              </>
            )}
          </button>
        </div>
      </section>
    </div>
  );
}

interface SliderRowProps {
  label: string;
  valueLabel: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
}

function SliderRow({
  label,
  valueLabel,
  min,
  max,
  step,
  value,
  onChange,
}: SliderRowProps) {
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return (
    <div>
      <div className="flex items-center justify-between gap-2 text-xs font-bold">
        <span className="text-[#141518] dark:text-stone-200">{label}</span>
        <span className="text-[#1d4ed8] dark:text-[#fbbf24] tabular-nums">
          {valueLabel}
        </span>
      </div>
      <div className="relative mt-1 flex items-center h-7">
        <div className="pointer-events-none h-2.5 w-full overflow-hidden rounded-full border-2 border-[#141518] bg-stone-200 dark:border-[#e7e5df] dark:bg-stone-800">
          <div
            className="h-full bg-[#1d4ed8] dark:bg-[#60a5fa]"
            style={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
          />
        </div>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          className="folio-range absolute inset-0 w-full"
        />
      </div>
    </div>
  );
}
