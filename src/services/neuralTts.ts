export interface NeuralSpeechParams {
  text: string;
  profileId: string;
  rate?: number;
  pitch?: number;
}

const MAX_BLOB_CACHE_ENTRIES = 120;
const MAX_BLOCK_CACHE_ENTRIES = 24;
const REQUEST_TIMEOUT_MS = 20_000;
const BLOCK_REQUEST_TIMEOUT_MS = 28_000;
const MAX_CONCURRENT_REQUESTS = 3;
const MAX_CONCURRENT_PREFETCH = 2;
const MAX_CONCURRENT_BLOCK_REQUESTS = 2;
const MAX_CONCURRENT_BLOCK_PREFETCH = 1;
const MAX_GET_URL_LENGTH = 1400;
const RMS_WINDOW_MS = 4;
const SILENCE_RMS_THRESHOLD = 0.018; // ~ -35 dBFS: preserves soft trailing consonants while detecting real pauses
const LEAD_IN_MS = 6;
const LEAD_OUT_MS = 12;
const MAX_INTERNAL_SILENCE_MS = 140; // Mid-sentence comma/clause pauses
const TARGET_INTERNAL_SILENCE_MS = 90;
const MIN_TRIM_SAVED_MS = 10;
const MIN_REMAINING_MS = 80;
const TAIL_FADE_MS = 5;
const CROSSFADE_MS = 5;

/**
 * Natural, crisp audiobook full-stop breath scaled smoothly to reading speed.
 * (~250ms at 1.0x, ~221ms at 1.25x, ~200ms at 1.5x, ~184ms at 1.75x)
 */
export function computeNaturalSentencePauseMs(rate: number): number {
  const safeRate = Math.max(0.75, Math.min(1.85, Number.isFinite(rate) ? rate : 1.5));
  return Math.round(Math.max(165, Math.min(280, 250 / Math.pow(safeRate, 0.55))));
}

interface CachedPcmEntry {
  samples: Float32Array;
  sampleRate: number;
}

const blobCache = new Map<string, Blob>();
const pcmCache = new Map<string, CachedPcmEntry>();
const inFlightRequests = new Map<string, Promise<Blob>>();

type OfflineAudioCtor = new (
  numberOfChannels: number,
  length: number,
  sampleRate: number
) => OfflineAudioContext;

let cachedDecodeCtx: OfflineAudioContext | null = null;

function createFreshDecodeContext(): OfflineAudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = (
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext?: OfflineAudioCtor })
      .webkitOfflineAudioContext
  ) as OfflineAudioCtor | undefined;
  if (!Ctor) return null;
  try {
    return new Ctor(1, 1, 24000);
  } catch {
    return null;
  }
}

function getDecodeContext(): OfflineAudioContext | null {
  if (cachedDecodeCtx) return cachedDecodeCtx;
  cachedDecodeCtx = createFreshDecodeContext();
  return cachedDecodeCtx;
}

let cachedAudioDecodeCtx: AudioContext | null = null;

function getFallbackAudioDecodeContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (cachedAudioDecodeCtx && cachedAudioDecodeCtx.state !== 'closed') {
    return cachedAudioDecodeCtx;
  }
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    cachedAudioDecodeCtx = new Ctor();
    return cachedAudioDecodeCtx;
  } catch {
    return null;
  }
}

function decodeWithContext(
  ctx: BaseAudioContext,
  arrayBuffer: ArrayBuffer
): Promise<AudioBuffer> {
  return new Promise<AudioBuffer>((resolve, reject) => {
    try {
      const maybePromise = ctx.decodeAudioData(
        arrayBuffer,
        (buf) => resolve(buf),
        (err) => reject(err ?? new Error('decodeAudioData failed'))
      );
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(resolve, reject);
      }
    } catch (err) {
      reject(err);
    }
  });
}

async function decodeAudioBufferSafe(arrayBuffer: ArrayBuffer): Promise<AudioBuffer | null> {
  const ctx = getDecodeContext();
  if (ctx) {
    try {
      return await decodeWithContext(ctx, arrayBuffer.slice(0));
    } catch {
      cachedDecodeCtx = null;
    }
  }
  const fresh = createFreshDecodeContext();
  if (fresh) {
    try {
      const buf = await decodeWithContext(fresh, arrayBuffer.slice(0));
      cachedDecodeCtx = fresh;
      return buf;
    } catch {
      // Fall through to AudioContext fallback (handles picky mobile Safari/WebKit builds)
    }
  }
  const fallbackCtx = getFallbackAudioDecodeContext();
  if (!fallbackCtx) return null;
  try {
    return await decodeWithContext(fallbackCtx, arrayBuffer.slice(0));
  } catch {
    return null;
  }
}

