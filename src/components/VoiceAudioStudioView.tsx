import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AudioWaveform,
  Check,
  Download,
  HardDrive,
  Loader2,
  Music,
  Play,
  RefreshCw,
  RotateCcw,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  WifiOff,
} from 'lucide-react';
import {
  ALL_ACCENTS,
  EQ_PRESETS,
  getVoiceProfileById,
  matchBestVoice,
  VOICE_PROFILES,
} from '../data/voices';
import {
  SOUNDSCAPE_CATALOG,
  ambientEngine,
  type AmbientPlaybackState,
} from '../services/ambientAudio';
import {
  buildFreeVoiceClipKey,
  clearAllOfflineVoiceData,
  deleteOfflineVoiceClip,
  downloadFreeVoiceSample,
  formatVoiceBytes,
  getOfflineVoiceClip,
  getOfflineVoiceSummary,
  getWarmOfflineVoiceClipSync,
  isFreeVoiceOfflineOnly,
  normalizeFreePitch,
  setFreeVoiceOfflineOnly,
  subscribeFreeVoiceOffline,
  warmOfflineVoiceClips,
  type OfflineVoiceSummary,
} from '../services/freeVoiceOfflineStore';
import type {
  AmbientSound,
  AudioEqSettings,
  DeepgramVoice,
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
  deepgramConfigured: boolean | null;
  deepgramVoices: DeepgramVoice[];
  deepgramLoading: boolean;
  deepgramError: string | null;
  onRefreshDeepgram: () => void;
  onPauseBook: () => void;
  onUpdatePrefs: (patch: Partial<UserPreferences>) => void;
  onApplyProfile: (profile: VoiceProfile) => void;
  onResetDefaults: () => void;
}

