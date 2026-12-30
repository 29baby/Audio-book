import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Loader2,
  Music,
  Play,
  RotateCcw,
  Sliders,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  ALL_ACCENTS,
  EQ_PRESETS,
  getVoiceProfileById,
  VOICE_PROFILES,
} from '../data/voices';
import {
  SOUNDSCAPE_CATALOG,
  ambientEngine,
  type AmbientPlaybackState,
} from '../services/ambientAudio';
import { playNeuralPreview, stopNeuralPreview } from '../services/neuralTts';
import type {
  AudioEqSettings,
  UserPreferences,
  VoiceAccent,
  VoiceGender,
  VoiceProfile,
} from '../types/audiobook';

interface VoiceAudioStudioViewProps {
  preferences: UserPreferences;
  isBookPlaying: boolean;
  onPauseBook: () => void;
  onUpdatePrefs: (patch: Partial<UserPreferences>) => void;
  onApplyProfile: (profile: VoiceProfile) => void;
  onResetDefaults: () => void;
}

const SOUNDSCAPE_OPTIONS = SOUNDSCAPE_CATALOG;

export function VoiceAudioStudioView({
  preferences,
  isBookPlaying,
  onPauseBook,
  onUpdatePrefs,
  onApplyProfile,
  onResetDefaults,
}: VoiceAudioStudioViewProps) {
  const [genderFilter, setGenderFilter] = useState<'all' | VoiceGender>('all');
  const [accentFilter, setAccentFilter] = useState<'All' | VoiceAccent>('All');
  const [loadingPreviewId, setLoadingPreviewId] = useState<string | null>(null);
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [sampleText, setSampleText] = useState(
    'Rain tapped gently against the window as the story unfolded, clear and unhurried, like a friend reading aloud by lamplight.'
  );
  const [ambientState, setAmbientState] = useState<AmbientPlaybackState>(() =>
    ambientEngine.getState()
  );

  useEffect(() => {
    return ambientEngine.subscribe(setAmbientState);
  }, []);

  const previewTokenRef = useRef(0);

  const stopPreview = () => {
    previewTokenRef.current += 1;
    setLoadingPreviewId(null);
    setPreviewingId(null);
    stopNeuralPreview();
    if (!isBookPlaying) {
      ambientEngine.stopFromBook();
    }
  };

  useEffect(() => {
    const onStopGlobal = () => {
      stopPreview();
    };
    window.addEventListener('folio:stop-preview', onStopGlobal);
    return () => {
      window.removeEventListener('folio:stop-preview', onStopGlobal);
      stopPreview();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const getSampleTextForProfile = (profile: VoiceProfile) =>
    (sampleText.trim() || `Hello, I am ${profile.name}.`).slice(0, 320);

  const previewNeuralVoice = async (profile: VoiceProfile, useCurrentTuning = false) => {
    setPreviewError(null);
    if (previewingId === profile.id || loadingPreviewId === profile.id) {
      stopPreview();
      return;
    }
    onPauseBook();
    stopPreview();
    const myToken = previewTokenRef.current;

    const text = getSampleTextForProfile(profile);
    const targetPitch = Math.max(
      0.7,
      Math.min(1.35, useCurrentTuning ? preferences.voicePitch : profile.defaultPitch)
    );
    const targetRate = useCurrentTuning ? preferences.playbackRate : profile.defaultRate;

    setLoadingPreviewId(profile.id);
    if (useCurrentTuning && preferences.ambientSound !== 'off') {
      ambientEngine.play(preferences.ambientSound, preferences.ambientVolume);
    }

    await playNeuralPreview({
      text,
      profileId: profile.id,
      rate: targetRate,
      pitch: targetPitch,
      volume: Math.max(0, Math.min(1, preferences.audioVolume)),
      onStart: () => {
        if (previewTokenRef.current !== myToken) return;
        setLoadingPreviewId(null);
        setPreviewingId(profile.id);
      },
      onEnd: () => {
        if (previewTokenRef.current !== myToken) return;
        setLoadingPreviewId(null);
        setPreviewingId(null);
        if (!isBookPlaying) ambientEngine.stopFromBook();
      },
      onError: (msg) => {
        if (previewTokenRef.current !== myToken) return;
        setLoadingPreviewId(null);
        setPreviewingId(null);
        if (!isBookPlaying) ambientEngine.stopFromBook();
        setPreviewError(msg);
      },
    });
  };

  const filteredProfiles = useMemo(() => {
    return VOICE_PROFILES.filter((p) => {
      if (genderFilter !== 'all' && p.gender !== genderFilter) return false;
      if (accentFilter !== 'All' && p.accent !== accentFilter) return false;
      return true;
    });
  }, [accentFilter, genderFilter]);

  const activeProfile = getVoiceProfileById(preferences.voiceProfileId);

  const handleTestMix = () => {
    void previewNeuralVoice(activeProfile, true);
  };

  const isTestingActive =
    previewingId === activeProfile.id || loadingPreviewId === activeProfile.id;

  const updateEq = (patch: Partial<AudioEqSettings>) => {
    onUpdatePrefs({
      eqPreset: 'custom',
      eq: { ...preferences.eq, ...patch },
    });
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-7 sm:px-8 sm:py-10 space-y-8">
      {/* Section Heading */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-[#cfc9bb] pb-6 dark:border-[#2c322e]">
        <div>
          <h1 className="font-display text-[40px] sm:text-[54px] font-semibold leading-[1.0] tracking-tight text-[#121614] dark:text-[#eae7e0]">
            Voice &amp; Audio Studio
          </h1>
          <p className="mt-2 max-w-2xl text-sm sm:text-base font-medium text-[#49524b] dark:text-[#a4aba5]">
            Free neural narrators with lifelike phrasing and cadence — zero API keys required.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={handleTestMix}
            className="folio-btn inline-flex min-h-[46px] items-center gap-2 rounded-xl border-transparent bg-[#1a3b2b] px-5 py-2.5 text-sm sm:text-base font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:bg-[#b8cfc0] dark:text-[#141f19] dark:hover:bg-[#a6c2af] cursor-pointer whitespace-nowrap shrink-0"
          >
            {isTestingActive ? (
              <>
                <Square className="h-5 w-5 fill-current" strokeWidth={2.4} />
                Stop Test
              </>
            ) : (
              <>
                <Play className="h-5 w-5 fill-current" strokeWidth={2.4} />
                Test My Mix
              </>
            )}
          </button>
          <button
            type="button"
            onClick={onResetDefaults}
            className="folio-btn inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[#fcfbf8] px-4 py-2.5 text-sm sm:text-base font-semibold text-[#121614] hover:bg-[#eae5da] dark:bg-[#242926] dark:text-[#eae7e0] dark:hover:bg-[#2e3530] cursor-pointer whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-5 w-5" strokeWidth={2.35} />
            Reset
          </button>
        </div>
      </div>

      {/* ACTIVE VOICE BANNER */}
      <div className="folio-card rounded-xl bg-[#f3efe6] p-5 sm:p-6 dark:bg-[#1c201d]">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-4">
            <div
              className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl border border-[#b0a99b] font-display text-2xl font-semibold dark:border-[#353c37]"
              style={{
                backgroundColor: activeProfile.avatarBg,
                color: activeProfile.avatarInk,
              }}
            >
              {activeProfile.name[0]}
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-[#1a3b2b] dark:text-[#b8cfc0]">
                Active Narrator · Free Neural Voice
              </p>
              <h2 className="font-display text-2xl sm:text-[26px] font-semibold text-[#121614] dark:text-[#eae7e0]">
                {activeProfile.name} ·{' '}
                <span className="capitalize font-medium text-lg text-[#49524b] dark:text-[#a4aba5]">
                  {activeProfile.gender}, {activeProfile.accent}
                </span>
              </h2>
              <p className="mt-0.5 text-xs sm:text-sm font-medium text-[#49524b] dark:text-[#a4aba5]">
                Neural audiobook speech engine · Zero API key
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs sm:text-sm font-semibold text-[#49524b] dark:text-[#a4aba5] tabular-nums">
            <span>Speed {preferences.playbackRate.toFixed(2)}×</span>
            <span>·</span>
            <span>Pitch {preferences.voicePitch.toFixed(2)}</span>
            <span>·</span>
            <span>Free Neural TTS</span>
          </div>
        </div>
      </div>

      {previewError && (
        <div
          role="alert"
          className="folio-card-sm flex items-start gap-3 rounded-xl border-[#c98e8e] bg-[#f9eded] p-4 text-sm sm:text-base font-medium text-[#8c2727] dark:border-[#523232] dark:bg-[#2e1e1e] dark:text-[#e4aaaa]"
        >
          <AlertCircle className="mt-0.5 h-6 w-6 shrink-0" strokeWidth={2.35} />
          <p className="flex-1">{previewError}</p>
        </div>
      )}

      {/* SECTION 1: VOICE LIBRARY */}
      <section aria-label="Voice library" className="space-y-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <h2 className="font-display text-2xl sm:text-3xl font-semibold text-[#121614] dark:text-[#eae7e0]">
            1. Choose a Narrator Voice
          </h2>

          {/* Gender + Accent Filters */}
          <div className="flex flex-wrap items-center gap-3">
            <div
              role="tablist"
              aria-label="Filter by gender"
              className="inline-flex rounded-xl border border-[#b0a99b] bg-[#fcfbf8] p-1 dark:border-[#353c37] dark:bg-[#1c201d]"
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
                    className={`rounded-lg px-4 py-2 text-xs sm:text-sm font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-[#1a3b2b] text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                        : 'text-[#49524b] hover:bg-[#eae5da] dark:text-[#a4aba5] dark:hover:bg-[#242926]'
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
              className="min-h-[44px] rounded-xl border border-[#b0a99b] bg-[#fcfbf8] px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#121614] dark:border-[#353c37] dark:bg-[#1c201d] dark:text-[#eae7e0] cursor-pointer"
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
            const isPreviewLoading = loadingPreviewId === profile.id;

            return (
              <div
                key={profile.id}
                className={`folio-card-sm flex flex-col justify-between rounded-xl p-5 transition-colors ${
                  isSelected
                    ? 'border-[#8fae9a] bg-[#dce8df] dark:border-[#354b3d] dark:bg-[#1f2b24]'
                    : 'bg-[#fcfbf8] dark:bg-[#1c201d]'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3.5">
                      <div
                        className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[#b0a99b] font-display text-xl font-semibold dark:border-[#353c37]"
                        style={{
                          backgroundColor: profile.avatarBg,
                          color: profile.avatarInk,
                        }}
                      >
                        {profile.name[0]}
                      </div>
                      <div>
                        <h3 className="font-display text-xl font-semibold leading-tight text-[#121614] dark:text-[#eae7e0]">
                          {profile.name}
                        </h3>
                        <p className="text-xs sm:text-sm font-medium text-[#49524b] dark:text-[#a4aba5] capitalize">
                          {profile.gender} · {profile.accent}
                        </p>
                      </div>
                    </div>

                    {isSelected && (
                      <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[#1a3b2b] text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19] shrink-0">
                        <Check className="h-4 w-4" strokeWidth={2.6} />
                      </span>
                    )}
                  </div>

                  <p className="mt-3 text-sm sm:text-[15px] leading-relaxed text-[#353d37] dark:text-[#b4bbb5]">
                    {profile.description}
                  </p>

                  <p className="mt-2.5 truncate text-xs font-medium text-[#49524b] dark:text-[#8d968f]">
                    Free Neural Voice · Zero API key
                  </p>
                </div>

                <div className="mt-5 flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => onApplyProfile(profile)}
                    className={`folio-btn flex-1 min-h-[44px] rounded-xl px-3.5 py-2 text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap ${
                      isSelected
                        ? 'border-transparent bg-[#1a3b2b] text-[#fcfbf8] hover:bg-[#122a1e] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                        : 'bg-[#f1ede4] text-[#121614] hover:bg-[#e6e0d3] dark:bg-[#242926] dark:text-[#eae7e0] dark:hover:bg-[#2e3530]'
                    }`}
                  >
                    {isSelected ? 'Selected' : 'Use Voice'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void previewNeuralVoice(profile, false)}
                    aria-label={
                      isPreviewing || isPreviewLoading
                        ? `Stop ${profile.name} preview`
                        : `Preview ${profile.name}`
                    }
                    className="folio-btn inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border-[#c8a5ad] bg-[#f4e8eb] px-4 py-2 text-xs sm:text-sm font-semibold text-[#5d2833] hover:bg-[#ecdbe0] dark:border-[#3e3134] dark:bg-[#2a2224] dark:text-[#c9a4aa] dark:hover:bg-[#352a2d] cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {isPreviewLoading ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.4} />
                        Loading
                      </>
                    ) : isPreviewing ? (
                      <>
                        <Square className="h-4 w-4 fill-current" strokeWidth={2.4} />
                        Stop
                      </>
                    ) : (
                      <>
                        <Play className="h-4 w-4 fill-current" strokeWidth={2.4} />
                        Hear
                      </>
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* SECTION 2: VOICE & AUDIO EDITOR */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Human Cadence Editor */}
        <section
          aria-label="Voice tuning editor"
          className="folio-card rounded-xl bg-[#fcfbf8] p-6 dark:bg-[#1c201d] space-y-5"
        >
          <div className="flex items-center gap-3 border-b border-[#cfc9bb] pb-3.5 dark:border-[#2c322e]">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#8fae9a] bg-[#dce8df] text-[#1a3b2b] dark:border-[#354b3d] dark:bg-[#1f2b24] dark:text-[#b8cfc0]">
              <Sliders className="h-6 w-6" strokeWidth={2.35} />
            </div>
            <h2 className="font-display text-xl sm:text-2xl font-semibold text-[#121614] dark:text-[#eae7e0]">
              2. Human Cadence Editor
            </h2>
          </div>

          <SliderRow
            label="Speaking Speed"
            valueLabel={`${preferences.playbackRate.toFixed(2)}×`}
            min={0.6}
            max={2.0}
            step={0.05}
            value={preferences.playbackRate}
            onChange={(v) => onUpdatePrefs({ playbackRate: v })}
          />

          <SliderRow
            label="Voice Pitch (Deeper / Brighter)"
            valueLabel={preferences.voicePitch.toFixed(2)}
            min={0.7}
            max={1.35}
            step={0.02}
            value={preferences.voicePitch}
            onChange={(v) => onUpdatePrefs({ voicePitch: v })}
          />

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
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#b0a99b] bg-[#f1ede4] text-[#121614] hover:bg-[#e6e0d3] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0] dark:hover:bg-[#222723] cursor-pointer transition-colors"
            >
              {preferences.audioVolume === 0 ? (
                <VolumeX className="h-5 w-5" strokeWidth={2.35} />
              ) : (
                <Volume2 className="h-5 w-5" strokeWidth={2.35} />
              )}
            </button>
            <div className="flex-1">
              <SliderRow
                label="Narration Volume"
                valueLabel={`${Math.round(preferences.audioVolume * 100)}%`}
                min={0}
                max={2.5}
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
          className="folio-card rounded-xl bg-[#fcfbf8] p-6 dark:bg-[#1c201d] space-y-5"
        >
          <div className="flex items-center gap-3 border-b border-[#cfc9bb] pb-3.5 dark:border-[#2c322e]">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#8fae9a] bg-[#dce8df] text-[#1a3b2b] dark:border-[#354b3d] dark:bg-[#1f2b24] dark:text-[#b8cfc0]">
              <Volume2 className="h-6 w-6" strokeWidth={2.35} />
            </div>
            <h2 className="font-display text-xl sm:text-2xl font-semibold text-[#121614] dark:text-[#eae7e0]">
              3. Audio EQ &amp; Ambience
            </h2>
          </div>

          <p className="text-xs sm:text-sm font-medium text-[#49524b] dark:text-[#8d968f]">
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
                  className={`rounded-xl border px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                    active
                      ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                      : 'border-[#b0a99b] bg-[#f1ede4] text-[#121614] hover:bg-[#e6e0d3] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0] dark:hover:bg-[#222723]'
                  }`}
                >
                  <p className="text-xs sm:text-sm font-semibold">{preset.label}</p>
                  <p className="mt-0.5 text-xs opacity-85 line-clamp-1">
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

          <label className="flex items-center justify-between gap-3 rounded-xl border border-[#b0a99b] bg-[#f1ede4] px-4 py-3.5 cursor-pointer dark:border-[#353c37] dark:bg-[#141715]">
            <div>
              <p className="text-sm font-semibold text-[#121614] dark:text-[#eae7e0]">
                Vocal Leveler &amp; Boost
              </p>
              <p className="text-xs text-[#49524b] dark:text-[#8d968f]">
                Evens out quiet and loud moments automatically
              </p>
            </div>
            <input
              type="checkbox"
              checked={preferences.eq.voiceBoost}
              onChange={(e) => updateEq({ voiceBoost: e.target.checked })}
              className="h-5 w-5 accent-[#1a3b2b] dark:accent-[#b8cfc0] cursor-pointer"
            />
          </label>

          {/* Independent Landscape Soundscapes (layer over music or books) */}
          <div className="pt-2 space-y-3 border-t border-[#d8d2c4] dark:border-[#2c322e]">
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <div className="flex items-center gap-2">
                <Music className="h-[18px] w-[18px] text-[#1a3b2b] dark:text-[#b8cfc0]" strokeWidth={2.35} />
                <p className="text-sm font-semibold text-[#121614] dark:text-[#eae7e0]">
                  Landscape Soundscapes
                </p>
              </div>
              {preferences.ambientSound !== 'off' && (
                <button
                  type="button"
                  onClick={() =>
                    ambientEngine.toggleStandalone(
                      preferences.ambientSound,
                      preferences.ambientVolume
                    )
                  }
                  className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                    ambientState.standalone &&
                    ambientState.sound === preferences.ambientSound &&
                    ambientState.isPlaying
                      ? 'border-[#5d2833] bg-[#5d2833] text-[#fcfbf8] dark:border-[#d4aeb4] dark:bg-[#d4aeb4] dark:text-[#1b1416]'
                      : 'border-[#1a3b2b] bg-[#dce8df] text-[#163626] hover:bg-[#cfe0d4] dark:border-[#353c37] dark:bg-[#223429] dark:text-[#b8cfc0]'
                  }`}
                >
                  {ambientState.standalone &&
                  ambientState.sound === preferences.ambientSound &&
                  ambientState.isPlaying ? (
                    <>
                      <Square className="h-4 w-4 fill-current" strokeWidth={2.4} />
                      Stop Background
                    </>
                  ) : (
                    <>
                      <Play className="h-4 w-4 fill-current" strokeWidth={2.4} />
                      Play Outside Tab
                    </>
                  )}
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {SOUNDSCAPE_OPTIONS.map((opt) => {
                const active = preferences.ambientSound === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      onUpdatePrefs({ ambientSound: opt.id });
                      if (opt.id === 'off') {
                        ambientEngine.stop();
                      } else if (ambientState.standalone) {
                        ambientEngine.play(opt.id, preferences.ambientVolume, {
                          standalone: true,
                        });
                      }
                    }}
                    className={`min-h-[44px] rounded-xl border px-3 py-2 text-center text-xs sm:text-sm font-semibold cursor-pointer transition-colors ${
                      active
                        ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                        : 'border-[#b0a99b] bg-[#f1ede4] text-[#121614] hover:bg-[#e6e0d3] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0] dark:hover:bg-[#222723]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {ambientState.error && (
              <p
                role="alert"
                className="rounded-xl border border-[#d6b3b3] bg-[#f9eded] px-3.5 py-2.5 text-xs font-medium text-[#7c2828] dark:border-[#5b3434] dark:bg-[#2c1c1c] dark:text-[#efb8b8]"
              >
                {ambientState.error}
              </p>
            )}

            {preferences.ambientSound !== 'off' && (
              <div className="flex items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() =>
                    onUpdatePrefs({
                      ambientVolume: preferences.ambientVolume > 0 ? 0 : 0.25,
                    })
                  }
                  aria-label={
                    preferences.ambientVolume > 0
                      ? 'Mute landscape sound'
                      : 'Unmute landscape sound'
                  }
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#b0a99b] bg-[#f1ede4] text-[#121614] hover:bg-[#e6e0d3] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0] dark:hover:bg-[#222723] cursor-pointer transition-colors"
                >
                  {preferences.ambientVolume === 0 ? (
                    <VolumeX className="h-5 w-5" strokeWidth={2.35} />
                  ) : (
                    <Volume2 className="h-5 w-5" strokeWidth={2.35} />
                  )}
                </button>
                <div className="flex-1">
                  <SliderRow
                    label="Soundscape Level"
                    valueLabel={
                      preferences.ambientVolume === 0
                        ? '0% (Muted)'
                        : `${Math.round(preferences.ambientVolume * 100)}%`
                    }
                    min={0}
                    max={1}
                    step={0.01}
                    value={preferences.ambientVolume}
                    onChange={(v) => onUpdatePrefs({ ambientVolume: v })}
                  />
                </div>
              </div>
            )}

            <p className="text-xs leading-relaxed text-[#626b64] dark:text-[#8e9790]">
              Independent nature ambience — layer rain or fireplace on top of your audiobook or the Music Library in the Library tab.
            </p>
          </div>
        </section>
      </div>

      {/* SECTION 3: CUSTOM PREVIEW LINE */}
      <section className="folio-card rounded-xl bg-[#fcfbf8] p-6 dark:bg-[#1c201d]">
        <label className="block">
          <span className="font-display text-lg sm:text-xl font-semibold text-[#121614] dark:text-[#eae7e0]">
            Custom Voice Test Script
          </span>
          <textarea
            rows={2}
            value={sampleText}
            onChange={(e) => setSampleText(e.target.value)}
            className="mt-2.5 w-full resize-y rounded-xl border border-[#b0a99b] bg-[#f1ede4] px-4 py-3 text-sm sm:text-base leading-relaxed text-[#121614] focus:outline-none dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0]"
          />
        </label>
        <div className="mt-3.5 flex justify-end">
          <button
            type="button"
            onClick={handleTestMix}
            className="folio-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl border-transparent bg-[#1a3b2b] px-5 py-2.5 text-sm font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:bg-[#b8cfc0] dark:text-[#141f19] dark:hover:bg-[#a6c2af] cursor-pointer whitespace-nowrap shrink-0"
          >
            {isTestingActive ? (
              <>
                <Square className="h-4 w-4 fill-current" strokeWidth={2.4} />
                Stop Preview
              </>
            ) : (
              <>
                <Play className="h-4 w-4 fill-current" strokeWidth={2.4} />
                Read This Line with {activeProfile.name}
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
      <div className="flex items-center justify-between gap-2 text-xs sm:text-sm font-semibold">
        <span className="text-[#121614] dark:text-[#eae7e0]">{label}</span>
        <span className="text-[#1a3b2b] dark:text-[#b8cfc0] tabular-nums">
          {valueLabel}
        </span>
      </div>
      <div className="relative mt-1.5 flex items-center h-8">
        <div className="pointer-events-none h-2 w-full overflow-hidden rounded-full border border-[#b0a99b] bg-[#d6d0c3] dark:border-[#353c37] dark:bg-[#2a302c]">
          <div
            className="h-full bg-[#1a3b2b] dark:bg-[#b8cfc0]"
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