function encodeMonoWav16(samples: Float32Array, sampleRate: number): Blob {
  const frameCount = Math.max(1, samples.length);
  const fadeSamples = Math.min(frameCount, Math.round((TAIL_FADE_MS / 1000) * sampleRate));
  const dataLength = frameCount * 2;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataLength, true);

  let offset = 44;
  for (let i = 0; i < frameCount; i++) {
    let s = samples[i];
    const fromEnd = frameCount - 1 - i;
    if (fadeSamples > 0 && fromEnd < fadeSamples) {
      s *= fromEnd / fadeSamples;
    }
    if (s > 1) s = 1;
    else if (s < -1) s = -1;
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

interface CompactionOptions {
  maxInternalSilenceMs?: number;
  targetInternalSilenceMs?: number;
  sentenceBreakOffsetsMs?: number[];
  maxSentenceSilenceMs?: number;
  targetSentenceSilenceMs?: number;
  heuristicSentenceGapMs?: number;
}

interface CompactionWithMapResult {
  samples: Float32Array;
  durationSec: number;
  remapMs: (rawMs: number) => number;
}

function compactSpeechSamplesWithMap(
  mono: Float32Array,
  sampleRate: number,
  opts?: CompactionOptions
): CompactionWithMapResult | null {
  const totalFrames = mono.length;
  const winSize = Math.max(16, Math.round((RMS_WINDOW_MS / 1000) * sampleRate));
  const numWins = Math.ceil(totalFrames / winSize);
  if (numWins < 4) return null;

  const isLoud = new Uint8Array(numWins);
  const thresholdSq = SILENCE_RMS_THRESHOLD * SILENCE_RMS_THRESHOLD;
  let firstLoudWin = -1;
  let lastLoudWin = -1;

  for (let w = 0; w < numWins; w++) {
    const start = w * winSize;
    const end = Math.min(totalFrames, start + winSize);
    let sumSq = 0;
    for (let i = start; i < end; i++) {
      sumSq += mono[i] * mono[i];
    }
    const meanSq = sumSq / Math.max(1, end - start);
    if (meanSq >= thresholdSq) {
      isLoud[w] = 1;
      if (firstLoudWin < 0) firstLoudWin = w;
      lastLoudWin = w;
    }
  }

  if (firstLoudWin < 0) return null;

  const leadInSamples = Math.round((LEAD_IN_MS / 1000) * sampleRate);
  const leadOutSamples = Math.round((LEAD_OUT_MS / 1000) * sampleRate);
  const startSample = Math.max(0, firstLoudWin * winSize - leadInSamples);
  const endSample = Math.min(totalFrames, (lastLoudWin + 1) * winSize + leadOutSamples);

  const maxCommaSilenceMs = opts?.maxInternalSilenceMs ?? MAX_INTERNAL_SILENCE_MS;
  const targetCommaSilenceMs = opts?.targetInternalSilenceMs ?? TARGET_INTERNAL_SILENCE_MS;
  const hasSentenceTargets =
    Number.isFinite(opts?.targetSentenceSilenceMs) && (opts?.targetSentenceSilenceMs as number) > 0;
  const targetSentenceMs = hasSentenceTargets
    ? (opts?.targetSentenceSilenceMs as number)
    : targetCommaSilenceMs;
  const maxSentenceMs = hasSentenceTargets
    ? Math.max(targetSentenceMs, opts?.maxSentenceSilenceMs ?? targetSentenceMs + 35)
    : maxCommaSilenceMs;
  const heuristicSentenceGapMs = opts?.heuristicSentenceGapMs ?? 220;
  const sentenceBreakOffsetsMs = opts?.sentenceBreakOffsetsMs ?? [];

  // First collect all internal silent runs inside [firstLoudWin, lastLoudWin]
  interface SilentRun {
    runStart: number;
    runEnd: number;
    gapStart: number;
    gapEnd: number;
    gapStartMs: number;
    gapEndMs: number;
    durationMs: number;
  }
  const silentRuns: SilentRun[] = [];
  let scan = firstLoudWin;
  while (scan <= lastLoudWin) {
    if (isLoud[scan]) {
      scan++;
      continue;
    }
    const runStart = scan;
    while (scan <= lastLoudWin && !isLoud[scan]) scan++;
    const gapStart = Math.max(startSample, runStart * winSize);
    const gapEnd = Math.min(endSample, scan * winSize);
    const gapStartMs = (gapStart / sampleRate) * 1000;
    const gapEndMs = (gapEnd / sampleRate) * 1000;
    silentRuns.push({
      runStart,
      runEnd: scan,
      gapStart,
      gapEnd,
      gapStartMs,
      gapEndMs,
      durationMs: Math.max(0, gapEndMs - gapStartMs),
    });
  }

  // Match each SentenceBoundary break to its best nearby silence run so nearby commas
  // do not accidentally inherit a full-stop pause.
  const sentenceRunIndices = new Set<number>();
  if (hasSentenceTargets && sentenceBreakOffsetsMs.length > 0) {
    for (const brk of sentenceBreakOffsetsMs) {
      let bestIdx = -1;
      let bestScore = Infinity;
      for (let i = 0; i < silentRuns.length; i++) {
        const run = silentRuns[i];
        // Ignore tiny consonant closures (< 65ms) when matching a sentence break
        if (run.durationMs < 65) continue;
        if (brk < run.gapStartMs - 360 || brk > run.gapEndMs + 360) continue;
        const dist =
          brk >= run.gapStartMs && brk <= run.gapEndMs
            ? 0
            : Math.min(Math.abs(brk - run.gapStartMs), Math.abs(brk - run.gapEndMs));
        // Favor the closest real pause, lightly preferring longer pauses on ties
        const score = dist - Math.min(run.durationMs, 350) * 0.45;
        if (score < bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }
      if (bestIdx >= 0) {
        sentenceRunIndices.add(bestIdx);
      }
    }
  }

  // Build compacted ranges inside [startSample, endSample]
  const ranges: Array<[number, number]> = [];
  let cursor = startSample;
  for (let i = 0; i < silentRuns.length; i++) {
    const run = silentRuns[i];
    const isSentenceBreak =
      hasSentenceTargets &&
      (sentenceBreakOffsetsMs.length > 0
        ? sentenceRunIndices.has(i) || run.durationMs >= 350
        : run.durationMs >= heuristicSentenceGapMs);

    const maxMs = isSentenceBreak ? maxSentenceMs : maxCommaSilenceMs;
    const targetMs = isSentenceBreak ? targetSentenceMs : targetCommaSilenceMs;
    const maxSilentWins = Math.max(1, Math.round(maxMs / RMS_WINDOW_MS));
    const runLen = run.runEnd - run.runStart;

    if (runLen > maxSilentWins) {
      const keepSilentSamples = Math.max(0, Math.round((targetMs / 1000) * sampleRate));
      const keepHead = Math.floor(keepSilentSamples / 2);
      const keepTail = keepSilentSamples - keepHead;
      const gapStart = Math.max(cursor, run.gapStart);
      const gapEnd = Math.min(endSample, run.gapEnd);
      const cutStart = gapStart + keepHead;
      const cutEnd = gapEnd - keepTail;
      if (cutEnd > cutStart) {
        if (cutStart > cursor) ranges.push([cursor, cutStart]);
        cursor = cutEnd;
      }
    }
  }
  if (endSample > cursor) ranges.push([cursor, endSample]);

  if (ranges.length === 0) return null;

  const outStarts: number[] = new Array(ranges.length);
  let outLen = 0;
  for (let r = 0; r < ranges.length; r++) {
    outStarts[r] = outLen;
    outLen += ranges[r][1] - ranges[r][0];
  }

  const savedMs = ((totalFrames - outLen) / sampleRate) * 1000;
  const remainingMs = (outLen / sampleRate) * 1000;
  if (savedMs < MIN_TRIM_SAVED_MS || remainingMs < MIN_REMAINING_MS) {
    return null;
  }

  const out = new Float32Array(outLen);
  const crossSamples = Math.min(Math.round((CROSSFADE_MS / 1000) * sampleRate), 120);
  let writePos = 0;
  for (let r = 0; r < ranges.length; r++) {
    const [s, e] = ranges[r];
    const len = e - s;
    out.set(mono.subarray(s, e), writePos);
    if (r > 0 && crossSamples > 0) {
      const fade = Math.min(crossSamples, len);
      for (let i = 0; i < fade; i++) {
        out[writePos + i] *= i / fade;
      }
    }
    if (r < ranges.length - 1 && crossSamples > 0) {
      const fade = Math.min(crossSamples, len);
      for (let i = 0; i < fade; i++) {
        out[writePos + len - 1 - i] *= i / fade;
      }
    }
    writePos += len;
  }

  const remapMs = (rawMs: number): number => {
    const rawSample = Math.max(0, (rawMs / 1000) * sampleRate);
    if (rawSample <= ranges[0][0]) return 0;
    const lastIdx = ranges.length - 1;
    if (rawSample >= ranges[lastIdx][1]) return outLen / sampleRate;
    for (let r = 0; r < ranges.length; r++) {
      const [s, e] = ranges[r];
      if (rawSample <= e) {
        if (rawSample < s) {
          return outStarts[r] / sampleRate;
        }
        return (outStarts[r] + (rawSample - s)) / sampleRate;
      }
    }
    return outLen / sampleRate;
  };

  return {
    samples: out,
    durationSec: outLen / sampleRate,
    remapMs,
  };
}

function compactSpeechSamples(
  mono: Float32Array,
  sampleRate: number,
  opts?: CompactionOptions
): Float32Array | null {
  return compactSpeechSamplesWithMap(mono, sampleRate, opts)?.samples ?? null;
}

function decodeAudioBufferToMono(decoded: AudioBuffer): Float32Array {
  if (decoded.numberOfChannels === 1) {
    return new Float32Array(decoded.getChannelData(0));
  }
  const mono = new Float32Array(decoded.length);
  for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
    const data = decoded.getChannelData(ch);
    for (let i = 0; i < decoded.length; i++) {
      mono[i] += data[i];
    }
  }
  const inv = 1 / decoded.numberOfChannels;
  for (let i = 0; i < decoded.length; i++) {
    mono[i] *= inv;
  }
  return mono;
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function trimSpeechSilence(
  rawBlob: Blob
): Promise<{ blob: Blob; pcm: CachedPcmEntry | null }> {
  try {
    const arrayBuffer = await rawBlob.arrayBuffer();
    if (arrayBuffer.byteLength < 128) return { blob: rawBlob, pcm: null };
    const decoded = await decodeAudioBufferSafe(arrayBuffer);
    if (!decoded || decoded.length < 100 || decoded.sampleRate <= 0) {
      return { blob: rawBlob, pcm: null };
    }

    const mono = decodeAudioBufferToMono(decoded);
    const compacted = compactSpeechSamples(mono, decoded.sampleRate, {
      maxInternalSilenceMs: 170,
      targetInternalSilenceMs: 110,
      maxSentenceSilenceMs: 260,
      targetSentenceSilenceMs: 220,
      heuristicSentenceGapMs: 220,
    });
    if (!compacted) {
      return {
        blob: rawBlob,
        pcm: { samples: mono, sampleRate: decoded.sampleRate },
      };
    }
    return {
      blob: encodeMonoWav16(compacted, decoded.sampleRate),
      pcm: { samples: compacted, sampleRate: decoded.sampleRate },
    };
  } catch {
    return { blob: rawBlob, pcm: null };
  }
}

function normalizeSpeechParams(params: NeuralSpeechParams) {
  const text = params.text.replace(/\s+/g, ' ').trim().slice(0, 1800);
  const profileId = (params.profileId || 'clara-us').trim() || 'clara-us';
  const rate = Math.max(
    0.6,
    Math.min(2.0, Number.isFinite(params.rate) ? (params.rate as number) : 1.5)
  );
  const pitch = Math.max(
    0.7,
    Math.min(1.35, Number.isFinite(params.pitch) ? (params.pitch as number) : 1.0)
  );
  const cacheKey = `${profileId}|${rate.toFixed(2)}|${pitch.toFixed(2)}|${text}`;
  return { text, profileId, rate, pitch, cacheKey };
}

export function getCachedNeuralSpeechBlob(params: NeuralSpeechParams): Blob | null {
  const normalized = normalizeSpeechParams(params);
  if (!normalized.text) return null;
  const cached = blobCache.get(normalized.cacheKey);
  if (!cached) return null;
  blobCache.delete(normalized.cacheKey);
  blobCache.set(normalized.cacheKey, cached);
  const pcm = pcmCache.get(normalized.cacheKey);
  if (pcm) {
    pcmCache.delete(normalized.cacheKey);
    pcmCache.set(normalized.cacheKey, pcm);
  }
  return cached;
}

export function getCachedNeuralSpeechPcm(params: NeuralSpeechParams): CachedPcmEntry | null {
  const normalized = normalizeSpeechParams(params);
  if (!normalized.text) return null;
  const cached = pcmCache.get(normalized.cacheKey);
  if (!cached) return null;
  pcmCache.delete(normalized.cacheKey);
  pcmCache.set(normalized.cacheKey, cached);
  return cached;
}

export interface StitchSegmentInput {
  samples: Float32Array;
  sampleRate: number;
  gapAfterMs: number;
}

export interface StitchedSpeechResult {
  blob: Blob;
  segments: Array<{ startSec: number; endSec: number }>;
  totalDurationSec: number;
}

export function stitchNeuralSpeechSegments(
  inputs: StitchSegmentInput[]
): StitchedSpeechResult | null {
  if (inputs.length === 0) return null;
  const sampleRate = inputs[0].sampleRate;
  if (sampleRate <= 0) return null;

  let totalFrames = 0;
  const segments: Array<{ startSec: number; endSec: number }> = [];
  const gapFramesList: number[] = [];

  for (let i = 0; i < inputs.length; i++) {
    const item = inputs[i];
    if (item.sampleRate !== sampleRate || item.samples.length === 0) return null;
    const startSec = totalFrames / sampleRate;
    totalFrames += item.samples.length;
    const endSec = totalFrames / sampleRate;
    segments.push({ startSec, endSec });

    const gapFrames =
      i < inputs.length - 1
        ? Math.max(0, Math.round((Math.max(0, item.gapAfterMs) / 1000) * sampleRate))
        : 0;
    gapFramesList.push(gapFrames);
    totalFrames += gapFrames;
  }

  if (totalFrames <= 0) return null;

  const dataLength = totalFrames * 2;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataLength, true);

  const edgeFadeSamples = Math.min(96, Math.round((TAIL_FADE_MS / 1000) * sampleRate));
  let byteOffset = 44;

  for (let i = 0; i < inputs.length; i++) {
    const samples = inputs[i].samples;
    const len = samples.length;
    const fadeLen = Math.min(edgeFadeSamples, Math.floor(len / 4));
    for (let j = 0; j < len; j++) {
      let s = samples[j];
      if (fadeLen > 0) {
        if (j < fadeLen) s *= j / fadeLen;
        else if (len - 1 - j < fadeLen) s *= (len - 1 - j) / fadeLen;
      }
      if (s > 1) s = 1;
      else if (s < -1) s = -1;
      view.setInt16(byteOffset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      byteOffset += 2;
    }
    const gapFrames = gapFramesList[i];
    if (gapFrames > 0) {
      // ArrayBuffer is zero-initialized, so advancing byteOffset leaves clean digital silence
      byteOffset += gapFrames * 2;
    }
  }

  return {
    blob: new Blob([buffer], { type: 'audio/wav' }),
    segments,
    totalDurationSec: totalFrames / sampleRate,
  };
}

function storeBlobCache(key: string, blob: Blob, pcm: CachedPcmEntry | null): void {
  if (blobCache.has(key)) {
    blobCache.delete(key);
  }
  blobCache.set(key, blob);
  if (pcm) {
    if (pcmCache.has(key)) pcmCache.delete(key);
    pcmCache.set(key, pcm);
  }
  while (blobCache.size > MAX_BLOB_CACHE_ENTRIES) {
    const oldest = blobCache.keys().next().value;
    if (oldest === undefined) break;
    blobCache.delete(oldest);
    pcmCache.delete(oldest);
  }
}

function createAbortError(): DOMException {
  return new DOMException('Aborted', 'AbortError');
}

function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(createAbortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(createAbortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

type NormalizedSpeechParams = ReturnType<typeof normalizeSpeechParams>;
type QueuePriority = 'high' | 'prefetch';

interface QueuedSpeechTask {
  params: NormalizedSpeechParams;
  priority: QueuePriority;
  promise: Promise<Blob>;
  resolve: (blob: Blob) => void;
  reject: (err: unknown) => void;
  cancelled: boolean;
}

const pendingQueue: QueuedSpeechTask[] = [];
const queuedByKey = new Map<string, QueuedSpeechTask>();
let activeTotalRequests = 0;
let activePrefetchRequests = 0;

function isTransientHttpStatus(status: number): boolean {
  return status === 429 || status === 502 || status === 503 || status === 504 || status === 520 || status === 522 || status === 524;
}

function buildSpeakRequest(
  params: NormalizedSpeechParams
): { url: string; init: RequestInit } {
  const qs = new URLSearchParams({
    text: params.text,
    profileId: params.profileId,
    rate: String(params.rate),
    pitch: String(params.pitch),
  }).toString();
  const getUrl = `/api/free-tts/speak?${qs}`;
  if (getUrl.length <= MAX_GET_URL_LENGTH) {
    return {
      url: getUrl,
      init: { method: 'GET' },
    };
  }
  return {
    url: '/api/free-tts/speak',
    init: {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        text: params.text,
        profileId: params.profileId,
        rate: params.rate,
        pitch: params.pitch,
      }),
    },
  };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window !== 'undefined') window.setTimeout(resolve, ms);
    else setTimeout(resolve, ms);
  });
}

