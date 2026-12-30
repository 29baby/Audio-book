export interface NeuralSpeechParams {
  text: string;
  profileId: string;
  rate?: number;
  pitch?: number;
}

const MAX_BLOB_CACHE_ENTRIES = 80;
const REQUEST_TIMEOUT_MS = 12_000;

const blobCache = new Map<string, Blob>();
const inFlightRequests = new Map<string, Promise<Blob>>();

function normalizeSpeechParams(params: NeuralSpeechParams) {
  const text = params.text.replace(/\s+/g, ' ').trim().slice(0, 1800);
  const profileId = (params.profileId || 'clara-us').trim() || 'clara-us';
  const rate = Math.max(
    0.6,
    Math.min(2.0, Number.isFinite(params.rate) ? (params.rate as number) : 0.98)
  );
  const pitch = Math.max(
    0.7,
    Math.min(1.35, Number.isFinite(params.pitch) ? (params.pitch as number) : 1.0)
  );
  const cacheKey = `${profileId}|${rate.toFixed(2)}|${pitch.toFixed(2)}|${text}`;
  return { text, profileId, rate, pitch, cacheKey };
}

function storeBlobCache(key: string, blob: Blob): void {
  if (blobCache.has(key)) {
    blobCache.delete(key);
  }
  blobCache.set(key, blob);
  while (blobCache.size > MAX_BLOB_CACHE_ENTRIES) {
    const oldest = blobCache.keys().next().value;
    if (oldest === undefined) break;
    blobCache.delete(oldest);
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

async function requestNeuralSpeechBlob(
  params: ReturnType<typeof normalizeSpeechParams>,
  signal?: AbortSignal
): Promise<Blob> {
  const cached = blobCache.get(params.cacheKey);
  if (cached) {
    // Refresh LRU position
    blobCache.delete(params.cacheKey);
    blobCache.set(params.cacheKey, cached);
    return cached;
  }

  const existing = inFlightRequests.get(params.cacheKey);
  if (existing) {
    return raceWithAbort(existing, signal);
  }

  const controller = new AbortController();
  const timeoutId =
    typeof window !== 'undefined'
      ? window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
      : setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  let forwardAbort: (() => void) | null = null;
  if (signal) {
    if (signal.aborted) {
      if (typeof window !== 'undefined') window.clearTimeout(timeoutId);
      else clearTimeout(timeoutId);
      throw createAbortError();
    }
    forwardAbort = () => controller.abort();
    signal.addEventListener('abort', forwardAbort, { once: true });
  }

  const task = (async () => {
    const res = await fetch('/api/free-tts/speak', {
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
        const data = (await res.json()) as { error?: string };
        if (typeof data?.error === 'string' && data.error.trim()) {
          msg = data.error.trim();
        }
      } catch {
        // Ignore JSON parse failure
      }
      throw new Error(msg);
    }

    const blob = await res.blob();
    if (!blob || blob.size < 64) {
      throw new Error('Voice audio returned empty data.');
    }

    storeBlobCache(params.cacheKey, blob);
    return blob;
  })().finally(() => {
    if (typeof window !== 'undefined') window.clearTimeout(timeoutId);
    else clearTimeout(timeoutId);
    if (signal && forwardAbort) {
      signal.removeEventListener('abort', forwardAbort);
    }
    inFlightRequests.delete(params.cacheKey);
  });

  inFlightRequests.set(params.cacheKey, task);
  return task;
}

export async function fetchNeuralSpeechBlob(
  params: NeuralSpeechParams,
  signal?: AbortSignal
): Promise<Blob> {
  const normalized = normalizeSpeechParams(params);
  if (!normalized.text) {
    throw new Error('No text provided to speak.');
  }
  return requestNeuralSpeechBlob(normalized, signal);
}

export function prefetchNeuralSpeech(params: NeuralSpeechParams): void {
  const normalized = normalizeSpeechParams(params);
  if (!normalized.text) return;
  if (blobCache.has(normalized.cacheKey) || inFlightRequests.has(normalized.cacheKey)) {
    return;
  }
  void requestNeuralSpeechBlob(normalized).catch(() => {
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
    const blob = await requestNeuralSpeechBlob(normalized, abortController.signal);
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