const SOUNDSCAPE_OPTIONS = SOUNDSCAPE_CATALOG;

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
  { bg: '#dce8df', ink: '#163626' },
  { bg: '#f4e8eb', ink: '#5d2833' },
  { bg: '#eae5da', ink: '#2f3530' },
  { bg: '#dbe5dd', ink: '#1a3b2b' },
  { bg: '#efe2e5', ink: '#5d2833' },
  { bg: '#e6e0d3', ink: '#353d37' },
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
  deepgramConfigured,
  deepgramVoices,
  deepgramLoading,
  deepgramError,
  onRefreshDeepgram,
  onPauseBook,
  onUpdatePrefs,
  onApplyProfile,
  onResetDefaults,
}: VoiceAudioStudioViewProps) {
  const [genderFilter, setGenderFilter] = useState<'all' | VoiceGender>('all');
  const [accentFilter, setAccentFilter] = useState<'All' | VoiceAccent>('All');
  const [elGenderFilter, setElGenderFilter] = useState<'all' | 'female' | 'male'>('all');
  const [elAccentFilter, setElAccentFilter] = useState<string>('All');
  const [dgGenderFilter, setDgGenderFilter] = useState<'all' | 'female' | 'male'>('all');
  const [dgAccentFilter, setDgAccentFilter] = useState<string>('All');
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const [previewLoadingId, setPreviewLoadingId] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [sampleText, setSampleText] = useState(
    'Rain tapped gently against the window as the story unfolded, clear and unhurried, like a friend reading aloud by lamplight.'
  );
  const [ambientState, setAmbientState] = useState<AmbientPlaybackState>(() =>
    ambientEngine.getState()
  );
  const [offlineSummary, setOfflineSummary] = useState<OfflineVoiceSummary | null>(null);
  const [downloadingVoiceIds, setDownloadingVoiceIds] = useState<Record<string, boolean>>({});
  const [batchSaveProgress, setBatchSaveProgress] = useState<{
    completed: number;
    total: number;
  } | null>(null);
  const [confirmClearOffline, setConfirmClearOffline] = useState(false);
  const [offlineStatusNotice, setOfflineStatusNotice] = useState<string | null>(null);
  const batchSaveAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return ambientEngine.subscribe(setAmbientState);
  }, []);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      void getOfflineVoiceSummary().then((summary) => {
        if (!active) return;
        setOfflineSummary(summary);
        if (summary.sampleKeys.size > 0) {
          void warmOfflineVoiceClips(Array.from(summary.sampleKeys));
        }
      });
    };
    refresh();
    const unsub = subscribeFreeVoiceOffline(refresh);
    return () => {
      active = false;
      unsub();
    };
  }, []);

  useEffect(() => {
    return () => {
      batchSaveAbortRef.current?.abort();
    };
  }, []);

  const previewUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewBlobUrlRef = useRef<string | null>(null);
  const previewAbortRef = useRef<AbortController | null>(null);
  const previewTokenRef = useRef(0);

  const isElevenLabsMode = preferences.voiceEngine === 'elevenlabs';
  const isDeepgramMode = preferences.voiceEngine === 'deepgram';

  const stopPreview = () => {
    previewTokenRef.current += 1;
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
        el.onplaying = null;
        el.pause();
      } catch {
        // Ignore
      }
    }
    if (previewBlobUrlRef.current) {
      const staleUrl = previewBlobUrlRef.current;
      previewBlobUrlRef.current = null;
      try {
        URL.revokeObjectURL(staleUrl);
      } catch {
        // Ignore
      }
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }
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

  const getSampleKeyForProfile = (profile: VoiceProfile, useCurrentTuning = false) =>
    buildFreeVoiceClipKey(
      profile.id,
      normalizeFreePitch(useCurrentTuning ? preferences.voicePitch : profile.defaultPitch),
      getSampleTextForProfile(profile)
    );

  const handleDownloadSample = async (profile: VoiceProfile) => {
    setPreviewError(null);
    setOfflineStatusNotice(null);
    const key = getSampleKeyForProfile(profile, false);
    const isAlreadySaved = Boolean(offlineSummary?.sampleKeys.has(key));
    if (isAlreadySaved) {
      await deleteOfflineVoiceClip(key);
      setOfflineStatusNotice(`Removed offline sample for ${profile.name}.`);
      return;
    }

    setDownloadingVoiceIds((prev) => ({ ...prev, [profile.id]: true }));
    try {
      const { blob, fromOffline } = await downloadFreeVoiceSample(
        profile,
        getSampleTextForProfile(profile),
        profile.defaultPitch
      );
      setOfflineStatusNotice(
        fromOffline
          ? `${profile.name} is already saved offline (${formatVoiceBytes(blob.size)}).`
          : `Saved ${profile.name} offline (${formatVoiceBytes(blob.size)}) — 0 data to replay.`
      );
    } catch (err) {
      setPreviewError(
        err instanceof Error ? err.message : `Could not download ${profile.name} sample.`
      );
    } finally {
      setDownloadingVoiceIds((prev) => {
        const next = { ...prev };
        delete next[profile.id];
        return next;
      });
    }
  };

  const handleSaveAllSamples = async () => {
    if (batchSaveProgress) {
      batchSaveAbortRef.current?.abort();
      batchSaveAbortRef.current = null;
      setBatchSaveProgress(null);
      return;
    }
    setPreviewError(null);
    setOfflineStatusNotice(null);
    const controller = new AbortController();
    batchSaveAbortRef.current = controller;
    const total = VOICE_PROFILES.length;
    let savedBytes = 0;
    setBatchSaveProgress({ completed: 0, total });

    try {
      for (let i = 0; i < total; i++) {
        if (controller.signal.aborted) break;
        const profile = VOICE_PROFILES[i];
        setDownloadingVoiceIds((prev) => ({ ...prev, [profile.id]: true }));
        try {
          const { blob } = await downloadFreeVoiceSample(
            profile,
            getSampleTextForProfile(profile),
            profile.defaultPitch,
            controller.signal
          );
          savedBytes += blob.size;
        } finally {
          setDownloadingVoiceIds((prev) => {
            const next = { ...prev };
            delete next[profile.id];
            return next;
          });
        }
        setBatchSaveProgress({ completed: i + 1, total });
      }
      if (!controller.signal.aborted) {
        setOfflineStatusNotice(
          `All ${total} free voice samples saved offline (${formatVoiceBytes(savedBytes)}) — 0 data to replay.`
        );
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setPreviewError(
          err instanceof Error ? err.message : 'Could not save all voice samples right now.'
        );
      }
    } finally {
      if (batchSaveAbortRef.current === controller) {
        batchSaveAbortRef.current = null;
        setBatchSaveProgress(null);
      }
    }
  };

  const handleClearAllOffline = async () => {
    setPreviewError(null);
    await clearAllOfflineVoiceData();
    setConfirmClearOffline(false);
    setOfflineStatusNotice('Cleared all downloaded free voice samples and offline chapters.');
  };

  const previewBrowserVoice = async (profile: VoiceProfile, useCurrentTuning = false) => {
    setPreviewError(null);
    setOfflineStatusNotice(null);
    if (previewingId === profile.id || previewLoadingId === profile.id) {
      stopPreview();
      return;
    }
    // Always pause the main player unconditionally so React state lag never causes overlap
    onPauseBook();
    stopPreview();
    const myToken = previewTokenRef.current;

    const text = getSampleTextForProfile(profile);
    const targetPitch = normalizeFreePitch(
      useCurrentTuning ? preferences.voicePitch : profile.defaultPitch
    );
    const defaultPitch = normalizeFreePitch(profile.defaultPitch);
    const targetRate = useCurrentTuning ? preferences.playbackRate : profile.defaultRate;

    const audio = previewAudioRef.current;
    if (!audio) {
      setPreviewError('Audio player is not ready. Please try again.');
      return;
    }

    const startBlobPlayback = (blob: Blob, fromOffline: boolean) => {
      if (previewTokenRef.current !== myToken) return Promise.resolve();
      const blobUrl = URL.createObjectURL(blob);
      previewBlobUrlRef.current = blobUrl;
      const clampedRate = Math.max(0.5, Math.min(2.2, targetRate));
      audio.volume = Math.max(0, Math.min(1, preferences.audioVolume));
      audio.defaultPlaybackRate = clampedRate;
      audio.src = blobUrl;
      audio.playbackRate = clampedRate;

      audio.onplaying = () => {
        if (previewTokenRef.current !== myToken) {
          audio.pause();
          return;
        }
        setPreviewLoadingId(null);
        setPreviewingId(profile.id);
        if (fromOffline) {
          setOfflineStatusNotice(`Playing ${profile.name} from device storage — 0 data used.`);
        }
        if (useCurrentTuning && preferences.ambientSound !== 'off') {
          ambientEngine.play(preferences.ambientSound, preferences.ambientVolume);
        }
      };
      audio.onended = () => {
        if (previewTokenRef.current !== myToken) return;
        setPreviewLoadingId(null);
        setPreviewingId(null);
        if (!isBookPlaying) ambientEngine.stopFromBook();
      };
      audio.onerror = () => {
        if (previewTokenRef.current !== myToken) return;
        setPreviewLoadingId(null);
        setPreviewingId(null);
        if (!isBookPlaying) ambientEngine.stopFromBook();
        setPreviewError('Unable to play the saved free voice preview. Please try again.');
      };

      return audio.play();
    };

    try {
      const clipKey = buildFreeVoiceClipKey(profile.id, targetPitch, text);
      const defaultClipKey =
        targetPitch !== defaultPitch
          ? buildFreeVoiceClipKey(profile.id, defaultPitch, text)
          : '';

      // Synchronous RAM check first so mobile browsers keep the original tap gesture alive
      let blob: Blob | null = getWarmOfflineVoiceClipSync(clipKey);
      let fromOffline = Boolean(blob);
      if (!blob && defaultClipKey && isFreeVoiceOfflineOnly()) {
        blob = getWarmOfflineVoiceClipSync(defaultClipKey);
        fromOffline = Boolean(blob);
      }

      if (blob) {
        setPreviewingId(profile.id);
        await startBlobPlayback(blob, fromOffline);
        return;
      }

      setPreviewLoadingId(profile.id);

      blob = await getOfflineVoiceClip(clipKey);
      fromOffline = Boolean(blob);

      if (!blob && defaultClipKey && isFreeVoiceOfflineOnly()) {
        blob = await getOfflineVoiceClip(defaultClipKey);
        fromOffline = Boolean(blob);
      }

      if (!blob) {
        if (isFreeVoiceOfflineOnly()) {
          if (previewTokenRef.current !== myToken) return;
          setPreviewLoadingId(null);
          setPreviewError(
            'Offline Only is on — download this voice sample first or turn off Offline Only to stream.'
          );
          return;
        }
        const controller = new AbortController();
        previewAbortRef.current = controller;
        const downloaded = await downloadFreeVoiceSample(
          profile,
          text,
          targetPitch,
          controller.signal
        );
        blob = downloaded.blob;
        fromOffline = downloaded.fromOffline;
      }

      if (previewTokenRef.current !== myToken) return;
      await startBlobPlayback(blob, fromOffline);
    } catch (err) {
      if (previewTokenRef.current !== myToken) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setPreviewLoadingId(null);
      setPreviewingId(null);
      if (!isBookPlaying) ambientEngine.stopFromBook();
      setPreviewError(
        err instanceof Error
          ? err.message
          : 'Unable to play the voice preview. Tap Hear again to retry.'
      );
    }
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
    onPauseBook();
    stopPreview();
    const myToken = previewTokenRef.current;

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
        if (previewTokenRef.current !== myToken) return;
        setPreviewingId(null);
      };
      audio.onerror = () => {
        if (previewTokenRef.current !== myToken) return;
        setPreviewingId(null);
        setPreviewError('Could not load the sample preview clip for this voice.');
      };
      try {
        await audio.play();
      } catch (err) {
        if (previewTokenRef.current !== myToken) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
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
      if (previewTokenRef.current !== myToken || controller.signal.aborted) return;

      const url = URL.createObjectURL(blob);
      previewBlobUrlRef.current = url;

      const audio = previewAudioRef.current;
      if (!audio) {
        setPreviewLoadingId(null);
        if (previewBlobUrlRef.current === url) {
          URL.revokeObjectURL(url);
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
        if (previewTokenRef.current !== myToken) return;
        setPreviewingId(null);
        if (previewBlobUrlRef.current) {
          URL.revokeObjectURL(previewBlobUrlRef.current);
          previewBlobUrlRef.current = null;
        }
        if (!isBookPlaying) ambientEngine.stopFromBook();
      };
      audio.onerror = () => {
        if (previewTokenRef.current !== myToken) return;
        setPreviewingId(null);
        if (!isBookPlaying) ambientEngine.stopFromBook();
        setPreviewError('Unable to play the generated preview audio.');
      };

      setPreviewLoadingId(null);
      setPreviewingId(key);
      await audio.play();
    } catch (err) {
      if (previewTokenRef.current !== myToken) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setPreviewLoadingId(null);
      setPreviewingId(null);
      if (!isBookPlaying) ambientEngine.stopFromBook();
      setPreviewError(
        err instanceof Error ? err.message : 'Unable to generate voice preview.'
      );
    }
  };

  const previewDeepgramVoice = async (
    voice: DeepgramVoice,
    useCustomScript = false
  ) => {
    const key = useCustomScript ? `dg-custom-${voice.voice_id}` : `dg-${voice.voice_id}`;
    setPreviewError(null);
    if (previewingId === key || previewLoadingId === key) {
      stopPreview();
      return;
    }
    onPauseBook();
    stopPreview();
    const myToken = previewTokenRef.current;

    if (deepgramConfigured === false) {
      setPreviewError(
        'Add DEEPGRAM_API_KEY in Settings → Secrets and click Check Connection to preview Deepgram voices.'
      );
      return;
    }

    const text = (sampleText.trim() || `Hello, I am ${voice.name}.`).slice(0, 400);
    const controller = new AbortController();
    previewAbortRef.current = controller;
    setPreviewLoadingId(key);

    try {
      const res = await fetch('/api/deepgram/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          text,
          voiceId: voice.voice_id,
        }),
      });
      if (!res.ok) {
        let msg = 'Could not generate Deepgram preview audio.';
        try {
          const data = (await res.json()) as { error?: string };
          if (data?.error) msg = data.error;
        } catch {
          // Ignore
        }
        throw new Error(msg);
      }
      const blob = await res.blob();
      if (previewTokenRef.current !== myToken || controller.signal.aborted) return;

      const url = URL.createObjectURL(blob);
      previewBlobUrlRef.current = url;

      const audio = previewAudioRef.current;
      if (!audio) {
        setPreviewLoadingId(null);
        if (previewBlobUrlRef.current === url) {
          URL.revokeObjectURL(url);
          previewBlobUrlRef.current = null;
        }
        setPreviewError('Audio player is not ready. Please try again.');
        return;
      }
      audio.src = url;
      audio.volume = Math.max(0, Math.min(1, preferences.audioVolume));
      audio.playbackRate = Math.max(0.5, Math.min(2.2, preferences.playbackRate));

      if (useCustomScript && preferences.ambientSound !== 'off') {
        ambientEngine.play(preferences.ambientSound, preferences.ambientVolume);
      }

      audio.onended = () => {
        if (previewTokenRef.current !== myToken) return;
        setPreviewingId(null);
        if (previewBlobUrlRef.current) {
          URL.revokeObjectURL(previewBlobUrlRef.current);
          previewBlobUrlRef.current = null;
        }
        if (!isBookPlaying) ambientEngine.stopFromBook();
      };
      audio.onerror = () => {
        if (previewTokenRef.current !== myToken) return;
        setPreviewingId(null);
        if (!isBookPlaying) ambientEngine.stopFromBook();
        setPreviewError('Unable to play the generated Deepgram preview audio.');
      };

      setPreviewLoadingId(null);
      setPreviewingId(key);
      await audio.play();
    } catch (err) {
      if (previewTokenRef.current !== myToken) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setPreviewLoadingId(null);
      setPreviewingId(null);
      if (!isBookPlaying) ambientEngine.stopFromBook();
      setPreviewError(
        err instanceof Error ? err.message : 'Unable to generate Deepgram preview.'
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

  const deepgramAccents = useMemo(() => {
    const set = new Set<string>();
    for (const v of deepgramVoices) {
      if (v.accent) set.add(v.accent);
    }
    return ['All', ...Array.from(set).sort()];
  }, [deepgramVoices]);

  const filteredDeepgramVoices = useMemo(() => {
    return deepgramVoices.filter((v) => {
      if (dgGenderFilter !== 'all' && v.gender !== dgGenderFilter) return false;
      if (dgAccentFilter !== 'All' && v.accent !== dgAccentFilter) return false;
      return true;
    });
  }, [deepgramVoices, dgAccentFilter, dgGenderFilter]);

  const activeProfile = getVoiceProfileById(preferences.voiceProfileId);
  const activeElevenLabsVoice = useMemo(
    () =>
      elevenLabsVoices.find((v) => v.voice_id === preferences.elevenLabsVoiceId) ?? null,
    [elevenLabsVoices, preferences.elevenLabsVoiceId]
  );
  const activeDeepgramVoice = useMemo(
    () =>
      deepgramVoices.find((v) => v.voice_id === preferences.deepgramVoiceId) ??
      deepgramVoices[0] ??
      null,
    [deepgramVoices, preferences.deepgramVoiceId]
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
    if (isDeepgramMode && activeDeepgramVoice) {
      previewDeepgramVoice(activeDeepgramVoice, true);
    } else if (isDeepgramMode && !activeDeepgramVoice) {
      setPreviewError('Select a Deepgram voice first, or switch to Free Voices.');
    } else if (isElevenLabsMode && activeElevenLabsVoice) {
      previewElevenLabsVoice(activeElevenLabsVoice, true);
    } else if (isElevenLabsMode && !activeElevenLabsVoice) {
      setPreviewError('Select an ElevenLabs voice first, or switch to Free Voices.');
    } else {
      previewBrowserVoice(activeProfile, true);
    }
  };

  const isTestingActive = isDeepgramMode
    ? Boolean(
        activeDeepgramVoice &&
          (previewingId === `dg-custom-${activeDeepgramVoice.voice_id}` ||
            previewLoadingId === `dg-custom-${activeDeepgramVoice.voice_id}`)
      )
    : isElevenLabsMode
    ? Boolean(
        activeElevenLabsVoice &&
          (previewingId === `custom-${activeElevenLabsVoice.voice_id}` ||
            previewLoadingId === `custom-${activeElevenLabsVoice.voice_id}`)
      )
    : previewingId === activeProfile.id || previewLoadingId === activeProfile.id;

  const updateEq = (patch: Partial<AudioEqSettings>) => {
    onUpdatePrefs({
      eqPreset: 'custom',
      eq: { ...preferences.eq, ...patch },
    });
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-7 sm:px-8 sm:py-10 space-y-8">
      <audio ref={previewAudioRef} preload="none" playsInline className="hidden" />
      {/* Section Heading */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-[#cfc9bb] pb-6 dark:border-[#2c322e]">
        <div>
          <h1 className="font-magazine text-[40px] sm:text-[58px] font-extrabold leading-[0.98] tracking-[-0.04em] text-[#121614] dark:text-[#eae7e0]">
            Voice &amp; Audio Studio
          </h1>
          <p className="mt-2 max-w-2xl text-sm sm:text-base font-medium text-[#49524b] dark:text-[#a4aba5]">
            Choose unlimited Free Neural Voices, Deepgram Aura, or ElevenLabs — all stream real MP3 audio for uninterrupted lock-screen and background listening.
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
                {previewLoadingId ? (
                  <Loader2 className="h-5 w-5 animate-spin" strokeWidth={2.4} />
                ) : (
                  <Square className="h-5 w-5 fill-current" strokeWidth={2.4} />
                )}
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

      {/* VOICE ENGINE SWITCHER */}
      <div
        role="tablist"
        aria-label="Choose voice engine"
        className="grid grid-cols-1 gap-3.5 md:grid-cols-3"
      >
        <button
          role="tab"
          type="button"
          aria-selected={isDeepgramMode}
          onClick={() => handleEngineSwitch('deepgram')}
          className={`folio-card-sm flex items-center justify-between gap-3 rounded-xl px-4 py-4 text-left transition-colors cursor-pointer ${
            isDeepgramMode
              ? 'border-[#8fae9a] bg-[#dce8df] dark:border-[#354b3d] dark:bg-[#1f2b24]'
              : 'bg-[#fcfbf8] hover:bg-[#f3efe6] dark:bg-[#1c201d] dark:hover:bg-[#242926]'
          }`}
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border transition-colors ${
                isDeepgramMode
                  ? 'border-transparent bg-[#1a3b2b] text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                  : 'border-[#b8b1a3] bg-[#f1ede4] text-[#353d37] dark:border-[#2c322e] dark:bg-[#242926] dark:text-[#a4aba5]'
              }`}
            >
              <AudioWaveform className="h-6 w-6" strokeWidth={2.35} />
            </div>
            <div className="min-w-0">
              <p className="font-display text-lg sm:text-xl font-semibold text-[#121614] dark:text-[#eae7e0] truncate">
                Deepgram Aura
              </p>
              <p className="text-xs sm:text-sm font-medium text-[#49524b] dark:text-[#a4aba5]">
                Fast, expressive AI voices · Lock-screen ready
              </p>
            </div>
          </div>
          {isDeepgramMode && (
            <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#1a3b2b] text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19]">
              <Check className="h-4 w-4" strokeWidth={2.6} />
            </span>
          )}
        </button>

        <button
          role="tab"
          type="button"
          aria-selected={isElevenLabsMode}
          onClick={() => handleEngineSwitch('elevenlabs')}
          className={`folio-card-sm flex items-center justify-between gap-3 rounded-xl px-4 py-4 text-left transition-colors cursor-pointer ${
            isElevenLabsMode
              ? 'border-[#8fae9a] bg-[#dce8df] dark:border-[#354b3d] dark:bg-[#1f2b24]'
              : 'bg-[#fcfbf8] hover:bg-[#f3efe6] dark:bg-[#1c201d] dark:hover:bg-[#242926]'
          }`}
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border transition-colors ${
                isElevenLabsMode
                  ? 'border-transparent bg-[#1a3b2b] text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                  : 'border-[#b8b1a3] bg-[#f1ede4] text-[#353d37] dark:border-[#2c322e] dark:bg-[#242926] dark:text-[#a4aba5]'
              }`}
            >
              <Sparkles className="h-6 w-6" strokeWidth={2.35} />
            </div>
            <div className="min-w-0">
              <p className="font-display text-lg sm:text-xl font-semibold text-[#121614] dark:text-[#eae7e0] truncate">
                ElevenLabs
              </p>
              <p className="text-xs sm:text-sm font-medium text-[#49524b] dark:text-[#a4aba5]">
                Ultra-natural narrators · Lock-screen ready
              </p>
            </div>
          </div>
          {isElevenLabsMode && (
            <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#1a3b2b] text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19]">
              <Check className="h-4 w-4" strokeWidth={2.6} />
            </span>
          )}
        </button>

        <button
          role="tab"
          type="button"
          aria-selected={!isElevenLabsMode && !isDeepgramMode}
          onClick={() => handleEngineSwitch('browser')}
          className={`folio-card-sm flex items-center justify-between gap-3 rounded-xl px-4 py-4 text-left transition-colors cursor-pointer ${
            !isElevenLabsMode && !isDeepgramMode
              ? 'border-[#8fae9a] bg-[#dce8df] dark:border-[#354b3d] dark:bg-[#1f2b24]'
              : 'bg-[#fcfbf8] hover:bg-[#f3efe6] dark:bg-[#1c201d] dark:hover:bg-[#242926]'
          }`}
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border transition-colors ${
                !isElevenLabsMode && !isDeepgramMode
                  ? 'border-transparent bg-[#1a3b2b] text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                  : 'border-[#b8b1a3] bg-[#f1ede4] text-[#353d37] dark:border-[#2c322e] dark:bg-[#242926] dark:text-[#a4aba5]'
              }`}
            >
              <Volume2 className="h-6 w-6" strokeWidth={2.35} />
            </div>
            <div className="min-w-0">
              <p className="font-display text-lg sm:text-xl font-semibold text-[#121614] dark:text-[#eae7e0] truncate">
                Free Voices
              </p>
              <p className="text-xs sm:text-sm font-medium text-[#49524b] dark:text-[#a4aba5]">
                No API key · Lock-screen ready
              </p>
            </div>
          </div>
          {!isElevenLabsMode && !isDeepgramMode && (
            <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#1a3b2b] text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19]">
              <Check className="h-4 w-4" strokeWidth={2.6} />
            </span>
          )}
        </button>
      </div>

      {/* ACTIVE VOICE BANNER */}
      <div className="folio-card rounded-xl bg-[#f3efe6] p-5 sm:p-6 dark:bg-[#1c201d]">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-4">
            {isDeepgramMode ? (
              (() => {
                const displayName =
                  activeDeepgramVoice?.name ||
                  preferences.deepgramVoiceName ||
                  'Draco';
                const colors = getAvatarColors(`dg-${displayName}`);
                return (
                  <>
                    <div
                      className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl border border-[#b0a99b] font-display text-2xl font-semibold dark:border-[#353c37]"
                      style={{ backgroundColor: colors.bg, color: colors.ink }}
                    >
                      {displayName[0]}
                    </div>
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wider text-[#1a3b2b] dark:text-[#b8cfc0]">
                        Active Narrator · Deepgram Aura
                      </p>
                      <h2 className="font-display text-2xl sm:text-[26px] font-semibold text-[#121614] dark:text-[#eae7e0]">
                        {displayName}
                        {activeDeepgramVoice && (
                          <span className="capitalize font-medium text-lg text-[#49524b] dark:text-[#a4aba5]">
                            {' '}
                            · {activeDeepgramVoice.gender}, {activeDeepgramVoice.accent}
                          </span>
                        )}
                      </h2>
                      <p className="mt-0.5 text-xs sm:text-sm font-medium text-[#49524b] dark:text-[#a4aba5]">
                        {activeDeepgramVoice?.useCase
                          ? `Best for: ${activeDeepgramVoice.useCase} · Aura MP3`
                          : 'Deepgram Aura neural voice'}
                      </p>
                    </div>
                  </>
                );
              })()
            ) : isElevenLabsMode ? (
              (() => {
                const displayName =
                  activeElevenLabsVoice?.name ||
                  preferences.elevenLabsVoiceName ||
                  'None Selected';
                const colors = getAvatarColors(displayName);
                return (
                  <>
                    <div
                      className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl border border-[#b0a99b] font-display text-2xl font-semibold dark:border-[#353c37]"
                      style={{ backgroundColor: colors.bg, color: colors.ink }}
                    >
                      {displayName[0]}
                    </div>
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wider text-[#1a3b2b] dark:text-[#b8cfc0]">
                        Active Narrator · ElevenLabs
                      </p>
                      <h2 className="font-display text-2xl sm:text-[26px] font-semibold text-[#121614] dark:text-[#eae7e0]">
                        {displayName}
                        {activeElevenLabsVoice?.labels?.accent && (
                          <span className="capitalize font-medium text-lg text-[#49524b] dark:text-[#a4aba5]">
                            {' '}
                            · {titleCase(activeElevenLabsVoice.labels.accent)}
                          </span>
                        )}
                      </h2>
                      <p className="mt-0.5 text-xs sm:text-sm font-medium text-[#49524b] dark:text-[#a4aba5]">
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
                    {matchedActiveVoice
                      ? `Neural MP3 · Lock-screen ready (offline fallback: ${matchedActiveVoice.name})`
                      : 'Neural MP3 · Lock-screen & background ready · No API key needed'}
                  </p>
                </div>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs sm:text-sm font-semibold text-[#49524b] dark:text-[#a4aba5] tabular-nums">
            <span>Speed {preferences.playbackRate.toFixed(2)}×</span>
            <span>·</span>
            {isDeepgramMode ? (
              <span>Live speed · Aura MP3</span>
            ) : isElevenLabsMode ? (
              <>
                <span>Stability {Math.round(preferences.elevenLabsStability * 100)}%</span>
                <span>·</span>
                <span>Clarity {Math.round(preferences.elevenLabsSimilarity * 100)}%</span>
              </>
            ) : (
              <>
                <span>Pitch {preferences.voicePitch.toFixed(2)}</span>
                <span>·</span>
                <span>Free MP3 · Background ready</span>
              </>
            )}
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
      {isDeepgramMode ? (
        <section aria-label="Deepgram Aura voice library" className="space-y-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <h2 className="font-display text-2xl sm:text-3xl font-semibold text-[#121614] dark:text-[#eae7e0]">
              1. Choose a Deepgram Aura Voice
            </h2>

            {deepgramVoices.length > 0 && (
              <div className="flex flex-wrap items-center gap-3">
                <div
                  role="tablist"
                  aria-label="Filter Deepgram voices by gender"
                  className="inline-flex rounded-xl border border-[#b0a99b] bg-[#fcfbf8] p-1 dark:border-[#353c37] dark:bg-[#1c201d]"
                >
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'female', label: 'Female' },
                      { id: 'male', label: 'Male' },
                    ] as const
                  ).map(({ id, label }) => {
                    const active = dgGenderFilter === id;
                    return (
                      <button
                        key={id}
                        role="tab"
                        type="button"
                        aria-selected={active}
                        onClick={() => setDgGenderFilter(id)}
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
                  value={dgAccentFilter}
                  onChange={(e) => setDgAccentFilter(e.target.value)}
                  aria-label="Filter Deepgram voices by accent"
                  className="min-h-[44px] rounded-xl border border-[#b0a99b] bg-[#fcfbf8] px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#121614] dark:border-[#353c37] dark:bg-[#1c201d] dark:text-[#eae7e0] cursor-pointer"
                >
                  {deepgramAccents.map((acc) => (
                    <option key={acc} value={acc}>
                      {acc === 'All' ? 'All Accents' : `${acc} Accent`}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={onRefreshDeepgram}
                  disabled={deepgramLoading}
                  aria-label="Check Deepgram connection"
                  className="folio-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#fcfbf8] px-4 py-2 text-xs sm:text-sm font-semibold text-[#121614] hover:bg-[#eae5da] dark:bg-[#1c201d] dark:text-[#eae7e0] dark:hover:bg-[#242926] cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`h-4 w-4 ${deepgramLoading ? 'animate-spin' : ''}`} strokeWidth={2.35} />
                  Refresh
                </button>
              </div>
            )}
          </div>

          {deepgramConfigured === false && (
            <div className="folio-card rounded-xl bg-[#fcfbf8] p-6 dark:bg-[#1c201d] space-y-4">
              <div className="flex items-start gap-3.5">
                <AlertCircle className="mt-0.5 h-6 w-6 shrink-0 text-[#5d2833] dark:text-[#c9a4aa]" strokeWidth={2.35} />
                <div>
                  <h3 className="font-display text-xl sm:text-2xl font-semibold text-[#121614] dark:text-[#eae7e0]">
                    Deepgram API key isn’t active on the server yet
                  </h3>
                  <p className="mt-1.5 text-sm sm:text-base leading-relaxed text-[#49524b] dark:text-[#a4aba5]">
                    Add <span className="font-semibold text-[#121614] dark:text-[#eae7e0]">DEEPGRAM_API_KEY</span> in Settings → Secrets, then restart or refresh the app preview so the server loads it. Your key stays private on the server and is never exposed in the browser.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={onRefreshDeepgram}
                  disabled={deepgramLoading}
                  className="folio-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl border-transparent bg-[#1a3b2b] px-4 py-2 text-xs sm:text-sm font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:bg-[#b8cfc0] dark:text-[#141f19] dark:hover:bg-[#a6c2af] cursor-pointer whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`h-4 w-4 ${deepgramLoading ? 'animate-spin' : ''}`} strokeWidth={2.35} />
                  Check Connection
                </button>
                <button
                  type="button"
                  onClick={() => handleEngineSwitch('browser')}
                  className="folio-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl border-[#c8a5ad] bg-[#f4e8eb] px-4 py-2 text-xs sm:text-sm font-semibold text-[#5d2833] hover:bg-[#ecdbe0] dark:border-[#3e3134] dark:bg-[#2a2224] dark:text-[#c9a4aa] dark:hover:bg-[#352a2d] cursor-pointer whitespace-nowrap shrink-0"
                >
                  Use Free Voices Instead
                </button>
              </div>
            </div>
          )}

          {deepgramError && (
            <div className="folio-card rounded-xl border-[#c98e8e] bg-[#f9eded] p-6 dark:border-[#523232] dark:bg-[#2e1e1e] space-y-3">
              <p className="text-sm sm:text-base font-semibold text-[#8c2727] dark:text-[#e4aaaa]">
                {deepgramError}
              </p>
              <button
                type="button"
                onClick={onRefreshDeepgram}
                className="folio-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#fcfbf8] px-4 py-2 text-xs sm:text-sm font-semibold text-[#121614] hover:bg-[#eae5da] dark:bg-[#242926] dark:text-[#eae7e0] cursor-pointer whitespace-nowrap shrink-0"
              >
                <RefreshCw className="h-4 w-4" strokeWidth={2.35} />
                Retry
              </button>
            </div>
          )}

          {filteredDeepgramVoices.length > 0 && (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {filteredDeepgramVoices.map((voice) => {
                const isSelected = preferences.deepgramVoiceId === voice.voice_id;
                const previewKey = `dg-${voice.voice_id}`;
                const isPreviewing = previewingId === previewKey;
                const isLoadingPreview = previewLoadingId === previewKey;
                const colors = getAvatarColors(`dg-${voice.name}`);

                return (
                  <div
                    key={voice.voice_id}
                    className={`folio-card-sm flex flex-col justify-between rounded-xl p-5 transition-colors ${
                      isSelected
                        ? 'border-[#8fae9a] bg-[#dce8df] dark:border-[#354b3d] dark:bg-[#1f2b24]'
                        : 'bg-[#fcfbf8] dark:bg-[#1c201d]'
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3.5 min-w-0">
                          <div
                            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[#b0a99b] font-display text-xl font-semibold dark:border-[#353c37]"
                            style={{ backgroundColor: colors.bg, color: colors.ink }}
                          >
                            {voice.name[0]}
                          </div>
                          <div className="min-w-0">
                            <h3 className="truncate font-display text-xl font-semibold leading-tight text-[#121614] dark:text-[#eae7e0]">
                              {voice.name}
                            </h3>
                            <p className="truncate text-xs sm:text-sm font-medium text-[#49524b] dark:text-[#a4aba5] capitalize">
                              {voice.gender} · {voice.accent}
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
                        {voice.description}
                      </p>
                      <p className="mt-2.5 text-xs font-medium text-[#49524b] dark:text-[#8d968f]">
                        {voice.useCase}
                      </p>
                    </div>

                    <div className="mt-5 flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() =>
                          onUpdatePrefs({
                            voiceEngine: 'deepgram',
                            deepgramVoiceId: voice.voice_id,
                            deepgramVoiceName: voice.name,
                          })
                        }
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
                        onClick={() => previewDeepgramVoice(voice, false)}
                        aria-label={isPreviewing ? `Stop ${voice.name} preview` : `Preview ${voice.name}`}
                        className="folio-btn inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border-[#c8a5ad] bg-[#f4e8eb] px-4 py-2 text-xs sm:text-sm font-semibold text-[#5d2833] hover:bg-[#ecdbe0] dark:border-[#3e3134] dark:bg-[#2a2224] dark:text-[#c9a4aa] dark:hover:bg-[#352a2d] cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {isLoadingPreview ? (
                          <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.4} />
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
          )}

          {deepgramVoices.length > 0 && filteredDeepgramVoices.length === 0 && (
            <div className="folio-card-sm rounded-xl bg-[#fcfbf8] p-6 text-center text-sm sm:text-base font-medium text-[#49524b] dark:bg-[#1c201d] dark:text-[#a4aba5]">
              No Deepgram voices match that filter. Try choosing All Accents or All genders.
            </div>
          )}
        </section>
      ) : isElevenLabsMode ? (
        <section aria-label="ElevenLabs voice library" className="space-y-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <h2 className="font-display text-2xl sm:text-3xl font-semibold text-[#121614] dark:text-[#eae7e0]">
              1. Choose an ElevenLabs Voice
            </h2>

            {elevenLabsConfigured && elevenLabsVoices.length > 0 && (
              <div className="flex flex-wrap items-center gap-3">
                <div
                  role="tablist"
                  aria-label="Filter ElevenLabs voices by gender"
                  className="inline-flex rounded-xl border border-[#b0a99b] bg-[#fcfbf8] p-1 dark:border-[#353c37] dark:bg-[#1c201d]"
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
                  value={elAccentFilter}
                  onChange={(e) => setElAccentFilter(e.target.value)}
                  aria-label="Filter ElevenLabs voices by accent"
                  className="min-h-[44px] rounded-xl border border-[#b0a99b] bg-[#fcfbf8] px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#121614] dark:border-[#353c37] dark:bg-[#1c201d] dark:text-[#eae7e0] cursor-pointer"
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
                  className="folio-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#fcfbf8] px-4 py-2 text-xs sm:text-sm font-semibold text-[#121614] hover:bg-[#eae5da] dark:bg-[#1c201d] dark:text-[#eae7e0] dark:hover:bg-[#242926] cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`h-4 w-4 ${elevenLabsLoading ? 'animate-spin' : ''}`} strokeWidth={2.35} />
                  Refresh
                </button>
              </div>
            )}
          </div>

          {elevenLabsConfigured === false && (
            <div className="folio-card rounded-xl bg-[#fcfbf8] p-6 dark:bg-[#1c201d] space-y-4">
              <div className="flex items-start gap-3.5">
                <AlertCircle className="mt-0.5 h-6 w-6 shrink-0 text-[#5d2833] dark:text-[#c9a4aa]" strokeWidth={2.35} />
                <div>
                  <h3 className="font-display text-xl sm:text-2xl font-semibold text-[#121614] dark:text-[#eae7e0]">
                    ElevenLabs key isn’t active on the server yet
                  </h3>
                  <p className="mt-1.5 text-sm sm:text-base leading-relaxed text-[#49524b] dark:text-[#a4aba5]">
                    Add <span className="font-semibold text-[#121614] dark:text-[#eae7e0]">ELEVENLABS_API_KEY</span> in Settings → Secrets, then restart or refresh the app preview so the server loads it. Your key stays private on the server and is never exposed in the browser.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={onRefreshElevenLabs}
                  disabled={elevenLabsLoading}
                  className="folio-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl border-transparent bg-[#1a3b2b] px-4 py-2 text-xs sm:text-sm font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:bg-[#b8cfc0] dark:text-[#141f19] dark:hover:bg-[#a6c2af] cursor-pointer whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`h-4 w-4 ${elevenLabsLoading ? 'animate-spin' : ''}`} strokeWidth={2.35} />
                  Check Connection
                </button>
                <button
                  type="button"
                  onClick={() => handleEngineSwitch('browser')}
                  className="folio-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl border-[#c8a5ad] bg-[#f4e8eb] px-4 py-2 text-xs sm:text-sm font-semibold text-[#5d2833] hover:bg-[#ecdbe0] dark:border-[#3e3134] dark:bg-[#2a2224] dark:text-[#c9a4aa] dark:hover:bg-[#352a2d] cursor-pointer whitespace-nowrap shrink-0"
                >
                  Use Free Voices Instead
                </button>
              </div>
            </div>
          )}

          {elevenLabsConfigured !== false && elevenLabsLoading && elevenLabsVoices.length === 0 && (
            <div className="folio-card flex items-center justify-center gap-3 rounded-xl bg-[#fcfbf8] p-10 text-sm sm:text-base font-semibold text-[#49524b] dark:bg-[#1c201d] dark:text-[#a4aba5]">
              <Loader2 className="h-6 w-6 animate-spin text-[#1a3b2b] dark:text-[#b8cfc0]" strokeWidth={2.4} />
              Loading your ElevenLabs voices...
            </div>
          )}

          {elevenLabsConfigured !== false && elevenLabsError && (
            <div className="folio-card rounded-xl border-[#c98e8e] bg-[#f9eded] p-6 dark:border-[#523232] dark:bg-[#2e1e1e] space-y-3">
              <p className="text-sm sm:text-base font-semibold text-[#8c2727] dark:text-[#e4aaaa]">
                {elevenLabsError}
              </p>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={onRefreshElevenLabs}
                  className="folio-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#fcfbf8] px-4 py-2 text-xs sm:text-sm font-semibold text-[#121614] hover:bg-[#eae5da] dark:bg-[#242926] dark:text-[#eae7e0] cursor-pointer whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="h-4 w-4" strokeWidth={2.35} />
                  Retry
                </button>
                <button
                  type="button"
                  onClick={() => handleEngineSwitch('browser')}
                  className="folio-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl border-[#c8a5ad] bg-[#f4e8eb] px-4 py-2 text-xs sm:text-sm font-semibold text-[#5d2833] hover:bg-[#ecdbe0] dark:border-[#3e3134] dark:bg-[#2a2224] dark:text-[#c9a4aa] dark:hover:bg-[#352a2d] cursor-pointer whitespace-nowrap shrink-0"
                >
                  Switch to Free Voices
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
                        ? 'border-[#8fae9a] bg-[#dce8df] dark:border-[#354b3d] dark:bg-[#1f2b24]'
                        : 'bg-[#fcfbf8] dark:bg-[#1c201d]'
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3.5 min-w-0">
                          <div
                            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[#b0a99b] font-display text-xl font-semibold dark:border-[#353c37]"
                            style={{ backgroundColor: colors.bg, color: colors.ink }}
                          >
                            {voice.name[0]}
                          </div>
                          <div className="min-w-0">
                            <h3 className="truncate font-display text-xl font-semibold leading-tight text-[#121614] dark:text-[#eae7e0]">
                              {voice.name}
                            </h3>
                            <p className="truncate text-xs sm:text-sm font-medium text-[#49524b] dark:text-[#a4aba5]">
                              {meta}
                            </p>
                          </div>
                        </div>
                        {isSelected && (
                          <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[#1a3b2b] text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19] shrink-0">
                            <Check className="h-4 w-4" strokeWidth={2.6} />
                          </span>
                        )}
                      </div>

                      <p className="mt-3 line-clamp-3 text-sm sm:text-[15px] leading-relaxed text-[#353d37] dark:text-[#b4bbb5]">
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
                        onClick={() => previewElevenLabsVoice(voice, false)}
                        aria-label={isPreviewing ? `Stop ${voice.name} preview` : `Preview ${voice.name}`}
                        className="folio-btn inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border-[#c8a5ad] bg-[#f4e8eb] px-4 py-2 text-xs sm:text-sm font-semibold text-[#5d2833] hover:bg-[#ecdbe0] dark:border-[#3e3134] dark:bg-[#2a2224] dark:text-[#c9a4aa] dark:hover:bg-[#352a2d] cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {isLoadingPreview ? (
                          <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.4} />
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
          )}

          {elevenLabsConfigured &&
            !elevenLabsLoading &&
            !elevenLabsError &&
            elevenLabsVoices.length > 0 &&
            filteredElevenLabsVoices.length === 0 && (
              <div className="folio-card-sm rounded-xl bg-[#fcfbf8] p-6 text-center text-sm sm:text-base font-medium text-[#49524b] dark:bg-[#1c201d] dark:text-[#a4aba5]">
                No ElevenLabs voices match that filter. Try choosing All Accents or All genders.
              </div>
            )}
        </section>
      ) : (
        <section aria-label="Free neural voice library" className="space-y-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <h2 className="font-display text-2xl sm:text-3xl font-semibold text-[#121614] dark:text-[#eae7e0]">
              1. Choose a Free Neural Voice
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

          <div className="folio-card-sm rounded-xl border-[#8fae9a] bg-[#dce8df] px-4 py-4 dark:border-[#354b3d] dark:bg-[#1f2b24] space-y-3.5">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#163626] dark:text-[#d7e6dc]">
                  <HardDrive className="h-4 w-4 shrink-0" strokeWidth={2.3} />
                  <span>Offline Free Voices &amp; Data Saver</span>
                </div>
                <p className="text-xs sm:text-sm leading-relaxed text-[#163626]/90 dark:text-[#b8cfc0] tabular-nums">
                  {offlineSummary
                    ? `${offlineSummary.sampleCount} sample${offlineSummary.sampleCount === 1 ? '' : 's'} saved · ${offlineSummary.chapterCount} chapter${offlineSummary.chapterCount === 1 ? '' : 's'} saved · ${formatVoiceBytes(offlineSummary.totalBytes)} on device`
                    : 'Download samples or chapters once to replay with zero mobile data.'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    setFreeVoiceOfflineOnly(!(offlineSummary?.offlineOnly ?? false))
                  }
                  aria-pressed={Boolean(offlineSummary?.offlineOnly)}
                  className={`folio-btn inline-flex min-h-[42px] items-center gap-2 rounded-xl px-3.5 py-2 text-xs sm:text-sm font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                    offlineSummary?.offlineOnly
                      ? 'border-transparent bg-[#1a3b2b] text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                      : 'border-[#8fae9a] bg-[#fcfbf8] text-[#163626] hover:bg-[#eef4f0] dark:border-[#354b3d] dark:bg-[#141715] dark:text-[#d7e6dc] dark:hover:bg-[#242926]'
                  }`}
                >
                  <WifiOff className="h-4 w-4" strokeWidth={2.3} />
                  {offlineSummary?.offlineOnly ? 'Offline Only: On' : 'Offline Only'}
                </button>

                <button
                  type="button"
                  onClick={() => void handleSaveAllSamples()}
                  className="folio-btn inline-flex min-h-[42px] items-center gap-2 rounded-xl border-transparent bg-[#1a3b2b] px-4 py-2 text-xs sm:text-sm font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:bg-[#b8cfc0] dark:text-[#141f19] dark:hover:bg-[#a6c2af] cursor-pointer whitespace-nowrap tabular-nums"
                >
                  {batchSaveProgress ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.4} />
                      Saving {batchSaveProgress.completed}/{batchSaveProgress.total} (Stop)
                    </>
                  ) : (
                    <>
                      <Download className="h-4 w-4" strokeWidth={2.3} />
                      Save All {VOICE_PROFILES.length} Samples
                    </>
                  )}
                </button>

                {offlineSummary && offlineSummary.totalClips > 0 && !confirmClearOffline && (
                  <button
                    type="button"
                    onClick={() => setConfirmClearOffline(true)}
                    className="folio-btn inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border-[#c8a5ad] bg-[#f4e8eb] px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#5d2833] hover:bg-[#ecdbe0] dark:border-[#49383c] dark:bg-[#2a2224] dark:text-[#d4aeb4] cursor-pointer whitespace-nowrap"
                  >
                    <Trash2 className="h-4 w-4" strokeWidth={2.2} />
                    Clear Offline
                  </button>
                )}

                {confirmClearOffline && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleClearAllOffline()}
                      className="folio-btn inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border-transparent bg-[#8c2727] px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#fcfbf8] hover:bg-[#701f1f] cursor-pointer whitespace-nowrap"
                    >
                      Confirm Clear
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearOffline(false)}
                      className="folio-btn inline-flex min-h-[42px] items-center rounded-xl border-[#8fae9a] bg-[#fcfbf8] px-3 py-2 text-xs sm:text-sm font-semibold text-[#163626] dark:border-[#354b3d] dark:bg-[#141715] dark:text-[#d7e6dc] cursor-pointer whitespace-nowrap"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            </div>

            {offlineStatusNotice && (
              <p className="text-xs sm:text-sm font-medium text-[#163626] dark:text-[#d7e6dc]">
                {offlineStatusNotice}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {filteredProfiles.map((profile) => {
              const isSelected = preferences.voiceProfileId === profile.id;
              const isPreviewing = previewingId === profile.id;
              const isLoadingPreview = previewLoadingId === profile.id;
              const sampleKey = getSampleKeyForProfile(profile, false);
              const isSavedOffline = Boolean(offlineSummary?.sampleKeys.has(sampleKey));
              const savedBytes = offlineSummary?.sampleBytesByKey.get(sampleKey) ?? 0;
              const isDownloadingThis = Boolean(downloadingVoiceIds[profile.id]);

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

                    <p
                      className={`mt-2.5 truncate text-xs font-medium tabular-nums ${
                        isSavedOffline
                          ? 'text-[#1a3b2b] font-semibold dark:text-[#b8cfc0]'
                          : 'text-[#49524b] dark:text-[#8d968f]'
                      }`}
                    >
                      {isSavedOffline
                        ? `Saved offline (${formatVoiceBytes(savedBytes)}) · 0 data`
                        : 'Free Neural MP3 · Lock-screen ready'}
                    </p>
                  </div>

                  <div className="mt-5 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onApplyProfile(profile)}
                      className={`folio-btn flex-1 min-h-[44px] rounded-xl px-3 py-2 text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap ${
                        isSelected
                          ? 'border-transparent bg-[#1a3b2b] text-[#fcfbf8] hover:bg-[#122a1e] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                          : 'bg-[#f1ede4] text-[#121614] hover:bg-[#e6e0d3] dark:bg-[#242926] dark:text-[#eae7e0] dark:hover:bg-[#2e3530]'
                      }`}
                    >
                      {isSelected ? 'Selected' : 'Use Voice'}
                    </button>
                    <button
                      type="button"
                      disabled={isDownloadingThis}
                      onClick={() => void handleDownloadSample(profile)}
                      title={
                        isSavedOffline
                          ? `Remove offline sample for ${profile.name}`
                          : `Download ${profile.name} sample for offline zero-data playback`
                      }
                      aria-label={
                        isSavedOffline
                          ? `${profile.name} saved offline — remove sample`
                          : `Download ${profile.name} sample offline`
                      }
                      className={`folio-btn inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl px-3 py-2 text-xs font-semibold cursor-pointer transition-colors shrink-0 ${
                        isSavedOffline
                          ? 'border-[#8fae9a] bg-[#dce8df] text-[#163626] hover:bg-[#cfe0d3] dark:border-[#354b3d] dark:bg-[#233229] dark:text-[#b8cfc0]'
                          : 'border-[#b0a99b] bg-[#f1ede4] text-[#121614] hover:bg-[#e6e0d3] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#eae7e0] dark:hover:bg-[#2e3530]'
                      }`}
                    >
                      {isDownloadingThis ? (
                        <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.4} />
                      ) : isSavedOffline ? (
                        <Check className="h-4 w-4" strokeWidth={2.6} />
                      ) : (
                        <Download className="h-4 w-4" strokeWidth={2.3} />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => previewBrowserVoice(profile, false)}
                      aria-label={isPreviewing ? `Stop ${profile.name} preview` : `Preview ${profile.name}`}
                      className="folio-btn inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border-[#c8a5ad] bg-[#f4e8eb] px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#5d2833] hover:bg-[#ecdbe0] dark:border-[#3e3134] dark:bg-[#2a2224] dark:text-[#c9a4aa] dark:hover:bg-[#352a2d] cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {isLoadingPreview ? (
                        <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.4} />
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

          {rawVoices.length > 0 && (
            <details className="folio-card-sm rounded-xl bg-[#fcfbf8] p-5 dark:bg-[#1c201d]">
              <summary className="cursor-pointer text-sm sm:text-base font-semibold text-[#121614] dark:text-[#eae7e0]">
                Offline Device Voice Fallback (Optional)
              </summary>
              <p className="mt-1.5 text-xs sm:text-sm text-[#49524b] dark:text-[#8d968f]">
                Only used when you have no internet connection to reach Free Neural Voices.
              </p>
              <select
                value={preferences.voiceURI}
                onChange={(e) => onUpdatePrefs({ voiceURI: e.target.value })}
                aria-label="Offline fallback device voice"
                className="mt-3 w-full rounded-xl border border-[#b0a99b] bg-[#f1ede4] px-4 py-2.5 text-sm font-medium text-[#121614] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0] cursor-pointer"
              >
                <option value="">
                  Auto-match best offline voice for {activeProfile.name} ({activeProfile.gender}, {activeProfile.accent})
                </option>
                {rawVoices.map((v, idx) => (
                  <option key={`${v.voiceURI}-${v.lang}-${idx}`} value={v.voiceURI}>
                    {v.name} — {v.lang}
                  </option>
                ))}
              </select>
            </details>
          )}
        </section>
      )}

      {/* SECTION 2: VOICE & AUDIO EDITOR */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Human Cadence / ElevenLabs Tuning Editor */}
        <section
          aria-label="Voice tuning editor"
          className="folio-card rounded-xl bg-[#fcfbf8] p-6 dark:bg-[#1c201d] space-y-5"
        >
          <div className="flex items-center gap-3 border-b border-[#cfc9bb] pb-3.5 dark:border-[#2c322e]">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#8fae9a] bg-[#dce8df] text-[#1a3b2b] dark:border-[#354b3d] dark:bg-[#1f2b24] dark:text-[#b8cfc0]">
              <Sliders className="h-6 w-6" strokeWidth={2.35} />
            </div>
            <h2 className="font-display text-xl sm:text-2xl font-semibold text-[#121614] dark:text-[#eae7e0]">
              {isDeepgramMode
                ? '2. Deepgram Pacing & Volume'
                : isElevenLabsMode
                ? '2. ElevenLabs Voice Tuning'
                : '2. Human Cadence Editor'}
            </h2>
          </div>

          {isDeepgramMode && (
            <p className="rounded-xl border border-[#8fae9a] bg-[#dce8df] px-4 py-3 text-xs sm:text-sm font-medium text-[#163626] dark:border-[#354b3d] dark:bg-[#1f2b24] dark:text-[#b8cfc0]">
              Deepgram Aura adjusts speaking speed instantly inside the player without re-generating audio.
            </p>
          )}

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
                      className={`rounded-xl border px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                        active
                          ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                          : 'border-[#b0a99b] bg-[#f1ede4] text-[#121614] hover:bg-[#e6e0d3] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0] dark:hover:bg-[#222723]'
                      }`}
                    >
                      <p className="text-xs sm:text-sm font-semibold">{model.label}</p>
                      <p className="mt-0.5 text-xs opacity-85">{model.note}</p>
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

          {!isElevenLabsMode && !isDeepgramMode && (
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
                {previewLoadingId ? (
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.4} />
                ) : (
                  <Square className="h-4 w-4 fill-current" strokeWidth={2.4} />
                )}
                Stop Preview
              </>
            ) : (
              <>
                <Play className="h-4 w-4 fill-current" strokeWidth={2.4} />
                Read This Line with{' '}
                {isDeepgramMode
                  ? activeDeepgramVoice?.name ||
                    preferences.deepgramVoiceName ||
                    'Deepgram'
                  : isElevenLabsMode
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