async function fetchAndTrimNeuralSpeech(params: NormalizedSpeechParams): Promise<Blob> {
  const maxAttempts = 2;
  let lastErr: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (attempt > 1) {
      await delay(250);
    }

    const controller = new AbortController();
    const timeoutId =
      typeof window !== 'undefined'
        ? window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
        : setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const { url, init } = buildSpeakRequest(params);
      const res = await fetch(url, {
        ...init,
        signal: controller.signal,
      });

      if (!res.ok) {
        let msg = 'Could not load neural voice audio.';
        try {
          const data = (await res.json()) as { error?: string };
          if (typeof data?.error === 'string' && data.error.trim()) {
            msg = data.error.trim();
          }
        } catch {
          // Ignore JSON parse failure
        }
        const err = new Error(msg);
        if (attempt < maxAttempts && isTransientHttpStatus(res.status)) {
          lastErr = err;
          continue;
        }
        throw err;
      }

      const rawBlob = await res.blob();
      if (!rawBlob || rawBlob.size < 64) {
        const err = new Error('Voice audio returned empty data.');
        if (attempt < maxAttempts) {
          lastErr = err;
          continue;
        }
        throw err;
      }

      // Trim hidden Edge TTS leading/trailing silence so sentences flow straight through
      const { blob, pcm } = await trimSpeechSilence(rawBlob);
      storeBlobCache(params.cacheKey, blob, pcm);
      return blob;
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts) {
        continue;
      }
      throw err;
    } finally {
      if (typeof window !== 'undefined') window.clearTimeout(timeoutId);
      else clearTimeout(timeoutId);
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error('Could not load neural voice audio.');
}

