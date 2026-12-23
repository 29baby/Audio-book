import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  History,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Square,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { bookLearner, type BookLearnerSnapshot } from '../services/bookLearner';
import type {
  Audiobook,
  Chapter,
  CompanionVoiceConfig,
  CreateBookmarkInput,
} from '../types/audiobook';
import {
  buildCompanionContext,
  clearSavedExchanges,
  deleteSavedExchange,
  findTargetedExcerpts,
  formatDigestForMode,
  loadSavedExchanges,
  upsertSavedExchange,
  type BookCompanionMessage,
  type CompanionMode,
  type SavedCompanionExchange,
} from '../utils/bookCompanion';

interface BookCompanionPanelProps {
  book: Audiobook;
  chapters: Chapter[];
  chapterIndex: number;
  sentenceIndex?: number;
  isBookPlaying?: boolean;
  playbackRate?: number;
  voiceConfig?: CompanionVoiceConfig;
  compact?: boolean;
  onPauseBook?: () => void;
  onSaveNote?: (input: CreateBookmarkInput) => void;
  onNotice?: (message: string) => void;
}

const MODE_LABELS: { id: CompanionMode; label: string; hint: string }[] = [
  {
    id: 'full_book',
    label: 'Full Book',
    hint: 'Reads the full story to track plot & characters',
  },
  {
    id: 'up_to_spot',
    label: 'Up to My Spot',
    hint: 'Catch up strictly up to where you are',
  },
  {
    id: 'before_reading',
    label: 'Before Reading',
    hint: 'Spoiler-free intro to the story & cast',
  },
];

const STARTER_PROMPTS: Record<CompanionMode, string[]> = {
  full_book: [
    'Who are the main characters and how do they connect?',
    'Walk me through the full plot summary',
    'What are the biggest themes here?',
  ],
  up_to_spot: [
    'Catch me up on the story so far',
    'Who are the key characters so far?',
    'What just happened in this chapter?',
  ],
  before_reading: [
    'What is this book about?',
    'Introduce the main characters (no spoilers)',
    'What themes should I watch for?',
  ],
};

function formatSavedTime(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return '';
  }
}

function getModeLabel(mode: CompanionMode): string {
  return MODE_LABELS.find((m) => m.id === mode)?.label ?? 'Full Book';
}

function stripSpeechFormatting(text: string): string {
  return text
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s*[-•*]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitForSpeech(text: string, maxChars = 1400): string[] {
  const cleaned = text.trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxChars) return [cleaned];

  const sentences = cleaned.match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g) ?? [cleaned];
  const chunks: string[] = [];
  let current = '';

  for (const raw of sentences) {
    const piece = raw.trim();
    if (!piece) continue;
    if (piece.length > maxChars) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      for (let i = 0; i < piece.length; i += maxChars) {
        chunks.push(piece.slice(i, i + maxChars).trim());
      }
      continue;
    }
    const candidate = current ? `${current} ${piece}` : piece;
    if (candidate.length > maxChars) {
      if (current) chunks.push(current);
      current = piece;
    } else {
      current = candidate;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

async function fetchCompanionVoiceAudio(
  text: string,
  config: CompanionVoiceConfig,
  signal: AbortSignal
): Promise<{ url: string; apiSpeed: number }> {
  const useEleven =
    config.voiceEngine === 'elevenlabs' && Boolean(config.elevenLabsVoiceId);
  const useDeepgram =
    config.voiceEngine === 'deepgram' && Boolean(config.deepgramVoiceId);

  const endpoint = useEleven
    ? '/api/elevenlabs/tts'
    : useDeepgram
    ? '/api/deepgram/tts'
    : '/api/free-tts/tts';

  const apiSpeed = useEleven
    ? Math.max(0.7, Math.min(1.2, config.playbackRate || 1))
    : 1;

  const payload = useEleven
    ? {
        text,
        voiceId: config.elevenLabsVoiceId,
        modelId: config.elevenLabsModelId,
        speed: apiSpeed,
        stability: config.elevenLabsStability,
        similarityBoost: config.elevenLabsSimilarity,
        style: config.elevenLabsStyle,
      }
    : useDeepgram
    ? {
        text,
        voiceId: config.deepgramVoiceId,
      }
    : {
        text,
        voiceId: config.voiceProfileId,
        pitch: config.voicePitch,
      };

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok) {
    let errMsg = 'Could not synthesize narrator voice.';
    try {
      const data = (await res.json()) as { error?: string };
      if (data?.error) errMsg = data.error;
    } catch {
      // Ignore
    }
    throw new Error(errMsg);
  }

  const blob = await res.blob();
  if (blob.size === 0) throw new Error('Received empty audio clip.');
  return { url: URL.createObjectURL(blob), apiSpeed };
}

