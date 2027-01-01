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
  clearPendingBlockPrefetches,
  clearPendingNeuralPrefetches,
  computeNaturalSentencePauseMs,
  fetchNeuralSpeechBlock,
  getCachedNeuralSpeechBlock,
  prefetchNeuralSpeechBlock,
  stopNeuralPreview,
  type NeuralSpeechBlockResult,
} from '../services/neuralTts';
import { fetchBookChaptersFromCloud } from '../services/accountSyncService';
import { loadAudioBlob, loadBookChapters, saveBookChapters } from '../services/storage';
import { buildCoverProxyUrl, resolveBookCoverColors } from '../utils/coverArt';
import type {
  AmbientSound,
  Audiobook,
  AudioEqSettings,
  BookProgress,
  Chapter,
  SentenceSpan,
  SleepTimerOption,
  VoiceEngine,
} from '../types/audiobook';
import { buildChapterSentences } from '../utils/textAndTime';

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

interface SpeechBlockItem {
  sentIdx: number;
  span: SentenceSpan;
  text: string;
}

interface SpeechBlockSpec {
  startIdx: number;
  endIdx: number;
  text: string;
  items: SpeechBlockItem[];
}

const MAX_BLOCK_CHARS = 520;
const MAX_BLOCK_SENTENCES = 8;
const PARAGRAPH_SPLIT_THRESHOLD_MS = 260;

function buildSpeechBlock(
  spans: SentenceSpan[],
  startIdx: number,
  splitOnLongParagraphPause: boolean
): SpeechBlockSpec | null {
  const items: SpeechBlockItem[] = [];
  let textLen = 0;
  let lastParaIdx: number | null = null;
  let lastSentIdx = startIdx;

  for (let idx = startIdx; idx < spans.length && items.length < MAX_BLOCK_SENTENCES; idx++) {
    const s = spans[idx];
    const clean = s.text.replace(/\s+/g, ' ').trim();
    if (!clean) continue;

    if (items.length > 0) {
      if (splitOnLongParagraphPause && lastParaIdx !== null && s.paragraphIndex !== lastParaIdx) {
        break;
      }
      if (textLen + 1 + clean.length > MAX_BLOCK_CHARS) {
        break;
      }
    }

    items.push({ sentIdx: idx, span: s, text: clean });
    textLen += (items.length > 1 ? 1 : 0) + clean.length;
    lastParaIdx = s.paragraphIndex;
    lastSentIdx = idx;
  }

  if (items.length === 0) return null;

  return {
    startIdx: items[0].sentIdx,
    endIdx: lastSentIdx,
    text: items.map((item) => item.text).join(' '),
    items,
  };
}