function drainSpeechQueue(): void {
  while (activeTotalRequests < MAX_CONCURRENT_REQUESTS && pendingQueue.length > 0) {
    // Always prioritize foreground requests over background prefetches
    let nextIdx = pendingQueue.findIndex((item) => item.priority === 'high');
    if (nextIdx === -1) {
      if (activePrefetchRequests >= MAX_CONCURRENT_PREFETCH) break;
      nextIdx = 0;
    }

    const task = pendingQueue.splice(nextIdx, 1)[0];
    queuedByKey.delete(task.params.cacheKey);
    if (task.cancelled) continue;

    const cached = blobCache.get(task.params.cacheKey);
    if (cached) {
      blobCache.delete(task.params.cacheKey);
      blobCache.set(task.params.cacheKey, cached);
      task.resolve(cached);
      continue;
    }

    const isPrefetch = task.priority === 'prefetch';
    activeTotalRequests += 1;
    if (isPrefetch) activePrefetchRequests += 1;

    const execution = fetchAndTrimNeuralSpeech(task.params).finally(() => {
      activeTotalRequests = Math.max(0, activeTotalRequests - 1);
      if (isPrefetch) activePrefetchRequests = Math.max(0, activePrefetchRequests - 1);
      inFlightRequests.delete(task.params.cacheKey);
      drainSpeechQueue();
    });

    inFlightRequests.set(task.params.cacheKey, execution);
    execution.then(task.resolve, task.reject);
  }
}

