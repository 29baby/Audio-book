import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ambientEngine } from '../services/ambientAudio';
import {
  ensureTrackCoverDataUrl,
  getCachedTrackCoverDataUrl,
  subscribeTrackCovers,
} from '../services/musicCoverStore';
import { musicEngine } from '../services/musicEngine';
import {
  BUILT_IN_VINYL_DISCS,
  getVinylState,
  subscribeVinylState,
} from '../services/vinylDiscStore';
import {
  buildChapterFreeVoiceBatches,
  buildFreeVoiceClipKey,
  FREE_VOICE_BATCH_MAX_CHARS,
  getOfflineVoiceClip,
  getOfflineVoiceSummary,
  getWarmOfflineVoiceClipSync,
  isFreeVoiceOfflineOnly,
  isFreeVoiceSaveDataActive,
  saveOfflineVoiceClip,
  subscribeFreeVoiceOffline,
  warmOfflineVoiceClips,
} from '../services/freeVoiceOfflineStore';
import { fetchBookChaptersFromCloud } from '../services/accountSyncService';
import { loadAudioBlob, loadBookChapters, saveBookChapters } from '../services/storage';
import { buildCoverProxyUrl, resolveBookCoverColors } from '../utils/coverArt';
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
  type ElevenLabsBatch,
} from '../utils/textAndTime';

export interface VoiceOption {
  voiceURI: string;
  name: string;
  lang: string;
}

const ELEVENLABS_CACHE_LIMIT = 64;
const FREE_FIRST_BATCH_MAX_CHARS = 200;
// Tiny valid 25ms silent PCM WAV used solely to capture transient user-gesture audio unlock on tap
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

function bookHasMissingParagraphs(book: Audiobook | null | undefined): boolean {
  if (!book || book.sourceType !== 'tts') return false;
  return (
    book.chapters.length === 0 ||
    book.chapters.some((c) => !c.paragraphs || c.paragraphs.length === 0)
  );
}

function stopGlobalVoicePreview() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('folio:stop-preview'));
  }
}

function configureBookAudioSessionPlayback(): void {
  if (typeof navigator === 'undefined') return;
  try {
    const nav = navigator as Navigator & { audioSession?: { type?: string } };
    if (nav.audioSession && nav.audioSession.type !== 'playback') {
      nav.audioSession.type = 'playback';
    }
  } catch {
    // Ignore unsupported browsers
  }
}

function findCanonicalBatchForSentence(
  spans: SentenceSpan[],
  targetIdx: number
): ElevenLabsBatch | null {
  if (spans.length === 0) return null;
  const clamped = Math.max(0, Math.min(spans.length - 1, targetIdx));
  let idx = 0;
  while (idx < spans.length) {
    const batch = buildElevenLabsBatch(spans, idx, FREE_VOICE_BATCH_MAX_CHARS, true);
    if (!batch) break;
    if (clamped >= batch.startIdx && clamped <= batch.endIdx) {
      return batch;
    }
    idx = batch.endIdx + 1;
  }
  return null;
}