function alignBlockSegmentsToSpans(
  items: SpeechBlockItem[],
  result: NeuralSpeechBlockResult
): Array<{
  sentIdx: number;
  span: SentenceSpan;
  startSec: number;
  endSec: number;
}> {
  if (items.length === 0) return [];
  if (result.segments.length === items.length) {
    return items.map((item, idx) => ({
      sentIdx: item.sentIdx,
      span: item.span,
      startSec: result.segments[idx].startSec,
      endSec: result.segments[idx].endSec,
    }));
  }

  const totalDur =
    result.durationSec > 0
      ? result.durationSec
      : result.segments.length > 0
      ? result.segments[result.segments.length - 1].endSec
      : items.reduce((acc, it) => acc + Math.max(0.2, it.span.estimatedDurationSec), 0);

  const weights = items.map((it) => Math.max(1, it.text.length));
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const aligned: Array<{
    sentIdx: number;
    span: SentenceSpan;
    startSec: number;
    endSec: number;
  }> = [];

  let cursor = 0;
  for (let i = 0; i < items.length; i++) {
    const share = (weights[i] / totalWeight) * totalDur;
    const startSec = cursor;
    const endSec = i === items.length - 1 ? totalDur : Math.min(totalDur, cursor + Math.max(0.05, share));
    aligned.push({
      sentIdx: items[i].sentIdx,
      span: items[i].span,
      startSec,
      endSec: Math.max(startSec + 0.04, endSec),
    });
    cursor = endSec;
  }
  return aligned;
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

interface UseAudioEngineOptions {
  uid?: string;
  activeBook: Audiobook | null;
  progress: BookProgress | null;
  playbackRate: number;
  voicePitch: number;
  voiceEngine: VoiceEngine;
  voiceProfileId: string;
  voiceURI: string;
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

export function useAudioEngine({
  uid,
  activeBook,
  progress,
  playbackRate,
  voicePitch,
  voiceEngine,
  voiceProfileId,
  voiceURI,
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
  const [sleepOption, setSleepOption] = useState<SleepTimerOption>('off');
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(null);
  const [isMusicActive, setIsMusicActive] = useState<boolean>(() => {
    const ms = musicEngine.getState();
    return ms.isPlaying || ms.previewPlaying;
  });
  const isMusicActiveRef = useRef<boolean>(isMusicActive);
  isMusicActiveRef.current = isMusicActive;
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
  const ttsObjectUrlRef = useRef<string | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const ttsActiveSpanRef = useRef<{
    sessionId: number;
    bookId: string;
    chIdx: number;
    sentIdx: number;
    batchEndSentIdx: number;
    span: SentenceSpan;
    nextSpan?: SentenceSpan;
    segments?: Array<{
      sentIdx: number;
      span: SentenceSpan;
      startSec: number;
      endSec: number;
    }>;
    activeSegIdx: number;
    isLastChapter: boolean;
  } | null>(null);
  const loadedBookIdRef = useRef<string | null>(null);
  const speechSessionRef = useRef(0);
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);
  const audioModeRef = useRef<'file' | 'tts'>('file');
  const lastPositionStateSyncRef = useRef(0);
  const isRestartingVoiceRef = useRef(false);
  const isProgrammaticPauseRef = useRef(false);
  const programmaticPauseTimerRef = useRef<number | null>(null);
  const isPrimingAudioRef = useRef(false);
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
  const sentencePauseRef = useRef(sentencePauseMs);
  const paragraphPauseRef = useRef(paragraphPauseMs);
  const audioVolumeRef = useRef(audioVolume);
  const sleepOptionRef = useRef(sleepOption);

  const sentenceTimerRef = useRef<number | null>(null);
  const ttsProgressTimerRef = useRef<number | null>(null);
  const ttsStallTimerRef = useRef<number | null>(null);
  const lastLogTickRef = useRef<number | null>(null);
  const lastRollingPrefetchAtRef = useRef<number>(0);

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
  sentencePauseRef.current = sentencePauseMs;
  paragraphPauseRef.current = paragraphPauseMs;
  audioVolumeRef.current = audioVolume;
  sleepOptionRef.current = sleepOption;

  const getEffectiveBookVolume = useCallback((rawVol: number): number => {
    // Book audio is superior foreground audio and stays at full configured volume even while background music plays
    return Math.max(0, Math.min(2.5, Number.isFinite(rawVol) ? rawVol : 0.92));
  }, []);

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
                const vol = getEffectiveBookVolume(audioVolumeRef.current);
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
              const eff = getEffectiveBookVolume(audioVolumeRef.current);
              try {
                bookGainNodeRef.current.gain.setValueAtTime(eff, ctx.currentTime);
              } catch {
                bookGainNodeRef.current.gain.value = eff;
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
    [getEffectiveBookVolume]
  );

  const applyBookVolume = useCallback(
    (el: HTMLAudioElement | null, rawVol: number, tryRoute = true) => {
      if (!el) return;
      const clamped = Math.max(0, Math.min(2.5, Number.isFinite(rawVol) ? rawVol : 0.92));
      audioVolumeRef.current = clamped;
      const effectiveVol = getEffectiveBookVolume(clamped);

      // Route same-origin blob: URLs (both imported audio files and neural TTS MP3 blobs)
      // through Web Audio GainNode when loudness boost (> 1.0) is requested.
      const isSameOriginBlob = Boolean(el.src && el.src.startsWith('blob:'));
      const shouldUseWebAudio =
        isSameOriginBlob &&
        (bookRoutedElRef.current === el || (tryRoute && effectiveVol > 1.005));

      const gain = shouldUseWebAudio ? ensureBookGainRouted(el, true) : null;
      if (gain && bookRoutedElRef.current === el) {
        try {
          el.volume = 1;
        } catch {
          // iOS read-only volume
        }
        if (effectiveVol <= 0) {
          el.muted = true;
        } else if (el.muted && !pendingSeekMuteRef.current) {
          el.muted = false;
        }
        const ctx = bookAudioCtxRef.current;
        if (ctx && ctx.state === 'closed') {
          bookAudioCtxRef.current = null;
          bookGainNodeRef.current = null;
          bookRoutedElRef.current = null;
        } else if (ctx) {
          if (ctx.state !== 'running' && isPlayingRef.current) {
            void ctx.resume().catch(() => {});
          }
          try {
            gain.gain.setValueAtTime(effectiveVol, ctx.currentTime);
          } catch {
            gain.gain.value = effectiveVol;
          }
        } else {
          gain.gain.value = effectiveVol;
        }
        return;
      }

      if (effectiveVol <= 0) {
        el.muted = true;
      } else if (el.muted && !pendingSeekMuteRef.current) {
        el.muted = false;
      }
      try {
        el.volume = Math.max(0, Math.min(1, effectiveVol));
      } catch {
        // ignore read-only volume
      }
    },
    [ensureBookGainRouted, getEffectiveBookVolume]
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

  const isElementPriming = useCallback((el: HTMLAudioElement | null): boolean => {
    if (!isPrimingAudioRef.current || !el) return false;
    return el.currentSrc === SILENT_WAV_DATA_URI || el.src === SILENT_WAV_DATA_URI;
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

  // Must be invoked synchronously inside click/tap/lock-screen handlers before async React/IndexedDB/TTS hops
  const unlockAudioElement = useCallback((keepLiveAcrossAsync = false) => {
    const el = audioRef.current;
    if (!el) return;
    ensureNativeAudioReady();
    if (!el.paused && el.currentSrc && el.currentSrc !== SILENT_WAV_DATA_URI) {
      isPrimingAudioRef.current = false;
      return;
    }
    if (
      (el.currentSrc && el.currentSrc !== SILENT_WAV_DATA_URI && !el.error && el.readyState >= 1) ||
      (el.src && el.src.startsWith('blob:') && !el.error && el.readyState >= 1)
    ) {
      isPrimingAudioRef.current = false;
      return;
    }
    try {
      isPrimingAudioRef.current = true;
      markProgrammaticAudioChange(250);
      el.src = SILENT_WAV_DATA_URI;
      const p = el.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          if (
            !keepLiveAcrossAsync &&
            isPrimingAudioRef.current &&
            audioRef.current === el &&
            el.src === SILENT_WAV_DATA_URI
          ) {
            markProgrammaticAudioChange(150);
            try {
              el.pause();
            } catch {
              // Ignore
            }
          }
        }).catch(() => {
          isPrimingAudioRef.current = false;
        });
      }
    } catch {
      isPrimingAudioRef.current = false;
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

  const clearTimers = useCallback(() => {
    if (sentenceTimerRef.current !== null) {
      window.clearTimeout(sentenceTimerRef.current);
      sentenceTimerRef.current = null;
    }
    if (ttsProgressTimerRef.current !== null) {
      window.clearInterval(ttsProgressTimerRef.current);
      ttsProgressTimerRef.current = null;
    }
    if (ttsStallTimerRef.current !== null) {
      window.clearTimeout(ttsStallTimerRef.current);
      ttsStallTimerRef.current = null;
    }
  }, []);

  const revokeTtsObjectUrl = useCallback(() => {
    if (ttsObjectUrlRef.current) {
      try {
        URL.revokeObjectURL(ttsObjectUrlRef.current);
      } catch {
        // Ignore
      }
      ttsObjectUrlRef.current = null;
    }
  }, []);

  const cancelSpeech = useCallback(() => {
    speechSessionRef.current += 1;
    if (ttsAbortRef.current) {
      try {
        ttsAbortRef.current.abort();
      } catch {
        // Ignore
      }
      ttsAbortRef.current = null;
    }
    clearPendingNeuralPrefetches();
    clearPendingBlockPrefetches();
    clearTimers();
    ttsActiveSpanRef.current = null;
    setIsBuffering(false);
    stopNeuralPreview();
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
    pendingPlayAudioRef.current = null;
    pendingSeekAudioRef.current = null;
    pendingPlayTtsRef.current = null;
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
    musicEngine.setBookPlaying(false);
    ambientEngine.stopFromBook();
    ambientEngine.stopKeepAlive();
    releaseWakeLock();
  }, [cancelSpeech, markProgrammaticAudioChange, releaseWakeLock]);

  const speakFrom = useCallback(
    (targetChIdx: number, targetSentIdx: number, preserveQueue = false) => {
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

      stopGlobalVoicePreview();
      stopNeuralPreview();

      speechSessionRef.current += 1;
      clearTimers();

      const sessionId = speechSessionRef.current;
      const spans = buildChapterSentences(chapter);
      if (spans.length === 0) {
        if (targetChIdx + 1 < chapters.length) speakFrom(targetChIdx + 1, 0);
        return;
      }

      const clampedIdx = Math.max(0, Math.min(spans.length - 1, targetSentIdx));
      const span = spans[clampedIdx];
      const nextSpan = spans[clampedIdx + 1];

      setChapterIndex(targetChIdx);
      setSentenceIndex(clampedIdx);
      setCurrentTime(span.estimatedStartSec);
      chapterIndexRef.current = targetChIdx;
      sentenceIndexRef.current = clampedIdx;
      musicEngine.setBookPlaying(true);
      persistProgress(book, targetChIdx, clampedIdx, span.estimatedStartSec, false);

      setSpeechNotice(null);

      const profileId = voiceProfileIdRef.current || 'clara-us';
      const rate = Math.max(0.6, Math.min(2.0, playbackRateRef.current || 1.5));
      const pitch = voicePitchRef.current;

      if (!span.text.trim()) {
        if (nextSpan) {
          speakFrom(targetChIdx, clampedIdx + 1);
        } else if (targetChIdx + 1 < chapters.length) {
          speakFrom(targetChIdx + 1, 0);
        } else {
          persistProgress(book, targetChIdx, clampedIdx, span.estimatedStartSec, true);
          stopAll();
        }
        return;
      }

      if (ttsAbortRef.current) {
        try {
          ttsAbortRef.current.abort();
        } catch {
          // Ignore
        }
      }
      if (!preserveQueue) {
        clearPendingNeuralPrefetches();
        clearPendingBlockPrefetches();
      }

      const sentencePause = sentencePauseRef.current;
      const splitOnLongParagraphPause = paragraphPauseRef.current > PARAGRAPH_SPLIT_THRESHOLD_MS;
      const activeBlock = buildSpeechBlock(spans, clampedIdx, splitOnLongParagraphPause);
      if (!activeBlock) {
        if (targetChIdx + 1 < chapters.length) {
          speakFrom(targetChIdx + 1, 0, preserveQueue);
        } else {
          persistProgress(book, targetChIdx, clampedIdx, span.estimatedStartSec, true);
          stopAll();
        }
        return;
      }

      const prefetchBlocksFrom = (startIdx: number) => {
        let cursor = startIdx;
        let queuedBlocks = 0;
        while (cursor < spans.length && queuedBlocks < 3) {
          const blk = buildSpeechBlock(spans, cursor, splitOnLongParagraphPause);
          if (!blk) break;
          prefetchNeuralSpeechBlock({
            text: blk.text,
            profileId,
            rate,
            pitch,
            sentencePauseMs: sentencePause,
          });
          cursor = blk.endIdx + 1;
          queuedBlocks++;
        }
        if (queuedBlocks < 3 && targetChIdx + 1 < chapters.length) {
          const nextChapter = chapters[targetChIdx + 1];
          if (nextChapter && nextChapter.paragraphs?.length) {
            const nextChapterSpans = buildChapterSentences(nextChapter);
            const nextBlk = buildSpeechBlock(nextChapterSpans, 0, splitOnLongParagraphPause);
            if (nextBlk) {
              prefetchNeuralSpeechBlock({
                text: nextBlk.text,
                profileId,
                rate,
                pitch,
                sentencePauseMs: sentencePause,
              });
            }
          }
        }
      };

      const abortController = new AbortController();
      ttsAbortRef.current = abortController;

      ttsActiveSpanRef.current = {
        sessionId,
        bookId: targetBookId,
        chIdx: targetChIdx,
        sentIdx: activeBlock.startIdx,
        batchEndSentIdx: activeBlock.endIdx,
        span: activeBlock.items[0].span,
        nextSpan: spans[activeBlock.endIdx + 1],
        activeSegIdx: 0,
        isLastChapter: targetChIdx + 1 >= chapters.length,
      };

      audioModeRef.current = 'tts';

      const playSpeechBlock = (blockResult: NeuralSpeechBlockResult): void => {
        const el = audioRef.current;
        if (!el) return;

        const nextUrl = URL.createObjectURL(blockResult.blob);
        if (
          abortController.signal.aborted ||
          sessionId !== speechSessionRef.current ||
          !isPlayingRef.current ||
          loadedBookIdRef.current !== targetBookId
        ) {
          URL.revokeObjectURL(nextUrl);
          return;
        }

        const alignedSegments = alignBlockSegmentsToSpans(activeBlock.items, blockResult);
        ttsActiveSpanRef.current = {
          sessionId,
          bookId: targetBookId,
          chIdx: targetChIdx,
          sentIdx: activeBlock.startIdx,
          batchEndSentIdx: activeBlock.endIdx,
          span: activeBlock.items[0].span,
          nextSpan: spans[activeBlock.endIdx + 1],
          segments: alignedSegments,
          activeSegIdx: 0,
          isLastChapter: targetChIdx + 1 >= chapters.length,
        };

        const prevTtsUrl = ttsObjectUrlRef.current;
        ttsObjectUrlRef.current = nextUrl;

        isPrimingAudioRef.current = false;
        pendingSeekMuteRef.current = false;
        markProgrammaticAudioChange(250);
        el.src = nextUrl;
        el.preservesPitch = true;
        el.playbackRate = 1.0;
        applyBookVolume(el, audioVolumeRef.current, true);

        if (prevTtsUrl) {
          window.setTimeout(() => {
            try {
              URL.revokeObjectURL(prevTtsUrl);
            } catch {
              // Ignore
            }
          }, 1000);
        }

        if (ttsStallTimerRef.current !== null) {
          window.clearTimeout(ttsStallTimerRef.current);
        }
        ttsStallTimerRef.current = window.setTimeout(() => {
          ttsStallTimerRef.current = null;
          if (sessionId !== speechSessionRef.current || !isPlayingRef.current) return;
          setIsBuffering(false);
          setSpeechNotice('Voice audio took too long to start. Tap Play to try again.');
          stopAll();
        }, 12000);

        if (bookAudioCtxRef.current && bookAudioCtxRef.current.state !== 'running') {
          void bookAudioCtxRef.current.resume().catch(() => {});
        }
        const playPromise = el.play();
        if (playPromise && typeof playPromise.then === 'function') {
          playPromise
            .then(() => {
              if (ttsStallTimerRef.current !== null) {
                window.clearTimeout(ttsStallTimerRef.current);
                ttsStallTimerRef.current = null;
              }
              if (sessionId === speechSessionRef.current) {
                setIsBuffering(false);
              }
            })
            .catch((err) => {
              if (ttsStallTimerRef.current !== null) {
                window.clearTimeout(ttsStallTimerRef.current);
                ttsStallTimerRef.current = null;
              }
              if (sessionId === speechSessionRef.current) {
                setIsBuffering(false);
              }
              if (err instanceof DOMException && err.name === 'AbortError') return;
              if (sessionId !== speechSessionRef.current || !isPlayingRef.current) return;
              if (err instanceof DOMException && err.name === 'NotAllowedError') {
                setSpeechNotice('Playback was blocked. Tap Play again to continue.');
              } else {
                setSpeechNotice(
                  err instanceof Error && err.message
                    ? err.message
                    : 'Could not play neural voice audio right now.'
                );
              }
              stopAll();
            });
        }
      };

      const blockRequestParams = {
        text: activeBlock.text,
        profileId,
        rate,
        pitch,
        sentencePauseMs: sentencePause,
      };

      // Instant zero-gap handoff when the next continuous block is already cached & compacted
      const cachedBlock = getCachedNeuralSpeechBlock(blockRequestParams);
      if (cachedBlock) {
        prefetchBlocksFrom(activeBlock.endIdx + 1);
        setIsBuffering(false);
        playSpeechBlock(cachedBlock);
        return;
      }

      // Fetch the active continuous block FIRST at high priority, then warm the next block(s)
      setIsBuffering(true);
      const currentBlockPromise = fetchNeuralSpeechBlock(
        blockRequestParams,
        abortController.signal
      );
      prefetchBlocksFrom(activeBlock.endIdx + 1);
      void (async () => {
        try {
          let blockResult: NeuralSpeechBlockResult;
          try {
            blockResult = await currentBlockPromise;
          } catch (firstErr) {
            if (firstErr instanceof DOMException && firstErr.name === 'AbortError') throw firstErr;
            if (
              abortController.signal.aborted ||
              sessionId !== speechSessionRef.current ||
              !isPlayingRef.current ||
              loadedBookIdRef.current !== targetBookId
            ) {
              return;
            }
            // Brief retry on transient network/synthesis hiccups before giving up
            await new Promise((r) => window.setTimeout(r, 650));
            if (
              abortController.signal.aborted ||
              sessionId !== speechSessionRef.current ||
              !isPlayingRef.current ||
              loadedBookIdRef.current !== targetBookId
            ) {
              return;
            }
            if (activeBlock.items.length > 2) {
              const smallerItems = activeBlock.items.slice(0, 2);
              const smallerText = smallerItems.map((it) => it.text).join(' ');
              const smallerRes = await fetchNeuralSpeechBlock(
                {
                  text: smallerText,
                  profileId,
                  rate,
                  pitch,
                  sentencePauseMs: sentencePause,
                },
                abortController.signal
              );
              activeBlock.items = smallerItems;
              activeBlock.endIdx = smallerItems[smallerItems.length - 1].sentIdx;
              activeBlock.text = smallerText;
              blockResult = smallerRes;
            } else {
              blockResult = await fetchNeuralSpeechBlock(
                blockRequestParams,
                abortController.signal
              );
            }
          }

          if (
            abortController.signal.aborted ||
            sessionId !== speechSessionRef.current ||
            !isPlayingRef.current ||
            loadedBookIdRef.current !== targetBookId
          ) {
            return;
          }

          playSpeechBlock(blockResult);
        } catch (err) {
          if (ttsStallTimerRef.current !== null) {
            window.clearTimeout(ttsStallTimerRef.current);
            ttsStallTimerRef.current = null;
          }
          if (sessionId === speechSessionRef.current) {
            setIsBuffering(false);
          }
          if (err instanceof DOMException && err.name === 'AbortError') return;
          if (sessionId !== speechSessionRef.current || !isPlayingRef.current) return;
          setSpeechNotice(
            err instanceof Error && err.message
              ? err.message
              : 'Could not play neural voice audio right now.'
          );
          stopAll();
        }
      })();
    },
    [applyBookVolume, clearTimers, markProgrammaticAudioChange, persistProgress, stopAll]
  );

  // Sync when switching books
  useEffect(() => {
    const newId = activeBook?.id ?? null;
    if (loadedBookIdRef.current === newId) return;

    stopAll();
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

    revokeTtsObjectUrl();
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
          isPrimingAudioRef.current = false;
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

    audioModeRef.current = 'tts';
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
        setIsPlaying(true);
        isPlayingRef.current = true;
        ambientEngine.stopKeepAlive();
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
            setIsPlaying(true);
            isPlayingRef.current = true;
            ambientEngine.stopKeepAlive();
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
      setIsPlaying(true);
      isPlayingRef.current = true;
      ambientEngine.stopKeepAlive();
      acquireWakeLock();
      speakFrom(safeCh, target.sentIdx);
    }
  }, [activeBook, acquireWakeLock, speakFrom]);

  // Live update audio playbackRate cleanly for local audio files (neural TTS encodes rate in synthesized audio)
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.preservesPitch = true;
      audioRef.current.playbackRate =
        audioModeRef.current === 'file'
          ? Math.max(0.6, Math.min(2.0, playbackRate))
          : 1.0;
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

  // Notify musicEngine when book is playing so background music ducks softly under narration
  useEffect(() => {
    musicEngine.setBookPlaying(isPlaying);
  }, [isPlaying]);

  useEffect(() => {
    return () => {
      musicEngine.setBookPlaying(false);
    };
  }, []);

  // Track whether background music or a preview is active so the shared sleep timer keeps counting down.
  useEffect(() => {
    return musicEngine.subscribe((ms) => {
      const active = ms.isPlaying || ms.previewPlaying;
      isMusicActiveRef.current = active;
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
      revokeTtsObjectUrl();
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    };
  }, [cancelSpeech, releaseWakeLock, revokeTtsObjectUrl]);

  const play = useCallback(async () => {
    const book = activeBookRef.current;
    if (!book) return;
    configureBookAudioSessionPlayback();
    stopGlobalVoicePreview();
    setAudioError(null);
    setSpeechNotice(null);
    setIsPlaying(true);
    isPlayingRef.current = true;
    musicEngine.setBookPlaying(true);
    acquireWakeLock();
    ambientEngine.stopKeepAlive();
    if (book.sourceType === 'audio') {
      ensureNativeAudioReady();
    }

    if (book.sourceType === 'audio') {
      const el = audioRef.current;
      const needsRehydrate =
        loadedBookIdRef.current !== book.id ||
        !el ||
        !objectUrlRef.current ||
        el.src === SILENT_WAV_DATA_URI ||
        Boolean(el.error) ||
        el.readyState === 0 ||
        (!el.getAttribute('src') && !el.currentSrc) ||
        el.networkState === HTMLMediaElement.NETWORK_NO_SOURCE;

      if (!needsRehydrate && el) {
        isPrimingAudioRef.current = false;
        pendingSeekMuteRef.current = false;
        applyBookVolume(el, audioVolumeRef.current, true);
        if (bookAudioCtxRef.current && bookAudioCtxRef.current.state === 'closed') {
          bookAudioCtxRef.current = null;
          bookGainNodeRef.current = null;
          bookRoutedElRef.current = null;
        } else if (bookAudioCtxRef.current && bookAudioCtxRef.current.state !== 'running') {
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
            musicEngine.setBookPlaying(false);
            releaseWakeLock();
            setAudioError('Playback was blocked. Click Play again to start audio.');
            return;
          }
          // OS reclaimed decoder/blob while paused in background — fall through to re-hydrate from IndexedDB
        }
      }

      if (loadedBookIdRef.current === book.id && el) {
        const resumeAt = Math.max(
          el.currentSrc && el.currentSrc !== SILENT_WAV_DATA_URI ? el.currentTime || 0 : 0,
          currentTimeRef.current || 0
        );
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
            isPrimingAudioRef.current = false;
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

      pendingPlayAudioRef.current = book.id;
      unlockAudioElement(true);
    } else {
      unlockAudioElement(true);
      const chaptersInMemory = !bookHasMissingParagraphs(book);
      const hasHydratedForBook =
        hydratedStateRef.current?.bookId === book.id &&
        hydratedStateRef.current.chapters.length > 0 &&
        !hydratedStateRef.current.chapters.some((c) => !c.paragraphs || c.paragraphs.length === 0);

      if (loadedBookIdRef.current !== book.id || (!chaptersInMemory && !hasHydratedForBook)) {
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
          pendingPlayTtsRef.current = {
            bookId: book.id,
            chIdx: chapterIndexRef.current,
            sentIdx: sentenceIndexRef.current,
          };
        }
      } else {
        speakFrom(chapterIndexRef.current, sentenceIndexRef.current);
      }
    }
  }, [acquireWakeLock, applyBookVolume, ensureNativeAudioReady, markProgrammaticAudioChange, releaseWakeLock, speakFrom, unlockAudioElement]);

  const pause = useCallback(() => {
    const book = activeBookRef.current;
    pendingPlayAudioRef.current = null;
    pendingPlayTtsRef.current = null;
    setIsPlaying(false);
    isPlayingRef.current = false;
    musicEngine.setBookPlaying(false);

    const el = audioRef.current;
    cancelSpeech();
    if (el) {
      markProgrammaticAudioChange();
      el.pause();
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
  }, [cancelSpeech, currentTime, markProgrammaticAudioChange, persistProgress, releaseWakeLock]);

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

      // Fast instant seek inside the already-loaded continuous speech block
      const activeBlockState = ttsActiveSpanRef.current;
      const el = audioRef.current;
      if (
        audioModeRef.current === 'tts' &&
        activeBlockState &&
        activeBlockState.sessionId === speechSessionRef.current &&
        activeBlockState.bookId === book.id &&
        activeBlockState.chIdx === chIdx &&
        activeBlockState.segments &&
        el &&
        el.src.startsWith('blob:') &&
        !el.error &&
        el.readyState >= 1
      ) {
        const segIdx = activeBlockState.segments.findIndex((seg) => seg.sentIdx === clamped);
        if (segIdx >= 0) {
          const seg = activeBlockState.segments[segIdx];
          activeBlockState.activeSegIdx = segIdx;
          activeBlockState.sentIdx = seg.sentIdx;
          activeBlockState.span = seg.span;
          try {
            el.currentTime = Math.max(0, seg.startSec);
          } catch {
            // Fall through to full jump if element refuses seek
            speakFrom(chIdx, clamped);
            return;
          }
          if (autoStart && el.paused) {
            unlockAudioElement();
            stopGlobalVoicePreview();
            setIsPlaying(true);
            isPlayingRef.current = true;
            ambientEngine.stopKeepAlive();
            acquireWakeLock();
            void el.play().catch(() => {
              speakFrom(chIdx, clamped);
            });
          }
          return;
        }
      }

      if (autoStart) {
        unlockAudioElement();
        stopGlobalVoicePreview();
        setIsPlaying(true);
        isPlayingRef.current = true;
        ambientEngine.stopKeepAlive();
        acquireWakeLock();
        speakFrom(chIdx, clamped);
      } else if (isPlayingRef.current) {
        speakFrom(chIdx, clamped);
      }
    },
    [acquireWakeLock, persistProgress, speakFrom, unlockAudioElement]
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
    if (audioModeRef.current !== 'file') return;
    const el = audioRef.current;
    const book = activeBookRef.current;
    if (!el || !book || loadedBookIdRef.current !== book.id) return;
    if (el.currentSrc === SILENT_WAV_DATA_URI || el.src === SILENT_WAV_DATA_URI) return;
    isPrimingAudioRef.current = false;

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

    if (pendingPlayAudioRef.current === book.id || (isPlayingRef.current && el.paused)) {
      pendingPlayAudioRef.current = null;
      pendingSeekMuteRef.current = false;
      if (audioVolumeRef.current > 0) {
        el.muted = false;
      }
      ensureNativeAudioReady();
      applyBookVolume(el, audioVolumeRef.current, true);
      el.play().catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setIsPlaying(false);
        isPlayingRef.current = false;
        releaseWakeLock();
        setAudioError('Playback was blocked. Click Play again to start audio.');
      });
    }
  }, [applyBookVolume, ensureNativeAudioReady, progress, releaseWakeLock, syncMediaSessionPosition]);

  const onAudioTimeUpdate = useCallback(() => {
    const el = audioRef.current;
    if (isElementPriming(el)) return;
    const book = activeBookRef.current;
    if (!el || !book || loadedBookIdRef.current !== book.id) return;

    if (audioModeRef.current === 'tts') {
      const active = ttsActiveSpanRef.current;
      if (
        !active ||
        active.sessionId !== speechSessionRef.current ||
        active.bookId !== book.id
      ) {
        return;
      }
      if (ttsStallTimerRef.current !== null) {
        window.clearTimeout(ttsStallTimerRef.current);
        ttsStallTimerRef.current = null;
      }
      setIsBuffering(false);
      // Keep upcoming continuous speech blocks warmed so block transitions never stall
      const nowTick = Date.now();
      if (nowTick - lastRollingPrefetchAtRef.current >= 1200) {
        lastRollingPrefetchAtRef.current = nowTick;
        const chList = effectiveChaptersRef.current;
        const chObj = chList[active.chIdx];
        if (chObj && chObj.paragraphs?.length) {
          const allSpans = buildChapterSentences(chObj);
          const profileId = voiceProfileIdRef.current || 'clara-us';
          const rate = Math.max(0.6, Math.min(2.0, playbackRateRef.current || 1.5));
          const pitch = voicePitchRef.current;
          const sentencePause = sentencePauseRef.current;
          const splitOnLongParagraphPause = paragraphPauseRef.current > PARAGRAPH_SPLIT_THRESHOLD_MS;

          let cursor = active.batchEndSentIdx + 1;
          let queuedBlocks = 0;
          while (cursor < allSpans.length && queuedBlocks < 3) {
            const blk = buildSpeechBlock(allSpans, cursor, splitOnLongParagraphPause);
            if (!blk) break;
            prefetchNeuralSpeechBlock({
              text: blk.text,
              profileId,
              rate,
              pitch,
              sentencePauseMs: sentencePause,
            });
            cursor = blk.endIdx + 1;
            queuedBlocks++;
          }
          if (queuedBlocks < 3 && active.chIdx + 1 < chList.length) {
            const nextChObj = chList[active.chIdx + 1];
            if (nextChObj && nextChObj.paragraphs?.length) {
              const nextSpans = buildChapterSentences(nextChObj);
              const nextBlk = buildSpeechBlock(nextSpans, 0, splitOnLongParagraphPause);
              if (nextBlk) {
                prefetchNeuralSpeechBlock({
                  text: nextBlk.text,
                  profileId,
                  rate,
                  pitch,
                  sentencePauseMs: sentencePause,
                });
              }
            }
          }
        }
      }
      if (active.segments && active.segments.length > 0) {
        const t = el.currentTime;
        let segIdx = active.activeSegIdx;
        if (segIdx >= active.segments.length || t + 0.05 < active.segments[segIdx].startSec) {
          segIdx = 0;
        }
        while (
          segIdx + 1 < active.segments.length &&
          t >= active.segments[segIdx + 1].startSec - 0.03
        ) {
          segIdx++;
        }
        const seg = active.segments[segIdx];
        if (segIdx !== active.activeSegIdx) {
          active.activeSegIdx = segIdx;
          active.sentIdx = seg.sentIdx;
          active.span = seg.span;
          setSentenceIndex(seg.sentIdx);
          sentenceIndexRef.current = seg.sentIdx;
          persistProgress(book, active.chIdx, seg.sentIdx, seg.span.estimatedStartSec, false);
        }
        const segDur = Math.max(0.05, seg.endSec - seg.startSec);
        const frac = Math.max(0, Math.min(1, (t - seg.startSec) / segDur));
        setCurrentTime(seg.span.estimatedStartSec + frac * seg.span.estimatedDurationSec);
        return;
      }
      if (Number.isFinite(el.duration) && el.duration > 0) {
        const frac = Math.max(0, Math.min(1, el.currentTime / el.duration));
        setCurrentTime(active.span.estimatedStartSec + frac * active.span.estimatedDurationSec);
      }
      return;
    }

    if (audioModeRef.current !== 'file') return;

    const nowMs = Date.now();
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
  }, [isElementPriming, persistProgress, syncMediaSessionPosition]);

  const onAudioPlaying = useCallback(() => {
    const el = audioRef.current;
    if (isElementPriming(el)) return;
    isPrimingAudioRef.current = false;
    if (ttsStallTimerRef.current !== null) {
      window.clearTimeout(ttsStallTimerRef.current);
      ttsStallTimerRef.current = null;
    }
    setIsBuffering(false);
    if (bookAudioCtxRef.current && bookAudioCtxRef.current.state !== 'running') {
      void bookAudioCtxRef.current.resume().catch(() => {});
    }
    if (el) {
      if (!pendingSeekMuteRef.current && audioVolumeRef.current > 0) {
        el.muted = false;
      }
      applyBookVolume(el, audioVolumeRef.current, true);
    }
  }, [applyBookVolume, isElementPriming]);

  const onAudioWaiting = useCallback(() => {
    if (isElementPriming(audioRef.current)) return;
    if (isPlayingRef.current && audioModeRef.current === 'file') {
      setIsBuffering(true);
    }
  }, [isElementPriming]);

  const onAudioPlay = useCallback(() => {
    if (isElementPriming(audioRef.current)) return;
    const book = activeBookRef.current;
    if (!book || loadedBookIdRef.current !== book.id || isPlayingRef.current) return;
    stopGlobalVoicePreview();
    setIsPlaying(true);
    isPlayingRef.current = true;
    musicEngine.setBookPlaying(true);
    setIsBuffering(false);
    acquireWakeLock();
  }, [acquireWakeLock, isElementPriming]);

  const onAudioPause = useCallback(() => {
    const el = audioRef.current;
    if (isElementPriming(el)) return;
    if (isProgrammaticPauseRef.current || !isPlayingRef.current) return;
    if (el?.ended) return;

    const book = activeBookRef.current;
    setIsPlaying(false);
    isPlayingRef.current = false;
    musicEngine.setBookPlaying(false);
    setIsBuffering(false);
    clearTimers();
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
  }, [clearTimers, currentTime, isElementPriming, persistProgress, releaseWakeLock]);

  const onAudioEnded = useCallback(() => {
    if (isElementPriming(audioRef.current)) return;
    const book = activeBookRef.current;
    if (!book || loadedBookIdRef.current !== book.id) return;

    if (audioModeRef.current === 'tts') {
      const active = ttsActiveSpanRef.current;
      if (
        !active ||
        active.sessionId !== speechSessionRef.current ||
        !isPlayingRef.current ||
        active.bookId !== book.id
      ) {
        return;
      }

      const { sessionId, chIdx, batchEndSentIdx, span, nextSpan, segments, isLastChapter } = active;
      const lastBatchSpan = segments && segments.length > 0 ? segments[segments.length - 1].span : span;
      ttsActiveSpanRef.current = null;
      const isParagraphBreak = Boolean(
        nextSpan && nextSpan.paragraphIndex !== lastBatchSpan.paragraphIndex
      );
      const naturalSentencePauseMs = computeNaturalSentencePauseMs(
        playbackRateRef.current || 1.5
      );
      // Account for ~45ms audio-element src-swap and lead-in/out latency so block boundaries
      // match the exact rhythm of periods inside a block.
      const defaultBlockBreakMs = Math.max(80, naturalSentencePauseMs - 45);
      const pauseMs = Math.max(
        0,
        isParagraphBreak && paragraphPauseRef.current > PARAGRAPH_SPLIT_THRESHOLD_MS
          ? paragraphPauseRef.current
          : sentencePauseRef.current > 0
            ? sentencePauseRef.current
            : defaultBlockBreakMs
      );

      if (nextSpan) {
        if (pauseMs <= 0) {
          if (sessionId === speechSessionRef.current && isPlayingRef.current) {
            speakFrom(chIdx, batchEndSentIdx + 1, true);
          }
          return;
        }
        sentenceTimerRef.current = window.setTimeout(() => {
          sentenceTimerRef.current = null;
          if (sessionId === speechSessionRef.current && isPlayingRef.current) {
            speakFrom(chIdx, batchEndSentIdx + 1, true);
          }
        }, pauseMs);
        return;
      }
      if (sleepOptionRef.current === 'chapter') {
        setSleepOption('off');
        setSleepRemainingSec(null);
        stopAll();
        return;
      }
      if (!isLastChapter) {
        const chapterPauseMs = Math.max(80, paragraphPauseRef.current);
        sentenceTimerRef.current = window.setTimeout(() => {
          sentenceTimerRef.current = null;
          if (sessionId === speechSessionRef.current && isPlayingRef.current) {
            speakFrom(chIdx + 1, 0, true);
          }
        }, chapterPauseMs);
        return;
      }
      persistProgress(book, chIdx, batchEndSentIdx, lastBatchSpan.estimatedStartSec, true);
      stopAll();
      return;
    }

    setIsPlaying(false);
    isPlayingRef.current = false;
    musicEngine.setBookPlaying(false);
    ambientEngine.stopFromBook();
    ambientEngine.stopKeepAlive();
    releaseWakeLock();
    if (book) {
      persistProgress(book, 0, 0, audioDuration || book.totalDurationSeconds, true);
    }
  }, [audioDuration, isElementPriming, persistProgress, releaseWakeLock, speakFrom, stopAll]);

  const onAudioError = useCallback(() => {
    if (isElementPriming(audioRef.current) || !isPlayingRef.current) return;
    const el = audioRef.current;
    // Ignore aborted loads caused by rapid seeks or src swaps
    if (el?.error?.code === 1) return;

    setIsBuffering(false);
    musicEngine.setBookPlaying(false);
    setSpeechNotice('Audio playback was interrupted. Tap Play to resume.');
    stopAll();
  }, [isElementPriming, stopAll]);

  const songOwnsMediaSessionRef = useRef<boolean>(false);
  const lastMediaSessionKeyRef = useRef<string>('');
  const lastMediaSessionActionModeRef = useRef<'song' | 'book' | null>(null);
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

  const syncMediaSessionActionHandlers = useCallback(
    (mode: 'song' | 'book') => {
      if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
      if (lastMediaSessionActionModeRef.current === mode) return;
      lastMediaSessionActionModeRef.current = mode;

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

      const songControlsNow = () =>
        !isPlayingRef.current && Boolean(getActiveSongMediaSnapshot());

      const handlePrevTrack: MediaSessionActionHandler = () => {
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
      };

      const handleNextTrack: MediaSessionActionHandler = () => {
        if (songControlsNow()) {
          const song = getActiveSongMediaSnapshot();
          if (song) {
            if (song.isPreview) musicEngine.seekPreview(0);
            else musicEngine.next();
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
      };

      if (mode === 'song') {
        // Unregister 10s/15s seek handlers first so iOS/Android lock screens show
        // real Previous Track and Next Track buttons for songs instead of skip-10.
        setHandler('seekbackward', null);
        setHandler('seekforward', null);
        setHandler('previoustrack', handlePrevTrack);
        setHandler('nexttrack', handleNextTrack);
      } else {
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
        setHandler('previoustrack', handlePrevTrack);
        setHandler('nexttrack', handleNextTrack);
      }
    },
    [getActiveSongMediaSnapshot, seekToSeconds, selectChapter, skipBy]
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
        syncMediaSessionActionHandlers('song');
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
    syncMediaSessionActionHandlers('book');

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
  }, [
    getActiveSongMediaSnapshot,
    syncMediaSessionActionHandlers,
    syncMediaSessionPosition,
    syncSongMediaSessionPosition,
  ]);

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

    lastMediaSessionActionModeRef.current = null;
    syncMediaSessionActionHandlers(
      !isPlayingRef.current && Boolean(getActiveSongMediaSnapshot()) ? 'song' : 'book'
    );

    return () => {
      lastMediaSessionActionModeRef.current = null;
      setHandler('play', null);
      setHandler('pause', null);
      setHandler('stop', null);
      setHandler('seekbackward', null);
      setHandler('seekforward', null);
      setHandler('seekto', null);
      setHandler('previoustrack', null);
      setHandler('nexttrack', null);
    };
  }, [
    getActiveSongMediaSnapshot,
    pause,
    play,
    seekToSeconds,
    syncMediaSessionActionHandlers,
  ]);

  const restartVoiceNow = useCallback(
    (overrides?: {
      voiceEngine?: VoiceEngine;
      profileId?: string;
      voiceURI?: string;
      pitch?: number;
      rate?: number;
    }) => {
      if (overrides?.voiceEngine !== undefined) voiceEngineRef.current = overrides.voiceEngine;
      if (overrides?.profileId !== undefined) voiceProfileIdRef.current = overrides.profileId;
      if (overrides?.voiceURI !== undefined) voiceURIRef.current = overrides.voiceURI;
      if (overrides?.pitch !== undefined) voicePitchRef.current = overrides.pitch;
      if (overrides?.rate !== undefined) playbackRateRef.current = overrides.rate;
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
    chapterIndex,
    sentenceIndex,
    effectiveChapters,
    chapterSentences,
    currentTime,
    chapterDuration,
    isLoadingAudio,
    audioError,
    speechNotice,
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