function enqueueSpeechRequest(
  params: NormalizedSpeechParams,
  priority: QueuePriority
): Promise<Blob> {
  const cached = blobCache.get(params.cacheKey);
  if (cached) {
    blobCache.delete(params.cacheKey);
    blobCache.set(params.cacheKey, cached);
    return Promise.resolve(cached);
  }

  const existing = inFlightRequests.get(params.cacheKey);
  if (existing) {
    return existing;
  }

  const queued = queuedByKey.get(params.cacheKey);
  if (queued) {
    if (priority === 'high' && queued.priority === 'prefetch') {
      queued.priority = 'high';
      const idx = pendingQueue.indexOf(queued);
      if (idx > 0) {
        pendingQueue.splice(idx, 1);
        pendingQueue.unshift(queued);
      }
      drainSpeechQueue();
    }
    return queued.promise;
  }

  let resolveFn!: (blob: Blob) => void;
  let rejectFn!: (err: unknown) => void;
  const promise = new Promise<Blob>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });

  const entry: QueuedSpeechTask = {
    params,
    priority,
    promise,
    resolve: resolveFn,
    reject: rejectFn,
    cancelled: false,
  };

  queuedByKey.set(params.cacheKey, entry);
  if (priority === 'high') {
    pendingQueue.unshift(entry);
  } else {
    pendingQueue.push(entry);
  }

  drainSpeechQueue();
  return promise;
}

export function clearPendingNeuralPrefetches(): void {
  for (let i = pendingQueue.length - 1; i >= 0; i--) {
    const task = pendingQueue[i];
    if (task.priority === 'prefetch') {
      task.cancelled = true;
      queuedByKey.delete(task.params.cacheKey);
      pendingQueue.splice(i, 1);
      task.reject(createAbortError());
    }
  }
}

export async function fetchNeuralSpeechBlob(
  params: NeuralSpeechParams,
  signal?: AbortSignal
): Promise<Blob> {
  const normalized = normalizeSpeechParams(params);
  if (!normalized.text) {
    throw new Error('No text provided to speak.');
  }
  return raceWithAbort(enqueueSpeechRequest(normalized, 'high'), signal);
}

export function prefetchNeuralSpeech(params: NeuralSpeechParams): void {
  const normalized = normalizeSpeechParams(params);
  if (!normalized.text) return;
  if (
    blobCache.has(normalized.cacheKey) ||
    inFlightRequests.has(normalized.cacheKey) ||
    queuedByKey.has(normalized.cacheKey)
  ) {
    return;
  }
  void enqueueSpeechRequest(normalized, 'prefetch').catch(() => {
    // Best-effort background warmup only
  });
}

// =============================================================================
// Continuous multi-sentence block synthesis (/api/free-tts/speak-block)
// Synthesizes a multi-sentence block in one human prosodic stream, trims
// bloated dead air while preserving natural full-stop and comma breaths, and
// remaps SentenceBoundary timings.
// =============================================================================

export interface NeuralSpeechBlockParams {
  text: string;
  profileId: string;
  rate?: number;
  pitch?: number;
  sentencePauseMs?: number;
}

export interface NeuralSpeechBlockResult {
  blob: Blob;
  durationSec: number;
  segments: Array<{ startSec: number; endSec: number }>;
  boundaryCount: number;
}

interface NormalizedBlockParams {
  text: string;
  profileId: string;
  rate: number;
  pitch: number;
  sentencePauseMs: number;
  cacheKey: string;
}