interface UseAudioEngineOptions {
  uid?: string;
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

function inferMediaImageType(src: string): string | undefined {
  if (src.startsWith('data:image/')) {
    const mimeMatch = src.match(/^data:(image\/[a-zA-Z0-9.+-]+);/);
    return mimeMatch ? mimeMatch[1] : undefined;
  }
  const extMatch = src.toLowerCase().match(/\.(png|jpe?g|webp|gif)(?:\?|#|$)/);
  if (!extMatch) return undefined;
  if (extMatch[1] === 'png') return 'image/png';
  if (extMatch[1] === 'webp') return 'image/webp';
  if (extMatch[1] === 'gif') return 'image/gif';
  return 'image/jpeg';
}

function toLockScreenMediaImage(rawSrc: string, sizes = '512x512'): MediaImage | null {
  const raw = rawSrc.trim();
  if (!raw || raw.startsWith('blob:')) return null;
  if (raw.startsWith('data:image/')) {
    const mime = inferMediaImageType(raw);
    return { src: raw, sizes, ...(mime ? { type: mime } : {}) };
  }
  let resolved = raw;
  if (!/^https?:\/\//i.test(resolved)) {
    if (typeof window === 'undefined') return null;
    try {
      resolved = new URL(
        resolved.startsWith('/') ? resolved : `/${resolved}`,
        window.location.origin
      ).href;
    } catch {
      return null;
    }
  }
  const mime = inferMediaImageType(resolved);
  return { src: resolved, sizes, ...(mime ? { type: mime } : {}) };
}

function buildSongLockScreenArtwork(track: {
  id: string;
  artworkUrl?: string;
}): { artwork: MediaImage[]; artKey: string } {
  const cachedDataUrl = getCachedTrackCoverDataUrl(track.id);
  if (cachedDataUrl) {
    const img = toLockScreenMediaImage(cachedDataUrl, '512x512');
    if (img) {
      return {
        artwork: [img],
        artKey: `data:${cachedDataUrl.length}:${cachedDataUrl.slice(-24)}`,
      };
    }
  }

  if (track.artworkUrl) {
    const raw = track.artworkUrl.trim();
    const isYt = raw.startsWith('https://img.youtube.com/');
    const img = toLockScreenMediaImage(raw, isYt ? '480x360' : '512x512');
    if (img) {
      return {
        artwork: [img],
        artKey: `url:${raw}`,
      };
    }
  }

  const vinyl = getVinylState();
  const candidates: string[] = [];
  if (vinyl.activeDisc.kind === 'photo' && vinyl.activeDisc.imageUrl) {
    candidates.push(vinyl.activeDisc.imageUrl);
  }
  const defaultPhoto = BUILT_IN_VINYL_DISCS[0]?.imageUrl;
  if (defaultPhoto && !candidates.includes(defaultPhoto)) {
    candidates.push(defaultPhoto);
  }
  candidates.push('/pwa-512x512.png');

  const artwork: MediaImage[] = [];
  for (const candidate of candidates) {
    const img = toLockScreenMediaImage(candidate, '512x512');
    if (img && !artwork.some((existing) => existing.src === img.src)) {
      artwork.push(img);
    }
  }

  return {
    artwork,
    artKey: `folio:${vinyl.activeDiscId}:${vinyl.activeDisc.imageUrl?.length ?? 0}`,
  };
}

function buildLockScreenArtwork(book: Audiobook): MediaImage[] {
  if (book.coverUrl) {
    const raw = book.coverUrl.trim();
    const img = toLockScreenMediaImage(raw, '512x512');
    if (img) {
      if (/^https?:\/\//i.test(raw) && typeof window !== 'undefined') {
        try {
          const parsed = new URL(raw);
          if (parsed.origin !== window.location.origin) {
            const proxyImg = toLockScreenMediaImage(buildCoverProxyUrl(raw), '512x512');
            if (proxyImg) return [img, proxyImg];
          }
        } catch {
          // Ignore malformed URL
        }
      }
      return [img];
    }
  }
  const colors = resolveBookCoverColors(book);
  const cacheKey = `${book.id}:${colors.from}:${colors.to}:${colors.accent}`;
  let dataUrl = artworkCache.get(cacheKey);
  if (!dataUrl && typeof document !== 'undefined') {
    try {
      const size = 512;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        if (colors.isSolid) {
          ctx.fillStyle = colors.from;
        } else {
          const grad = ctx.createLinearGradient(0, 0, size, size);
          grad.addColorStop(0, colors.from);
          grad.addColorStop(1, colors.to);
          ctx.fillStyle = grad;
        }
        ctx.fillRect(0, 0, size, size);

        // Subtle editorial frame
        ctx.strokeStyle = colors.isLight
          ? 'rgba(24,28,26,0.2)'
          : 'rgba(246,244,239,0.28)';
        ctx.lineWidth = 10;
        ctx.strokeRect(32, 32, size - 64, size - 64);

        // Initial monogram
        const initial = (book.title.trim()[0] || 'F').toUpperCase();
        ctx.fillStyle = colors.textColor;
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

function detectLockedVolumeDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  if (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) return true;
  try {
    const probe = new Audio();
    probe.volume = 0.25;
    return Math.abs(probe.volume - 0.25) > 0.05;
  } catch {
    return false;
  }
}

export function useAudioEngine({
  uid,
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
  const [isPlayingOfflineVoice, setIsPlayingOfflineVoice] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [speechNotice, setSpeechNotice] = useState<string | null>(null);
  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [rawVoices, setRawVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [sleepOption, setSleepOption] = useState<SleepTimerOption>('off');
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(null);
  const [isMusicActive, setIsMusicActive] = useState<boolean>(() => {
    const ms = musicEngine.getState();
    return ms.isPlaying || ms.previewPlaying;
  });
  const [hydratedState, setHydratedState] = useState<{
    bookId: string;
    chapters: Chapter[];
  } | null>(null);
  const hydratedStateRef = useRef<{
    bookId: string;
    chapters: Chapter[];
  } | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const bookAudioCtxRef = useRef<AudioContext | null>(null);
  const bookGainNodeRef = useRef<GainNode | null>(null);
  const bookMediaElementSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const bookRoutedElRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const loadedBookIdRef = useRef<string | null>(null);
  const speechSessionRef = useRef(0);
  const activeUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);
  const audioModeRef = useRef<'file' | 'cloud'>('file');
  const elevenLabsCacheRef = useRef<Map<string, string>>(new Map());
  const offlineBlobKeysRef = useRef<Set<string>>(new Set());
  const elevenLabsInFlightRef = useRef<
    Map<string, Promise<{ url: string; apiSpeed: number }>>
  >(new Map());
  const elevenLabsAdvanceRef = useRef<(() => void) | null>(null);
  const activeSpanStartSecRef = useRef(0);
  const activeClipApiSpeedRef = useRef(1);
  const activeBatchRef = useRef<ElevenLabsBatch | null>(null);
  const lastPositionStateSyncRef = useRef(0);
  const midClipPrefetchKeyRef = useRef('');
  const freeWarmPrefetchRef = useRef<Set<string>>(new Set());
  const freeConsecutiveFailsRef = useRef(0);
  const audioRetryKeyRef = useRef('');
  const isRestartingVoiceRef = useRef(false);
  const pausedInPlaceRef = useRef(false);
  const pausedBookIdRef = useRef<string | null>(null);
  const pausedVoiceFingerprintRef = useRef('');
  const isProgrammaticPauseRef = useRef(false);
  const programmaticPauseTimerRef = useRef<number | null>(null);
  const prefetchRetryTimerRef = useRef<number | null>(null);
  const isPrimingAudioRef = useRef(false);
  const hasOfflineClipsForBookRef = useRef(false);
  const downloadedChaptersForBookRef = useRef<Set<number>>(new Set());
  const activeClipSrcRef = useRef<string>('');
  const pendingSeekMuteRef = useRef(false);
  const uidRef = useRef(uid);
  uidRef.current = uid;

  const isPlayingRef = useRef(false);
  const chapterIndexRef = useRef(0);
  const sentenceIndexRef = useRef(0);
  const currentTimeRef = useRef(0);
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

  const pendingPlayAudioRef = useRef<string | null>(null);
  const pendingSeekAudioRef = useRef<{ bookId: string; seconds: number } | null>(null);
  const pendingPlayTtsRef = useRef<{
    bookId: string;
    chIdx: number;
    sentIdx: number;
  } | null>(null);

  isPlayingRef.current = isPlaying;
  chapterIndexRef.current = chapterIndex;
  sentenceIndexRef.current = sentenceIndex;
  currentTimeRef.current = currentTime;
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

  const isLockedVolumeDevice = useMemo(() => detectLockedVolumeDevice(), []);

  const ensureBookGainRouted = useCallback(
    (el: HTMLAudioElement | null, allowCreate = true): GainNode | null => {
      if (!el || typeof window === 'undefined') return null;
      if (bookRoutedElRef.current === el && bookGainNodeRef.current) {
        if (bookAudioCtxRef.current && bookAudioCtxRef.current.state !== 'running') {
          void bookAudioCtxRef.current.resume().catch(() => {});
        }
        return bookGainNodeRef.current;
      }
      if (!allowCreate) return null;
      try {
        const AudioCtxCtor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtxCtor) return null;
        const ctx = bookAudioCtxRef.current ?? new AudioCtxCtor();
        bookAudioCtxRef.current = ctx;
        if (ctx.state !== 'running') {
          void ctx.resume().catch(() => {});
          const onRunning = () => {
            if (ctx.state === 'running' && audioRef.current) {
              const g = ensureBookGainRouted(audioRef.current, true);
              if (g) {
                const vol = Math.max(
                  0,
                  Math.min(2.5, Number.isFinite(audioVolumeRef.current) ? audioVolumeRef.current : 0.92)
                );
                try {
                  g.gain.setValueAtTime(vol, ctx.currentTime);
                } catch {
                  g.gain.value = vol;
                }
              }
            }
          };
          ctx.addEventListener('statechange', onRunning, { once: true });
          return null;
        }

        if (!bookMediaElementSourceRef.current) {
          const source = ctx.createMediaElementSource(el);
          bookMediaElementSourceRef.current = source;
          const gain = ctx.createGain();
          const limiter = ctx.createDynamicsCompressor();
          limiter.threshold.value = -1.5;
          limiter.knee.value = 6;
          limiter.ratio.value = 3.5;
          limiter.attack.value = 0.005;
          limiter.release.value = 0.16;
          source.connect(gain);
          gain.connect(limiter);
          limiter.connect(ctx.destination);
          bookGainNodeRef.current = gain;
          bookRoutedElRef.current = el;
          try {
            el.volume = 1;
          } catch {}

          ctx.addEventListener('statechange', () => {
            if (ctx.state === 'running' && bookGainNodeRef.current) {
              const clamped = Math.max(
                0,
                Math.min(2.5, Number.isFinite(audioVolumeRef.current) ? audioVolumeRef.current : 0.92)
              );
              try {
                bookGainNodeRef.current.gain.setValueAtTime(clamped, ctx.currentTime);
              } catch {
                bookGainNodeRef.current.gain.value = clamped;
              }
            } else if (ctx.state === 'suspended' && isPlayingRef.current) {
              void ctx.resume().catch(() => {});
            } else if (ctx.state === 'interrupted' && isPlayingRef.current) {
              setIsPlaying(false);
              isPlayingRef.current = false;
              setIsBuffering(false);
              releaseWakeLock();
            }
          });
        }
        return bookGainNodeRef.current;
      } catch {
        return null;
      }
    },
    []
  );

  const applyBookVolume = useCallback(
    (el: HTMLAudioElement | null, rawVol: number, tryRoute = true) => {
      if (!el) return;
      const clamped = Math.max(0, Math.min(2.5, Number.isFinite(rawVol) ? rawVol : 0.92));
      audioVolumeRef.current = clamped;

      const userGestureActive =
        typeof navigator === 'undefined' ||
        !('userActivation' in navigator) ||
        Boolean((navigator as Navigator & { userActivation?: { isActive?: boolean } }).userActivation?.isActive);

      const isLocked = isLockedVolumeDevice;
      const shouldUseWebAudio =
        bookRoutedElRef.current === el ||
        (tryRoute && (isLocked || clamped > 1.005 || userGestureActive));

      const gain = shouldUseWebAudio ? ensureBookGainRouted(el, true) : null;
      if (gain && bookRoutedElRef.current === el) {
        try {
          el.volume = 1;
        } catch {
          // iOS read-only volume
        }
        if (clamped <= 0) {
          el.muted = true;
        } else if (el.muted && !pendingSeekMuteRef.current) {
          el.muted = false;
        }
        const ctx = bookAudioCtxRef.current;
        if (ctx) {
          if (ctx.state !== 'running' && isPlayingRef.current) {
            void ctx.resume().catch(() => {});
          }
          try {
            gain.gain.setValueAtTime(clamped, ctx.currentTime);
          } catch {
            gain.gain.value = clamped;
          }
        } else {
          gain.gain.value = clamped;
        }
        return;
      }

      if (clamped <= 0) {
        el.muted = true;
      } else if (el.muted && !pendingSeekMuteRef.current) {
        el.muted = false;
      }
      try {
        el.volume = Math.max(0, Math.min(1, clamped));
      } catch {
        // ignore read-only volume
      }
    },
    [ensureBookGainRouted, isLockedVolumeDevice]
  );

  const effectiveChapters = useMemo<Chapter[]>(() => {
    if (!activeBook) return [];
    if (
      hydratedState &&
      hydratedState.bookId === activeBook.id &&
      hydratedState.chapters.length > 0
    ) {
      return hydratedState.chapters;
    }
    return activeBook.chapters;
  }, [activeBook, hydratedState]);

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

  const chapterDurationRef = useRef(0);
  chapterDurationRef.current = chapterDuration;

  const getVoiceFingerprint = useCallback(() => {
    const bookId = activeBookRef.current?.id ?? '';
    const engine = voiceEngineRef.current;
    if (engine === 'browser') {
      return `${bookId}|browser|${voiceProfileIdRef.current}|${voicePitchRef.current.toFixed(2)}`;
    }
    if (engine === 'deepgram') {
      return `${bookId}|deepgram|${deepgramVoiceIdRef.current}`;
    }
    return `${bookId}|elevenlabs|${elevenLabsVoiceIdRef.current}|${elevenLabsModelIdRef.current}|${elevenLabsStabilityRef.current.toFixed(2)}|${elevenLabsSimilarityRef.current.toFixed(2)}|${elevenLabsStyleRef.current.toFixed(2)}`;
  }, []);

  const markProgrammaticAudioChange = useCallback((durationMs = 150) => {
    isProgrammaticPauseRef.current = true;
    if (programmaticPauseTimerRef.current !== null) {
      window.clearTimeout(programmaticPauseTimerRef.current);
    }
    programmaticPauseTimerRef.current = window.setTimeout(() => {
      isProgrammaticPauseRef.current = false;
      programmaticPauseTimerRef.current = null;
    }, durationMs);
  }, []);

  // Helper kept as a no-op so the single persistent HTML5 <audio> element stays
  // on the native OS media pipeline (required for iOS/Android lock-screen playback).
  const ensureNativeAudioReady = useCallback(() => {
    configureBookAudioSessionPlayback();
    const el = audioRef.current;
    if (!el) return;
    el.setAttribute('playsinline', '');
    el.setAttribute('webkit-playsinline', 'true');
  }, []);

  // Must be invoked synchronously inside click/tap handlers before async React/IndexedDB hops
  const unlockAudioElement = useCallback(() => {
    const el = audioRef.current;
    if (!el) return;
    ensureNativeAudioReady();
    if (!el.paused && el.currentSrc && el.currentSrc !== SILENT_WAV_DATA_URI) {
      return;
    }
    if (el.currentSrc && el.currentSrc !== SILENT_WAV_DATA_URI && !el.error && el.readyState >= 1) {
      return;
    }
    try {
      isPrimingAudioRef.current = true;
      markProgrammaticAudioChange(250);
      el.src = SILENT_WAV_DATA_URI;
      const p = el.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          if (isPrimingAudioRef.current && audioRef.current === el && el.src === SILENT_WAV_DATA_URI) {
            markProgrammaticAudioChange(150);
            try {
              el.pause();
            } catch {
              // Ignore
            }
          }
        }).catch(() => {
          // Non-fatal
        });
      }
    } catch {
      // Non-fatal
    }
  }, [ensureNativeAudioReady, markProgrammaticAudioChange]);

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
    const wakeBookCtx = () => {
      if (bookAudioCtxRef.current && bookAudioCtxRef.current.state !== 'running') {
        void bookAudioCtxRef.current.resume().catch(() => {});
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && isPlayingRef.current) {
        acquireWakeLock();
        wakeBookCtx();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('pointerdown', wakeBookCtx, { capture: true, passive: true });
    document.addEventListener('touchstart', wakeBookCtx, { capture: true, passive: true });
    document.addEventListener('keydown', wakeBookCtx, { capture: true, passive: true });
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('pointerdown', wakeBookCtx, { capture: true });
      document.removeEventListener('touchstart', wakeBookCtx, { capture: true });
      document.removeEventListener('keydown', wakeBookCtx, { capture: true });
    };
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
    if (prefetchRetryTimerRef.current !== null) {
      window.clearTimeout(prefetchRetryTimerRef.current);
      prefetchRetryTimerRef.current = null;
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
    offlineBlobKeysRef.current.clear();
    elevenLabsInFlightRef.current.clear();
    freeWarmPrefetchRef.current.clear();
  }, []);

  const buildFreeStreamUrl = useCallback((text: string, cacheBuster?: number) => {
    const voiceId = voiceProfileIdRef.current.trim() || 'clara-us';
    const pitch = Number(
      Math.max(0.7, Math.min(1.35, voicePitchRef.current)).toFixed(2)
    );
    const params = new URLSearchParams({
      voiceId,
      pitch: String(pitch),
      text,
    });
    if (cacheBuster) params.set('r', String(cacheBuster));
    return `/api/free-tts/stream?${params.toString()}`;
  }, []);

  const buildCloudStreamUrl = useCallback(
    (text: string, cacheBuster?: number): string => {
      const engine = voiceEngineRef.current;
      if (engine === 'browser') {
        return buildFreeStreamUrl(text, cacheBuster);
      }
      if (engine === 'deepgram') {
        const voiceId = deepgramVoiceIdRef.current.trim() || 'aura-2-draco-en';
        const params = new URLSearchParams({ voiceId, text });
        if (cacheBuster) params.set('r', String(cacheBuster));
        return `/api/deepgram/stream?${params.toString()}`;
      }
      const voiceId = elevenLabsVoiceIdRef.current.trim();
      const modelId = elevenLabsModelIdRef.current;
      const apiSpeed = Number(
        Math.max(0.7, Math.min(1.2, playbackRateRef.current)).toFixed(2)
      );
      const params = new URLSearchParams({
        voiceId,
        modelId,
        speed: String(apiSpeed),
        stability: String(Number(elevenLabsStabilityRef.current.toFixed(2))),
        similarityBoost: String(Number(elevenLabsSimilarityRef.current.toFixed(2))),
        style: String(Number(elevenLabsStyleRef.current.toFixed(2))),
        text,
      });
      if (cacheBuster) params.set('r', String(cacheBuster));
      return `/api/elevenlabs/stream?${params.toString()}`;
    },
    [buildFreeStreamUrl]
  );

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

  const storeInMemoryCache = useCallback(
    (cacheKey: string, blob: Blob, fromOffline: boolean): string => {
      const cache = elevenLabsCacheRef.current;
      const existing = cache.get(cacheKey);
      if (existing) {
        cache.delete(cacheKey);
        cache.set(cacheKey, existing);
        if (fromOffline) offlineBlobKeysRef.current.add(cacheKey);
        return existing;
      }
      const url = URL.createObjectURL(blob);
      if (cache.size >= ELEVENLABS_CACHE_LIMIT) {
        const oldestKey = cache.keys().next().value;
        if (oldestKey !== undefined) {
          const oldestUrl = cache.get(oldestKey);
          cache.delete(oldestKey);
          offlineBlobKeysRef.current.delete(oldestKey);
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
      if (fromOffline) {
        offlineBlobKeysRef.current.add(cacheKey);
      }
      return url;
    },
    []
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

      const promise = (async () => {
        // Check IndexedDB offline store first for Free Voices (0 mobile data!)
        if (engine === 'browser') {
          const offlineBlob = await getOfflineVoiceClip(cacheKey);
          if (offlineBlob) {
            const url = storeInMemoryCache(cacheKey, offlineBlob, true);
            return { url, apiSpeed };
          }
          if (isFreeVoiceOfflineOnly()) {
            const err = new Error(
              'Offline Only is on — download this chapter first or turn off Offline Only to stream.'
            ) as Error & { status?: number; isOfflineBlocked?: boolean };
            err.isOfflineBlocked = true;
            throw err;
          }
        }

        const response = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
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

        const rawBlob = await response.blob();
        if (rawBlob.size === 0) {
          throw new Error('Received an empty audio clip.');
        }

        let finalBlob = rawBlob;
        if (engine === 'browser') {
          // Persist Free Voice narration clip to IndexedDB so future replays cost 0 data
          const activeBookId = activeBookRef.current?.id;
          const activeChIdx = chapterIndexRef.current;
          try {
            finalBlob = await saveOfflineVoiceClip({
              key: cacheKey,
              voiceId,
              pitch,
              kind: 'narration',
              bookId: activeBookId,
              chapterIndex: activeChIdx,
              blob: rawBlob,
              silent: true,
            });
          } catch {
            // Fall back to raw response blob if IndexedDB write fails
          }
          offlineBlobKeysRef.current.add(cacheKey);
        }

        const url = storeInMemoryCache(cacheKey, finalBlob, engine === 'browser');
        return { url, apiSpeed };
      })().finally(() => {
        elevenLabsInFlightRef.current.delete(cacheKey);
      });

      elevenLabsInFlightRef.current.set(cacheKey, promise);
      return promise;
    },
    [buildElevenLabsCacheParams, storeInMemoryCache]
  );

  /** Pre-fetches the next 3 upcoming multi-paragraph batches as local client Blob URLs so background/lock-screen transitions never stall on network latency or Offline Only clip boundaries. */
  const prefetchUpcomingBatches = useCallback(
    (chIdx: number, startSentIdx: number, retryAttempt = 0) => {
      const engine = voiceEngineRef.current;
      const isFreeReady = engine === 'browser';
      const isElevenLabsReady =
        engine === 'elevenlabs' && Boolean(elevenLabsVoiceIdRef.current.trim());
      const isDeepgramReady =
        engine === 'deepgram' && Boolean(deepgramVoiceIdRef.current.trim());
      if (!isFreeReady && !isElevenLabsReady && !isDeepgramReady) {
        return;
      }

      const offlineOrSaveData =
        engine === 'browser' && (isFreeVoiceOfflineOnly() || isFreeVoiceSaveDataActive());
      const maxChars =
        engine === 'browser' ? FREE_VOICE_BATCH_MAX_CHARS : ELEVENLABS_BATCH_MAX_CHARS;
      const chapters = effectiveChaptersRef.current;
      const textsToPrefetch: string[] = [];
      let curCh = chIdx;
      let curSent = startSentIdx;

      for (let count = 0; count < 3; count++) {
        while (curCh < chapters.length) {
          const ch = chapters[curCh];
          if (!ch || ch.paragraphs.length === 0) {
            curCh += 1;
            curSent = 0;
            continue;
          }
          const spans = buildChapterSentences(ch);
          if (curSent < spans.length) {
            const isChapterOffline = downloadedChaptersForBookRef.current.has(curCh);
            const upcoming =
              engine === 'browser' && (offlineOrSaveData || isChapterOffline)
                ? findCanonicalBatchForSentence(spans, curSent) ??
                  buildElevenLabsBatch(spans, curSent, maxChars, true)
                : buildElevenLabsBatch(spans, curSent, maxChars, true);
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
      const voiceIdSnap = voiceProfileIdRef.current.trim() || 'clara-us';
      const pitchSnap = voicePitchRef.current;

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
            const existing = getCachedElevenLabsClip(text);
            if (existing) continue;

            // In Offline Only or Save-Data mode, warm downloaded IndexedDB clips without network calls
            if (offlineOrSaveData) {
              const clipKey = buildFreeVoiceClipKey(voiceIdSnap, pitchSnap, text);
              const offlineBlob = await getOfflineVoiceClip(clipKey);
              if (offlineBlob) {
                storeInMemoryCache(clipKey, offlineBlob, true);
              }
              continue;
            }

            await fetchElevenLabsClip(text);
          } catch {
            if (
              !offlineOrSaveData &&
              retryAttempt < 2 &&
              isPlayingRef.current &&
              speechSessionRef.current === sessionSnapshot &&
              prefetchRetryTimerRef.current === null
            ) {
              prefetchRetryTimerRef.current = window.setTimeout(() => {
                prefetchRetryTimerRef.current = null;
                if (isPlayingRef.current && speechSessionRef.current === sessionSnapshot) {
                  prefetchUpcomingBatches(chIdx, startSentIdx, retryAttempt + 1);
                }
              }, 1600);
            }
            break;
          }
        }
      })();
    },
    [fetchElevenLabsClip, getCachedElevenLabsClip, storeInMemoryCache]
  );

  const cancelSpeech = useCallback(
    (pauseNativeAudio = true) => {
      speechSessionRef.current += 1;
      pausedInPlaceRef.current = false;
      pausedBookIdRef.current = null;
      clearTimers();
      setIsBuffering(false);
      activeUtteranceRef.current = null;
      activeBatchRef.current = null;
      activeClipSrcRef.current = '';
      elevenLabsAdvanceRef.current = null;
      if (pauseNativeAudio && audioModeRef.current === 'cloud' && audioRef.current) {
        markProgrammaticAudioChange();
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
    },
    [clearTimers, markProgrammaticAudioChange]
  );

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
    pendingPlayAudioRef.current = null;
    pendingSeekAudioRef.current = null;
    pendingPlayTtsRef.current = null;
    pausedInPlaceRef.current = false;
    pausedBookIdRef.current = null;
    cancelSpeech();
    isPrimingAudioRef.current = false;
    if (audioRef.current) {
      markProgrammaticAudioChange();
      try {
        audioRef.current.pause();
      } catch {
        // Ignore
      }
    }
    setIsPlaying(false);
    isPlayingRef.current = false;
    setIsPlayingOfflineVoice(false);
    musicEngine.setBookPlaying(false);
    ambientEngine.stopFromBook();
    ambientEngine.stopKeepAlive();
    releaseWakeLock();
  }, [cancelSpeech, markProgrammaticAudioChange, releaseWakeLock]);

  const speakFrom = useCallback(
    (targetChIdx: number, targetSentIdx: number, fromAutoAdvance = false) => {
      const book = activeBookRef.current;
      if (!book || book.sourceType !== 'tts') return;
      const targetBookId = book.id;
      const chaptersInMemory = !bookHasMissingParagraphs(book);
      const hasHydratedForBook =
        hydratedStateRef.current?.bookId === targetBookId &&
        hydratedStateRef.current.chapters.length > 0 &&
        !hydratedStateRef.current.chapters.some((c) => !c.paragraphs || c.paragraphs.length === 0);

      if (loadedBookIdRef.current !== targetBookId || (!chaptersInMemory && !hasHydratedForBook)) {
        pendingPlayTtsRef.current = {
          bookId: targetBookId,
          chIdx: targetChIdx,
          sentIdx: targetSentIdx,
        };
        return;
      }

      const chapters = hasHydratedForBook
        ? hydratedStateRef.current!.chapters
        : book.chapters;
      const chapter = chapters[targetChIdx];
      if (!chapter) return;

      if (!chapter.paragraphs || chapter.paragraphs.length === 0) {
        if (book.chaptersInIndexedDB) {
          pendingPlayTtsRef.current = {
            bookId: targetBookId,
            chIdx: targetChIdx,
            sentIdx: targetSentIdx,
          };
        }
        return;
      }

      // Always stop any Voice Studio preview before starting or advancing book narration
      stopGlobalVoicePreview();

      // Never call audioRef.pause() during automatic chunk-to-chunk advancement:
      // pausing inside onended can drop iOS/Android's background audio session.
      cancelSpeech(!fromAutoAdvance);
      const sessionId = speechSessionRef.current;
      const spans = buildChapterSentences(chapter);
      if (spans.length === 0) {
        if (targetChIdx + 1 < chapters.length) speakFrom(targetChIdx + 1, 0, fromAutoAdvance);
        return;
      }

      const clampedIdx = Math.max(0, Math.min(spans.length - 1, targetSentIdx));
      const span = spans[clampedIdx];
      const isFreeActive = voiceEngineRef.current === 'browser';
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

      const isCurrentChapterOffline =
        isFreeActive && downloadedChaptersForBookRef.current.has(targetChIdx);
      const canonicalBatch = isFreeActive
        ? findCanonicalBatchForSentence(spans, clampedIdx)
        : null;
      const canonicalSeekFraction =
        canonicalBatch && clampedIdx > canonicalBatch.startIdx
          ? Math.max(
              0,
              Math.min(
                0.95,
                (span.estimatedStartSec - canonicalBatch.estimatedStartSec) /
                  Math.max(0.5, canonicalBatch.estimatedDurationSec)
              )
            )
          : 0;

      let batchMaxChars = isFreeActive ? FREE_VOICE_BATCH_MAX_CHARS : ELEVENLABS_BATCH_MAX_CHARS;
      let allowMultiParagraph = true;
      if (useCloudTts && isFreeActive && !fromAutoAdvance && !isCurrentChapterOffline) {
        const longProbe = buildElevenLabsBatch(spans, clampedIdx, FREE_VOICE_BATCH_MAX_CHARS, true);
        const longCached = longProbe && getCachedElevenLabsClip(longProbe.text);
        const canonicalCached =
          canonicalBatch && canonicalBatch.startIdx === clampedIdx
            ? getCachedElevenLabsClip(canonicalBatch.text)
            : null;
        if (!longCached && !canonicalCached) {
          batchMaxChars = FREE_FIRST_BATCH_MAX_CHARS;
          allowMultiParagraph = false;
        }
      }
      const batch = useCloudTts
        ? buildElevenLabsBatch(spans, clampedIdx, batchMaxChars, allowMultiParagraph)
        : null;
      let resolvedBatch = batch;
      let resolvedNextSpanIdx = batch ? batch.endIdx + 1 : clampedIdx + 1;

      setChapterIndex(targetChIdx);
      setSentenceIndex(clampedIdx);
      setCurrentTime(span.estimatedStartSec);
      chapterIndexRef.current = targetChIdx;
      sentenceIndexRef.current = clampedIdx;
      persistProgress(book, targetChIdx, clampedIdx, span.estimatedStartSec, false);

      let didAdvance = false;
      const advanceNext = () => {
        if (
          didAdvance ||
          sessionId !== speechSessionRef.current ||
          !isPlayingRef.current ||
          activeBookRef.current?.id !== targetBookId
        ) {
          return;
        }
        didAdvance = true;
        clearTimers();
        activeUtteranceRef.current = null;
        activeBatchRef.current = null;

        const currentNextSpan = spans[resolvedNextSpanIdx];
        if (currentNextSpan) {
          if (useCloudTts) {
            // Immediate handoff inside onended preserves iOS/Android background audio session.
            if (sessionId === speechSessionRef.current && isPlayingRef.current) {
              speakFrom(targetChIdx, resolvedNextSpanIdx, true);
            }
            return;
          }
          return;
        }

        if (sleepOptionRef.current === 'chapter') {
          setSleepOption('off');
          setSleepRemainingSec(null);
          stopAll();
          musicEngine.pause();
          musicEngine.pausePreview();
          const lastSpanInChunk = resolvedBatch ? spans[resolvedBatch.endIdx] : span;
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
          if (sessionId === speechSessionRef.current && isPlayingRef.current) {
            speakFrom(targetChIdx + 1, 0, true);
          }
        } else {
          const lastSpanInChunk = resolvedBatch ? spans[resolvedBatch.endIdx] : span;
          setIsPlaying(false);
          isPlayingRef.current = false;
          pausedInPlaceRef.current = false;
          ambientEngine.stopFromBook();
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

      if (useCloudTts && batch) {
        setSpeechNotice(null);
        audioModeRef.current = 'cloud';
        audioRetryKeyRef.current = '';
        midClipPrefetchKeyRef.current = '';
        elevenLabsAdvanceRef.current = advanceNext;
        pausedVoiceFingerprintRef.current = getVoiceFingerprint();

        ensureNativeAudioReady();

        const playSrcOnPersistentElement = (
          srcUrl: string,
          apiSpeed: number,
          seekFraction = 0,
          playRetryCount = 0,
          commitBatch: ElevenLabsBatch = resolvedBatch ?? batch
        ) => {
          if (
            sessionId !== speechSessionRef.current ||
            !isPlayingRef.current ||
            activeBookRef.current?.id !== targetBookId
          ) {
            return;
          }
          const el = audioRef.current;
          if (!el) return;

          const targetRate = Math.max(
            0.5,
            Math.min(2.2, playbackRateRef.current / Math.max(0.5, apiSpeed))
          );
          isPrimingAudioRef.current = false;
          activeBatchRef.current = commitBatch;
          activeSpanStartSecRef.current = commitBatch.estimatedStartSec;
          activeClipApiSpeedRef.current = apiSpeed;
          activeClipSrcRef.current = srcUrl;
          audioModeRef.current = 'cloud';
          el.defaultPlaybackRate = targetRate;

          const needsDeferredSeek =
            seekFraction > 0.005 &&
            !(el.readyState >= 1 && Number.isFinite(el.duration) && el.duration > 0.5);

          if (el.src !== srcUrl) {
            markProgrammaticAudioChange();
            if (needsDeferredSeek) {
              // Avoid emitting 30-80ms of 0:00 before loadedmetadata seek completes
              pendingSeekMuteRef.current = true;
              el.muted = true;
            } else {
              pendingSeekMuteRef.current = false;
              if (audioVolumeRef.current > 0) el.muted = false;
            }
            el.src = srcUrl;
          }
          applyBookVolume(el, audioVolumeRef.current, true);
          if (Math.abs(el.playbackRate - targetRate) > 0.01) {
            el.playbackRate = targetRate;
          }

          if (seekFraction > 0.005) {
            let unmuteFallbackTimer: number | null = null;
            const restoreMuted = () => {
              if (unmuteFallbackTimer !== null) {
                window.clearTimeout(unmuteFallbackTimer);
                unmuteFallbackTimer = null;
              }
              pendingSeekMuteRef.current = false;
              if (audioRef.current === el && el.src === srcUrl && audioVolumeRef.current > 0) {
                el.muted = false;
              }
            };
            const applySeek = () => {
              if (
                sessionId !== speechSessionRef.current ||
                !isPlayingRef.current ||
                el.src !== srcUrl
              ) {
                restoreMuted();
                return;
              }
              if (Number.isFinite(el.duration) && el.duration > 0.5) {
                try {
                  el.addEventListener('seeked', restoreMuted, { once: true });
                  el.currentTime = Math.max(
                    0,
                    Math.min(el.duration - 0.15, seekFraction * el.duration)
                  );
                } catch {
                  restoreMuted();
                }
              } else {
                restoreMuted();
              }
            };
            if (el.readyState >= 1 && Number.isFinite(el.duration) && el.duration > 0.5) {
              applySeek();
            } else {
              unmuteFallbackTimer = window.setTimeout(restoreMuted, 350);
              el.addEventListener('loadedmetadata', applySeek, { once: true });
            }
          } else {
            pendingSeekMuteRef.current = false;
            if (el.muted && audioVolumeRef.current > 0) {
              el.muted = false;
            }
          }

          const playPromise = el.play();
          if (playPromise && typeof playPromise.then === 'function') {
            playPromise
              .then(() => {
                if (sessionId !== speechSessionRef.current || !isPlayingRef.current) return;
                setIsBuffering(false);
                freeConsecutiveFailsRef.current = 0;
                audioRetryKeyRef.current = '';
              })
              .catch((playErr: unknown) => {
                if (sessionId !== speechSessionRef.current || !isPlayingRef.current) return;
                if (el.muted && audioVolumeRef.current > 0) {
                  el.muted = false;
                }
                if (playErr instanceof DOMException && playErr.name === 'AbortError') {
                  return;
                }
                const isNotAllowed =
                  playErr instanceof DOMException && playErr.name === 'NotAllowedError';
                if (isNotAllowed) {
                  setIsBuffering(false);
                  setSpeechNotice('Playback was blocked by your browser. Tap Play to continue.');
                  stopAll();
                  return;
                }
                if (playRetryCount < 1 && !srcUrl.startsWith('blob:')) {
                  const retryAction = () => {
                    if (sessionId === speechSessionRef.current && isPlayingRef.current) {
                      playSrcOnPersistentElement(
                        buildCloudStreamUrl(commitBatch.text, Date.now()),
                        apiSpeed,
                        seekFraction,
                        playRetryCount + 1,
                        commitBatch
                      );
                    }
                  };
                  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
                    retryAction();
                  } else {
                    fallbackReadRef.current = window.setTimeout(retryAction, 250);
                  }
                  return;
                }
                setIsBuffering(false);
                setSpeechNotice(`Unable to play ${cloudLabel} audio right now. Tap Play to retry.`);
                stopAll();
              });
          } else {
            setIsBuffering(false);
          }

          // Immediately warm the next 3 upcoming batches as local Blob URLs
          if (spans[resolvedNextSpanIdx]) {
            prefetchUpcomingBatches(targetChIdx, resolvedNextSpanIdx);
          } else if (targetChIdx + 1 < chapters.length) {
            prefetchUpcomingBatches(targetChIdx + 1, 0);
          }
        };

        // 1. Synchronous local Blob URL cache hit (0ms latency, preserves mobile tap gesture)
        const syncCached = getCachedElevenLabsClip(batch.text);
        if (syncCached) {
          const { cacheKey } = buildElevenLabsCacheParams(batch.text);
          setIsPlayingOfflineVoice(isFreeActive && offlineBlobKeysRef.current.has(cacheKey));
          playSrcOnPersistentElement(syncCached.url, syncCached.apiSpeed, 0, 0, batch);
          return;
        }

        // Only reuse an earlier canonical batch (with seek) when already aligned or using offline downloaded audio
        const allowCanonicalMidClipSeek =
          canonicalBatch !== null &&
          (canonicalBatch.startIdx === clampedIdx ||
            isCurrentChapterOffline ||
            isFreeVoiceOfflineOnly());

        if (isFreeActive && canonicalBatch && allowCanonicalMidClipSeek) {
          const syncCanonicalCached = getCachedElevenLabsClip(canonicalBatch.text);
          if (syncCanonicalCached) {
            const { cacheKey } = buildElevenLabsCacheParams(canonicalBatch.text);
            resolvedBatch = canonicalBatch;
            resolvedNextSpanIdx = canonicalBatch.endIdx + 1;
            setIsPlayingOfflineVoice(offlineBlobKeysRef.current.has(cacheKey));
            playSrcOnPersistentElement(
              syncCanonicalCached.url,
              1,
              canonicalSeekFraction,
              0,
              canonicalBatch
            );
            return;
          }
        }

        // 2. Free Voices: check pre-warmed IndexedDB RAM cache synchronously FIRST so mobile Play stays inside user gesture!
        if (isFreeActive) {
          const voiceIdSnap = voiceProfileIdRef.current.trim() || 'clara-us';
          const pitchSnap = voicePitchRef.current;

          const batchKeySnap = buildFreeVoiceClipKey(voiceIdSnap, pitchSnap, batch.text);
          const warmBatch = getWarmOfflineVoiceClipSync(batchKeySnap);
          if (warmBatch) {
            const url = storeInMemoryCache(batchKeySnap, warmBatch, true);
            setIsPlayingOfflineVoice(true);
            playSrcOnPersistentElement(url, 1, 0, 0, batch);
            return;
          }

          if (canonicalBatch && allowCanonicalMidClipSeek) {
            const canonicalKey = buildFreeVoiceClipKey(
              voiceIdSnap,
              pitchSnap,
              canonicalBatch.text
            );
            const warmCanonical = getWarmOfflineVoiceClipSync(canonicalKey);
            if (warmCanonical) {
              const url = storeInMemoryCache(canonicalKey, warmCanonical, true);
              resolvedBatch = canonicalBatch;
              resolvedNextSpanIdx = canonicalBatch.endIdx + 1;
              setIsPlayingOfflineVoice(true);
              playSrcOnPersistentElement(url, 1, canonicalSeekFraction, 0, canonicalBatch);
              return;
            }
          }

          if (isFreeVoiceOfflineOnly() && !isCurrentChapterOffline && !hasOfflineClipsForBookRef.current) {
            setIsBuffering(false);
            setIsPlayingOfflineVoice(false);
            setSpeechNotice(
              'Offline Only is on — download this chapter first or turn off Offline Only to stream.'
            );
            stopAll();
            return;
          }

          // When online and this chapter isn't downloaded offline, stream directly inside tap/ended (0ms wait)
          if (!isFreeVoiceOfflineOnly() && !isCurrentChapterOffline) {
            setIsBuffering(true);
            setIsPlayingOfflineVoice(false);
            const streamUrl = buildFreeStreamUrl(batch.text);
            playSrcOnPersistentElement(streamUrl, 1, 0, 0, batch);
            if (!isFreeVoiceSaveDataActive()) {
              window.setTimeout(() => {
                if (
                  sessionId === speechSessionRef.current &&
                  isPlayingRef.current
                ) {
                  void fetchElevenLabsClip(batch.text).catch(() => {});
                }
              }, 1400);
            }
            return;
          }

          setIsBuffering(true);
          setIsPlayingOfflineVoice(false);

          const fullProbe = buildElevenLabsBatch(
            spans,
            clampedIdx,
            FREE_VOICE_BATCH_MAX_CHARS,
            true
          );

          void (async () => {
            if (canonicalBatch && allowCanonicalMidClipSeek) {
              const canonicalKey = buildFreeVoiceClipKey(
                voiceIdSnap,
                pitchSnap,
                canonicalBatch.text
              );
              const canonicalOfflineBlob = await getOfflineVoiceClip(canonicalKey);
              if (sessionId !== speechSessionRef.current || !isPlayingRef.current) return;
              if (canonicalOfflineBlob) {
                const url = storeInMemoryCache(canonicalKey, canonicalOfflineBlob, true);
                resolvedBatch = canonicalBatch;
                resolvedNextSpanIdx = canonicalBatch.endIdx + 1;
                setIsPlayingOfflineVoice(true);
                playSrcOnPersistentElement(
                  url,
                  1,
                  canonicalSeekFraction,
                  0,
                  canonicalBatch
                );
                return;
              }
            }

            // Check 650-char batch starting directly at clampedIdx
            if (fullProbe && fullProbe.text !== canonicalBatch?.text) {
              const fullKey = buildFreeVoiceClipKey(voiceIdSnap, pitchSnap, fullProbe.text);
              const fullOfflineBlob = await getOfflineVoiceClip(fullKey);
              if (sessionId !== speechSessionRef.current || !isPlayingRef.current) return;
              if (fullOfflineBlob) {
                const url = storeInMemoryCache(fullKey, fullOfflineBlob, true);
                resolvedBatch = fullProbe;
                resolvedNextSpanIdx = fullProbe.endIdx + 1;
                setIsPlayingOfflineVoice(true);
                playSrcOnPersistentElement(url, 1, 0, 0, fullProbe);
                return;
              }
            }

            // Also check the current batch key if it differs (e.g. cold-start 200-char probe)
            if (batch.text !== fullProbe?.text && batch.text !== canonicalBatch?.text) {
              const batchKey = buildFreeVoiceClipKey(voiceIdSnap, pitchSnap, batch.text);
              const batchOfflineBlob = await getOfflineVoiceClip(batchKey);
              if (sessionId !== speechSessionRef.current || !isPlayingRef.current) return;
              if (batchOfflineBlob) {
                const url = storeInMemoryCache(batchKey, batchOfflineBlob, true);
                setIsPlayingOfflineVoice(true);
                playSrcOnPersistentElement(url, 1, 0, 0, batch);
                return;
              }
            }

            if (sessionId !== speechSessionRef.current || !isPlayingRef.current) return;

            // Block streaming when Offline Only is turned on
            if (isFreeVoiceOfflineOnly()) {
              setIsBuffering(false);
              setIsPlayingOfflineVoice(false);
              setSpeechNotice(
                'Offline Only is on — download this chapter first or turn off Offline Only to stream.'
              );
              stopAll();
              return;
            }

            // Fall back to live MP3 stream and kick off caching via prefetchUpcomingBatches
            setIsPlayingOfflineVoice(false);
            const streamUrl = buildFreeStreamUrl(batch.text);
            playSrcOnPersistentElement(streamUrl, 1, 0, 0, batch);
            if (!isFreeVoiceSaveDataActive()) {
              window.setTimeout(() => {
                if (
                  sessionId === speechSessionRef.current &&
                  isPlayingRef.current
                ) {
                  void fetchElevenLabsClip(batch.text).catch(() => {});
                }
              }, 1400);
            }
          })();
          return;
        }
        setIsPlayingOfflineVoice(false);

        // 3. Deepgram / ElevenLabs when backgrounded & auto-advancing on rare cache miss:
        // stream synchronously inside onended so browser audio session never lapses during async fetch
        if (
          fromAutoAdvance &&
          typeof document !== 'undefined' &&
          document.visibilityState === 'hidden'
        ) {
          setIsBuffering(true);
          const apiSpeed =
            voiceEngineRef.current === 'elevenlabs'
              ? Number(Math.max(0.7, Math.min(1.2, playbackRateRef.current)).toFixed(2))
              : 1;
          playSrcOnPersistentElement(buildCloudStreamUrl(batch.text), apiSpeed);
          return;
        }

        setIsBuffering(true);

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
            if (status === 400 || status === 401 || status === 402 || status === 403 || status === 503) {
              throw firstErr;
            }
            await new Promise((r) => setTimeout(r, 300));
            if (sessionId !== speechSessionRef.current || !isPlayingRef.current) {
              throw firstErr;
            }
            return await fetchElevenLabsClip(batch.text);
          }
        };

        attemptFetchWithRetry()
          .then((clip) => {
            if (sessionId !== speechSessionRef.current || !isPlayingRef.current) return;
            playSrcOnPersistentElement(clip.url, clip.apiSpeed);
          })
          .catch((err: unknown) => {
            if (err instanceof DOMException && err.name === 'AbortError') return;
            if (sessionId !== speechSessionRef.current || !isPlayingRef.current) return;
            setIsBuffering(false);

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

      // No cloud/free voice configured — show notice instead of overlapping speechSynthesis
      setIsBuffering(false);
      setSpeechNotice('Select a voice in Voice & Audio Studio and tap Play to listen.');
      stopAll();
    },
    [
      buildCloudStreamUrl,
      buildElevenLabsCacheParams,
      buildFreeStreamUrl,
      cancelSpeech,
      clearTimers,
      ensureNativeAudioReady,
      fetchElevenLabsClip,
      getCachedElevenLabsClip,
      getVoiceFingerprint,
      markProgrammaticAudioChange,
      persistProgress,
      prefetchUpcomingBatches,
      releaseWakeLock,
      stopAll,
      storeInMemoryCache,
    ]
  );

  // Pre-warm downloaded Free Voice clips into synchronous RAM cache whenever book/chapter/voice changes or a download finishes
  useEffect(() => {
    if (!activeBook || activeBook.sourceType !== 'tts' || voiceEngine !== 'browser') {
      hasOfflineClipsForBookRef.current = false;
      return;
    }
    const chapters = effectiveChapters;

    const collectKeys = () => {
      void getOfflineVoiceSummary()
        .then((summary) => {
          const matchingChapters = summary.chapters.filter((c) => c.bookId === activeBook.id);
          hasOfflineClipsForBookRef.current = matchingChapters.length > 0;
          downloadedChaptersForBookRef.current = new Set(
            matchingChapters.map((c) => c.chapterIndex)
          );
        })
        .catch(() => {});
      if (chapters.length === 0) return;
      const keys: string[] = [];
      const curCh = chapters[chapterIndex];
      if (curCh && curCh.paragraphs.length > 0) {
        const texts = buildChapterFreeVoiceBatches(curCh);
        for (const t of texts) {
          keys.push(buildFreeVoiceClipKey(voiceProfileId, voicePitch, t));
        }
      }
      const nextCh = chapters[chapterIndex + 1];
      if (nextCh && nextCh.paragraphs.length > 0) {
        const nextTexts = buildChapterFreeVoiceBatches(nextCh);
        for (const t of nextTexts.slice(0, 3)) {
          keys.push(buildFreeVoiceClipKey(voiceProfileId, voicePitch, t));
        }
      }
      if (keys.length > 0) {
        void warmOfflineVoiceClips(keys);
      }
    };

    collectKeys();
    return subscribeFreeVoiceOffline(collectKeys);
  }, [activeBook, chapterIndex, effectiveChapters, voiceEngine, voicePitch, voiceProfileId]);

  // Sync when switching books
  useEffect(() => {
    const newId = activeBook?.id ?? null;
    if (loadedBookIdRef.current === newId) return;

    stopAll();
    freeConsecutiveFailsRef.current = 0;
    audioRetryKeyRef.current = '';
    activeSpanStartSecRef.current = 0;
    activeClipApiSpeedRef.current = 1;
    midClipPrefetchKeyRef.current = '';
    setAudioError(null);
    setSpeechNotice(null);
    hydratedStateRef.current = null;
    setHydratedState(null);
    effectiveChaptersRef.current = activeBook ? activeBook.chapters : [];
    loadedBookIdRef.current = newId;

    // Completely clear the previous book's <audio> src so stale audio can never play or linger
    isPrimingAudioRef.current = false;
    if (audioRef.current) {
      markProgrammaticAudioChange(300);
      try {
        audioRef.current.pause();
        audioRef.current.removeAttribute('src');
        audioRef.current.load();
      } catch {
        // Ignore
      }
    }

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
          if (
            loadedBookIdRef.current !== activeBook.id ||
            activeBookRef.current?.id !== activeBook.id
          ) {
            return;
          }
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
            markProgrammaticAudioChange(250);
            audioRef.current.src = url;
            audioRef.current.playbackRate = playbackRateRef.current;
            applyBookVolume(audioRef.current, audioVolumeRef.current, true);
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

    audioModeRef.current = 'cloud';
    setAudioDuration(0);
    const needsHydration = bookHasMissingParagraphs(activeBook);

    if (!needsHydration) {
      const nextHydrated = { bookId: activeBook.id, chapters: activeBook.chapters };
      hydratedStateRef.current = nextHydrated;
      effectiveChaptersRef.current = activeBook.chapters;
      setHydratedState(nextHydrated);
      setIsLoadingAudio(false);
      if (activeBook.chaptersInIndexedDB && activeBook.chapters.length > 0) {
        void saveBookChapters(activeBook.id, activeBook.chapters).catch(() => {});
      }
      if (pendingPlayTtsRef.current?.bookId === activeBook.id) {
        const target = pendingPlayTtsRef.current;
        pendingPlayTtsRef.current = null;
        const safeCh = Math.max(0, Math.min(Math.max(0, activeBook.chapters.length - 1), target.chIdx));
        freeConsecutiveFailsRef.current = 0;
        setIsPlaying(true);
        isPlayingRef.current = true;
        ambientEngine.stopKeepAlive();
        ensureNativeAudioReady();
        acquireWakeLock();
        speakFrom(safeCh, target.sentIdx);
      }
    } else {
      setIsLoadingAudio(true);
      void (async () => {
        try {
          let resolved = await loadBookChapters(activeBook.id).catch(() => null);
          const idbValid =
            Array.isArray(resolved) &&
            resolved.length > 0 &&
            resolved.some((c) => c.paragraphs && c.paragraphs.length > 0);
          if (!idbValid && uidRef.current) {
            const cloudChapters = await fetchBookChaptersFromCloud(uidRef.current, activeBook.id);
            const cloudValid =
              Array.isArray(cloudChapters) &&
              cloudChapters.length > 0 &&
              cloudChapters.some((c) => c.paragraphs && c.paragraphs.length > 0);
            if (cloudValid) {
              resolved = cloudChapters;
              void saveBookChapters(activeBook.id, cloudChapters).catch(() => {});
            }
          }
          if (
            loadedBookIdRef.current !== activeBook.id ||
            activeBookRef.current?.id !== activeBook.id
          ) {
            return;
          }
          // If activeBook received in-memory paragraphs while we awaited IndexedDB/cloud, prefer those
          const latestBook = activeBookRef.current;
          if (latestBook && !bookHasMissingParagraphs(latestBook)) {
            resolved = latestBook.chapters;
          }
          if (!resolved || resolved.length === 0 || !resolved.some((c) => c.paragraphs && c.paragraphs.length > 0)) {
            setAudioError(
              'Stored text for this book could not be found. Please re-import the file.'
            );
            setIsLoadingAudio(false);
            return;
          }
          const nextHydrated = { bookId: activeBook.id, chapters: resolved };
          hydratedStateRef.current = nextHydrated;
          effectiveChaptersRef.current = resolved;
          setHydratedState(nextHydrated);
          setAudioError(null);
          setIsLoadingAudio(false);
          if (pendingPlayTtsRef.current?.bookId === activeBook.id) {
            const target = pendingPlayTtsRef.current;
            pendingPlayTtsRef.current = null;
            const safeCh = Math.max(0, Math.min(resolved.length - 1, target.chIdx));
            freeConsecutiveFailsRef.current = 0;
            setIsPlaying(true);
            isPlayingRef.current = true;
            ambientEngine.stopKeepAlive();
            ensureNativeAudioReady();
            acquireWakeLock();
            speakFrom(safeCh, target.sentIdx);
          }
        } catch {
          if (loadedBookIdRef.current !== activeBook.id) return;
          setAudioError('Unable to load stored book chapters.');
          setIsLoadingAudio(false);
        }
      })();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeBook?.id]);

  // Promote full chapters if activeBook updates asynchronously after initial mount for the same ID (e.g. cloud hydration finishes)
  useEffect(() => {
    if (!activeBook || activeBook.sourceType !== 'tts') return;
    if (loadedBookIdRef.current !== activeBook.id) return;
    if (bookHasMissingParagraphs(activeBook)) return;

    const curHydrated = hydratedStateRef.current;
    const alreadyHydrated =
      curHydrated?.bookId === activeBook.id &&
      curHydrated.chapters.length === activeBook.chapters.length &&
      !curHydrated.chapters.some((c) => !c.paragraphs || c.paragraphs.length === 0);

    if (alreadyHydrated) return;

    const nextHydrated = { bookId: activeBook.id, chapters: activeBook.chapters };
    hydratedStateRef.current = nextHydrated;
    effectiveChaptersRef.current = activeBook.chapters;
    setHydratedState(nextHydrated);
    setAudioError(null);
    setIsLoadingAudio(false);
    if (pendingPlayTtsRef.current?.bookId === activeBook.id) {
      const target = pendingPlayTtsRef.current;
      pendingPlayTtsRef.current = null;
      const safeCh = Math.max(0, Math.min(Math.max(0, activeBook.chapters.length - 1), target.chIdx));
      freeConsecutiveFailsRef.current = 0;
      setIsPlaying(true);
      isPlayingRef.current = true;
      ambientEngine.stopKeepAlive();
      ensureNativeAudioReady();
      acquireWakeLock();
      speakFrom(safeCh, target.sentIdx);
    }
  }, [activeBook, acquireWakeLock, ensureNativeAudioReady, speakFrom]);

  // Live update audio playbackRate cleanly (never double-call speakFrom during restartVoiceNow)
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
    if (isRestartingVoiceRef.current) {
      isRestartingVoiceRef.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playbackRate, voicePitch]);

  useEffect(() => {
    if (audioRef.current) {
      applyBookVolume(audioRef.current, audioVolume, true);
    }
  }, [audioVolume, applyBookVolume]);

  // Ambient sound sync (leaves standalone background music playing if user enabled it)
  useEffect(() => {
    if (isPlaying && ambientSound !== 'off') {
      ambientEngine.play(ambientSound, ambientVolume);
    } else if (!ambientEngine.isStandalone()) {
      ambientEngine.stopFromBook();
    }
  }, [isPlaying, ambientSound, ambientVolume]);

  useEffect(() => {
    ambientEngine.setVolume(ambientVolume);
  }, [ambientVolume]);

  // Automatically duck background music while book audio is playing and restore on pause
  useEffect(() => {
    musicEngine.setBookPlaying(isPlaying);
  }, [isPlaying]);

  useEffect(() => {
    return () => {
      musicEngine.setBookPlaying(false);
    };
  }, []);

  // Track whether background music or a preview is active so the sleep timer
  // can count down and stop audio even when the book itself is paused.
  useEffect(() => {
    return musicEngine.subscribe((ms) => {
      const active = ms.isPlaying || ms.previewPlaying;
      setIsMusicActive((prev) => (prev === active ? prev : active));
    });
  }, []);

  // Sleep timer
  useEffect(() => {
    if (sleepOption === 'off' || sleepOption === 'chapter') {
      setSleepRemainingSec(null);
      return;
    }
    setSleepRemainingSec(parseInt(sleepOption, 10) * 60);
  }, [sleepOption]);

  useEffect(() => {
    if ((!isPlaying && !isMusicActive) || sleepRemainingSec === null) return;
    if (sleepRemainingSec <= 0) {
      stopAll();
      musicEngine.pause();
      musicEngine.pausePreview();
      setSleepOption('off');
      setSleepRemainingSec(null);
      return;
    }
    const id = window.setInterval(() => {
      setSleepRemainingSec((prev) => (prev === null ? null : Math.max(0, prev - 1)));
    }, 1000);
    return () => window.clearInterval(id);
  }, [isPlaying, isMusicActive, sleepRemainingSec, stopAll]);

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
      ambientEngine.stopFromBook();
      ambientEngine.stopKeepAlive();
      releaseWakeLock();
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
      revokeElevenLabsCache();
    };
  }, [cancelSpeech, releaseWakeLock, revokeElevenLabsCache]);

