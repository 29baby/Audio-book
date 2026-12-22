import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getVoiceProfileById, matchBestVoice } from '../data/voices';
import { ambientEngine } from '../services/ambientAudio';
import { loadAudioBlob, loadBookChapters } from '../services/storage';
import { pickAbstractCoverForBook } from '../utils/coverArt';
import type {
  AmbientSound,
  Audiobook,
  AudioEqSettings,
  BookProgress,
  Chapter,
  ElevenLabsModelId,
  SentenceSpan,
  SleepTimerOption,
  VoiceEngine,
} from '../types/audiobook';
import {
  buildChapterSentences,
  buildElevenLabsBatch,
  ELEVENLABS_BATCH_MAX_CHARS,
  isCompleteSentenceEnd,
  type ElevenLabsBatch,
} from '../utils/textAndTime';

export interface VoiceOption {
  voiceURI: string;
  name: string;
  lang: string;
}

const ELEVENLABS_CACHE_LIMIT = 48;
const FREE_VOICE_BATCH_MAX_CHARS = 420;
// Tiny 1-sample silent PCM WAV data URL used to synchronously unlock the persistent
// HTML5 <audio> element inside a user tap gesture on iOS/Android before async cloud TTS arrives.
const SILENT_WAV_DATA_URL =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

interface UseAudioEngineOptions {
  activeBook: Audiobook | null;
  progress: BookProgress | null;
  playbackRate: number;
  voicePitch: number;
  voiceEngine: VoiceEngine;
  voiceProfileId: string;
  voiceURI: string;
  elevenLabsVoiceId: string;
  elevenLabsModelId: ElevenLabsModelId;
  elevenLabsStability: number;
  elevenLabsSimilarity: number;
  elevenLabsStyle: number;
  deepgramVoiceId: string;
  sentencePauseMs: number;
  paragraphPauseMs: number;
  eq: AudioEqSettings;
  ambientSound: AmbientSound;
  ambientVolume: number;
  audioVolume: number;
  onUpdateProgress: (bookId: string, patch: Partial<BookProgress>) => void;
  onLogListeningSeconds: (seconds: number) => void;
}

interface WakeLockSentinelLike {
  release: () => Promise<void>;
}

const artworkCache = new Map<string, string>();

function buildLockScreenArtwork(book: Audiobook): MediaImage[] {
  if (book.coverUrl && /^https?:|^data:image\//.test(book.coverUrl)) {
    return [{ src: book.coverUrl, sizes: '512x512' }];
  }
  const abstractCover = pickAbstractCoverForBook(book);
  if (abstractCover?.src && typeof window !== 'undefined') {
    const absUrl = abstractCover.src.startsWith('http')
      ? abstractCover.src
      : `${window.location.origin}${abstractCover.src}`;
    return [{ src: absUrl, sizes: '512x512', type: 'image/jpeg' }];
  }
  const cacheKey = `${book.id}:${abstractCover.gradient[0]}:${abstractCover.gradient[1]}`;
  let dataUrl = artworkCache.get(cacheKey);
  if (!dataUrl && typeof document !== 'undefined') {
    try {
      const size = 512;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const grad = ctx.createLinearGradient(0, 0, size, size);
        grad.addColorStop(0, book.coverGradient[0] || '#254636');
        grad.addColorStop(1, book.coverGradient[1] || '#14261d');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, size, size);

        // Subtle editorial frame
        ctx.strokeStyle = 'rgba(246,244,239,0.28)';
        ctx.lineWidth = 10;
        ctx.strokeRect(32, 32, size - 64, size - 64);

        // Initial monogram
        const initial = (book.title.trim()[0] || 'F').toUpperCase();
        ctx.fillStyle = book.coverAccent || '#dfcbd0';
        ctx.font = 'bold 210px Georgia, serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(initial, size / 2, size / 2 - 20);

        // Brand footer
        ctx.fillStyle = 'rgba(255,255,255,0.88)';
        ctx.font = 'bold 30px sans-serif';
        ctx.fillText('FOLIO', size / 2, size - 88);

        dataUrl = canvas.toDataURL('image/png');
        if (artworkCache.size > 24) {
          const oldest = artworkCache.keys().next().value;
          if (oldest !== undefined) artworkCache.delete(oldest);
        }
        artworkCache.set(cacheKey, dataUrl);
      }
    } catch {
      // Canvas unavailable
    }
  }
  return dataUrl
    ? [{ src: dataUrl, sizes: '512x512', type: 'image/png' }]
    : [];
}