function normalizeBlockParams(params: NeuralSpeechBlockParams): NormalizedBlockParams {
  const text = params.text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1600);
  const profileId = (params.profileId || 'clara-us').trim() || 'clara-us';
  const rate = Math.max(
    0.6,
    Math.min(2.0, Number.isFinite(params.rate) ? (params.rate as number) : 1.5)
  );
  const pitch = Math.max(
    0.7,
    Math.min(1.35, Number.isFinite(params.pitch) ? (params.pitch as number) : 1.0)
  );
  const sentencePauseMs = Math.max(
    0,
    Math.min(800, Number.isFinite(params.sentencePauseMs) ? Math.round(params.sentencePauseMs as number) : 0)
  );
  const cacheKey = `blk|${profileId}|${rate.toFixed(2)}|${pitch.toFixed(2)}|${sentencePauseMs}|${text}`;
  return { text, profileId, rate, pitch, sentencePauseMs, cacheKey };
}

const blockCache = new Map<string, NeuralSpeechBlockResult>();
const blockInFlight = new Map<string, Promise<NeuralSpeechBlockResult>>();

interface QueuedBlockTask {
  params: NormalizedBlockParams;
  priority: QueuePriority;
  promise: Promise<NeuralSpeechBlockResult>;
  resolve: (result: NeuralSpeechBlockResult) => void;
  reject: (err: unknown) => void;
  cancelled: boolean;
}

const pendingBlockQueue: QueuedBlockTask[] = [];
const queuedBlockByKey = new Map<string, QueuedBlockTask>();
let activeTotalBlockRequests = 0;
let activePrefetchBlockRequests = 0;

function storeBlockCache(key: string, result: NeuralSpeechBlockResult): void {
  if (blockCache.has(key)) blockCache.delete(key);
  blockCache.set(key, result);
  while (blockCache.size > MAX_BLOCK_CACHE_ENTRIES) {
    const oldest = blockCache.keys().next().value;
    if (oldest === undefined) break;
    blockCache.delete(oldest);
  }
}

export function getCachedNeuralSpeechBlock(
  params: NeuralSpeechBlockParams
): NeuralSpeechBlockResult | null {
  const normalized = normalizeBlockParams(params);
  if (!normalized.text) return null;
  const cached = blockCache.get(normalized.cacheKey);
  if (!cached) return null;
  blockCache.delete(normalized.cacheKey);
  blockCache.set(normalized.cacheKey, cached);
  return cached;
}

function buildFallbackSegmentsFromBoundaries(
  boundaries: Array<[number, number]>,
  durationSec: number
): Array<{ startSec: number; endSec: number }> {
  if (boundaries.length === 0) return [];
  const segs: Array<{ startSec: number; endSec: number }> = [];
  for (let i = 0; i < boundaries.length; i++) {
    const [offsetMs, durMs] = boundaries[i];
    const startSec = Math.max(0, offsetMs / 1000);
    const rawEnd = Math.max(startSec + 0.04, (offsetMs + Math.max(0, durMs)) / 1000);
    const endSec = durationSec > 0 ? Math.min(durationSec, rawEnd) : rawEnd;
    segs.push({ startSec, endSec });
  }
  return segs;
}

async function processBlockPayload(
  audioBase64: string,
  contentType: string,
  rawBoundaries: unknown,
  sentencePauseMs: number,
  rate = 1.5
): Promise<NeuralSpeechBlockResult> {
  const boundaries: Array<[number, number]> = [];
  if (Array.isArray(rawBoundaries)) {
    for (const item of rawBoundaries) {
      if (
        Array.isArray(item) &&
        item.length >= 2 &&
        Number.isFinite(Number(item[0])) &&
        Number.isFinite(Number(item[1]))
      ) {
        boundaries.push([Math.max(0, Number(item[0])), Math.max(0, Number(item[1]))]);
      }
    }
  }

  const audioBuffer = base64ToArrayBuffer(audioBase64);
  const rawBlob = new Blob([audioBuffer], { type: contentType || 'audio/mpeg' });
  const rawEstimatedDurSec =
    boundaries.length > 0
      ? Math.max(
          0.1,
          (boundaries[boundaries.length - 1][0] + boundaries[boundaries.length - 1][1]) / 1000
        )
      : 0;

  try {
    const decoded = await decodeAudioBufferSafe(audioBuffer);
    if (!decoded || decoded.length < 100 || decoded.sampleRate <= 0) {
      return {
        blob: rawBlob,
        durationSec: rawEstimatedDurSec,
        segments: buildFallbackSegmentsFromBoundaries(boundaries, rawEstimatedDurSec),
        boundaryCount: boundaries.length,
      };
    }

    const mono = decodeAudioBufferToMono(decoded);
    const naturalSentenceMs = computeNaturalSentencePauseMs(rate);
    const targetSentenceSilenceMs =
      sentencePauseMs > 0 ? Math.max(100, sentencePauseMs) : naturalSentenceMs;
    const maxSentenceSilenceMs = targetSentenceSilenceMs + 35;
    const sentenceBreakOffsetsMs = boundaries.slice(1).map((b) => b[0]);

    const compacted = compactSpeechSamplesWithMap(mono, decoded.sampleRate, {
      maxInternalSilenceMs: MAX_INTERNAL_SILENCE_MS,
      targetInternalSilenceMs: TARGET_INTERNAL_SILENCE_MS,
      sentenceBreakOffsetsMs,
      maxSentenceSilenceMs,
      targetSentenceSilenceMs,
      heuristicSentenceGapMs: 220,
    });

    if (!compacted) {
      const durationSec = decoded.length / decoded.sampleRate;
      return {
        blob: rawBlob,
        durationSec,
        segments: buildFallbackSegmentsFromBoundaries(boundaries, durationSec),
        boundaryCount: boundaries.length,
      };
    }

    const wavBlob = encodeMonoWav16(compacted.samples, decoded.sampleRate);
    const segments: Array<{ startSec: number; endSec: number }> = [];
    for (let i = 0; i < boundaries.length; i++) {
      const [offsetMs, durMs] = boundaries[i];
      const startSec = Math.max(0, Math.min(compacted.durationSec, compacted.remapMs(offsetMs)));
      const nextOffsetMs = i + 1 < boundaries.length ? boundaries[i + 1][0] : offsetMs + durMs;
      const mappedEnd = compacted.remapMs(Math.max(offsetMs + durMs, nextOffsetMs));
      const endSec = Math.max(startSec + 0.04, Math.min(compacted.durationSec, mappedEnd));
      segments.push({ startSec, endSec });
    }

    return {
      blob: wavBlob,
      durationSec: compacted.durationSec,
      segments,
      boundaryCount: boundaries.length,
    };
  } catch {
    return {
      blob: rawBlob,
      durationSec: rawEstimatedDurSec,
      segments: buildFallbackSegmentsFromBoundaries(boundaries, rawEstimatedDurSec),
      boundaryCount: boundaries.length,
    };
  }
}