  const play = useCallback(async () => {
    const book = activeBookRef.current;
    if (!book) return;
    configureBookAudioSessionPlayback();
    stopGlobalVoicePreview();
    freeConsecutiveFailsRef.current = 0;
    audioRetryKeyRef.current = '';
    setAudioError(null);
    setSpeechNotice(null);
    setIsPlaying(true);
    isPlayingRef.current = true;
    acquireWakeLock();
    // Never run a silent Web Audio oscillator alongside native HTML5 <audio>
    ambientEngine.stopKeepAlive();
    ensureNativeAudioReady();

    if (book.sourceType === 'audio') {
      const el = audioRef.current;
      const needsRehydrate =
        loadedBookIdRef.current !== book.id ||
        !el ||
        !objectUrlRef.current ||
        Boolean(el.error) ||
        el.networkState === HTMLMediaElement.NETWORK_NO_SOURCE;

      if (!needsRehydrate && el) {
        pendingSeekMuteRef.current = false;
        applyBookVolume(el, audioVolumeRef.current, true);
        if (bookAudioCtxRef.current && bookAudioCtxRef.current.state !== 'running') {
          void bookAudioCtxRef.current.resume().catch(() => {});
        }
        try {
          await el.play();
          return;
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') return;
          if (err instanceof DOMException && err.name === 'NotAllowedError') {
            setIsPlaying(false);
            isPlayingRef.current = false;
            releaseWakeLock();
            setAudioError('Playback was blocked. Click Play again to start audio.');
            return;
          }
          // OS reclaimed decoder/blob while paused in background — fall through to re-hydrate from IndexedDB
        }
      }

      if (loadedBookIdRef.current === book.id && el) {
        const resumeAt = Math.max(el.currentTime || 0, currentTimeRef.current || 0);
        try {
          const blob = await loadAudioBlob(book.id);
          if (activeBookRef.current?.id !== book.id || !isPlayingRef.current) return;
          if (blob) {
            if (objectUrlRef.current) {
              try {
                URL.revokeObjectURL(objectUrlRef.current);
              } catch {
                // Ignore
              }
            }
            const url = URL.createObjectURL(blob);
            objectUrlRef.current = url;
            pendingSeekAudioRef.current = { bookId: book.id, seconds: resumeAt };
            pendingPlayAudioRef.current = book.id;
            markProgrammaticAudioChange(250);
            el.src = url;
            el.playbackRate = playbackRateRef.current;
            applyBookVolume(el, audioVolumeRef.current, true);
            el.load();
            return;
          }
        } catch {
          // Fall through
        }
      }

      unlockAudioElement();
      pendingPlayAudioRef.current = book.id;
    } else {
      const el = audioRef.current;
      const canResumePausedClip =
        audioModeRef.current === 'cloud' &&
        pausedInPlaceRef.current &&
        pausedBookIdRef.current === book.id &&
        loadedBookIdRef.current === book.id &&
        pausedVoiceFingerprintRef.current === getVoiceFingerprint() &&
        Boolean(
          el &&
            el.src &&
            !el.ended &&
            !el.error &&
            el.networkState !== HTMLMediaElement.NETWORK_NO_SOURCE &&
            el.readyState > 0
        ) &&
        Boolean(activeBatchRef.current && elevenLabsAdvanceRef.current);

      if (canResumePausedClip && el) {
        pausedInPlaceRef.current = false;
        pendingSeekMuteRef.current = false;
        const targetRate = Math.max(
          0.5,
          Math.min(2.2, playbackRateRef.current / Math.max(0.5, activeClipApiSpeedRef.current))
        );
        applyBookVolume(el, audioVolumeRef.current, true);
        if (bookAudioCtxRef.current && bookAudioCtxRef.current.state !== 'running') {
          void bookAudioCtxRef.current.resume().catch(() => {});
        }
        if (Math.abs(el.playbackRate - targetRate) > 0.01) {
          el.playbackRate = targetRate;
        }
        const activeBatch = activeBatchRef.current;
        if (activeBatch) {
          prefetchUpcomingBatches(chapterIndexRef.current, activeBatch.endIdx + 1);
        }
        const isLiveStream = !el.currentSrc.startsWith('blob:');
        const resumeTimeSnap = el.currentTime;
        const sessionAtResume = speechSessionRef.current;
        if (isLiveStream) {
          if (fallbackReadRef.current !== null) {
            window.clearTimeout(fallbackReadRef.current);
          }
          fallbackReadRef.current = window.setTimeout(() => {
            fallbackReadRef.current = null;
            if (
              speechSessionRef.current === sessionAtResume &&
              isPlayingRef.current &&
              audioRef.current === el &&
              el.paused &&
              Math.abs(el.currentTime - resumeTimeSnap) < 0.05
            ) {
              speakFrom(chapterIndexRef.current, sentenceIndexRef.current);
            }
          }, 3500);
        }
        try {
          await el.play();
          if (fallbackReadRef.current !== null) {
            window.clearTimeout(fallbackReadRef.current);
            fallbackReadRef.current = null;
          }
          setIsBuffering(false);
          return;
        } catch (err) {
          if (fallbackReadRef.current !== null) {
            window.clearTimeout(fallbackReadRef.current);
            fallbackReadRef.current = null;
          }
          if (err instanceof DOMException && err.name === 'AbortError') return;
          if (err instanceof DOMException && err.name === 'NotAllowedError') {
            setIsPlaying(false);
            isPlayingRef.current = false;
            releaseWakeLock();
            setAudioError('Playback was blocked. Click Play again to start audio.');
            return;
          }
          // Stream expired or decoder reclaimed after long background pause — fall through cleanly to speakFrom
        }
      }

      pausedInPlaceRef.current = false;
      const chaptersInMemory = !bookHasMissingParagraphs(book);
      const hasHydratedForBook =
        hydratedStateRef.current?.bookId === book.id &&
        hydratedStateRef.current.chapters.length > 0 &&
        !hydratedStateRef.current.chapters.some((c) => !c.paragraphs || c.paragraphs.length === 0);

      if (loadedBookIdRef.current !== book.id || (!chaptersInMemory && !hasHydratedForBook)) {
        unlockAudioElement();
        pendingPlayTtsRef.current = {
          bookId: book.id,
          chIdx: chapterIndexRef.current,
          sentIdx: sentenceIndexRef.current,
        };
        return;
      }

      const activeChList = hasHydratedForBook ? hydratedStateRef.current!.chapters : book.chapters;
      const curCh = activeChList[chapterIndexRef.current];
      if (!curCh || !curCh.paragraphs || curCh.paragraphs.length === 0) {
        if (book.chaptersInIndexedDB) {
          unlockAudioElement();
          pendingPlayTtsRef.current = {
            bookId: book.id,
            chIdx: chapterIndexRef.current,
            sentIdx: sentenceIndexRef.current,
          };
        }
      } else {
        if (hasOfflineClipsForBookRef.current) {
          unlockAudioElement();
        }
        speakFrom(chapterIndexRef.current, sentenceIndexRef.current);
      }
    }
  }, [acquireWakeLock, applyBookVolume, ensureNativeAudioReady, getVoiceFingerprint, markProgrammaticAudioChange, prefetchUpcomingBatches, releaseWakeLock, speakFrom, unlockAudioElement]);