export function useAudioEngine({
  activeBook,
  progress,
  playbackRate,
  voicePitch,
  voiceEngine,
  voiceProfileId,
  voiceURI,
  elevenLabsVoiceId,
  elevenLabsModelId,
  elevenLabsStability,
  elevenLabsSimilarity,
  elevenLabsStyle,
  deepgramVoiceId,
  sentencePauseMs,
  paragraphPauseMs,
  eq: _eq,
  ambientSound,
  ambientVolume,
  audioVolume,
  onUpdateProgress,
  onLogListeningSeconds,
}: UseAudioEngineOptions) {
  void _eq;
  const [isPlaying, setIsPlaying] = useState(false);
  const [chapterIndex, setChapterIndex] = useState(0);
  const [sentenceIndex, setSentenceIndex] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);
  const [isLoadingAudio, setIsLoadingAudio] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [speechNotice, setSpeechNotice] = useState<string | null>(null);
  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [rawVoices, setRawVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [sleepOption, setSleepOption] = useState<SleepTimerOption>('off');
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(null);
  const [hydratedChapters, setHydratedChapters] = useState<Chapter[] | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const loadedBookIdRef = useRef<string | null>(null);
  const speechSessionRef = useRef(0);
  const activeUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);
  const audioModeRef = useRef<'file' | 'cloud' | 'unlock'>('file');
  const elevenLabsCacheRef = useRef<Map<string, string>>(new Map());
  const elevenLabsInFlightRef = useRef<
    Map<string, Promise<{ url: string; apiSpeed: number }>>
  >(new Map());
  const elevenLabsAdvanceRef = useRef<(() => void) | null>(null);
  const activeSpanStartSecRef = useRef(0);
  const activeClipApiSpeedRef = useRef(1);
  const activeBatchRef = useRef<ElevenLabsBatch | null>(null);
  const lastPositionStateSyncRef = useRef(0);
  const midClipPrefetchKeyRef = useRef('');
  const freeFallbackActiveRef = useRef(false);
  const freeConsecutiveFailsRef = useRef(0);
  const audioRetryKeyRef = useRef('');
  const preserveNoticeOnceRef = useRef(false);

  const isPlayingRef = useRef(false);
  const chapterIndexRef = useRef(0);
  const sentenceIndexRef = useRef(0);
  const playbackRateRef = useRef(playbackRate);
  const voicePitchRef = useRef(voicePitch);
  const voiceEngineRef = useRef<VoiceEngine>(voiceEngine);
  const voiceProfileIdRef = useRef(voiceProfileId);
  const voiceURIRef = useRef(voiceURI);
  const elevenLabsVoiceIdRef = useRef(elevenLabsVoiceId);
  const elevenLabsModelIdRef = useRef<ElevenLabsModelId>(elevenLabsModelId);
  const elevenLabsStabilityRef = useRef(elevenLabsStability);
  const elevenLabsSimilarityRef = useRef(elevenLabsSimilarity);
  const elevenLabsStyleRef = useRef(elevenLabsStyle);
  const deepgramVoiceIdRef = useRef(deepgramVoiceId);
  const sentencePauseRef = useRef(sentencePauseMs);
  const paragraphPauseRef = useRef(paragraphPauseMs);
  const audioVolumeRef = useRef(audioVolume);
  const sleepOptionRef = useRef(sleepOption);

  const sentenceTimerRef = useRef<number | null>(null);
  const fallbackReadRef = useRef<number | null>(null);
  const watchdogTimerRef = useRef<number | null>(null);
  const keepAliveTimerRef = useRef<number | null>(null);
  const lastLogTickRef = useRef<number | null>(null);

  const pendingPlayAudioRef = useRef(false);
  const pendingSeekAudioRef = useRef<number | null>(null);
  const pendingPlayTtsRef = useRef<{ chIdx: number; sentIdx: number } | null>(null);

  isPlayingRef.current = isPlaying;
  chapterIndexRef.current = chapterIndex;
  sentenceIndexRef.current = sentenceIndex;
  playbackRateRef.current = playbackRate;
  voicePitchRef.current = voicePitch;
  voiceEngineRef.current = voiceEngine;
  voiceProfileIdRef.current = voiceProfileId;
  voiceURIRef.current = voiceURI;
  elevenLabsVoiceIdRef.current = elevenLabsVoiceId;
  elevenLabsModelIdRef.current = elevenLabsModelId;
  elevenLabsStabilityRef.current = elevenLabsStability;
  elevenLabsSimilarityRef.current = elevenLabsSimilarity;
  elevenLabsStyleRef.current = elevenLabsStyle;
  deepgramVoiceIdRef.current = deepgramVoiceId;
  sentencePauseRef.current = sentencePauseMs;
  paragraphPauseRef.current = paragraphPauseMs;
  audioVolumeRef.current = audioVolume;
  sleepOptionRef.current = sleepOption;

  const effectiveChapters = useMemo<Chapter[]>(() => {
    if (!activeBook) return [];
    if (hydratedChapters && hydratedChapters.length > 0) return hydratedChapters;
    return activeBook.chapters;
  }, [activeBook, hydratedChapters]);

  const effectiveChaptersRef = useRef<Chapter[]>(effectiveChapters);
  effectiveChaptersRef.current = effectiveChapters;

  const chapterSentences: SentenceSpan[] = useMemo(() => {
    if (!activeBook || activeBook.sourceType !== 'tts') return [];
    const ch = effectiveChapters[chapterIndex];
    if (!ch || ch.paragraphs.length === 0) return [];
    return buildChapterSentences(ch);
  }, [activeBook, effectiveChapters, chapterIndex]);

  const chapterSentencesRef = useRef<SentenceSpan[]>(chapterSentences);
  chapterSentencesRef.current = chapterSentences;

  const activeBookRef = useRef<Audiobook | null>(activeBook);
  activeBookRef.current = activeBook;

  const chapterDuration = useMemo(() => {
    if (!activeBook) return 0;
    if (activeBook.sourceType === 'audio') {
      return audioDuration > 0 ? audioDuration : activeBook.totalDurationSeconds;
    }
    const last = chapterSentences[chapterSentences.length - 1];
    if (last) return last.estimatedStartSec + last.estimatedDurationSec;
    return effectiveChapters[chapterIndex]?.durationSeconds ?? 0;
  }, [activeBook, audioDuration, chapterIndex, chapterSentences, effectiveChapters]);

  // Helper kept as a no-op so the single persistent HTML5 <audio> element stays
  // on the native OS media pipeline (required for iOS/Android lock-screen playback).
  const ensureNativeAudioReady = useCallback(() => {
    const el = audioRef.current;
    if (!el) return;
    el.setAttribute('playsinline', '');
    el.setAttribute('webkit-playsinline', 'true');
  }, []);

  // Screen Wake Lock
  const acquireWakeLock = useCallback(async () => {
    try {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
      };
      if (!nav.wakeLock || wakeLockRef.current) return;
      wakeLockRef.current = await nav.wakeLock.request('screen');
    } catch {
      // Ignore
    }
  }, []);

  const releaseWakeLock = useCallback(() => {
    const sentinel = wakeLockRef.current;
    wakeLockRef.current = null;
    if (sentinel) sentinel.release().catch(() => {});
  }, []);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && isPlayingRef.current) {
        acquireWakeLock();
        if (
          activeBookRef.current?.sourceType === 'tts' &&
          voiceEngineRef.current === 'browser' &&
          freeFallbackActiveRef.current
        ) {
          setSpeechNotice(
            'Free neural audio was temporarily unreachable, so your device voice was reading while the screen stayed open. Tap Play again to reconnect for background playback.'
          );
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [acquireWakeLock]);

  // Load installed browser/OS voices
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const loadVoices = () => {
      const list = window.speechSynthesis.getVoices();
      const seen = new Set<string>();
      const unique: SpeechSynthesisVoice[] = [];
      for (const v of list) {
        const key = `${v.voiceURI}::${v.lang}`;
        if (!v.voiceURI || seen.has(v.voiceURI) || seen.has(key)) continue;
        seen.add(v.voiceURI);
        seen.add(key);
        unique.push(v);
      }
      const sorted = unique.sort((a, b) => {
        const aEn = a.lang.toLowerCase().startsWith('en') ? 0 : 1;
        const bEn = b.lang.toLowerCase().startsWith('en') ? 0 : 1;
        if (aEn !== bEn) return aEn - bEn;
        return a.name.localeCompare(b.name);
      });
      setRawVoices(sorted);
      setVoices(
        sorted.map((v) => ({
          voiceURI: v.voiceURI,
          name: v.name,
          lang: v.lang,
        }))
      );
    };
    loadVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', loadVoices);
    };
  }, []);

  const clearTimers = useCallback(() => {
    if (sentenceTimerRef.current !== null) {
      window.clearInterval(sentenceTimerRef.current);
      sentenceTimerRef.current = null;
    }
    if (fallbackReadRef.current !== null) {
      window.clearTimeout(fallbackReadRef.current);
      fallbackReadRef.current = null;
    }
    if (watchdogTimerRef.current !== null) {
      window.clearTimeout(watchdogTimerRef.current);
      watchdogTimerRef.current = null;
    }
    if (keepAliveTimerRef.current !== null) {
      window.clearInterval(keepAliveTimerRef.current);
      keepAliveTimerRef.current = null;
    }
  }, []);

  const revokeElevenLabsCache = useCallback(() => {
    const cache = elevenLabsCacheRef.current;
    cache.forEach((url) => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore
      }
    });
    cache.clear();
    elevenLabsInFlightRef.current.clear();
  }, []);

  const buildElevenLabsCacheParams = useCallback((text: string) => {
    const engine = voiceEngineRef.current;
    if (engine === 'browser') {
      const voiceId = voiceProfileIdRef.current.trim() || 'clara-us';
      const pitch = Number(
        Math.max(0.7, Math.min(1.35, voicePitchRef.current)).toFixed(2)
      );
      const cacheKey = `free:${voiceId}|${pitch}|${text}`;
      return {
        engine: 'browser' as const,
        voiceId,
        modelId: 'edge-neural' as const,
        apiSpeed: 1,
        pitch,
        stability: 0,
        similarityBoost: 0,
        style: 0,
        cacheKey,
      };
    }
    if (engine === 'deepgram') {
      const voiceId = deepgramVoiceIdRef.current.trim() || 'aura-2-draco-en';
      const cacheKey = `dg:${voiceId}|${text}`;
      return {
        engine: 'deepgram' as const,
        voiceId,
        modelId: 'aura-2' as const,
        apiSpeed: 1,
        pitch: 1,
        stability: 0,
        similarityBoost: 0,
        style: 0,
        cacheKey,
      };
    }
    const voiceId = elevenLabsVoiceIdRef.current.trim();
    const modelId = elevenLabsModelIdRef.current;
    const apiSpeed = Number(
      Math.max(0.7, Math.min(1.2, playbackRateRef.current)).toFixed(2)
    );
    const stability = Number(elevenLabsStabilityRef.current.toFixed(2));
    const similarityBoost = Number(elevenLabsSimilarityRef.current.toFixed(2));
    const style = Number(elevenLabsStyleRef.current.toFixed(2));
    const cacheKey = `el:${voiceId}|${modelId}|${apiSpeed}|${stability}|${similarityBoost}|${style}|${text}`;
    return {
      engine: 'elevenlabs' as const,
      voiceId,
      modelId,
      apiSpeed,
      pitch: 1,
      stability,
      similarityBoost,
      style,
      cacheKey,
    };
  }, []);

  const getCachedElevenLabsClip = useCallback(
    (text: string): { url: string; apiSpeed: number } | null => {
      const { apiSpeed, cacheKey } = buildElevenLabsCacheParams(text);
      const cache = elevenLabsCacheRef.current;
      const cached = cache.get(cacheKey);
      if (!cached) return null;
      // Refresh LRU order
      cache.delete(cacheKey);
      cache.set(cacheKey, cached);
      return { url: cached, apiSpeed };
    },
    [buildElevenLabsCacheParams]
  );

  const fetchElevenLabsClip = useCallback(
    (
      text: string,
      _unusedSignal?: AbortSignal
    ): Promise<{ url: string; apiSpeed: number }> => {
      void _unusedSignal;
      const {
        engine,
        voiceId,
        modelId,
        apiSpeed,
        pitch,
        stability,
        similarityBoost,
        style,
        cacheKey,
      } = buildElevenLabsCacheParams(text);

      const cache = elevenLabsCacheRef.current;
      const cached = cache.get(cacheKey);
      if (cached) {
        cache.delete(cacheKey);
        cache.set(cacheKey, cached);
        return Promise.resolve({ url: cached, apiSpeed });
      }

      const existing = elevenLabsInFlightRef.current.get(cacheKey);
      if (existing) {
        return existing;
      }

      const endpoint =
        engine === 'browser'
          ? '/api/free-tts/tts'
          : engine === 'deepgram'
          ? '/api/deepgram/tts'
          : '/api/elevenlabs/tts';
      const payload =
        engine === 'browser'
          ? { text, voiceId, pitch }
          : engine === 'deepgram'
          ? { text, voiceId }
          : {
              text,
              voiceId,
              modelId,
              speed: apiSpeed,
              stability,
              similarityBoost,
              style,
            };

      // Shared promise intentionally has NO per-caller AbortSignal so seeking/pausing
      // never poisons prefetched or deduplicated requests for other callers.
      const promise = fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
        .then(async (response) => {
          if (!response.ok) {
            let message =
              engine === 'browser'
                ? 'Unable to synthesize free neural speech.'
                : engine === 'deepgram'
                ? 'Unable to synthesize speech with Deepgram.'
                : 'Unable to synthesize speech with ElevenLabs.';
            try {
              const errData = (await response.json()) as { error?: string };
              if (errData?.error) message = errData.error;
            } catch {
              // Ignore non-JSON error
            }
            const err = new Error(message) as Error & { status?: number };
            err.status = response.status;
            throw err;
          }

          const blob = await response.blob();
          if (blob.size === 0) {
            throw new Error('Received an empty audio clip.');
          }
          const url = URL.createObjectURL(blob);

          if (cache.size >= ELEVENLABS_CACHE_LIMIT) {
            const oldestKey = cache.keys().next().value;
            if (oldestKey !== undefined) {
              const oldestUrl = cache.get(oldestKey);
              cache.delete(oldestKey);
              if (
                oldestUrl &&
                oldestUrl !== audioRef.current?.currentSrc &&
                oldestUrl !== audioRef.current?.src
              ) {
                try {
                  URL.revokeObjectURL(oldestUrl);
                } catch {
                  // Ignore
                }
              }
            }
          }
          cache.set(cacheKey, url);
          return { url, apiSpeed };
        })
        .finally(() => {
          elevenLabsInFlightRef.current.delete(cacheKey);
        });

      elevenLabsInFlightRef.current.set(cacheKey, promise);
      return promise;
    },
    [buildElevenLabsCacheParams]
  );

  /** Pre-fetches the next 2 upcoming batches sequentially so background playback never stalls or floods the server. */
  const prefetchUpcomingBatches = useCallback(
    (chIdx: number, startSentIdx: number) => {
      const engine = voiceEngineRef.current;
      const isFreeReady = engine === 'browser' && !freeFallbackActiveRef.current;
      const isElevenLabsReady =
        engine === 'elevenlabs' && Boolean(elevenLabsVoiceIdRef.current.trim());
      const isDeepgramReady =
        engine === 'deepgram' && Boolean(deepgramVoiceIdRef.current.trim());
      if (!isFreeReady && !isElevenLabsReady && !isDeepgramReady) {
        return;
      }

      const maxChars =
        engine === 'browser' ? FREE_VOICE_BATCH_MAX_CHARS : ELEVENLABS_BATCH_MAX_CHARS;
      const chapters = effectiveChaptersRef.current;
      const textsToPrefetch: string[] = [];
      let curCh = chIdx;
      let curSent = startSentIdx;

      for (let count = 0; count < 2; count++) {
        while (curCh < chapters.length) {
          const ch = chapters[curCh];
          if (!ch || ch.paragraphs.length === 0) break;
          const spans = buildChapterSentences(ch);
          if (curSent < spans.length) {
            const upcoming = buildElevenLabsBatch(spans, curSent, maxChars);
            if (!upcoming) break;
            textsToPrefetch.push(upcoming.text);
            curSent = upcoming.endIdx + 1;
            if (curSent >= spans.length) {
              curCh += 1;
              curSent = 0;
            }
            break;
          }
          curCh += 1;
          curSent = 0;
        }
        if (curCh >= chapters.length) break;
      }

      if (textsToPrefetch.length === 0) return;

      const sessionSnapshot = speechSessionRef.current;
      const engineSnapshot = engine;
      // Chain sequentially so the active chunk always keeps full priority
      void (async () => {
        for (const text of textsToPrefetch) {
          if (
            !isPlayingRef.current ||
            voiceEngineRef.current !== engineSnapshot ||
            speechSessionRef.current !== sessionSnapshot
          ) {
            break;
          }
          try {
            await fetchElevenLabsClip(text);
          } catch {
            break;
          }
        }
      })();
    },
    [fetchElevenLabsClip]
  );

  const cancelSpeech = useCallback((pauseNativeAudio = true) => {
    speechSessionRef.current += 1;
    clearTimers();
    setIsBuffering(false);
    activeUtteranceRef.current = null;
    activeBatchRef.current = null;
    elevenLabsAdvanceRef.current = null;
    if (
      pauseNativeAudio &&
      (audioModeRef.current === 'cloud' || audioModeRef.current === 'unlock') &&
      audioRef.current
    ) {
      try {
        audioRef.current.pause();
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
  }, [clearTimers]);

  const computeCompletion = useCallback(
    (book: Audiobook, chIdx: number, sentIdx: number, timeSec: number): number => {
      if (book.sourceType === 'audio') {
        const dur = audioDuration > 0 ? audioDuration : book.totalDurationSeconds;
        return dur > 0 ? Math.min(1, Math.max(0, timeSec / dur)) : 0;
      }
      const chapters = effectiveChaptersRef.current;
      const totalChapters = chapters.length;
      if (totalChapters === 0) return 0;
      const ch = chapters[chIdx];
      const sentences =
        chIdx === chapterIndexRef.current
          ? chapterSentencesRef.current
          : ch && ch.paragraphs.length > 0
          ? buildChapterSentences(ch)
          : [];
      const chFraction =
        sentences.length > 0 ? Math.min(1, sentIdx / sentences.length) : 0;
      return Math.min(1, Math.max(0, (chIdx + chFraction) / totalChapters));
    },
    [audioDuration]
  );

  const persistProgress = useCallback(
    (book: Audiobook, chIdx: number, sentIdx: number, timeSec: number, finished = false) => {
      const ratio = finished
        ? 1
        : computeCompletion(book, chIdx, sentIdx, timeSec);
      onUpdateProgress(book.id, {
        chapterIndex: chIdx,
        sentenceIndex: sentIdx,
        currentTimeSeconds: timeSec,
        completionRatio: ratio,
        lastPlayedAt: Date.now(),
        finished: finished || ratio >= 0.995,
      });
    },
    [computeCompletion, onUpdateProgress]
  );

  const stopAll = useCallback(() => {
    pendingPlayAudioRef.current = false;
    pendingPlayTtsRef.current = null;
    cancelSpeech();
    if (audioRef.current) audioRef.current.pause();
    setIsPlaying(false);
    ambientEngine.stop();
    ambientEngine.stopKeepAlive();
    releaseWakeLock();
  }, [cancelSpeech, releaseWakeLock]);

  const speakFrom = useCallback(
    (targetChIdx: number, targetSentIdx: number, fromAutoAdvance = false) => {
      const book = activeBookRef.current;
      if (!book || book.sourceType !== 'tts') return;
      const chapters = effectiveChaptersRef.current;
      const chapter = chapters[targetChIdx];
      if (!chapter) return;

      if (chapter.paragraphs.length === 0 && book.chaptersInIndexedDB) {
        pendingPlayTtsRef.current = { chIdx: targetChIdx, sentIdx: targetSentIdx };
        return;
      }

      // Never call audioRef.pause() during automatic chunk-to-chunk advancement:
      // pausing inside onended can drop iOS/Android's background audio session.
      cancelSpeech(!fromAutoAdvance);
      const sessionId = speechSessionRef.current;
      const spans = buildChapterSentences(chapter);
      if (spans.length === 0) {
        if (targetChIdx + 1 < chapters.length) speakFrom(targetChIdx + 1, 0);
        return;
      }

      const clampedIdx = Math.max(0, Math.min(spans.length - 1, targetSentIdx));
      const span = spans[clampedIdx];
      const isFreeActive =
        voiceEngineRef.current === 'browser' && !freeFallbackActiveRef.current;
      const isDeepgramActive =
        voiceEngineRef.current === 'deepgram' &&
        Boolean(deepgramVoiceIdRef.current.trim());
      const isElevenLabsActive =
        voiceEngineRef.current === 'elevenlabs' &&
        Boolean(elevenLabsVoiceIdRef.current.trim());
      const useCloudTts = isFreeActive || isDeepgramActive || isElevenLabsActive;
      const cloudLabel = isFreeActive
        ? 'Free Voices'
        : isDeepgramActive
        ? 'Deepgram'
        : 'ElevenLabs';

      const batchMaxChars = isFreeActive
        ? FREE_VOICE_BATCH_MAX_CHARS
        : ELEVENLABS_BATCH_MAX_CHARS;
      const batch = useCloudTts ? buildElevenLabsBatch(spans, clampedIdx, batchMaxChars) : null;
      const nextSpanIdx = batch ? batch.endIdx + 1 : clampedIdx + 1;
      const nextSpan = spans[nextSpanIdx];
      const lastSpanInChunk = batch ? spans[batch.endIdx] : span;

      setChapterIndex(targetChIdx);
      setSentenceIndex(clampedIdx);
      setCurrentTime(span.estimatedStartSec);
      chapterIndexRef.current = targetChIdx;
      sentenceIndexRef.current = clampedIdx;
      persistProgress(book, targetChIdx, clampedIdx, span.estimatedStartSec, false);

      const startedAt = performance.now();
      // For Browser Voices, animate timer smoothly (cloud TTS uses real <audio> timeupdate)
      if (!useCloudTts) {
        sentenceTimerRef.current = window.setInterval(() => {
          if (sessionId !== speechSessionRef.current) return;
          const elapsed =
            ((performance.now() - startedAt) / 1000) * playbackRateRef.current;
          const clamped = Math.min(span.estimatedDurationSec, elapsed);
          setCurrentTime(span.estimatedStartSec + clamped);
        }, 250);
      }

      let didAdvance = false;
      const advanceNext = () => {
        if (didAdvance || sessionId !== speechSessionRef.current || !isPlayingRef.current) {
          return;
        }
        didAdvance = true;
        clearTimers();
        activeUtteranceRef.current = null;
        activeBatchRef.current = null;

        if (nextSpan) {
          const isNewParagraph = nextSpan.paragraphIndex !== lastSpanInChunk.paragraphIndex;

          if (useCloudTts) {
            // Zero-timeout handoff for background mobile lock-screen continuity:
            // Cloud TTS already embeds natural breathing silence in each clip, and iOS/Android
            // throttle setTimeout while locked, so immediately advance on the persistent <audio> element.
            if (sessionId === speechSessionRef.current && isPlayingRef.current) {
              speakFrom(targetChIdx, nextSpanIdx, true);
            }
            return;
          }

          // Browser Voices: never pause mid-sentence when split for Chromium's 210-char limit
          const midSentenceCut = !isNewParagraph && !isCompleteSentenceEnd(lastSpanInChunk.text);
          const pauseDelay = midSentenceCut
            ? 0
            : isNewParagraph
            ? Math.max(40, paragraphPauseRef.current)
            : Math.max(20, sentencePauseRef.current);

          if (pauseDelay <= 0) {
            if (sessionId === speechSessionRef.current && isPlayingRef.current) {
              speakFrom(targetChIdx, nextSpanIdx);
            }
          } else {
            fallbackReadRef.current = window.setTimeout(() => {
              if (sessionId !== speechSessionRef.current || !isPlayingRef.current) return;
              speakFrom(targetChIdx, nextSpanIdx);
            }, pauseDelay);
          }
          return;
        }

        if (sleepOptionRef.current === 'chapter') {
          setSleepOption('off');
          setSleepRemainingSec(null);
          stopAll();
          if (targetChIdx + 1 < chapters.length) {
            persistProgress(book, targetChIdx + 1, 0, 0, false);
          } else {
            persistProgress(
              book,
              targetChIdx,
              spans.length - 1,
              lastSpanInChunk.estimatedStartSec + lastSpanInChunk.estimatedDurationSec,
              true
            );
          }
          return;
        }

        if (targetChIdx + 1 < chapters.length) {
          if (useCloudTts) {
            // Immediate cross-chapter handoff so background lock-screen audio never drops
            if (sessionId === speechSessionRef.current && isPlayingRef.current) {
              speakFrom(targetChIdx + 1, 0, true);
            }
          } else {
            fallbackReadRef.current = window.setTimeout(
              () => {
                if (sessionId !== speechSessionRef.current || !isPlayingRef.current) return;
                speakFrom(targetChIdx + 1, 0);
              },
              Math.max(550, paragraphPauseRef.current)
            );
          }
        } else {
          setIsPlaying(false);
          ambientEngine.stop();
          ambientEngine.stopKeepAlive();
          releaseWakeLock();
          persistProgress(
            book,
            targetChIdx,
            spans.length - 1,
            lastSpanInChunk.estimatedStartSec + lastSpanInChunk.estimatedDurationSec,
            true
          );
        }
      };

      const expectedMs =
        (span.estimatedDurationSec / Math.max(0.5, playbackRateRef.current)) * 1000;

      if (useCloudTts && batch) {
        setSpeechNotice(null);
        audioModeRef.current = 'cloud';
        activeSpanStartSecRef.current = batch.estimatedStartSec;
        activeBatchRef.current = batch;
        midClipPrefetchKeyRef.current = '';
        elevenLabsAdvanceRef.current = advanceNext;

        ensureNativeAudioReady();

        const playClipOnPersistentElement = (
          clip: { url: string; apiSpeed: number },
          playRetryCount = 0
        ) => {
          if (sessionId !== speechSessionRef.current || !isPlayingRef.current) return;
          const el = audioRef.current;
          if (!el) return;

          const targetRate = Math.max(
            0.5,
            Math.min(2.2, playbackRateRef.current / Math.max(0.5, clip.apiSpeed))
          );
          activeClipApiSpeedRef.current = clip.apiSpeed;
          audioModeRef.current = 'cloud';
          el.defaultPlaybackRate = targetRate;
          if (el.src !== clip.url) {
            el.src = clip.url;
          }
          el.volume = Math.max(0, Math.min(1, audioVolumeRef.current));
          if (Math.abs(el.playbackRate - targetRate) > 0.01) {
            el.playbackRate = targetRate;
          }

          setIsBuffering(false);
          freeConsecutiveFailsRef.current = 0;

          const playPromise = el.play();
          if (playPromise && typeof playPromise.catch === 'function') {
            playPromise.catch((playErr: unknown) => {
              if (sessionId !== speechSessionRef.current || !isPlayingRef.current) return;
              // AbortError happens normally when a newer src replaces a pending play()
              if (playErr instanceof DOMException && playErr.name === 'AbortError') {
                return;
              }
              const isNotAllowed =
                playErr instanceof DOMException && playErr.name === 'NotAllowedError';
              if (isNotAllowed) {
                setSpeechNotice('Playback was blocked by your browser. Tap Play to continue.');
                stopAll();
                return;
              }
              if (playRetryCount < 1) {
                fallbackReadRef.current = window.setTimeout(() => {
                  if (sessionId === speechSessionRef.current && isPlayingRef.current) {
                    playClipOnPersistentElement(clip, playRetryCount + 1);
                  }
                }, 180);
                return;
              }
              setSpeechNotice(`Unable to play ${cloudLabel} audio clip. Tap Play to retry.`);
              stopAll();
            });
          }

          // Immediately pre-fetch the next 2 upcoming batches sequentially (including next chapter)
          if (nextSpan) {
            prefetchUpcomingBatches(targetChIdx, nextSpanIdx);
          } else if (targetChIdx + 1 < chapters.length) {
            prefetchUpcomingBatches(targetChIdx + 1, 0);
          }
        };

        // CRITICAL for iOS/Android background lock-screen playback:
        // If the next chunk is already prefetched, start it SYNCHRONOUSLY inside onended
        // without yielding to a microtask or setTimeout while the OS audio session is hot!
        const syncCached = getCachedElevenLabsClip(batch.text);
        if (syncCached) {
          playClipOnPersistentElement(syncCached);
          return;
        }

        // Show subtle buffering spinner while fetching (Play button stays clickable to cancel/pause)
        setIsBuffering(true);

        // On a fresh play tap, synchronously play a tiny silent WAV primer to unlock iOS/Android's
        // background audio session before the async fetch resolves.
        const el = audioRef.current;
        if (el && !fromAutoAdvance && el.paused) {
          try {
            audioModeRef.current = 'unlock';
            el.src = SILENT_WAV_DATA_URL;
            const unlockPromise = el.play();
            if (unlockPromise && typeof unlockPromise.catch === 'function') {
              unlockPromise.catch(() => {});
            }
          } catch {
            // Ignore unlock errors
          }
        }

        const attemptFetchWithRetry = async () => {
          try {
            return await fetchElevenLabsClip(batch.text);
          } catch (firstErr) {
            if (sessionId !== speechSessionRef.current || !isPlayingRef.current) {
              throw firstErr;
            }
            const status =
              firstErr && typeof firstErr === 'object' && 'status' in firstErr
                ? Number((firstErr as { status?: number }).status)
                : undefined;
            // Do not retry auth/quota/config errors
            if (status === 400 || status === 401 || status === 402 || status === 403 || status === 503) {
              throw firstErr;
            }
            await new Promise((r) => setTimeout(r, 350));
            if (sessionId !== speechSessionRef.current || !isPlayingRef.current) {
              throw firstErr;
            }
            return await fetchElevenLabsClip(batch.text);
          }
        };

        attemptFetchWithRetry()
          .then((clip) => {
            if (sessionId !== speechSessionRef.current || !isPlayingRef.current) return;
            playClipOnPersistentElement(clip);
          })
          .catch((err: unknown) => {
            if (err instanceof DOMException && err.name === 'AbortError') return;
            if (sessionId !== speechSessionRef.current || !isPlayingRef.current) return;
            setIsBuffering(false);

            // Graceful fallback for Free Voices only after 2 consecutive failed chunks
            if (isFreeActive) {
              freeConsecutiveFailsRef.current += 1;
              if (freeConsecutiveFailsRef.current < 2) {
                setSpeechNotice('Reconnecting free neural voice…');
                fallbackReadRef.current = window.setTimeout(() => {
                  if (sessionId === speechSessionRef.current && isPlayingRef.current) {
                    speakFrom(targetChIdx, clampedIdx, fromAutoAdvance);
                  }
                }, 450);
                return;
              }
              freeFallbackActiveRef.current = true;
              preserveNoticeOnceRef.current = true;
              ambientEngine.startKeepAlive();
              setSpeechNotice(
                'Free neural audio is temporarily unreachable — reading with your device voice for now. Tap Play again later to reconnect.'
              );
              speakFrom(targetChIdx, clampedIdx, false);
              return;
            }

            const status =
              err && typeof err === 'object' && 'status' in err
                ? Number((err as { status?: number }).status)
                : undefined;
            const detail =
              err instanceof Error && err.message
                ? err.message
                : `Unable to reach ${cloudLabel}.`;
            if (status === 401 || status === 402 || status === 403 || status === 503) {
              setSpeechNotice(
                `${detail} Switch to Free Voices in Voice & Audio Studio to keep listening right away.`
              );
            } else if (status === 429) {
              setSpeechNotice(
                `${cloudLabel} rate limit or quota reached. Try again shortly or switch to Free Voices.`
              );
            } else {
              setSpeechNotice(
                `${detail} You can switch to Free Voices anytime for unlimited background narration.`
              );
            }
            stopAll();
          });
        return;
      }

      audioModeRef.current = 'file';
      setIsBuffering(false);
      const canSpeak =
        typeof window !== 'undefined' &&
        'speechSynthesis' in window &&
        typeof window.SpeechSynthesisUtterance !== 'undefined';

      if (!canSpeak) {
        setSpeechNotice(
          'Your browser does not support spoken narration. Advancing along the read-along transcript.'
        );
        fallbackReadRef.current = window.setTimeout(advanceNext, expectedMs);
        return;
      }

      if (preserveNoticeOnceRef.current) {
        preserveNoticeOnceRef.current = false;
      } else {
        setSpeechNotice(null);
      }
      try {
        if (window.speechSynthesis.paused) {
          window.speechSynthesis.resume();
        }

        const utterance = new SpeechSynthesisUtterance(span.text);
        utterance.rate = Math.max(0.5, Math.min(2.2, playbackRateRef.current));
        utterance.pitch = Math.max(0.65, Math.min(1.4, voicePitchRef.current));
        utterance.volume = Math.max(0, Math.min(1, audioVolumeRef.current));

        const available = window.speechSynthesis.getVoices();
        const profile = getVoiceProfileById(voiceProfileIdRef.current);
        const chosen = matchBestVoice(available, profile, voiceURIRef.current);
        if (chosen) {
          utterance.voice = chosen;
          utterance.lang = chosen.lang;
        }

        utterance.onend = () => advanceNext();

        utterance.onerror = (event) => {
          if (event.error === 'interrupted' || event.error === 'canceled') return;
          if (sessionId !== speechSessionRef.current) return;
          if (event.error === 'synthesis-failed' || event.error === 'audio-busy') {
            setSpeechNotice('Reconnecting narrator voice...');
            fallbackReadRef.current = window.setTimeout(() => {
              if (sessionId === speechSessionRef.current && isPlayingRef.current) {
                advanceNext();
              }
            }, 450);
            return;
          }
          setSpeechNotice(
            'Audio narration voice is unavailable on this device. Stepping through the transcript automatically.'
          );
          fallbackReadRef.current = window.setTimeout(advanceNext, expectedMs);
        };

        activeUtteranceRef.current = utterance;
        window.speechSynthesis.speak(utterance);

        // Keep-alive heartbeat prevents Chromium's ~15s silent pause bug
        keepAliveTimerRef.current = window.setInterval(() => {
          if (sessionId !== speechSessionRef.current || !isPlayingRef.current) return;
          try {
            if (window.speechSynthesis.speaking) {
              if (window.speechSynthesis.paused) {
                window.speechSynthesis.resume();
              } else if (performance.now() - startedAt > 9500) {
                window.speechSynthesis.pause();
                window.speechSynthesis.resume();
              }
            }
          } catch {
            // Ignore
          }
        }, 9000);

        const maxWaitMs = Math.max(9000, expectedMs * 2.1 + 5500);
        watchdogTimerRef.current = window.setTimeout(() => {
          if (sessionId !== speechSessionRef.current || !isPlayingRef.current) return;
          try {
            window.speechSynthesis.cancel();
          } catch {
            // Ignore
          }
          advanceNext();
        }, maxWaitMs);
      } catch {
        fallbackReadRef.current = window.setTimeout(advanceNext, expectedMs);
      }
    },
    [
      cancelSpeech,
      clearTimers,
      ensureNativeAudioReady,
      fetchElevenLabsClip,
      getCachedElevenLabsClip,
      persistProgress,
      prefetchUpcomingBatches,
      releaseWakeLock,
      stopAll,
    ]
  );

  // Sync when switching books
  useEffect(() => {
    const newId = activeBook?.id ?? null;
    if (loadedBookIdRef.current === newId) return;

    stopAll();
    freeFallbackActiveRef.current = false;
    setAudioError(null);
    setSpeechNotice(null);
    setHydratedChapters(null);
    loadedBookIdRef.current = newId;

    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }

    if (!activeBook) {
      setChapterIndex(0);
      setSentenceIndex(0);
      setCurrentTime(0);
      setAudioDuration(0);
      return;
    }

    const startCh = Math.max(
      0,
      Math.min(Math.max(0, activeBook.chapters.length - 1), progress?.chapterIndex ?? 0)
    );
    const startSent = Math.max(0, progress?.sentenceIndex ?? 0);
    const startTime = Math.max(0, progress?.currentTimeSeconds ?? 0);

    setChapterIndex(startCh);
    setSentenceIndex(startSent);
    setCurrentTime(startTime);
    chapterIndexRef.current = startCh;
    sentenceIndexRef.current = startSent;

    if (activeBook.sourceType === 'audio') {
      audioModeRef.current = 'file';
      setIsLoadingAudio(true);
      loadAudioBlob(activeBook.id)
        .then((blob) => {
          if (loadedBookIdRef.current !== activeBook.id) return;
          if (!blob) {
            setAudioError(
              'The local audio file could not be found in browser storage. Please re-import it.'
            );
            setIsLoadingAudio(false);
            return;
          }
          const url = URL.createObjectURL(blob);
          objectUrlRef.current = url;
          if (audioRef.current) {
            audioRef.current.src = url;
            audioRef.current.playbackRate = playbackRateRef.current;
            audioRef.current.volume = audioVolumeRef.current;
            audioRef.current.load();
          }
          setIsLoadingAudio(false);
        })
        .catch(() => {
          if (loadedBookIdRef.current !== activeBook.id) return;
          setAudioError('Unable to open stored audio file.');
          setIsLoadingAudio(false);
        });
      return;
    }

    setAudioDuration(0);
    const needsHydration =
      activeBook.chaptersInIndexedDB ||
      activeBook.chapters.some((c) => c.paragraphs.length === 0);

    if (needsHydration) {
      setIsLoadingAudio(true);
      loadBookChapters(activeBook.id)
        .then((chapters) => {
          if (loadedBookIdRef.current !== activeBook.id) return;
          if (!chapters || chapters.length === 0) {
            setAudioError(
              'Stored text for this book could not be found. Please re-import the file.'
            );
            setIsLoadingAudio(false);
            return;
          }
          effectiveChaptersRef.current = chapters;
          setHydratedChapters(chapters);
          setIsLoadingAudio(false);
          if (pendingPlayTtsRef.current) {
            const target = pendingPlayTtsRef.current;
            pendingPlayTtsRef.current = null;
            freeFallbackActiveRef.current = false;
            setIsPlaying(true);
            isPlayingRef.current = true;
            ambientEngine.stopKeepAlive();
            ensureNativeAudioReady();
            acquireWakeLock();
            speakFrom(target.chIdx, target.sentIdx);
          }
        })
        .catch(() => {
          if (loadedBookIdRef.current !== activeBook.id) return;
          setAudioError('Unable to load stored book chapters.');
          setIsLoadingAudio(false);
        });
    } else {
      effectiveChaptersRef.current = activeBook.chapters;
      setHydratedChapters(activeBook.chapters);
      setIsLoadingAudio(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeBook?.id]);

  // Live update audio rate & pitch
  useEffect(() => {
    if (audioRef.current) {
      if (audioModeRef.current === 'cloud') {
        audioRef.current.playbackRate = Math.max(
          0.5,
          Math.min(2.2, playbackRate / Math.max(0.5, activeClipApiSpeedRef.current))
        );
      } else {
        audioRef.current.playbackRate = playbackRate;
      }
    }
    if (
      activeBookRef.current?.sourceType === 'tts' &&
      isPlayingRef.current &&
      audioModeRef.current !== 'cloud'
    ) {
      speakFrom(chapterIndexRef.current, sentenceIndexRef.current);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playbackRate, voicePitch]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = Math.max(0, Math.min(1, audioVolume));
    }
  }, [audioVolume]);

  // Ambient sound sync
  useEffect(() => {
    if (isPlaying && ambientSound !== 'off') {
      ambientEngine.play(ambientSound, ambientVolume);
    } else {
      ambientEngine.stop();
    }
  }, [isPlaying, ambientSound, ambientVolume]);

  useEffect(() => {
    ambientEngine.setVolume(ambientVolume);
  }, [ambientVolume]);

  // Sleep timer
  useEffect(() => {
    if (sleepOption === 'off' || sleepOption === 'chapter') {
      setSleepRemainingSec(null);
      return;
    }
    setSleepRemainingSec(parseInt(sleepOption, 10) * 60);
  }, [sleepOption]);

  useEffect(() => {
    if (!isPlaying || sleepRemainingSec === null) return;
    const id = window.setInterval(() => {
      setSleepRemainingSec((prev) => {
        if (prev === null) return null;
        if (prev <= 1) {
          stopAll();
          setSleepOption('off');
          return null;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [isPlaying, sleepRemainingSec, stopAll]);

  // Track real listening time
  useEffect(() => {
    if (!isPlaying) {
      lastLogTickRef.current = null;
      return;
    }
    lastLogTickRef.current = Date.now();
    const id = window.setInterval(() => {
      const now = Date.now();
      const prev = lastLogTickRef.current ?? now;
      lastLogTickRef.current = now;
      const diff = Math.round((now - prev) / 1000);
      if (diff > 0 && diff <= 15) onLogListeningSeconds(diff);
    }, 5000);
    return () => {
      const prev = lastLogTickRef.current;
      if (prev) {
        const diff = Math.round((Date.now() - prev) / 1000);
        if (diff > 0 && diff <= 15) onLogListeningSeconds(diff);
      }
      window.clearInterval(id);
    };
  }, [isPlaying, onLogListeningSeconds]);

  useEffect(() => {
    return () => {
      cancelSpeech();
      ambientEngine.stop();
      ambientEngine.stopKeepAlive();
      releaseWakeLock();
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
      revokeElevenLabsCache();
    };
  }, [cancelSpeech, releaseWakeLock, revokeElevenLabsCache]);

  const play = useCallback(async () => {
    const book = activeBookRef.current;
    if (!book) return;
    freeFallbackActiveRef.current = false;
    setIsPlaying(true);
    isPlayingRef.current = true;
    acquireWakeLock();

    const usesNativeAudio =
      book.sourceType === 'audio' ||
      voiceEngineRef.current === 'browser' ||
      (voiceEngineRef.current === 'elevenlabs' &&
        Boolean(elevenLabsVoiceIdRef.current.trim())) ||
      (voiceEngineRef.current === 'deepgram' &&
        Boolean(deepgramVoiceIdRef.current.trim()));

    if (usesNativeAudio) {
      // Never spin up a silent Web Audio oscillator when playing native HTML5 <audio>
      ambientEngine.stopKeepAlive();
      ensureNativeAudioReady();
    } else {
      ambientEngine.startKeepAlive();
    }

    if (book.sourceType === 'audio') {
      if (audioRef.current && objectUrlRef.current) {
        try {
          await audioRef.current.play();
        } catch {
          setIsPlaying(false);
          isPlayingRef.current = false;
          releaseWakeLock();
          setAudioError('Playback was blocked. Click Play again to start audio.');
        }
      } else {
        pendingPlayAudioRef.current = true;
      }
    } else {
      const curCh = effectiveChaptersRef.current[chapterIndexRef.current];
      if (!curCh || (curCh.paragraphs.length === 0 && book.chaptersInIndexedDB)) {
        pendingPlayTtsRef.current = {
          chIdx: chapterIndexRef.current,
          sentIdx: sentenceIndexRef.current,
        };
      } else {
        speakFrom(chapterIndexRef.current, sentenceIndexRef.current);
      }
    }
  }, [acquireWakeLock, ensureNativeAudioReady, releaseWakeLock, speakFrom]);

  const pause = useCallback(() => {
    const book = activeBookRef.current;
    pendingPlayAudioRef.current = false;
    pendingPlayTtsRef.current = null;
    setIsPlaying(false);
    isPlayingRef.current = false;
    cancelSpeech();
    if (audioRef.current) audioRef.current.pause();
    ambientEngine.stop();
    ambientEngine.stopKeepAlive();
    releaseWakeLock();
    if (book) {
      persistProgress(
        book,
        chapterIndexRef.current,
        sentenceIndexRef.current,
        book.sourceType === 'audio'
          ? audioRef.current?.currentTime ?? currentTime
          : currentTime,
        false
      );
    }
  }, [cancelSpeech, currentTime, persistProgress, releaseWakeLock]);

  const togglePlay = useCallback(() => {
    if (isPlayingRef.current) pause();
    else play();
  }, [pause, play]);

  const jumpToSentence = useCallback(
    (chIdx: number, sentIdx: number, autoStart = true) => {
      const book = activeBookRef.current;
      if (!book || book.sourceType !== 'tts') return;
      const chapters = effectiveChaptersRef.current;
      const chapter = chapters[chIdx];
      if (!chapter) return;

      if (chapter.paragraphs.length === 0 && book.chaptersInIndexedDB) {
        if (autoStart) {
          pendingPlayTtsRef.current = { chIdx, sentIdx };
          setIsPlaying(true);
          isPlayingRef.current = true;
        }
        return;
      }

      const spans = buildChapterSentences(chapter);
      const clamped = Math.max(0, Math.min(Math.max(0, spans.length - 1), sentIdx));
      const startSec = spans[clamped]?.estimatedStartSec ?? 0;

      setChapterIndex(chIdx);
      setSentenceIndex(clamped);
      setCurrentTime(startSec);
      chapterIndexRef.current = chIdx;
      sentenceIndexRef.current = clamped;
      persistProgress(book, chIdx, clamped, startSec, false);

      if (autoStart) {
        freeFallbackActiveRef.current = false;
        setIsPlaying(true);
        isPlayingRef.current = true;
        ambientEngine.stopKeepAlive();
        ensureNativeAudioReady();
        acquireWakeLock();
        speakFrom(chIdx, clamped);
      } else if (isPlayingRef.current) {
        speakFrom(chIdx, clamped);
      }
    },
    [acquireWakeLock, ensureNativeAudioReady, persistProgress, speakFrom]
  );

  const seekToSeconds = useCallback(
    (targetSec: number) => {
      const book = activeBookRef.current;
      if (!book) return;
      const clamped = Math.max(0, Math.min(chapterDuration, targetSec));
      if (book.sourceType === 'audio') {
        if (audioRef.current && objectUrlRef.current) {
          audioRef.current.currentTime = clamped;
        } else {
          pendingSeekAudioRef.current = clamped;
        }
        setCurrentTime(clamped);
        persistProgress(book, 0, 0, clamped, false);
        return;
      }
      const spans = chapterSentencesRef.current;
      let targetIdx = 0;
      for (let i = 0; i < spans.length; i++) {
        if (spans[i].estimatedStartSec <= clamped) targetIdx = i;
        else break;
      }
      jumpToSentence(chapterIndexRef.current, targetIdx, isPlayingRef.current);
    },
    [chapterDuration, jumpToSentence, persistProgress]
  );

  const skipBy = useCallback(
    (deltaSeconds: number) => {
      const book = activeBookRef.current;
      if (!book) return;
      if (book.sourceType === 'audio') {
        const base = audioRef.current?.currentTime ?? currentTime;
        seekToSeconds(base + deltaSeconds);
        return;
      }
      const spans = chapterSentencesRef.current;
      if (spans.length === 0) return;
      const targetTime = Math.max(
        0,
        Math.min(chapterDuration, currentTime + deltaSeconds)
      );
      if (deltaSeconds > 0 && sentenceIndexRef.current < spans.length - 1) {
        const nextIdx = spans.findIndex((s) => s.estimatedStartSec >= targetTime);
        jumpToSentence(
          chapterIndexRef.current,
          nextIdx === -1
            ? Math.min(spans.length - 1, sentenceIndexRef.current + 1)
            : Math.max(sentenceIndexRef.current + 1, nextIdx),
          isPlayingRef.current
        );
      } else if (deltaSeconds < 0 && sentenceIndexRef.current > 0) {
        let prevIdx = Math.max(0, sentenceIndexRef.current - 1);
        for (let i = sentenceIndexRef.current - 1; i >= 0; i--) {
          if (spans[i].estimatedStartSec <= targetTime) {
            prevIdx = i;
            break;
          }
        }
        jumpToSentence(chapterIndexRef.current, prevIdx, isPlayingRef.current);
      } else {
        seekToSeconds(targetTime);
      }
    },
    [chapterDuration, currentTime, jumpToSentence, seekToSeconds]
  );

  const selectChapter = useCallback(
    (chIdx: number, autoStart = isPlayingRef.current) => {
      const book = activeBookRef.current;
      if (!book) return;
      const clamped = Math.max(
        0,
        Math.min(Math.max(0, effectiveChaptersRef.current.length - 1), chIdx)
      );
      if (book.sourceType === 'audio') {
        seekToSeconds(0);
        return;
      }
      jumpToSentence(clamped, 0, autoStart);
    },
    [jumpToSentence, seekToSeconds]
  );

  const syncMediaSessionPosition = useCallback((posSec: number, durSec: number) => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    if (typeof navigator.mediaSession.setPositionState !== 'function') return;
    if (!Number.isFinite(durSec) || durSec <= 0) return;
    const safePos = Math.max(0, Math.min(durSec, Number.isFinite(posSec) ? posSec : 0));
    try {
      navigator.mediaSession.setPositionState({
        duration: durSec,
        playbackRate: Math.max(0.5, Math.min(2.2, playbackRateRef.current)),
        position: safePos,
      });
    } catch {
      // Ignore invalid states on older browsers
    }
  }, []);

  const onAudioLoadedMetadata = useCallback(() => {
    if (audioModeRef.current === 'cloud' || audioModeRef.current === 'unlock') return;
    const el = audioRef.current;
    const book = activeBookRef.current;
    if (!el || !book) return;
    const dur = Number.isFinite(el.duration) ? el.duration : 0;
    setAudioDuration(dur);

    if (pendingSeekAudioRef.current !== null) {
      const target = Math.max(
        0,
        Math.min(dur > 0 ? dur : pendingSeekAudioRef.current, pendingSeekAudioRef.current)
      );
      el.currentTime = target;
      setCurrentTime(target);
      pendingSeekAudioRef.current = null;
    } else if (
      progress?.bookId === book.id &&
      progress.currentTimeSeconds > 0 &&
      progress.currentTimeSeconds < dur - 2
    ) {
      el.currentTime = progress.currentTimeSeconds;
      setCurrentTime(progress.currentTimeSeconds);
    }

    syncMediaSessionPosition(el.currentTime, dur);

    if (pendingPlayAudioRef.current) {
      pendingPlayAudioRef.current = false;
      ensureNativeAudioReady();
      el.play().catch(() => {
        setIsPlaying(false);
        releaseWakeLock();
        setAudioError('Playback was blocked. Click Play again to start audio.');
      });
    }
  }, [ensureNativeAudioReady, progress, releaseWakeLock, syncMediaSessionPosition]);

  const onAudioTimeUpdate = useCallback(() => {
    const el = audioRef.current;
    const book = activeBookRef.current;
    if (!el || !book) return;

    const nowMs = Date.now();
    if (audioModeRef.current === 'unlock') return;
    if (audioModeRef.current === 'cloud') {
      const batch = activeBatchRef.current;
      if (batch && Number.isFinite(el.duration) && el.duration > 0) {
        const fraction = Math.max(0, Math.min(1, el.currentTime / el.duration));
        const estTime = batch.estimatedStartSec + fraction * batch.estimatedDurationSec;
        setCurrentTime(estTime);

        // Belt-and-suspenders background prefetch once clip passes 35% progress
        if (fraction >= 0.35 && midClipPrefetchKeyRef.current !== batch.text) {
          midClipPrefetchKeyRef.current = batch.text;
          prefetchUpcomingBatches(chapterIndexRef.current, batch.endIdx + 1);
        }

        // Smoothly advance transcript highlight across sentences inside this batched clip
        const targetWeight = fraction * batch.totalWeight;
        let acc = 0;
        let activeInBatch = batch.startIdx;
        for (let i = 0; i < batch.charWeights.length; i++) {
          acc += batch.charWeights[i];
          if (targetWeight <= acc) {
            activeInBatch = batch.startIdx + i;
            break;
          }
          activeInBatch = batch.startIdx + i;
        }
        if (activeInBatch !== sentenceIndexRef.current) {
          sentenceIndexRef.current = activeInBatch;
          setSentenceIndex(activeInBatch);
          persistProgress(
            book,
            chapterIndexRef.current,
            activeInBatch,
            estTime,
            false
          );
        }

        if (nowMs - lastPositionStateSyncRef.current >= 1000) {
          lastPositionStateSyncRef.current = nowMs;
          syncMediaSessionPosition(estTime, chapterDuration);
        }
        return;
      }
      const est =
        activeSpanStartSecRef.current + el.currentTime * activeClipApiSpeedRef.current;
      setCurrentTime(est);
      return;
    }

    setCurrentTime(el.currentTime);
    if (Math.floor(el.currentTime) % 3 === 0) {
      persistProgress(book, 0, 0, el.currentTime, false);
    }
    if (nowMs - lastPositionStateSyncRef.current >= 1000) {
      lastPositionStateSyncRef.current = nowMs;
      syncMediaSessionPosition(
        el.currentTime,
        Number.isFinite(el.duration) && el.duration > 0 ? el.duration : book.totalDurationSeconds
      );
    }
  }, [chapterDuration, persistProgress, prefetchUpcomingBatches, syncMediaSessionPosition]);

  const onAudioEnded = useCallback(() => {
    if (audioModeRef.current === 'unlock') return;
    if (audioModeRef.current === 'cloud') {
      elevenLabsAdvanceRef.current?.();
      return;
    }
    const book = activeBookRef.current;
    setIsPlaying(false);
    ambientEngine.stop();
    ambientEngine.stopKeepAlive();
    releaseWakeLock();
    if (book) {
      persistProgress(book, 0, 0, audioDuration || book.totalDurationSeconds, true);
    }
  }, [audioDuration, persistProgress, releaseWakeLock]);

  const onAudioError = useCallback(() => {
    if (audioModeRef.current === 'unlock') return;
    if (!isPlayingRef.current) return;
    const el = audioRef.current;
    // Ignore aborted loads caused by rapid seeks or src swaps
    if (el?.error?.code === 1) return;

    const batch = activeBatchRef.current;
    if (audioModeRef.current === 'cloud' && batch) {
      const { cacheKey } = buildElevenLabsCacheParams(batch.text);
      const retryToken = `${cacheKey}:${chapterIndexRef.current}:${sentenceIndexRef.current}`;
      if (audioRetryKeyRef.current !== retryToken) {
        audioRetryKeyRef.current = retryToken;
        // Drop the stale blob URL and transparently re-fetch this chunk once
        const staleUrl = elevenLabsCacheRef.current.get(cacheKey);
        elevenLabsCacheRef.current.delete(cacheKey);
        if (staleUrl) {
          try {
            URL.revokeObjectURL(staleUrl);
          } catch {
            // Ignore
          }
        }
        speakFrom(chapterIndexRef.current, sentenceIndexRef.current, true);
        return;
      }
    }

    setIsBuffering(false);
    setSpeechNotice('Audio playback was interrupted. Tap Play to resume.');
    stopAll();
  }, [buildElevenLabsCacheParams, speakFrom, stopAll]);

  // Keep Media Session metadata, playbackState, and lock-screen controls in sync
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;

    if (!activeBook) {
      try {
        ms.metadata = null;
        ms.playbackState = 'none';
      } catch {
        // Ignore
      }
      return;
    }

    const chTitle = effectiveChapters[chapterIndex]?.title || activeBook.title;
    try {
      ms.metadata = new MediaMetadata({
        title: chTitle,
        artist: activeBook.author || 'Folio',
        album: activeBook.title,
        artwork: buildLockScreenArtwork(activeBook),
      });
    } catch {
      // Ignore if MediaMetadata is unavailable
    }
  }, [activeBook, chapterIndex, effectiveChapters]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    try {
      ms.playbackState = !activeBook ? 'none' : isPlaying ? 'playing' : 'paused';
    } catch {
      // Ignore
    }
    if (activeBook && chapterDuration > 0) {
      syncMediaSessionPosition(currentTime, chapterDuration);
    }
  }, [activeBook, chapterDuration, currentTime, isPlaying, syncMediaSessionPosition]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const setHandler = (
      action: MediaSessionAction,
      handler: MediaSessionActionHandler | null
    ) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // Action unsupported on this browser
      }
    };

    setHandler('play', () => {
      play();
    });
    setHandler('pause', () => {
      pause();
    });
    setHandler('stop', () => {
      pause();
    });
    setHandler('seekbackward', (details) => {
      skipBy(-(details.seekOffset ?? 15));
    });
    setHandler('seekforward', (details) => {
      skipBy(details.seekOffset ?? 15);
    });
    setHandler('seekto', (details) => {
      if (typeof details.seekTime === 'number') {
        seekToSeconds(details.seekTime);
      }
    });
    setHandler('previoustrack', () => {
      if (activeBookRef.current?.sourceType === 'audio') {
        seekToSeconds(0);
      } else if (chapterIndexRef.current > 0) {
        selectChapter(chapterIndexRef.current - 1, isPlayingRef.current);
      } else {
        seekToSeconds(0);
      }
    });
    setHandler('nexttrack', () => {
      if (activeBookRef.current?.sourceType === 'tts') {
        const nextCh = chapterIndexRef.current + 1;
        if (nextCh < effectiveChaptersRef.current.length) {
          selectChapter(nextCh, isPlayingRef.current);
        }
      } else {
        skipBy(30);
      }
    });

    return () => {
      setHandler('play', null);
      setHandler('pause', null);
      setHandler('stop', null);
      setHandler('seekbackward', null);
      setHandler('seekforward', null);
      setHandler('seekto', null);
      setHandler('previoustrack', null);
      setHandler('nexttrack', null);
    };
  }, [pause, play, seekToSeconds, selectChapter, skipBy]);

  const restartVoiceNow = useCallback(
    (overrides?: {
      voiceEngine?: VoiceEngine;
      profileId?: string;
      voiceURI?: string;
      pitch?: number;
      rate?: number;
      elevenLabsVoiceId?: string;
      elevenLabsModelId?: ElevenLabsModelId;
      elevenLabsStability?: number;
      elevenLabsSimilarity?: number;
      elevenLabsStyle?: number;
      deepgramVoiceId?: string;
    }) => {
      if (overrides?.voiceEngine !== undefined) voiceEngineRef.current = overrides.voiceEngine;
      if (overrides?.profileId !== undefined) voiceProfileIdRef.current = overrides.profileId;
      if (overrides?.voiceURI !== undefined) voiceURIRef.current = overrides.voiceURI;
      if (overrides?.pitch !== undefined) voicePitchRef.current = overrides.pitch;
      if (overrides?.rate !== undefined) playbackRateRef.current = overrides.rate;
      if (overrides?.elevenLabsVoiceId !== undefined) {
        elevenLabsVoiceIdRef.current = overrides.elevenLabsVoiceId;
      }
      if (overrides?.elevenLabsModelId !== undefined) {
        elevenLabsModelIdRef.current = overrides.elevenLabsModelId;
      }
      if (overrides?.elevenLabsStability !== undefined) {
        elevenLabsStabilityRef.current = overrides.elevenLabsStability;
      }
      if (overrides?.elevenLabsSimilarity !== undefined) {
        elevenLabsSimilarityRef.current = overrides.elevenLabsSimilarity;
      }
      if (overrides?.elevenLabsStyle !== undefined) {
        elevenLabsStyleRef.current = overrides.elevenLabsStyle;
      }
      if (overrides?.deepgramVoiceId !== undefined) {
        deepgramVoiceIdRef.current = overrides.deepgramVoiceId;
      }
      freeFallbackActiveRef.current = false;
      freeConsecutiveFailsRef.current = 0;
      audioRetryKeyRef.current = '';
      if (activeBookRef.current?.sourceType === 'tts' && isPlayingRef.current) {
        speakFrom(chapterIndexRef.current, sentenceIndexRef.current);
      }
    },
    [speakFrom]
  );

  return {
    audioRef,
    isPlaying,
    isBuffering,
    chapterIndex,
    sentenceIndex,
    effectiveChapters,
    chapterSentences,
    currentTime,
    chapterDuration,
    isLoadingAudio,
    audioError,
    speechNotice,
    voices,
    rawVoices,
    sleepOption,
    setSleepOption,
    sleepRemainingSec,
    play,
    pause,
    togglePlay,
    stopAll,
    seekToSeconds,
    skipBy,
    jumpToSentence,
    selectChapter,
    restartVoiceNow,
    onAudioLoadedMetadata,
    onAudioTimeUpdate,
    onAudioEnded,
    onAudioError,
  };
}