async function fetchAndCompactSpeechBlock(
  params: NormalizedBlockParams
): Promise<NeuralSpeechBlockResult> {
  const maxAttempts = 2;
  let lastErr: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (attempt > 1) {
      await delay(280);
    }

    const controller = new AbortController();
    const timeoutId =
      typeof window !== 'undefined'
        ? window.setTimeout(() => controller.abort(), BLOCK_REQUEST_TIMEOUT_MS)
        : setTimeout(() => controller.abort(), BLOCK_REQUEST_TIMEOUT_MS);

    try {
      const res = await fetch('/api/free-tts/speak-block', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          text: params.text,
          profileId: params.profileId,
          rate: params.rate,
          pitch: params.pitch,
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        let msg = 'Could not load neural voice audio.';
        try {
          const data = (await res.json()) as { error?: string; detail?: string };
          if (typeof data?.error === 'string' && data.error.trim()) {
            msg = data.error.trim();
          }
          if (typeof data?.detail === 'string' && data.detail.trim()) {
            console.warn('[neuralTts] block synthesis detail:', data.detail.trim());
          }
        } catch {
          // Ignore JSON parse failure
        }
        const err = new Error(msg);
        if (attempt < maxAttempts && isTransientHttpStatus(res.status)) {
          lastErr = err;
          continue;
        }
        throw err;
      }

      const payload = (await res.json()) as {
        audioBase64?: string;
        contentType?: string;
        boundaries?: unknown;
      };

      if (!payload || typeof payload.audioBase64 !== 'string' || payload.audioBase64.length < 64) {
        const err = new Error('Voice audio returned empty data.');
        if (attempt < maxAttempts) {
          lastErr = err;
          continue;
        }
        throw err;
      }

      const result = await processBlockPayload(
        payload.audioBase64,
        payload.contentType || 'audio/mpeg',
        payload.boundaries,
        params.sentencePauseMs,
        params.rate
      );
      storeBlockCache(params.cacheKey, result);
      return result;
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts) {
        continue;
      }
      throw err;
    } finally {
      if (typeof window !== 'undefined') window.clearTimeout(timeoutId);
      else clearTimeout(timeoutId);
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error('Could not load neural voice audio.');
}

function drainBlockQueue(): void {
  while (activeTotalBlockRequests < MAX_CONCURRENT_BLOCK_REQUESTS && pendingBlockQueue.length > 0) {
    let nextIdx = pendingBlockQueue.findIndex((item) => item.priority === 'high');
    if (nextIdx === -1) {
      if (activePrefetchBlockRequests >= MAX_CONCURRENT_BLOCK_PREFETCH) break;
      nextIdx = 0;
    }

    const task = pendingBlockQueue.splice(nextIdx, 1)[0];
    queuedBlockByKey.delete(task.params.cacheKey);
    if (task.cancelled) continue;

    const cached = blockCache.get(task.params.cacheKey);
    if (cached) {
      blockCache.delete(task.params.cacheKey);
      blockCache.set(task.params.cacheKey, cached);
      task.resolve(cached);
      continue;
    }

    const isPrefetch = task.priority === 'prefetch';
    activeTotalBlockRequests += 1;
    if (isPrefetch) activePrefetchBlockRequests += 1;

    const execution = fetchAndCompactSpeechBlock(task.params).finally(() => {
      activeTotalBlockRequests = Math.max(0, activeTotalBlockRequests - 1);
      if (isPrefetch) activePrefetchBlockRequests = Math.max(0, activePrefetchBlockRequests - 1);
      blockInFlight.delete(task.params.cacheKey);
      drainBlockQueue();
    });

    blockInFlight.set(task.params.cacheKey, execution);
    execution.then(task.resolve, task.reject);
  }
}

function enqueueBlockRequest(
  params: NormalizedBlockParams,
  priority: QueuePriority
): Promise<NeuralSpeechBlockResult> {
  const cached = blockCache.get(params.cacheKey);
  if (cached) {
    blockCache.delete(params.cacheKey);
    blockCache.set(params.cacheKey, cached);
    return Promise.resolve(cached);
  }

  const existing = blockInFlight.get(params.cacheKey);
  if (existing) {
    return existing;
  }

  const queued = queuedBlockByKey.get(params.cacheKey);
  if (queued) {
    if (priority === 'high' && queued.priority === 'prefetch') {
      queued.priority = 'high';
      const idx = pendingBlockQueue.indexOf(queued);
      if (idx > 0) {
        pendingBlockQueue.splice(idx, 1);
        pendingBlockQueue.unshift(queued);
      }
      drainBlockQueue();
    }
    return queued.promise;
  }

  let resolveFn!: (result: NeuralSpeechBlockResult) => void;
  let rejectFn!: (err: unknown) => void;
  const promise = new Promise<NeuralSpeechBlockResult>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });

  const entry: QueuedBlockTask = {
    params,
    priority,
    promise,
    resolve: resolveFn,
    reject: rejectFn,
    cancelled: false,
  };

  queuedBlockByKey.set(params.cacheKey, entry);
  if (priority === 'high') {
    pendingBlockQueue.unshift(entry);
  } else {
    pendingBlockQueue.push(entry);
  }

  drainBlockQueue();
  return promise;
}