  const pause = useCallback(() => {
    const book = activeBookRef.current;
    pendingPlayAudioRef.current = null;
    pendingPlayTtsRef.current = null;
    setIsPlaying(false);
    isPlayingRef.current = false;

    const el = audioRef.current;
    const canKeepClipLoaded =
      audioModeRef.current === 'cloud' &&
      Boolean(el && el.src && !el.ended && !el.error) &&
      Boolean(activeBatchRef.current && elevenLabsAdvanceRef.current);

    if (canKeepClipLoaded && el) {
      // Preserve loaded audio src, currentTime, and session ID so lock-screen/headphone resume is instantaneous (0ms)
      clearTimers();
      setIsBuffering(false);
      pausedInPlaceRef.current = true;
      pausedBookIdRef.current = book?.id ?? null;
      pausedVoiceFingerprintRef.current = getVoiceFingerprint();
      markProgrammaticAudioChange();
      try {
        el.pause();
      } catch {
        // Ignore
      }
    } else {
      cancelSpeech();
      if (el) {
        markProgrammaticAudioChange();
        el.pause();
      }
    }

    ambientEngine.stopFromBook();
    ambientEngine.stopKeepAlive();
    releaseWakeLock();
    if (book) {
      persistProgress(
        book,
        chapterIndexRef.current,
        sentenceIndexRef.current,
        book.sourceType === 'audio'
          ? el?.currentTime ?? currentTime
          : currentTime,
        false
      );
    }
  }, [cancelSpeech, clearTimers, currentTime, getVoiceFingerprint, markProgrammaticAudioChange, persistProgress, releaseWakeLock]);

