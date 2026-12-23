import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Loader2,
  Send,
  Square,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  Audiobook,
  Chapter,
  CompanionVoiceConfig,
  CreateBookmarkInput,
} from '../types/audiobook';
import {
  buildCompanionContext,
  clearCompanionHistory,
  loadCompanionHistory,
  saveCompanionHistory,
  type BookCompanionMessage,
  type CompanionMode,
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
  const [messages, setMessages] = useState<BookCompanionMessage[]>(() =>
    loadCompanionHistory(book.id)
  );
  const [question, setQuestion] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [autoRead, setAutoRead] = useState(false);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const blobUrlsRef = useRef<string[]>([]);
  const speechTokenRef = useRef(0);
  const activeBookIdRef = useRef(book.id);
  activeBookIdRef.current = book.id;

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

  // Stop speech if user leaves the component or starts switching books
  useEffect(() => {
    setMessages(loadCompanionHistory(book.id));
    setError(null);
    setQuestion('');
    setMode('full_book');
    stopSpeaking();
  }, [book.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    return () => stopSpeaking();
  }, [stopSpeaking]);

  useEffect(() => {
    if (messages.length > 0) {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages.length, isLoading]);

  const contextMeta = useMemo(
    () =>
      buildCompanionContext(book, chapters, mode, chapterIndex, sentenceIndex),
    [book, chapterIndex, chapters, mode, sentenceIndex]
  );

  const askCompanion = useCallback(
    async (rawQuestion: string) => {
      const trimmed = rawQuestion.trim();
      if (!trimmed || isLoading) return;

      stopSpeaking();
      setError(null);
      setQuestion('');

      const userMsg: BookCompanionMessage = {
        id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: 'user',
        text: trimmed,
        mode,
        chapterLabel: contextMeta.chapterLabel || undefined,
        createdAt: Date.now(),
      };

      const requestBookId = book.id;
      const priorTurns = messages.slice(-6).map((m) => ({
        role: m.role,
        text: m.text,
      }));
      const nextMessages = [...messages, userMsg];
      setMessages(nextMessages);
      saveCompanionHistory(requestBookId, nextMessages);
      setIsLoading(true);

      try {
        const res = await fetch('/api/book-companion', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            question: trimmed,
            mode,
            bookTitle: book.title,
            bookAuthor: book.author,
            chapterLabel: contextMeta.chapterLabel,
            hasTranscript: contextMeta.hasTranscript,
            contextText: contextMeta.contextText,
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
          mode,
          chapterLabel: contextMeta.chapterLabel || undefined,
          createdAt: Date.now(),
        };

        const finalMessages = [...nextMessages, replyMsg];
        saveCompanionHistory(requestBookId, finalMessages);

        if (activeBookIdRef.current === requestBookId) {
          setMessages(finalMessages);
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
      book.author,
      book.id,
      book.title,
      contextMeta,
      isLoading,
      messages,
      mode,
      speakAnswer,
      stopSpeaking,
    ]
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void askCompanion(question);
  };

  const handleClear = () => {
    stopSpeaking();
    clearCompanionHistory(book.id);
    setMessages([]);
    setError(null);
  };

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

          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleClear}
              aria-label="Clear companion conversation"
              title="Clear history"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#6c746d] hover:bg-[#f2e8e8] hover:text-[#9b3a3a] dark:text-[#8d968f] dark:hover:bg-[#322222] cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <div className="w-full pt-0.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[11px] font-medium text-[#636c65] dark:text-[#98a19a]">
          <span>{contextMeta.coverageLabel}</span>
          {voiceConfig?.activeVoiceLabel && (
            <span className="truncate">Voice: {voiceConfig.activeVoiceLabel}</span>
          )}
        </div>
      </div>

      {/* Scrollable Conversation Area */}
      <div
        className={`flex-1 overflow-y-auto py-3 space-y-3 ${
          compact ? 'min-h-[150px]' : 'min-h-[240px] max-h-[440px]'
        }`}
      >
        {messages.length === 0 ? (
          <div className="space-y-3 py-1">
            <p className="text-xs leading-relaxed text-[#49524b] dark:text-[#a4aba5]">
              {activeModeInfo.hint}
              {!contextMeta.hasTranscript &&
                ' (No text transcript is attached to this file yet, so answers use its title and description.)'}
            </p>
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
                Studying the book…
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