export function clearPendingBlockPrefetches(): void {
  for (let i = pendingBlockQueue.length - 1; i >= 0; i--) {
    const task = pendingBlockQueue[i];
    if (task.priority === 'prefetch') {
      task.cancelled = true;
      queuedBlockByKey.delete(task.params.cacheKey);
      pendingBlockQueue.splice(i, 1);
      task.reject(createAbortError());
    }
  }
}

export async function fetchNeuralSpeechBlock(
  params: NeuralSpeechBlockParams,
  signal?: AbortSignal
): Promise<NeuralSpeechBlockResult> {
  const normalized = normalizeBlockParams(params);
  if (!normalized.text) {
    throw new Error('No text provided to speak.');
  }
  return raceWithAbort(enqueueBlockRequest(normalized, 'high'), signal);
}

export function prefetchNeuralSpeechBlock(params: NeuralSpeechBlockParams): void {
  const normalized = normalizeBlockParams(params);
  if (!normalized.text) return;
  if (
    blockCache.has(normalized.cacheKey) ||
    blockInFlight.has(normalized.cacheKey) ||
    queuedBlockByKey.has(normalized.cacheKey)
  ) {
    return;
  }
  void enqueueBlockRequest(normalized, 'prefetch').catch(() => {
    // Best-effort background warmup only
  });
}

// Singleton preview/companion player so previews never overlap
let activePreviewAudio: HTMLAudioElement | null = null;
let activePreviewObjectUrl: string | null = null;
let activePreviewCleanup: (() => void) | null = null;
let activePreviewAbort: AbortController | null = null;

function revokePreviewObjectUrl() {
  if (activePreviewObjectUrl) {
    try {
      URL.revokeObjectURL(activePreviewObjectUrl);
    } catch {
      // Ignore
    }
    activePreviewObjectUrl = null;
  }
}

export function stopNeuralPreview(): void {
  if (activePreviewAbort) {
    try {
      activePreviewAbort.abort();
    } catch {
      // Ignore
    }
    activePreviewAbort = null;
  }
  if (activePreviewAudio) {
    try {
      activePreviewAudio.onplaying = null;
      activePreviewAudio.onended = null;
      activePreviewAudio.onerror = null;
      activePreviewAudio.pause();
      activePreviewAudio.removeAttribute('src');
      activePreviewAudio.load();
    } catch {
      // Ignore
    }
    activePreviewAudio = null;
  }
  revokePreviewObjectUrl();
  if (activePreviewCleanup) {
    const fn = activePreviewCleanup;
    activePreviewCleanup = null;
    fn();
  }
}

export interface NeuralPreviewOptions {
  text: string;
  profileId: string;
  rate?: number;
  pitch?: number;
  volume?: number;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (message: string) => void;
}

export async function playNeuralPreview(opts: NeuralPreviewOptions): Promise<void> {
  stopNeuralPreview();

  const normalized = normalizeSpeechParams({
    text: opts.text,
    profileId: opts.profileId,
    rate: opts.rate,
    pitch: opts.pitch,
  });

  if (!normalized.text) {
    opts.onError?.('No text provided to speak.');
    return;
  }

  const abortController = new AbortController();
  activePreviewAbort = abortController;

  const baseVolume = Math.max(
    0,
    Math.min(1, Number.isFinite(opts.volume) ? (opts.volume as number) : 0.92)
  );

  // Prepare element synchronously inside user tap so mobile Safari unlocks audio cleanly
  const audio = new Audio();
  audio.preload = 'auto';
  audio.setAttribute('playsinline', '');
  audio.setAttribute('webkit-playsinline', 'true');
  try {
    audio.volume = baseVolume;
  } catch {
    // iOS read-only volume
  }
  activePreviewAudio = audio;

  let finished = false;
  let startedNotified = false;
  let stallTimer: number | null = null;

  const clearStallTimer = () => {
    if (stallTimer !== null) {
      window.clearTimeout(stallTimer);
      stallTimer = null;
    }
  };

  const finalize = (notifyEnd: boolean) => {
    if (finished) return;
    finished = true;
    clearStallTimer();
    if (activePreviewAbort === abortController) {
      activePreviewAbort = null;
    }
    if (activePreviewAudio === audio) {
      try {
        audio.onplaying = null;
        audio.onended = null;
        audio.onerror = null;
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      } catch {
        // Ignore
      }
      activePreviewAudio = null;
    }
    revokePreviewObjectUrl();
    activePreviewCleanup = null;
    if (notifyEnd) opts.onEnd?.();
  };

  activePreviewCleanup = () => {
    finished = true;
    clearStallTimer();
  };

  audio.onplaying = () => {
    clearStallTimer();
    if (!finished && !startedNotified) {
      startedNotified = true;
      opts.onStart?.();
    }
  };

  audio.onended = () => {
    clearStallTimer();
    if (finished || activePreviewAudio !== audio) return;
    finalize(true);
  };

  audio.onerror = () => {
    clearStallTimer();
    if (finished || activePreviewAudio !== audio) return;
    finalize(false);
    opts.onError?.('Could not play voice sample.');
  };

  try {
    const blob = await raceWithAbort(enqueueSpeechRequest(normalized, 'high'), abortController.signal);
    if (finished || abortController.signal.aborted || activePreviewAudio !== audio) {
      return;
    }

    const objectUrl = URL.createObjectURL(blob);
    activePreviewObjectUrl = objectUrl;
    audio.src = objectUrl;
    audio.playbackRate = 1.0;
    try {
      audio.volume = baseVolume;
    } catch {
      // iOS read-only volume
    }

    stallTimer = window.setTimeout(() => {
      stallTimer = null;
      if (finished || activePreviewAudio !== audio) return;
      finalize(false);
      opts.onError?.('Voice preview timed out. Please try again.');
    }, 8000);

    await audio.play();
  } catch (err) {
    if (finished || (err instanceof DOMException && err.name === 'AbortError')) {
      return;
    }
    finalize(false);
    opts.onError?.(
      err instanceof Error ? err.message : 'Could not play voice audio right now.'
    );
  }
}