  const togglePlay = useCallback(() => {
    if (isPlayingRef.current) pause();
    else play();
  }, [pause, play]);

  const jumpToSentence = useCallback(
    (chIdx: number, sentIdx: number, autoStart = true) => {
      const book = activeBookRef.current;
      if (!book || book.sourceType !== 'tts') return;
      const chaptersInMemory = !bookHasMissingParagraphs(book);
      const hasHydratedForBook =
        hydratedStateRef.current?.bookId === book.id &&
        hydratedStateRef.current.chapters.length > 0 &&
        !hydratedStateRef.current.chapters.some((c) => !c.paragraphs || c.paragraphs.length === 0);

      if (loadedBookIdRef.current !== book.id || (!chaptersInMemory && !hasHydratedForBook)) {
        if (autoStart) {
          unlockAudioElement();
          pendingPlayTtsRef.current = { bookId: book.id, chIdx, sentIdx };
          setIsPlaying(true);
          isPlayingRef.current = true;
        }
        return;
      }

      const chapters = hasHydratedForBook ? hydratedStateRef.current!.chapters : book.chapters;
      const chapter = chapters[chIdx];
      if (!chapter) return;

      if ((!chapter.paragraphs || chapter.paragraphs.length === 0) && book.chaptersInIndexedDB) {
        if (autoStart) {
          unlockAudioElement();
          pendingPlayTtsRef.current = { bookId: book.id, chIdx, sentIdx };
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
        stopGlobalVoicePreview();
        freeConsecutiveFailsRef.current = 0;
        audioRetryKeyRef.current = '';
        if (hasOfflineClipsForBookRef.current) {
          unlockAudioElement();
        }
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
    [acquireWakeLock, ensureNativeAudioReady, persistProgress, speakFrom, unlockAudioElement]
  );

  const seekToSeconds = useCallback(
    (targetSec: number) => {
      const book = activeBookRef.current;
      if (!book) return;
      const clamped = Math.max(0, Math.min(chapterDuration, targetSec));
      if (book.sourceType === 'audio') {
        if (loadedBookIdRef.current === book.id && audioRef.current && objectUrlRef.current) {
          audioRef.current.currentTime = clamped;
        } else {
          pendingSeekAudioRef.current = { bookId: book.id, seconds: clamped };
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
    // Never overwrite the phone's lock-screen scrubber while a song owns the outside display
    if (songOwnsMediaSessionRef.current) return;
    if (!Number.isFinite(durSec) || durSec <= 0) return;
    const safePos = Math.max(0, Math.min(durSec, Number.isFinite(posSec) ? posSec : 0));
    const effectiveRate = isPlayingRef.current
      ? Math.max(0.5, Math.min(2.2, playbackRateRef.current))
      : 0;
    try {
      navigator.mediaSession.setPositionState({
        duration: durSec,
        playbackRate: effectiveRate,
        position: safePos,
      });
    } catch {
      try {
        navigator.mediaSession.setPositionState({
          duration: durSec,
          playbackRate: Math.max(0.5, Math.min(2.2, playbackRateRef.current)),
          position: safePos,
        });
      } catch {
        // Ignore invalid states on older browsers
      }
    }
  }, []);

  const onAudioLoadedMetadata = useCallback(() => {
    if (audioModeRef.current === 'cloud') return;
    const el = audioRef.current;
    const book = activeBookRef.current;
    if (!el || !book || loadedBookIdRef.current !== book.id) return;
    const dur = Number.isFinite(el.duration) ? el.duration : 0;
    setAudioDuration(dur);

    if (pendingSeekAudioRef.current?.bookId === book.id) {
      const targetSec = pendingSeekAudioRef.current.seconds;
      const target = Math.max(0, Math.min(dur > 0 ? dur : targetSec, targetSec));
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

    if (pendingPlayAudioRef.current === book.id) {
      pendingPlayAudioRef.current = null;
      pendingSeekMuteRef.current = false;
      if (audioVolumeRef.current > 0) {
        el.muted = false;
      }
      ensureNativeAudioReady();
      applyBookVolume(el, audioVolumeRef.current, true);
      el.play().catch(() => {
        setIsPlaying(false);
        releaseWakeLock();
        setAudioError('Playback was blocked. Click Play again to start audio.');
      });
    }
  }, [applyBookVolume, ensureNativeAudioReady, progress, releaseWakeLock, syncMediaSessionPosition]);

  const onAudioTimeUpdate = useCallback(() => {
    if (isPrimingAudioRef.current) return;
    const el = audioRef.current;
    const book = activeBookRef.current;
    if (!el || !book || loadedBookIdRef.current !== book.id) return;

    const nowMs = Date.now();
    if (audioModeRef.current === 'cloud') {
      if (
        activeClipSrcRef.current &&
        el.src !== activeClipSrcRef.current &&
        el.currentSrc !== activeClipSrcRef.current
      ) {
        return;
      }
      const batch = activeBatchRef.current;
      if (batch) {
        const effectiveDur =
          Number.isFinite(el.duration) && el.duration > 0
            ? el.duration
            : Math.max(0.5, batch.estimatedDurationSec / Math.max(0.5, activeClipApiSpeedRef.current));
        const fraction = Math.max(0, Math.min(1, el.currentTime / effectiveDur));
        const estTime = batch.estimatedStartSec + fraction * batch.estimatedDurationSec;
        setCurrentTime(estTime);

        // Belt-and-suspenders background prefetch once clip passes 30% progress
        if (fraction >= 0.3 && midClipPrefetchKeyRef.current !== batch.text) {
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

  const onAudioPlaying = useCallback(() => {
    if (isPrimingAudioRef.current) return;
    setIsBuffering(false);
    freeConsecutiveFailsRef.current = 0;
    audioRetryKeyRef.current = '';
    if (bookAudioCtxRef.current && bookAudioCtxRef.current.state !== 'running') {
      void bookAudioCtxRef.current.resume().catch(() => {});
    }
    if (audioRef.current) {
      if (!pendingSeekMuteRef.current && audioVolumeRef.current > 0) {
        audioRef.current.muted = false;
      }
      applyBookVolume(audioRef.current, audioVolumeRef.current, true);
    }
  }, [applyBookVolume]);

  const onAudioWaiting = useCallback(() => {
    if (isPrimingAudioRef.current) return;
    if (isPlayingRef.current && audioModeRef.current === 'cloud') {
      setIsBuffering(true);
    }
  }, []);

  const onAudioPlay = useCallback(() => {
    if (isPrimingAudioRef.current) return;
    // Sync React & MediaSession when OS/lock-screen/headphone directly triggers <audio>.play()
    const book = activeBookRef.current;
    if (!book || loadedBookIdRef.current !== book.id || isPlayingRef.current) return;
    stopGlobalVoicePreview();
    pausedInPlaceRef.current = false;
    setIsPlaying(true);
    isPlayingRef.current = true;
    setIsBuffering(false);
    acquireWakeLock();
    if (audioModeRef.current === 'cloud' && activeBatchRef.current) {
      prefetchUpcomingBatches(chapterIndexRef.current, activeBatchRef.current.endIdx + 1);
    }
  }, [acquireWakeLock, prefetchUpcomingBatches]);

  const onAudioPause = useCallback(() => {
    if (isPrimingAudioRef.current) return;
    // Sync React & MediaSession when OS/lock-screen/Bluetooth/another app directly pauses <audio>
    const el = audioRef.current;
    if (isProgrammaticPauseRef.current || !isPlayingRef.current) return;
    if (el?.ended) return;

    const book = activeBookRef.current;
    setIsPlaying(false);
    isPlayingRef.current = false;
    setIsBuffering(false);
    clearTimers();
    if (audioModeRef.current === 'cloud' && activeBatchRef.current && elevenLabsAdvanceRef.current) {
      pausedInPlaceRef.current = true;
      pausedBookIdRef.current = book?.id ?? null;
      pausedVoiceFingerprintRef.current = getVoiceFingerprint();
    }
    ambientEngine.stopFromBook();
    ambientEngine.stopKeepAlive();
    releaseWakeLock();
    const posToPersist =
      book?.sourceType === 'audio' ? el?.currentTime ?? currentTime : currentTimeRef.current;
    if (book) {
      persistProgress(
        book,
        chapterIndexRef.current,
        sentenceIndexRef.current,
        posToPersist,
        false
      );
    }
  }, [clearTimers, currentTime, getVoiceFingerprint, persistProgress, releaseWakeLock]);

  const onAudioEnded = useCallback(() => {
    if (isPrimingAudioRef.current) return;
    const book = activeBookRef.current;
    if (!book || loadedBookIdRef.current !== book.id) return;
    if (audioModeRef.current === 'cloud') {
      elevenLabsAdvanceRef.current?.();
      return;
    }
    setIsPlaying(false);
    isPlayingRef.current = false;
    pausedInPlaceRef.current = false;
    ambientEngine.stopFromBook();
    ambientEngine.stopKeepAlive();
    releaseWakeLock();
    if (book) {
      persistProgress(book, 0, 0, audioDuration || book.totalDurationSeconds, true);
    }
  }, [audioDuration, persistProgress, releaseWakeLock]);

  const onAudioError = useCallback(() => {
    if (isPrimingAudioRef.current || !isPlayingRef.current) return;
    const el = audioRef.current;
    // Ignore aborted loads caused by rapid seeks or src swaps
    if (el?.error?.code === 1) return;

    const batch = activeBatchRef.current;
    if (audioModeRef.current === 'cloud' && batch) {
      if (
        activeClipSrcRef.current &&
        el &&
        el.src !== activeClipSrcRef.current &&
        el.currentSrc !== activeClipSrcRef.current
      ) {
        return;
      }

      const { cacheKey } = buildElevenLabsCacheParams(batch.text);
      const isFree = voiceEngineRef.current === 'browser';
      const offlineOnly = isFree && isFreeVoiceOfflineOnly();

      if (freeConsecutiveFailsRef.current < 2) {
        const attempt = freeConsecutiveFailsRef.current + 1;
        freeConsecutiveFailsRef.current = attempt;
        audioRetryKeyRef.current = `${cacheKey}:${attempt}`;

        // Drop any stale blob URL before retrying
        const staleUrl = elevenLabsCacheRef.current.get(cacheKey);
        if (staleUrl) {
          elevenLabsCacheRef.current.delete(cacheKey);
          try {
            URL.revokeObjectURL(staleUrl);
          } catch {
            // Ignore
          }
        }

        const sessionAtError = speechSessionRef.current;
        setIsBuffering(true);

        const tryRetry = async () => {
          if (sessionAtError !== speechSessionRef.current || !isPlayingRef.current) return;
          const target = audioRef.current;
          if (!target) return;

          let retryUrl: string | null = null;
          if (isFree) {
            const offlineBlob = await getOfflineVoiceClip(cacheKey);
            if (sessionAtError !== speechSessionRef.current || !isPlayingRef.current) return;
            if (offlineBlob) {
              retryUrl = storeInMemoryCache(cacheKey, offlineBlob, true);
              setIsPlayingOfflineVoice(true);
            } else if (offlineOnly) {
              setIsBuffering(false);
              setIsPlayingOfflineVoice(false);
              setSpeechNotice(
                'Offline Only is on — download this chapter first or turn off Offline Only to stream.'
              );
              stopAll();
              return;
            }
          }

          if (!retryUrl) {
            try {
              const clip = await fetchElevenLabsClip(batch.text);
              if (sessionAtError !== speechSessionRef.current || !isPlayingRef.current) return;
              retryUrl = clip.url;
            } catch {
              retryUrl = buildCloudStreamUrl(batch.text, Date.now());
            }
          }

          isPrimingAudioRef.current = false;
          markProgrammaticAudioChange();
          const targetRate = Math.max(
            0.5,
            Math.min(2.2, playbackRateRef.current / Math.max(0.5, activeClipApiSpeedRef.current))
          );
          activeClipSrcRef.current = retryUrl;
          target.defaultPlaybackRate = targetRate;
          target.src = retryUrl;
          target.playbackRate = targetRate;
          target.play().catch(() => {
            if (sessionAtError !== speechSessionRef.current || !isPlayingRef.current) return;
            setIsBuffering(false);
            setSpeechNotice(
              offlineOnly
                ? 'Could not decode saved offline audio for this section.'
                : 'Audio playback hit a network bump. Tap Play to continue.'
            );
            stopAll();
          });
        };

        const delayMs = attempt === 1 ? 220 : 650;
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
          void tryRetry();
        } else {
          fallbackReadRef.current = window.setTimeout(() => void tryRetry(), delayMs);
        }
        return;
      }
    }

    setIsBuffering(false);
    setSpeechNotice('Audio playback was interrupted. Tap Play to resume.');
    stopAll();
  }, [
    buildCloudStreamUrl,
    buildElevenLabsCacheParams,
    fetchElevenLabsClip,
    markProgrammaticAudioChange,
    stopAll,
    storeInMemoryCache,
  ]);

  const songOwnsMediaSessionRef = useRef<boolean>(false);
  const lastMediaSessionKeyRef = useRef<string>('');
  const lastSongPosSyncAtRef = useRef<number>(0);

  const getActiveSongMediaSnapshot = useCallback(() => {
    const ms = musicEngine.getState();
    if ((ms.previewPlaying || ms.previewLoading) && ms.previewTrack) {
      return {
        track: ms.previewTrack,
        isPreview: true,
        isPlaying: ms.previewPlaying,
        currentTime: ms.previewCurrentTime,
        duration: ms.previewDuration,
      };
    }
    if ((ms.isPlaying || ms.isLoading) && ms.currentTrack) {
      return {
        track: ms.currentTrack,
        isPreview: false,
        isPlaying: ms.isPlaying,
        currentTime: ms.currentTime,
        duration: ms.duration,
      };
    }
    // Keep the song on the lock screen right after pausing it from outside
    // (while the book stays paused or absent) so Play resumes that same song.
    if (songOwnsMediaSessionRef.current) {
      if (ms.previewTrack && !ms.currentTrack) {
        return {
          track: ms.previewTrack,
          isPreview: true,
          isPlaying: ms.previewPlaying,
          currentTime: ms.previewCurrentTime,
          duration: ms.previewDuration,
        };
      }
      if (ms.currentTrack) {
        return {
          track: ms.currentTrack,
          isPreview: false,
          isPlaying: ms.isPlaying,
          currentTime: ms.currentTime,
          duration: ms.duration,
        };
      }
      if (ms.previewTrack) {
        return {
          track: ms.previewTrack,
          isPreview: true,
          isPlaying: ms.previewPlaying,
          currentTime: ms.previewCurrentTime,
          duration: ms.previewDuration,
        };
      }
    }
    return null;
  }, []);

  const syncSongMediaSessionPosition = useCallback(
    (posSec: number, durSec: number, isSongPlaying = true) => {
      if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
      if (typeof navigator.mediaSession.setPositionState !== 'function') return;
      if (!Number.isFinite(durSec) || durSec <= 0) return;
      const safePos = Math.max(0, Math.min(durSec, Number.isFinite(posSec) ? posSec : 0));
      try {
        navigator.mediaSession.setPositionState({
          duration: durSec,
          playbackRate: isSongPlaying ? 1.0 : 0.0,
          position: safePos,
        });
      } catch {
        try {
          navigator.mediaSession.setPositionState({
            duration: durSec,
            playbackRate: 1.0,
            position: safePos,
          });
        } catch {
          // Ignore invalid states on older browsers
        }
      }
    },
    []
  );

  const reassertBookMediaSession = useCallback(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const book = activeBookRef.current;
    const bookPlaying = isPlayingRef.current;

    // When the book is NOT playing (paused or no book loaded), let the active song
    // take over the phone's lock-screen / outside display controls so it can be paused outside.
    if (!bookPlaying) {
      const song = getActiveSongMediaSnapshot();
      if (song) {
        songOwnsMediaSessionRef.current = true;
        void ensureTrackCoverDataUrl(song.track.id);
        const { artwork, artKey } = buildSongLockScreenArtwork(song.track);
        const key = `song:${song.track.id}:${song.isPreview ? 'p' : 'f'}:${artKey}`;
        try {
          if (lastMediaSessionKeyRef.current !== key) {
            lastMediaSessionKeyRef.current = key;
            ms.metadata = new MediaMetadata({
              title: song.track.title,
              artist: song.track.artist || 'Folio',
              album: song.track.genre || 'Music',
              artwork,
            });
          }
          ms.playbackState = song.isPlaying ? 'playing' : 'paused';
        } catch {
          // Ignore if MediaMetadata is unavailable
        }
        if (song.duration > 0) {
          syncSongMediaSessionPosition(
            song.currentTime,
            song.duration,
            song.isPlaying
          );
        }
        return;
      }
    }

    songOwnsMediaSessionRef.current = false;

    if (!book) {
      lastMediaSessionKeyRef.current = 'none';
      try {
        ms.metadata = null;
        ms.playbackState = 'none';
      } catch {
        // Ignore
      }
      return;
    }

    const chTitle =
      effectiveChaptersRef.current[chapterIndexRef.current]?.title || book.title;
    const coverSig = book.coverUrl ? `${book.coverUrl.length}:${book.coverUrl.slice(-16)}` : 'none';
    const key = `book:${book.id}:${chapterIndexRef.current}:${chTitle}:${coverSig}`;
    try {
      if (lastMediaSessionKeyRef.current !== key) {
        lastMediaSessionKeyRef.current = key;
        ms.metadata = new MediaMetadata({
          title: chTitle,
          artist: book.author || 'Folio',
          album: book.title,
          artwork: buildLockScreenArtwork(book),
        });
      }
      ms.playbackState = bookPlaying ? 'playing' : 'paused';
    } catch {
      // Ignore if MediaMetadata is unavailable
    }
    if (chapterDurationRef.current > 0) {
      syncMediaSessionPosition(
        audioRef.current && audioModeRef.current === 'file'
          ? audioRef.current.currentTime
          : currentTimeRef.current,
        chapterDurationRef.current
      );
    }
  }, [getActiveSongMediaSnapshot, syncMediaSessionPosition, syncSongMediaSessionPosition]);

  // Keep Media Session metadata, playbackState, and lock-screen controls in sync
  useEffect(() => {
    reassertBookMediaSession();
  }, [activeBook, chapterIndex, effectiveChapters, reassertBookMediaSession]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    if (isPlaying) {
      songOwnsMediaSessionRef.current = false;
    }
    reassertBookMediaSession();
    // Intentionally sync playbackState cleanly on transitions without spamming on every time tick
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeBook, isPlaying]);

  // React to musicEngine transitions immediately (play/pause/track change/stop/preview)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let prevSig = '';
    const unsubMusic = musicEngine.subscribe((msState) => {
      const sig = [
        msState.isPlaying ? '1' : '0',
        msState.isLoading ? '1' : '0',
        msState.previewPlaying ? '1' : '0',
        msState.previewLoading ? '1' : '0',
        msState.currentTrack?.id ?? '',
        msState.previewTrack?.id ?? '',
        Math.round(msState.duration || 0),
        Math.round(msState.previewDuration || 0),
      ].join('|');

      if (sig !== prevSig) {
        prevSig = sig;
        reassertBookMediaSession();
        return;
      }

      // Gently refresh song lock-screen scrubber position while the song owns the outside display
      if (!isPlayingRef.current && songOwnsMediaSessionRef.current) {
        const now = Date.now();
        if (now - lastSongPosSyncAtRef.current >= 2000) {
          lastSongPosSyncAtRef.current = now;
          if (msState.previewPlaying && msState.previewTrack && msState.previewDuration > 0) {
            syncSongMediaSessionPosition(
              msState.previewCurrentTime,
              msState.previewDuration,
              true
            );
          } else if (msState.isPlaying && msState.currentTrack && msState.duration > 0) {
            syncSongMediaSessionPosition(msState.currentTime, msState.duration, true);
          }
        }
      }
    });

    const unsubCovers = subscribeTrackCovers(() => {
      if (!isPlayingRef.current && songOwnsMediaSessionRef.current) {
        reassertBookMediaSession();
      }
    });

    const unsubVinyl = subscribeVinylState(() => {
      if (!isPlayingRef.current && songOwnsMediaSessionRef.current) {
        reassertBookMediaSession();
      }
    });

    let timer: number | null = null;
    const handleReassert = () => {
      reassertBookMediaSession();
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        reassertBookMediaSession();
      }, 120);
    };
    window.addEventListener('folio:music-playback-change', handleReassert);
    window.addEventListener('pageshow', handleReassert);
    document.addEventListener('visibilitychange', handleReassert);

    const saveOnBackground = () => {
      const book = activeBookRef.current;
      if (book && isPlayingRef.current) {
        persistProgress(
          book,
          chapterIndexRef.current,
          sentenceIndexRef.current,
          book.sourceType === 'audio'
            ? audioRef.current?.currentTime ?? currentTimeRef.current
            : currentTimeRef.current,
          false
        );
      }
    };
    const onVisSave = () => {
      if (document.visibilityState === 'hidden') saveOnBackground();
    };
    document.addEventListener('visibilitychange', onVisSave);
    window.addEventListener('pagehide', saveOnBackground);

    return () => {
      unsubMusic();
      unsubCovers();
      unsubVinyl();
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener('folio:music-playback-change', handleReassert);
      window.removeEventListener('pageshow', handleReassert);
      document.removeEventListener('visibilitychange', handleReassert);
      document.removeEventListener('visibilitychange', onVisSave);
      window.removeEventListener('pagehide', saveOnBackground);
    };
  }, [persistProgress, reassertBookMediaSession, syncSongMediaSessionPosition]);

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

    const getControllableSong = () => {
      if (isPlayingRef.current) return null;
      return getActiveSongMediaSnapshot();
    };
    const songControlsNow = () => Boolean(getControllableSong());

    setHandler('play', () => {
      configureBookAudioSessionPlayback();
      const song = getControllableSong();
      if (song) {
        if (song.isPreview) {
          if (!song.isPlaying) musicEngine.resumePreview();
        } else if (!song.isPlaying) {
          musicEngine.togglePlayPause();
        }
        return;
      }
      play();
    });
    setHandler('pause', () => {
      // Only allow pausing the song from outside if the book is paused or not playing.
      if (isPlayingRef.current) {
        pause();
        return;
      }
      const song = getActiveSongMediaSnapshot();
      if (song && (song.isPlaying || songOwnsMediaSessionRef.current)) {
        if (song.isPreview) musicEngine.pausePreview();
        else musicEngine.pause();
        return;
      }
      pause();
    });
    setHandler('stop', () => {
      if (isPlayingRef.current) {
        pause();
        return;
      }
      const song = getActiveSongMediaSnapshot();
      if (song && (song.isPlaying || songOwnsMediaSessionRef.current)) {
        if (song.isPreview) musicEngine.pausePreview();
        else musicEngine.pause();
        return;
      }
      pause();
    });
    setHandler('seekbackward', (details) => {
      const offset = details.seekOffset ?? 15;
      if (songControlsNow()) {
        const song = getActiveSongMediaSnapshot();
        if (song) {
          const next = Math.max(0, song.currentTime - offset);
          if (song.isPreview) musicEngine.seekPreview(next);
          else musicEngine.seek(next);
          return;
        }
      }
      skipBy(-offset);
    });
    setHandler('seekforward', (details) => {
      const offset = details.seekOffset ?? 15;
      if (songControlsNow()) {
        const song = getActiveSongMediaSnapshot();
        if (song) {
          const maxDur = song.duration > 0 ? song.duration : song.currentTime + offset;
          const next = Math.min(maxDur, song.currentTime + offset);
          if (song.isPreview) musicEngine.seekPreview(next);
          else musicEngine.seek(next);
          return;
        }
      }
      skipBy(offset);
    });
    setHandler('seekto', (details) => {
      if (typeof details.seekTime !== 'number') return;
      if (songControlsNow()) {
        const song = getActiveSongMediaSnapshot();
        if (song) {
          if (song.isPreview) musicEngine.seekPreview(details.seekTime);
          else musicEngine.seek(details.seekTime);
          return;
        }
      }
      seekToSeconds(details.seekTime);
    });
    setHandler('previoustrack', () => {
      if (songControlsNow()) {
        const song = getActiveSongMediaSnapshot();
        if (song) {
          if (song.isPreview) musicEngine.seekPreview(0);
          else musicEngine.previous();
          return;
        }
      }
      if (activeBookRef.current?.sourceType === 'audio') {
        seekToSeconds(0);
      } else if (chapterIndexRef.current > 0) {
        selectChapter(chapterIndexRef.current - 1, isPlayingRef.current);
      } else {
        seekToSeconds(0);
      }
    });
    setHandler('nexttrack', () => {
      if (songControlsNow()) {
        const song = getActiveSongMediaSnapshot();
        if (song && !song.isPreview) {
          musicEngine.next();
          return;
        }
      }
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
  }, [getActiveSongMediaSnapshot, pause, play, seekToSeconds, selectChapter, skipBy]);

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
      freeConsecutiveFailsRef.current = 0;
      audioRetryKeyRef.current = '';
      isRestartingVoiceRef.current = true;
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
    isPlayingOfflineVoice,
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
    unlockAudioElement,
    onAudioLoadedMetadata,
    onAudioTimeUpdate,
    onAudioPlay,
    onAudioPause,
    onAudioPlaying,
    onAudioWaiting,
    onAudioEnded,
    onAudioError,
  };
}