export function BookCompanionPanel({
  book,
  chapters,
  chapterIndex,
  sentenceIndex,
  isBookPlaying = false,
  playbackRate = 1,
  voiceConfig,
  compact = false,
  onPauseBook,
  onSaveNote,
  onNotice,
}: BookCompanionPanelProps) {
  const defaultMode: CompanionMode = 'full_book';

  const [mode, setMode] = useState<CompanionMode>(defaultMode);
  const [view, setView] = useState<'ask' | 'saved'>('ask');
  const [messages, setMessages] = useState<BookCompanionMessage[]>([]);
  const [savedQuestions, setSavedQuestions] = useState<SavedCompanionExchange[]>(
    () => loadSavedExchanges(book.id)
  );
  const [savedQuery, setSavedQuery] = useState('');
  const [question, setQuestion] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [autoRead, setAutoRead] = useState(false);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [learnerSnap, setLearnerSnap] = useState<BookLearnerSnapshot>(() =>
    bookLearner.getSnapshot()
  );
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const blobUrlsRef = useRef<string[]>([]);
  const speechTokenRef = useRef(0);
  const activeBookIdRef = useRef(book.id);
  activeBookIdRef.current = book.id;

  useEffect(() => {
    return bookLearner.subscribe(setLearnerSnap);
  }, []);

  const learnEntry = learnerSnap.entries[book.id] ?? {
    status: 'idle',
    digest: null,
    error: null,
  };
  const digest = learnEntry.digest;

  // Ensure this opened book is prioritized once without looping on queue updates
  useEffect(() => {
    const cur = bookLearner.getEntry(book.id);
    if (cur.status === 'idle') {
      bookLearner.enqueue(book, true, false);
    } else if (cur.status === 'queued') {
      bookLearner.prioritize(book.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id]);

  const stopSpeaking = useCallback(() => {
    speechTokenRef.current += 1;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    if (audioRef.current) {
      try {
        audioRef.current.onended = null;
        audioRef.current.onerror = null;
        audioRef.current.pause();
        audioRef.current.removeAttribute('src');
        audioRef.current.load();
      } catch {
        // Ignore
      }
      audioRef.current = null;
    }
    for (const url of blobUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    blobUrlsRef.current = [];

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    utteranceRef.current = null;
    setSpeakingMsgId(null);
  }, []);

  const speakWithBrowserFallback = useCallback(
    (msgId: string, cleanText: string, token: number) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        setSpeakingMsgId((cur) => (cur === msgId ? null : cur));
        onNotice?.('Read aloud is not supported in this browser.');
        return;
      }
      if (token !== speechTokenRef.current) return;

      const utt = new SpeechSynthesisUtterance(cleanText);
      const rate = voiceConfig?.playbackRate ?? playbackRate;
      utt.rate = Math.max(0.75, Math.min(1.8, rate));
      if (voiceConfig?.voicePitch) {
        utt.pitch = Math.max(0.7, Math.min(1.35, voiceConfig.voicePitch));
      }
      if (voiceConfig?.voiceURI) {
        const match = window.speechSynthesis
          .getVoices()
          .find((v) => v.voiceURI === voiceConfig.voiceURI);
        if (match) utt.voice = match;
      }
      utt.onend = () => {
        if (token === speechTokenRef.current) {
          setSpeakingMsgId(null);
          utteranceRef.current = null;
        }
      };
      utt.onerror = () => {
        if (token === speechTokenRef.current) {
          setSpeakingMsgId(null);
          utteranceRef.current = null;
        }
      };
      utteranceRef.current = utt;
      window.speechSynthesis.speak(utt);
    },
    [onNotice, playbackRate, voiceConfig]
  );

  const speakAnswer = useCallback(
    (msgId: string, rawText: string) => {
      if (speakingMsgId === msgId) {
        stopSpeaking();
        return;
      }

      stopSpeaking();
      if (isBookPlaying) {
        onPauseBook?.();
      }

      const clean = stripSpeechFormatting(rawText);
      if (!clean) return;

      const token = speechTokenRef.current;
      setSpeakingMsgId(msgId);

      // If no active book voice config was supplied, fall back to browser speech
      if (!voiceConfig) {
        speakWithBrowserFallback(msgId, clean, token);
        return;
      }

      const chunks = splitForSpeech(clean, 1400);
      if (chunks.length === 0) {
        setSpeakingMsgId(null);
        return;
      }

      const controller = new AbortController();
      abortRef.current = controller;

      void (async () => {
        try {
          let nextPromise: Promise<{ url: string; apiSpeed: number }> | null =
            fetchCompanionVoiceAudio(chunks[0], voiceConfig, controller.signal);

          for (let i = 0; i < chunks.length; i += 1) {
            if (token !== speechTokenRef.current) return;
            const currentResult = await nextPromise;
            if (!currentResult || token !== speechTokenRef.current) {
              if (currentResult) URL.revokeObjectURL(currentResult.url);
              return;
            }
            blobUrlsRef.current.push(currentResult.url);

            // Prefetch next chunk in parallel while this chunk plays
            if (i + 1 < chunks.length) {
              nextPromise = fetchCompanionVoiceAudio(
                chunks[i + 1],
                voiceConfig,
                controller.signal
              );
              nextPromise.catch(() => {});
            } else {
              nextPromise = null;
            }

            const audio = new Audio(currentResult.url);
            audio.setAttribute('playsinline', '');
            audio.volume = Math.max(0, Math.min(1, voiceConfig.audioVolume ?? 0.92));
            const desiredRate = voiceConfig.playbackRate || playbackRate || 1;
            const effectiveRate =
              currentResult.apiSpeed > 0
                ? desiredRate / currentResult.apiSpeed
                : desiredRate;
            audio.playbackRate = Math.max(0.6, Math.min(2.2, effectiveRate));
            audioRef.current = audio;

            await new Promise<void>((resolve, reject) => {
              audio.onended = () => resolve();
              audio.onerror = () => reject(new Error('Audio playback failed.'));
              audio.play().catch(reject);
            });
          }

          if (token === speechTokenRef.current) {
            stopSpeaking();
          }
        } catch (err) {
          if (token !== speechTokenRef.current) return;
          if ((err as { name?: string })?.name === 'AbortError') return;
          // Graceful fallback to browser voice if server TTS is temporarily unavailable
          onNotice?.('Using browser voice fallback for this answer.');
          speakWithBrowserFallback(msgId, clean, token);
        }
      })();
    },
    [
      isBookPlaying,
      onNotice,
      onPauseBook,
      playbackRate,
      speakWithBrowserFallback,
      speakingMsgId,
      stopSpeaking,
      voiceConfig,
    ]
  );

  // Always reset to a blank request view on book change while loading saved questions
  useEffect(() => {
    setMessages([]);
    setSavedQuestions(loadSavedExchanges(book.id));
    setSavedQuery('');
    setView('ask');
    setError(null);
    setQuestion('');
    setMode('full_book');
    stopSpeaking();
  }, [book.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    return () => stopSpeaking();
  }, [stopSpeaking]);

  useEffect(() => {
    if (view === 'ask' && messages.length > 0) {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [view, messages.length, isLoading]);

  const contextMeta = useMemo(
    () =>
      buildCompanionContext(book, chapters, mode, chapterIndex, sentenceIndex),
    [book, chapterIndex, chapters, mode, sentenceIndex]
  );

  const askCompanion = useCallback(
    async (
      rawQuestion: string,
      options?: { modeOverride?: CompanionMode; resetThread?: boolean }
    ) => {
      const trimmed = rawQuestion.trim();
      if (!trimmed || isLoading) return;

      const effectiveMode = options?.modeOverride ?? mode;
      const baseMessages = options?.resetThread ? [] : messages;

      stopSpeaking();
      setError(null);
      setQuestion('');
      setView('ask');

      const userMsg: BookCompanionMessage = {
        id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: 'user',
        text: trimmed,
        mode: effectiveMode,
        chapterLabel: contextMeta.chapterLabel || undefined,
        createdAt: Date.now(),
      };

      const requestBookId = book.id;
      const priorTurns = baseMessages.slice(-6).map((m) => ({
        role: m.role,
        text: m.text,
      }));
      const nextMessages = [...baseMessages, userMsg];
      setMessages(nextMessages);
      setIsLoading(true);

      const effectiveChapters = chapters.length > 0 ? chapters : book.chapters ?? [];
      const currentChapterNum =
        effectiveChapters[Math.max(0, Math.min(chapterIndex, Math.max(0, effectiveChapters.length - 1)))]?.number ??
        chapterIndex + 1;
      const hasDigest = Boolean(digest);
      const compactContext = hasDigest && digest
        ? formatDigestForMode(digest, effectiveMode, currentChapterNum)
        : effectiveMode === mode
        ? contextMeta.contextText
        : buildCompanionContext(book, chapters, effectiveMode, chapterIndex, sentenceIndex).contextText;
      const targetedExcerpts =
        effectiveChapters.length > 0
          ? findTargetedExcerpts(trimmed, effectiveChapters, effectiveMode, chapterIndex, 2200)
          : '';
      const hasTranscript =
        hasDigest
          ? (digest?.chapterCount ?? 0) > 0 || contextMeta.hasTranscript
          : contextMeta.hasTranscript;

      try {
        const res = await fetch('/api/book-companion', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            question: trimmed,
            mode: effectiveMode,
            bookTitle: book.title,
            bookAuthor: book.author,
            chapterLabel: contextMeta.chapterLabel,
            hasTranscript,
            hasDigest,
            contextText: compactContext,
            targetedExcerpts,
            history: priorTurns,
          }),
        });

        const data = (await res.json().catch(() => ({}))) as {
          answer?: string;
          error?: string;
        };

        if (!res.ok || !data.answer) {
          throw new Error(
            data.error || 'Could not get a response from the companion right now.'
          );
        }

        const replyMsg: BookCompanionMessage = {
          id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          role: 'assistant',
          text: data.answer.trim(),
          mode: effectiveMode,
          chapterLabel: contextMeta.chapterLabel || undefined,
          createdAt: Date.now(),
        };

        const finalMessages = [...nextMessages, replyMsg];
        const savedList = upsertSavedExchange(requestBookId, {
          id: replyMsg.id,
          question: trimmed,
          answer: replyMsg.text,
          mode: effectiveMode,
          chapterLabel: replyMsg.chapterLabel,
          createdAt: replyMsg.createdAt,
        });

        if (activeBookIdRef.current === requestBookId) {
          setMessages(finalMessages);
          setSavedQuestions(savedList);
          if (autoRead) {
            speakAnswer(replyMsg.id, replyMsg.text);
          }
        }
      } catch (err) {
        if (activeBookIdRef.current === requestBookId) {
          const msg =
            err instanceof Error
              ? err.message
              : 'Unable to reach the reading companion right now.';
          setError(msg);
        }
      } finally {
        if (activeBookIdRef.current === requestBookId) {
          setIsLoading(false);
        }
      }
    },
    [
      autoRead,
      book,
      chapterIndex,
      chapters,
      contextMeta,
      digest,
      isLoading,
      messages,
      mode,
      sentenceIndex,
      speakAnswer,
      stopSpeaking,
    ]
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void askCompanion(question);
  };

  const handleResetBlank = () => {
    stopSpeaking();
    setMessages([]);
    setQuestion('');
    setError(null);
    setView('ask');
  };

  const handleDeleteSaved = (exchangeId: string) => {
    if (speakingMsgId === exchangeId) {
      stopSpeaking();
    }
    const next = deleteSavedExchange(book.id, exchangeId);
    setSavedQuestions(next);
  };

  const handleClearAllSaved = () => {
    stopSpeaking();
    clearSavedExchanges(book.id);
    setSavedQuestions([]);
    setSavedQuery('');
    setError(null);
  };

  const handleAskAgain = (saved: SavedCompanionExchange) => {
    stopSpeaking();
    setMode(saved.mode);
    setView('ask');
    setError(null);
    void askCompanion(saved.question, {
      modeOverride: saved.mode,
      resetThread: true,
    });
  };

  const filteredSavedQuestions = useMemo(() => {
    const q = savedQuery.trim().toLowerCase();
    if (!q) return savedQuestions;
    return savedQuestions.filter(
      (item) =>
        item.question.toLowerCase().includes(q) ||
        item.answer.toLowerCase().includes(q)
    );
  }, [savedQuery, savedQuestions]);

  const activeModeInfo =
    MODE_LABELS.find((m) => m.id === mode) ?? MODE_LABELS[1];

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Top Controls: Spoiler-Safe Reading Mode + Auto-Read Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#e4dfd3] dark:border-[#262c28]">
        <div
          role="group"
          aria-label="Companion reading mode"
          className="flex flex-wrap items-center gap-1"
        >
          {MODE_LABELS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setMode(item.id)}
              title={item.hint}
              className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                mode === item.id
                  ? 'bg-[#1a3b2b] text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                  : 'bg-[#eee9dc] text-[#353d37] hover:bg-[#e3ddd0] dark:bg-[#232925] dark:text-[#b2b9b3] dark:hover:bg-[#2c342e]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          {view === 'ask' && messages.length > 0 && (
            <button
              type="button"
              onClick={handleResetBlank}
              disabled={isLoading}
              title="Reset to a blank new question (previous Q&As stay saved)"
              className="inline-flex items-center gap-1 rounded-md bg-[#eee9dc] px-2.5 py-1 text-[11px] font-semibold text-[#1a3b2b] hover:bg-[#e3ddd0] disabled:opacity-50 dark:bg-[#232925] dark:text-[#b8cfc0] dark:hover:bg-[#2c342e] cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="h-3 w-3" />
              New
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              stopSpeaking();
              setView((cur) => (cur === 'saved' ? 'ask' : 'saved'));
            }}
            aria-pressed={view === 'saved'}
            title="View saved previous questions"
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
              view === 'saved'
                ? 'bg-[#1a3b2b] text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                : 'text-[#4f5851] hover:bg-[#eee9dc] hover:text-[#121614] dark:text-[#9ca59e] dark:hover:bg-[#232925] dark:hover:text-[#eae7e0]'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            <span>
              Saved{savedQuestions.length > 0 ? ` (${savedQuestions.length})` : ''}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (autoRead) stopSpeaking();
              setAutoRead((v) => !v);
            }}
            aria-pressed={autoRead}
            title="Automatically read new answers aloud"
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              autoRead
                ? 'bg-[#dce8df] text-[#163626] dark:bg-[#223429] dark:text-[#b8cfc0]'
                : 'text-[#4f5851] hover:text-[#121614] dark:text-[#9ca59e] dark:hover:text-[#eae7e0]'
            }`}
          >
            {autoRead ? (
              <Volume2 className="h-3.5 w-3.5" />
            ) : (
              <VolumeX className="h-3.5 w-3.5" />
            )}
            <span className="hidden sm:inline">{autoRead ? 'Auto-read on' : 'Read aloud'}</span>
          </button>
        </div>
        <div className="w-full pt-0.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] font-medium text-[#636c65] dark:text-[#98a19a]">
          <div className="flex flex-wrap items-center gap-2">
            {learnEntry.status === 'ready' && digest ? (
              <span className="inline-flex items-center gap-1 text-[#1a3b2b] dark:text-[#b8cfc0] font-semibold">
                <Check className="h-3 w-3" />
                Learned · instant answers
                {digest.characters.length > 0 && ` (${digest.characters.length} cast)`}
              </span>
            ) : learnEntry.status === 'learning' ? (
              <span className="inline-flex items-center gap-1 text-[#5d2833] dark:text-[#d4aeb4] font-semibold">
                <Loader2 className="h-3 w-3 animate-spin" />
                Learning book…
                {learnerSnap.totalBooks > 1 &&
                  ` (${learnerSnap.readyCount}/${learnerSnap.totalBooks})`}
              </span>
            ) : learnEntry.status === 'queued' ? (
              <span className="inline-flex items-center gap-1.5">
                Queued to learn
                <button
                  type="button"
                  onClick={() => bookLearner.enqueue(book, true, false)}
                  className="font-semibold text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer"
                >
                  Learn now
                </button>
              </span>
            ) : learnEntry.status === 'error' ? (
              <span className="inline-flex items-center gap-1.5 text-[#8a3232] dark:text-[#e8a6a6]">
                Could not finish learning
                <button
                  type="button"
                  onClick={() => bookLearner.enqueue(book, true, true)}
                  className="font-semibold underline cursor-pointer"
                >
                  Retry
                </button>
              </span>
            ) : (
              <span>{contextMeta.coverageLabel}</span>
            )}

            {learnEntry.status === 'ready' && (
              <button
                type="button"
                onClick={() => bookLearner.enqueue(book, true, true)}
                title="Re-learn this book"
                aria-label="Re-learn this book"
                className="inline-flex items-center gap-0.5 text-[#636c65] hover:text-[#121614] dark:text-[#8e9790] dark:hover:text-[#eae7e0] cursor-pointer"
              >
                <RefreshCw className="h-2.5 w-2.5" />
              </button>
            )}
          </div>

          {voiceConfig?.activeVoiceLabel && (
            <span className="truncate">Voice: {voiceConfig.activeVoiceLabel}</span>
          )}
        </div>
      </div>

      {/* Scrollable Conversation / Saved Questions Area */}
      <div
        className={`flex-1 overflow-y-auto py-3 space-y-3 ${
          compact ? 'min-h-[150px]' : 'min-h-[240px] max-h-[440px]'
        }`}
      >
        {view === 'saved' ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-[#e4dfd3] dark:border-[#262c28]">
              <p className="text-xs font-semibold text-[#1e2620] dark:text-[#eae7e0] tabular-nums">
                Saved questions ({savedQuestions.length})
              </p>
              <div className="flex items-center gap-3">
                {savedQuestions.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearAllSaved}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#8a3232] hover:underline dark:text-[#e8a6a6] cursor-pointer whitespace-nowrap"
                  >
                    <Trash2 className="h-3 w-3" />
                    Clear all
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleResetBlank}
                  className="text-[11px] font-semibold text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer whitespace-nowrap"
                >
                  New question
                </button>
              </div>
            </div>

            {savedQuestions.length > 4 && (
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#636c65] dark:text-[#8e9790]"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={savedQuery}
                  onChange={(e) => setSavedQuery(e.target.value)}
                  placeholder="Search saved questions..."
                  aria-label="Search saved questions"
                  className="w-full rounded-lg border border-[#c7c0b2] bg-[#f8f5ef] py-1.5 pr-3 pl-8 text-xs text-[#121614] placeholder:text-[#6f7770] focus:border-[#1a3b2b] focus:outline-none dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0] dark:placeholder:text-[#7c857e]"
                />
              </div>
            )}

            {savedQuestions.length === 0 ? (
              <div className="py-8 text-center space-y-2">
                <p className="text-xs font-medium text-[#5a635c] dark:text-[#98a19a]">
                  No saved questions for this book yet.
                </p>
                <button
                  type="button"
                  onClick={() => setView('ask')}
                  className="rounded-lg border border-[#cfc8b8] bg-[#f7f4ec] px-3 py-1.5 text-xs font-semibold text-[#1a3b2b] hover:bg-[#ece6d9] dark:border-[#323a35] dark:bg-[#222824] dark:text-[#b8cfc0] cursor-pointer"
                >
                  Ask your first question
                </button>
              </div>
            ) : filteredSavedQuestions.length === 0 ? (
              <p className="py-6 text-center text-xs font-medium text-[#5a635c] dark:text-[#98a19a]">
                No saved questions match your search.
              </p>
            ) : (
              <div className="space-y-3">
                {filteredSavedQuestions.map((item) => {
                  const dateLabel = formatSavedTime(item.createdAt);
                  return (
                    <article
                      key={item.id}
                      className="rounded-xl border border-[#dfd9cb] bg-[#f7f4ec] px-3.5 py-3 dark:border-[#2c342f] dark:bg-[#202622] space-y-2"
                    >
                      <div className="space-y-1">
                        <h4 className="text-xs sm:text-sm font-semibold text-[#121614] dark:text-[#f0ede6] leading-snug">
                          {item.question}
                        </h4>
                        <p className="text-[11px] font-medium text-[#636c65] dark:text-[#8e9790]">
                          {getModeLabel(item.mode)}
                          {item.chapterLabel ? ` · ${item.chapterLabel}` : ''}
                          {dateLabel ? ` · ${dateLabel}` : ''}
                        </p>
                      </div>

                      <p className="whitespace-pre-line text-xs sm:text-sm leading-relaxed text-[#252c27] dark:text-[#dde1dc]">
                        {item.answer}
                      </p>

                      <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-[#e5dfd2] text-[11px] font-semibold dark:border-[#2b332e]">
                        <button
                          type="button"
                          onClick={() => speakAnswer(item.id, item.answer)}
                          className="inline-flex items-center gap-1 text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer whitespace-nowrap"
                        >
                          {speakingMsgId === item.id ? (
                            <>
                              <Square className="h-3 w-3 fill-current" />
                              Stop reading
                            </>
                          ) : (
                            <>
                              <Volume2 className="h-3.5 w-3.5" />
                              Read aloud
                            </>
                          )}
                        </button>

                        {onSaveNote && (
                          <button
                            type="button"
                            onClick={() =>
                              onSaveNote({
                                note: item.answer.slice(0, 600),
                                excerpt: item.question.slice(0, 200),
                                chapterIndex,
                              })
                            }
                            className="inline-flex items-center gap-1 text-[#49524b] hover:text-[#121614] dark:text-[#9ca59e] dark:hover:text-[#eae7e0] cursor-pointer whitespace-nowrap"
                          >
                            <BookmarkPlus className="h-3.5 w-3.5" />
                            Save note
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => handleAskAgain(item)}
                          disabled={isLoading}
                          className="inline-flex items-center gap-1 text-[#49524b] hover:text-[#121614] disabled:opacity-50 dark:text-[#9ca59e] dark:hover:text-[#eae7e0] cursor-pointer whitespace-nowrap"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Ask again
                        </button>

                        <button
                          type="button"
                          onClick={() => handleDeleteSaved(item.id)}
                          aria-label={`Delete saved question: ${item.question}`}
                          title="Delete saved question"
                          className="ml-auto inline-flex h-7 w-7 items-center justify-center rounded-md text-[#6c746d] hover:bg-[#f2e8e8] hover:text-[#9b3a3a] dark:text-[#8d968f] dark:hover:bg-[#322222] cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        ) : messages.length === 0 ? (
          <div className="space-y-3 py-1">
            {digest ? (
              <div className="rounded-lg border border-[#dfd9cb] bg-[#f7f4ec] px-3 py-2.5 text-xs leading-relaxed text-[#2d3530] dark:border-[#2c342f] dark:bg-[#202622] dark:text-[#d8ddd9]">
                <p>
                  {mode === 'before_reading' && digest.spoilerFreeTeaser
                    ? digest.spoilerFreeTeaser
                    : digest.overview}
                </p>
                <p className="mt-1.5 text-[10px] font-semibold text-[#5a635c] dark:text-[#98a19a] tabular-nums">
                  Ready in memory · {digest.characters.length} characters ·{' '}
                  {digest.chapterSummaries.length} chapter notes
                  {learnerSnap.isProcessing &&
                    learnerSnap.totalBooks > 1 &&
                    ` · Library ${learnerSnap.readyCount}/${learnerSnap.totalBooks}`}
                </p>
              </div>
            ) : (
              <p className="text-xs leading-relaxed text-[#49524b] dark:text-[#a4aba5]">
                {activeModeInfo.hint}
                {!contextMeta.hasTranscript &&
                  ' (No text transcript is attached to this file yet, so answers use its title and description.)'}
              </p>
            )}
            <div className="flex flex-wrap gap-1.5">
              {STARTER_PROMPTS[mode].map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={isLoading}
                  onClick={() => void askCompanion(prompt)}
                  className="rounded-lg border border-[#cfc8b8] bg-[#f7f4ec] px-3 py-1.5 text-left text-xs font-medium text-[#1e2620] hover:bg-[#ece6d9] disabled:opacity-50 dark:border-[#323a35] dark:bg-[#222824] dark:text-[#dfe3df] dark:hover:bg-[#2a322c] cursor-pointer"
                >
                  {prompt}
                </button>
              ))}
            </div>
            {savedQuestions.length > 0 && (
              <button
                type="button"
                onClick={() => setView('saved')}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer tabular-nums"
              >
                <History className="h-3.5 w-3.5" />
                View {savedQuestions.length} saved previous{' '}
                {savedQuestions.length === 1 ? 'question' : 'questions'}
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={
                  msg.role === 'user'
                    ? 'flex justify-end'
                    : 'flex flex-col items-start gap-1.5'
                }
              >
                {msg.role === 'user' ? (
                  <div className="max-w-[88%] rounded-xl rounded-br-sm bg-[#1a3b2b] px-3.5 py-2 text-xs sm:text-sm font-medium text-[#fcfbf8] dark:bg-[#2b4235] dark:text-[#eef3ef]">
                    {msg.text}
                  </div>
                ) : (
                  <div className="w-full rounded-xl rounded-bl-sm border border-[#dfd9cb] bg-[#f7f4ec] px-3.5 py-3 text-xs sm:text-sm leading-relaxed text-[#1d231f] dark:border-[#2c342f] dark:bg-[#202622] dark:text-[#e5e8e4]">
                    <div className="whitespace-pre-line font-normal">{msg.text}</div>
                    <div className="mt-2.5 flex flex-wrap items-center gap-3 pt-2 border-t border-[#e5dfd2] text-[11px] font-semibold dark:border-[#2b332e]">
                      <button
                        type="button"
                        onClick={() => speakAnswer(msg.id, msg.text)}
                        className="inline-flex items-center gap-1 text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer"
                      >
                        {speakingMsgId === msg.id ? (
                          <>
                            <Square className="h-3 w-3 fill-current" />
                            Stop reading
                          </>
                        ) : (
                          <>
                            <Volume2 className="h-3.5 w-3.5" />
                            Read aloud
                          </>
                        )}
                      </button>

                      {onSaveNote && (
                        <button
                          type="button"
                          onClick={() =>
                            onSaveNote({
                              note: msg.text.slice(0, 600),
                              excerpt: '',
                              chapterIndex,
                            })
                          }
                          className="inline-flex items-center gap-1 text-[#49524b] hover:text-[#121614] dark:text-[#9ca59e] dark:hover:text-[#eae7e0] cursor-pointer"
                        >
                          <BookmarkPlus className="h-3.5 w-3.5" />
                          Save note
                        </button>
                      )}

                      {msg.chapterLabel && (
                        <span className="ml-auto text-[10px] font-medium text-[#6c746d] dark:text-[#8d968f] truncate">
                          {msg.chapterLabel}
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ))}

            {isLoading && (
              <div className="inline-flex items-center gap-2 rounded-xl border border-[#dfd9cb] bg-[#f7f4ec] px-3.5 py-2.5 text-xs font-medium text-[#49524b] dark:border-[#2c342f] dark:bg-[#202622] dark:text-[#a4aba5]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                {digest ? 'Answering…' : 'Checking the book…'}
              </div>
            )}

            {!isLoading && messages.some((m) => m.role === 'assistant') && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px] font-medium text-[#5a635c] dark:text-[#98a19a]">
                <span>Saved automatically to history.</span>
                <button
                  type="button"
                  onClick={handleResetBlank}
                  className="inline-flex items-center gap-1 font-semibold text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" />
                  Start a new blank question
                </button>
              </div>
            )}
          </div>
        )}

        {error && (
          <p
            role="alert"
            className="rounded-lg border border-[#d6b3b3] bg-[#f9eded] px-3 py-2 text-xs font-medium text-[#7c2828] dark:border-[#5b3434] dark:bg-[#2c1c1c] dark:text-[#efb8b8]"
          >
            {error}
          </p>
        )}

        <div ref={scrollEndRef} />
      </div>

      {/* Input Composer */}
      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-2 pt-2.5 border-t border-[#e4dfd3] dark:border-[#262c28]"
      >
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={
            mode === 'before_reading'
              ? 'Ask before you start reading…'
              : 'Ask about a character, scene, or catch-up…'
          }
          aria-label="Ask the reading companion"
          disabled={isLoading}
          className="min-w-0 flex-1 rounded-lg border border-[#c7c0b2] bg-[#f8f5ef] px-3 py-2 text-xs sm:text-sm text-[#121614] placeholder:text-[#6f7770] focus:border-[#1a3b2b] focus:outline-none disabled:opacity-60 dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0] dark:placeholder:text-[#7c857e]"
        />
        <button
          type="submit"
          disabled={!question.trim() || isLoading}
          aria-label="Ask companion"
          className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg bg-[#1a3b2b] px-3.5 py-2 text-xs font-semibold text-[#fcfbf8] hover:bg-[#122a1e] disabled:opacity-45 dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer whitespace-nowrap"
        >
          <Send className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Ask</span>
        </button>
      </form>
    </div>
  );
}
