// Lightweight Cloudflare Worker providing zero-API-key Free Neural Voices
// alongside static Vite dist assets for Cloudflare Workers hosting.

interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

interface WorkerEnv {
  ASSETS?: AssetsBinding;
  GEMINI_API_KEY?: string;
}

interface WorkerExecutionContext {
  waitUntil?(promise: Promise<unknown>): void;
}

interface EdgeCacheLike {
  match(request: Request | string): Promise<Response | undefined>;
  put(request: Request | string, response: Response): Promise<void>;
}

const MAX_TTS_CACHE_ITEMS = 64;
const MAX_CACHEABLE_BYTES = 1024 * 1024;
const TTS_BUFFER_CACHE = new Map<string, Uint8Array>();
const TTS_IN_FLIGHT = new Map<string, Promise<Uint8Array>>();

interface WorkerBlockResult {
  audioBase64: string;
  contentType: string;
  boundaries: Array<[number, number]>;
}
const MAX_BLOCK_CACHE_ITEMS = 28;
const TTS_BLOCK_CACHE = new Map<string, WorkerBlockResult>();
const TTS_BLOCK_IN_FLIGHT = new Map<string, Promise<WorkerBlockResult>>();

function storeWorkerBlockCache(key: string, val: WorkerBlockResult): void {
  if (val.audioBase64.length > 1_400_000) return;
  if (TTS_BLOCK_CACHE.has(key)) TTS_BLOCK_CACHE.delete(key);
  TTS_BLOCK_CACHE.set(key, val);
  while (TTS_BLOCK_CACHE.size > MAX_BLOCK_CACHE_ITEMS) {
    const oldest = TTS_BLOCK_CACHE.keys().next().value;
    if (oldest === undefined) break;
    TTS_BLOCK_CACHE.delete(oldest);
  }
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(bytes.byteLength, i + chunkSize));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

const GEMINI_INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';

interface GeminiStepContentItem {
  type?: string;
  text?: string;
  data?: string;
  mime_type?: string;
}

interface GeminiInteractionResponse {
  steps?: Array<{
    type?: string;
    content?: GeminiStepContentItem[];
  }>;
  output_text?: string;
  output_audio?: { data?: string; mime_type?: string };
  error?: { message?: string; code?: number; status?: string };
}

function extractGeminiOutputText(data: GeminiInteractionResponse): string {
  if (typeof data.output_text === 'string' && data.output_text.trim()) {
    return data.output_text.trim();
  }
  const parts: string[] = [];
  if (Array.isArray(data.steps)) {
    for (const step of data.steps) {
      if (step?.type === 'model_output' && Array.isArray(step.content)) {
        for (const item of step.content) {
          if (item?.type === 'text' && typeof item.text === 'string') {
            parts.push(item.text);
          }
        }
      }
    }
  }
  return parts.join('').trim();
}

function extractGeminiOutputAudio(
  data: GeminiInteractionResponse
): { data: string; mimeType: string } | null {
  if (data.output_audio?.data) {
    return {
      data: data.output_audio.data,
      mimeType: data.output_audio.mime_type || 'audio/wav',
    };
  }
  if (Array.isArray(data.steps)) {
    for (let s = data.steps.length - 1; s >= 0; s--) {
      const step = data.steps[s];
      if (step?.type === 'model_output' && Array.isArray(step.content)) {
        for (let c = step.content.length - 1; c >= 0; c--) {
          const item = step.content[c];
          if (item?.type === 'audio' && typeof item.data === 'string' && item.data.length > 64) {
            return {
              data: item.data,
              mimeType: item.mime_type || 'audio/wav',
            };
          }
        }
      }
    }
  }
  return null;
}

async function callGeminiInteraction(
  apiKey: string,
  payload: Record<string, unknown>,
  timeoutMs = 25_000
): Promise<GeminiInteractionResponse> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(GEMINI_INTERACTIONS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
        'User-Agent': 'aistudio-build',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const text = await res.text();
    let parsed: GeminiInteractionResponse = {};
    try {
      parsed = JSON.parse(text) as GeminiInteractionResponse;
    } catch {
      // Non-JSON upstream error
    }
    if (!res.ok) {
      const msg =
        parsed?.error?.message ||
        `Gemini API error (${res.status}).`;
      const err = new Error(msg) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }
    return parsed;
  } finally {
    clearTimeout(timeoutId);
  }
}

function mapProfileToGeminiVoice(profileId: string): { voice: string; language: string } {
  const id = (profileId || '').toLowerCase();
  const language =
    id.endsWith('-gb')
      ? 'en-GB'
      : id.endsWith('-au')
      ? 'en-AU'
      : id.endsWith('-ie')
      ? 'en-IE'
      : id.endsWith('-ca')
      ? 'en-CA'
      : 'en-US';
  if (id.includes('andrew') || id.includes('brian') || id.includes('noah')) {
    return { voice: 'Charon', language };
  }
  if (id.includes('marcus') || id.includes('roger') || id.includes('arthur')) {
    return { voice: 'Fenrir', language };
  }
  if (id.includes('guy') || id.includes('eric') || id.includes('steffan') || id.includes('thomas') || id.includes('oliver') || id.includes('liam') || id.includes('william')) {
    return { voice: 'Puck', language };
  }
  if (id.includes('emma') || id.includes('libby') || id.includes('hollie') || id.includes('chloe') || id.includes('aoife') || id.includes('emily') || id.includes('sienna')) {
    return { voice: 'Zephyr', language };
  }
  return { voice: 'Kore', language };
}

async function synthesizeGeminiTtsFallback(
  apiKey: string,
  text: string,
  profileId: string,
  clampedRate: number
): Promise<{ dataBase64: string; mimeType: string }> {
  const { voice, language } = mapProfileToGeminiVoice(profileId);
  const paceHint =
    clampedRate >= 1.35
      ? 'Brisk, fluent audiobook narrator, smooth steady flow with minimal pauses at full stops'
      : clampedRate <= 0.85
      ? 'Calm, unhurried audiobook narrator, smooth steady flow'
      : 'Warm, fluent audiobook narrator, smooth steady flow with minimal pauses at full stops';

  const data = await callGeminiInteraction(
    apiKey,
    {
      model: 'gemini-3.8-flash-lite-tts',
      input: [
        {
          type: 'text',
          text,
          annotations: [
            {
              type: 'speech_metadata',
              style: paceHint,
            },
          ],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [
          {
            language,
            voice,
          },
        ],
      },
      store: false,
    },
    28_000
  );

  const audio = extractGeminiOutputAudio(data);
  if (!audio) {
    throw new Error('Gemini TTS returned no audio data.');
  }
  return { dataBase64: audio.data, mimeType: audio.mimeType || 'audio/wav' };
}

const NO_CACHE_ASSET_PATHS = new Set([
  '/',
  '/index.html',
  '/sw.js',
  '/registerSW.js',
  '/manifest.webmanifest',
]);

function getEdgeCache(): EdgeCacheLike | null {
  try {
    const cacheStorage = globalThis.caches as (CacheStorage & { default?: EdgeCacheLike }) | undefined;
    return cacheStorage?.default ?? null;
  } catch {
    return null;
  }
}

function storeWorkerTtsCache(key: string, bytes: Uint8Array): void {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_CACHEABLE_BYTES) return;
  if (TTS_BUFFER_CACHE.has(key)) TTS_BUFFER_CACHE.delete(key);
  TTS_BUFFER_CACHE.set(key, bytes);
  while (TTS_BUFFER_CACHE.size > MAX_TTS_CACHE_ITEMS) {
    const oldest = TTS_BUFFER_CACHE.keys().next().value;
    if (oldest === undefined) break;
    TTS_BUFFER_CACHE.delete(oldest);
  }
}

async function hashCacheKey(rawKey: string): Promise<string> {
  const bytes = new TextEncoder().encode(rawKey);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const WIN_EPOCH_SECS = 11644473600n;
const SEC_MS_GEC_VERSION = '2-143.0.3650.96';
const EDGE_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0';
const OUTPUT_FORMAT = 'audio-24khz-48kbitrate-mono-mp3';

// Sec-MS-GEC v2 constants (matches msedge-tts SecMsGec.js)
const EDGE_COPYRIGHT = 'Copyright (C) Microsoft Corporation. All rights reserved.';
const SWAP_FIRST_WORD = {
  swappedWord: 0xef0569fb,
  swappedSum: 0x76f50f34,
  swappedProduct: 0xc3efea97,
};
const SWAP_SECOND_WORD = {
  swappedWord: 0xc31713db,
  swappedSum: 0x1881ce3c,
  swappedProduct: 0x35bd1ec9,
};
const MIX_FIRST_WORD = [0xcf98b111, 0x87085b9f, 0x12ceb96d, 0x257e1d83];
const MIX_SECOND_WORD = [0xa27416f5, 0xd38396ff, 0x7c932b89, 0xbfa49f69];

let clockOffsetMs = 0;

const FREE_NEURAL_VOICE_MAP: Record<
  string,
  { voiceName: string; fallbackVoice: string; basePitchHz?: number }
> = {
  'clara-us': { voiceName: 'en-US-AvaNeural', fallbackVoice: 'en-US-JennyNeural' },
  'emma-us': { voiceName: 'en-US-EmmaMultilingualNeural', fallbackVoice: 'en-US-AvaNeural' },
  'ava-multi-us': { voiceName: 'en-US-AvaMultilingualNeural', fallbackVoice: 'en-US-AvaNeural' },
  'jenny-us': { voiceName: 'en-US-JennyNeural', fallbackVoice: 'en-US-AvaNeural' },
  'aria-us': { voiceName: 'en-US-AriaNeural', fallbackVoice: 'en-US-JennyNeural' },
  'michelle-us': { voiceName: 'en-US-MichelleNeural', fallbackVoice: 'en-US-AvaNeural' },
  'eleanor-gb': { voiceName: 'en-GB-SoniaNeural', fallbackVoice: 'en-GB-HollieNeural' },
  'libby-gb': { voiceName: 'en-GB-LibbyNeural', fallbackVoice: 'en-GB-SoniaNeural' },
  'hollie-gb': { voiceName: 'en-GB-HollieNeural', fallbackVoice: 'en-GB-SoniaNeural' },
  'andrew-us': { voiceName: 'en-US-BrianMultilingualNeural', fallbackVoice: 'en-US-ChristopherNeural' },
  'brian-us': { voiceName: 'en-US-BrianMultilingualNeural', fallbackVoice: 'en-US-GuyNeural', basePitchHz: -2 },
  'marcus-us': { voiceName: 'en-US-ChristopherNeural', fallbackVoice: 'en-US-GuyNeural' },
  'guy-us': { voiceName: 'en-US-GuyNeural', fallbackVoice: 'en-US-ChristopherNeural' },
  'eric-us': { voiceName: 'en-US-EricNeural', fallbackVoice: 'en-US-ChristopherNeural' },
  'steffan-us': { voiceName: 'en-US-SteffanNeural', fallbackVoice: 'en-US-EricNeural' },
  'roger-us': { voiceName: 'en-US-RogerNeural', fallbackVoice: 'en-US-ChristopherNeural' },
  'thomas-gb': { voiceName: 'en-GB-RyanNeural', fallbackVoice: 'en-GB-OliverNeural' },
  'arthur-gb': { voiceName: 'en-GB-OliverNeural', fallbackVoice: 'en-GB-RyanNeural', basePitchHz: -5 },
  'oliver-gb': { voiceName: 'en-GB-OliverNeural', fallbackVoice: 'en-GB-RyanNeural' },
  'sienna-au': { voiceName: 'en-AU-NatashaNeural', fallbackVoice: 'en-GB-SoniaNeural' },
  'aoife-ie': { voiceName: 'en-IE-EmilyNeural', fallbackVoice: 'en-GB-SoniaNeural', basePitchHz: -3 },
  'emily-ie': { voiceName: 'en-IE-EmilyNeural', fallbackVoice: 'en-GB-SoniaNeural' },
  'chloe-ca': { voiceName: 'en-CA-ClaraNeural', fallbackVoice: 'en-US-AvaNeural' },
  'liam-au': { voiceName: 'en-AU-WilliamMultilingualNeural', fallbackVoice: 'en-GB-OliverNeural' },
  'william-au': { voiceName: 'en-AU-WilliamMultilingualNeural', fallbackVoice: 'en-GB-RyanNeural', basePitchHz: -3 },
  'noah-ca': { voiceName: 'en-CA-LiamNeural', fallbackVoice: 'en-US-ChristopherNeural' },
};

function randomHex(byteCount = 16): string {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function generateUuidV4(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function swapHalves(value: number): number {
  return ((value << 16) | (value >>> 16)) >>> 0;
}

function swapTerm(
  word: number,
  key: number,
  multipliers: { swappedWord: number; swappedSum: number; swappedProduct: number }
): number {
  const sum = Math.imul(word, key) + Math.imul(swapHalves(word), multipliers.swappedWord);
  const product = Math.imul(swapHalves(sum), multipliers.swappedSum) >>> 0;
  return (Math.imul(swapHalves(product), multipliers.swappedProduct) + product) >>> 0;
}

function swapAndMultiply(value: number, multipliers: number[]): number {
  let out = value;
  for (const multiplier of multipliers) {
    out = Math.imul(swapHalves(out), multiplier) >>> 0;
  }
  return out;
}

function cs64(message: Uint8Array, digest: Uint8Array): Uint8Array {
  const digestView = new DataView(digest.buffer, digest.byteOffset, digest.byteLength);
  const firstKey = (digestView.getUint32(0, true) | 1) >>> 0;
  const secondKey = (digestView.getUint32(4, true) | 1) >>> 0;
  const padded = new Uint8Array(Math.ceil(message.length / 8) * 8);
  padded.set(message);
  const words = new DataView(padded.buffer);
  let swapSum = 0;
  let lastSwap = 0;
  let mix = 0;
  let mixSum = 0;
  for (let offset = 0; offset < padded.length; offset += 8) {
    const firstWord = words.getUint32(offset, true);
    const secondWord = words.getUint32(offset + 4, true);
    const firstSwap = swapTerm(firstWord, firstKey, SWAP_FIRST_WORD);
    lastSwap = swapTerm(secondWord, secondKey, SWAP_SECOND_WORD);
    swapSum = (swapSum + firstSwap + lastSwap) >>> 0;
    mix = swapAndMultiply(Math.imul(mix + firstWord, firstKey), MIX_FIRST_WORD);
    mixSum = (mixSum + mix) >>> 0;
    mix = swapAndMultiply(Math.imul(mix + secondWord, secondKey), MIX_SECOND_WORD);
    mixSum = (mixSum + mix) >>> 0;
  }
  const checksum = new Uint8Array(8);
  const checksumView = new DataView(checksum.buffer);
  checksumView.setUint32(0, lastSwap ^ mix, true);
  checksumView.setUint32(4, swapSum ^ mixSum, true);
  return checksum;
}

function toUpperHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}

async function generateSecMsGecToken(): Promise<string> {
  const secs = BigInt(Math.floor((Date.now() + clockOffsetMs) / 1000)) + WIN_EPOCH_SECS;
  const rounded = secs - (secs % 300n);
  const ticks = rounded * 10000000n;
  const message = new TextEncoder().encode(
    `${EDGE_COPYRIGHT}${ticks.toString()}${TRUSTED_CLIENT_TOKEN}`
  );
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', message));
  return `${toUpperHex(cs64(message, digest))}-${toUpperHex(digest)}`;
}

function escapeSsmlText(raw: string): string {
  return raw
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\uFFFE\uFFFF]/g, '')
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function concatUint8Arrays(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.byteLength;
  }
  return out;
}

interface EdgeSynthOutput {
  bytes: Uint8Array;
  boundaries: Array<[number, number]>;
}

async function synthesizeEdgeAudio(
  text: string,
  voiceName: string,
  rateStr: string,
  pitchStr: string,
  enableSentenceBoundaries = false,
  retryClock = true
): Promise<EdgeSynthOutput> {
  const gec = await generateSecMsGecToken();
  const connId = generateUuidV4();
  const reqId = randomHex(16);
  const wsUrl =
    `https://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1` +
    `?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}` +
    `&Sec-MS-GEC=${gec}` +
    `&Sec-MS-GEC-Version=${SEC_MS_GEC_VERSION}` +
    `&ConnectionId=${connId}`;

  const resp = await fetch(wsUrl, {
    headers: {
      Upgrade: 'websocket',
      Origin: 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
      'User-Agent': EDGE_USER_AGENT,
      Pragma: 'no-cache',
      'Cache-Control': 'no-cache',
    },
  });

  if (retryClock && resp.status === 403) {
    const serverDateHeader = resp.headers.get('date');
    const serverTime = serverDateHeader ? Date.parse(serverDateHeader) : NaN;
    if (Number.isFinite(serverTime)) {
      clockOffsetMs = serverTime - Date.now();
      return synthesizeEdgeAudio(
        text,
        voiceName,
        rateStr,
        pitchStr,
        enableSentenceBoundaries,
        false
      );
    }
  }

  const ws = (resp as Response & { webSocket?: WebSocket & { accept?: () => void } }).webSocket;
  if (!ws) {
    throw new Error(`Edge TTS WebSocket upgrade failed (${resp.status}).`);
  }
  ws.accept?.();

  const timestamp = new Date().toISOString();
  const configMsg =
    `X-Timestamp:${timestamp}\r\n` +
    `Content-Type:application/json; charset=utf-8\r\n` +
    `Path:speech.config\r\n\r\n` +
    JSON.stringify({
      context: {
        synthesis: {
          audio: {
            metadataoptions: {
              sentenceBoundaryEnabled: enableSentenceBoundaries ? 'true' : 'false',
              wordBoundaryEnabled: 'false',
            },
            outputFormat: OUTPUT_FORMAT,
          },
        },
      },
    });

  const langMatch = voiceName.match(/^[a-z]{2}-[A-Z]{2}/);
  const xmlLang = langMatch ? langMatch[0] : 'en-US';
  const ssml =
    `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="https://www.w3.org/2001/mstts" xml:lang="${xmlLang}">` +
    `<voice name="${voiceName}">` +
    `<prosody pitch="${pitchStr}" rate="${rateStr}" volume="+0%">${escapeSsmlText(text)}</prosody>` +
    `</voice></speak>`;

  const ssmlMsg =
    `X-RequestId:${reqId}\r\n` +
    `Content-Type:application/ssml+xml\r\n` +
    `Path:ssml\r\n\r\n${ssml}`;

  const decoder = new TextDecoder();
  const audioChunks: Uint8Array[] = [];
  const boundaries: Array<[number, number]> = [];
  const idleTimeoutMs = enableSentenceBoundaries ? 9_500 : 7_500;
  const maxTotalTimeoutMs = enableSentenceBoundaries ? 24_000 : 14_000;

  return await new Promise<EdgeSynthOutput>((resolve, reject) => {
    let settled = false;
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    let totalTimer: ReturnType<typeof setTimeout> | null = null;

    const clearAllTimers = () => {
      if (idleTimer !== null) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
      if (totalTimer !== null) {
        clearTimeout(totalTimer);
        totalTimer = null;
      }
    };

    const finishError = (err: Error) => {
      if (settled) return;
      settled = true;
      clearAllTimers();
      try {
        ws.close();
      } catch {
        // Ignore
      }
      reject(err);
    };

    const resetIdleTimer = () => {
      if (settled) return;
      if (idleTimer !== null) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        finishError(new Error('Edge TTS synthesis stalled (idle timeout).'));
      }, idleTimeoutMs);
    };

    totalTimer = setTimeout(() => {
      finishError(new Error('Edge TTS synthesis timed out.'));
    }, maxTotalTimeoutMs);
    resetIdleTimer();

    const finishSuccess = () => {
      if (settled) return;
      settled = true;
      clearAllTimers();
      try {
        ws.close();
      } catch {
        // Ignore
      }
      const combined = concatUint8Arrays(audioChunks);
      if (combined.byteLength < 64) {
        reject(new Error('Empty audio stream returned by Edge TTS.'));
        return;
      }
      resolve({ bytes: combined, boundaries });
    };

    ws.addEventListener('message', (event: MessageEvent) => {
      resetIdleTimer();
      if (typeof event.data === 'string') {
        if (event.data.includes('Path:turn.end')) {
          finishSuccess();
        } else if (enableSentenceBoundaries && event.data.includes('Path:audio.metadata')) {
          const splitIdx = event.data.indexOf('\r\n\r\n');
          if (splitIdx !== -1) {
            try {
              const parsed = JSON.parse(event.data.slice(splitIdx + 4)) as {
                Metadata?: Array<{
                  Type?: string;
                  Data?: { Offset?: number; Duration?: number };
                }>;
              };
              if (Array.isArray(parsed?.Metadata)) {
                for (const item of parsed.Metadata) {
                  if (item?.Type === 'SentenceBoundary' && item.Data) {
                    const offsetMs = Math.max(
                      0,
                      Math.round(Number(item.Data.Offset || 0) / 10000)
                    );
                    const durMs = Math.max(
                      0,
                      Math.round(Number(item.Data.Duration || 0) / 10000)
                    );
                    boundaries.push([offsetMs, durMs]);
                  }
                }
              }
            } catch {
              // Ignore malformed metadata frame
            }
          }
        }
        return;
      }

      const handleBinary = (rawBytes: Uint8Array) => {
        if (rawBytes.byteLength < 2) return;
        const view = new DataView(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength);
        const headerLen = view.getUint16(0, false);
        const headerEnd = 2 + headerLen;
        if (headerEnd > rawBytes.byteLength) return;
        const headerText = decoder.decode(rawBytes.subarray(2, headerEnd));
        if (headerText.includes('Path:audio')) {
          // Slice a detached copy because Cloudflare Workers may reuse the underlying buffer
          audioChunks.push(rawBytes.slice(headerEnd));
        }
      };

      if (event.data instanceof ArrayBuffer) {
        handleBinary(new Uint8Array(event.data));
      } else if (ArrayBuffer.isView(event.data)) {
        handleBinary(
          new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength)
        );
      } else if (typeof Blob !== 'undefined' && event.data instanceof Blob) {
        void event.data
          .arrayBuffer()
          .then((buf) => {
            if (!settled) handleBinary(new Uint8Array(buf));
          })
          .catch(() => {});
      }
    });

    ws.addEventListener('error', () => {
      finishError(new Error('Edge TTS WebSocket error.'));
    });

    ws.addEventListener('close', () => {
      if (!settled) {
        finishError(new Error('Edge TTS stream closed before completion.'));
      }
    });

    try {
      ws.send(configMsg);
      ws.send(ssmlMsg);
    } catch (err) {
      finishError(err instanceof Error ? err : new Error('Failed to send Edge TTS SSML.'));
    }
  });
}

async function synthesizeEdgeAudioBytes(
  text: string,
  voiceName: string,
  rateStr: string,
  pitchStr: string
): Promise<Uint8Array> {
  const out = await synthesizeEdgeAudio(text, voiceName, rateStr, pitchStr, false, true);
  return out.bytes;
}

function buildAudioResponse(
  bytes: Uint8Array,
  request: Request,
  cacheStatus: 'HIT' | 'EDGE' | 'MISS' = 'MISS',
  contentType = 'audio/mpeg'
): Response {
  const total = bytes.byteLength;
  const isGet = request.method === 'GET';
  const headers = new Headers({
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'Cache-Control': isGet
      ? 'public, max-age=86400, s-maxage=86400'
      : 'private, max-age=3600',
    'Access-Control-Allow-Origin': '*',
    'X-TTS-Cache': cacheStatus,
  });

  const rangeHeader = request.headers.get('Range');
  if (rangeHeader && rangeHeader.startsWith('bytes=')) {
    const parts = rangeHeader.replace('bytes=', '').split('-');
    const start = Math.max(0, Number.parseInt(parts[0] || '0', 10) || 0);
    const end = parts[1] ? Math.min(total - 1, Number.parseInt(parts[1], 10)) : total - 1;
    if (start >= total || end < start) {
      headers.set('Content-Range', `bytes */${total}`);
      return new Response(null, { status: 416, headers });
    }
    const slice = bytes.subarray(start, end + 1);
    headers.set('Content-Range', `bytes ${start}-${end}/${total}`);
    headers.set('Content-Length', String(slice.byteLength));
    return new Response(slice.slice().buffer, { status: 206, headers });
  }

  headers.set('Content-Length', String(total));
  return new Response(bytes.slice().buffer, { status: 200, headers });
}

export default {
  async fetch(
    request: Request,
    env: WorkerEnv,
    ctx?: WorkerExecutionContext
  ): Promise<Response> {
    const url = new URL(request.url);

    if (
      request.method === 'OPTIONS' &&
      (url.pathname.startsWith('/api/free-tts/') || url.pathname.startsWith('/api/book-companion'))
    ) {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Range',
        },
      });
    }

    if (url.pathname === '/api/free-tts/voices') {
      return Response.json({
        profiles: Object.entries(FREE_NEURAL_VOICE_MAP).map(([id, cfg]) => ({
          id,
          voiceName: cfg.voiceName,
        })),
      });
    }

    if (url.pathname === '/api/free-tts/speak') {
      let text = '';
      let profileId = 'clara-us';
      let rate = 1.5;
      let pitch = 1.0;

      if (request.method === 'POST') {
        try {
          const body = (await request.json()) as Record<string, unknown>;
          text = typeof body.text === 'string' ? body.text.trim() : '';
          if (typeof body.profileId === 'string' && body.profileId.trim()) {
            profileId = body.profileId.trim();
          }
          if (body.rate !== undefined) rate = Number(body.rate);
          if (body.pitch !== undefined) pitch = Number(body.pitch);
        } catch {
          return Response.json({ error: 'Invalid JSON request.' }, { status: 400 });
        }
      } else {
        text = (url.searchParams.get('text') || '').trim();
        profileId = (url.searchParams.get('profileId') || 'clara-us').trim() || 'clara-us';
        rate = Number(url.searchParams.get('rate') ?? 1.5);
        pitch = Number(url.searchParams.get('pitch') ?? 1.0);
      }

      if (!text) {
        return Response.json({ error: 'Missing text for narration.' }, { status: 400 });
      }

      const entry = FREE_NEURAL_VOICE_MAP[profileId] ?? FREE_NEURAL_VOICE_MAP['clara-us'];
      const clampedRate = Math.max(0.6, Math.min(2.0, Number.isFinite(rate) ? rate : 1.5));
      const clampedPitch = Math.max(0.7, Math.min(1.35, Number.isFinite(pitch) ? pitch : 1.0));
      const ratePct = Math.round((clampedRate - 1) * 100);
      const rateStr = `${ratePct >= 0 ? '+' : ''}${ratePct}%`;
      const pitchHz = (entry.basePitchHz ?? 0) + Math.round((clampedPitch - 1) * 60);
      const clampedHz = Math.max(-45, Math.min(45, pitchHz));
      const pitchStr = `${clampedHz >= 0 ? '+' : ''}${clampedHz}Hz`;
      const cleanText = text.slice(0, 1800);
      const memKey = `${entry.voiceName}|${rateStr}|${pitchStr}|${cleanText}`;

      const memCached = TTS_BUFFER_CACHE.get(memKey);
      if (memCached) {
        TTS_BUFFER_CACHE.delete(memKey);
        TTS_BUFFER_CACHE.set(memKey, memCached);
        return buildAudioResponse(memCached, request, 'HIT');
      }

      const edgeCache = getEdgeCache();
      let edgeCacheReq: Request | null = null;
      if (edgeCache && cleanText.length <= 1200) {
        try {
          const digest = await hashCacheKey(memKey);
          edgeCacheReq = new Request(`https://folio-tts-cache.internal/v1/${digest}.mp3`);
          const hit = await edgeCache.match(edgeCacheReq);
          if (hit) {
            const buf = new Uint8Array(await hit.arrayBuffer());
            if (buf.byteLength >= 64) {
              storeWorkerTtsCache(memKey, buf);
              return buildAudioResponse(buf, request, 'EDGE');
            }
          }
        } catch {
          edgeCacheReq = null;
        }
      }

      let synthesisPromise = TTS_IN_FLIGHT.get(memKey);
      if (!synthesisPromise) {
        synthesisPromise = (async () => {
          const attempts: Array<{ voice: string; backoffMs: number }> = [
            { voice: entry.voiceName, backoffMs: 0 },
            { voice: entry.voiceName, backoffMs: 180 },
            { voice: entry.fallbackVoice, backoffMs: 120 },
          ];
          let lastErr: unknown = null;
          for (const attempt of attempts) {
            if (attempt.backoffMs > 0) await delayMs(attempt.backoffMs);
            try {
              const bytes = await synthesizeEdgeAudioBytes(
                cleanText,
                attempt.voice,
                rateStr,
                pitchStr
              );
              if (cleanText.length <= 1200) {
                storeWorkerTtsCache(memKey, bytes);
              }
              if (edgeCache && edgeCacheReq && bytes.byteLength <= MAX_CACHEABLE_BYTES) {
                const putPromise = edgeCache
                  .put(
                    edgeCacheReq,
                    new Response(bytes.slice().buffer, {
                      status: 200,
                      headers: {
                        'Content-Type': 'audio/mpeg',
                        'Cache-Control': 'public, max-age=86400',
                        'Content-Length': String(bytes.byteLength),
                      },
                    })
                  )
                  .catch(() => {});
                if (ctx?.waitUntil) ctx.waitUntil(putPromise);
              }
              return bytes;
            } catch (err) {
              lastErr = err;
              const msg = err instanceof Error ? err.message : String(err);
              console.error(
                `[free-tts] worker synthesis error (${attempt.voice}):`,
                msg
              );
              if (/upgrade failed \((401|403|429|503)\)/i.test(msg)) {
                break;
              }
            }
          }
          throw lastErr instanceof Error ? lastErr : new Error('Unknown synthesis error.');
        })().finally(() => {
          TTS_IN_FLIGHT.delete(memKey);
        });
        TTS_IN_FLIGHT.set(memKey, synthesisPromise);
      }

      try {
        const bytes = await synthesisPromise;
        return buildAudioResponse(bytes, request, 'MISS', 'audio/mpeg');
      } catch (err) {
        const edgeDetail = err instanceof Error ? err.message : 'Unknown synthesis error.';
        const geminiKey = env.GEMINI_API_KEY?.trim();
        if (geminiKey) {
          try {
            const gemAudio = await synthesizeGeminiTtsFallback(
              geminiKey,
              cleanText,
              profileId,
              clampedRate
            );
            const wavBytes = base64ToUint8Array(gemAudio.dataBase64);
            return buildAudioResponse(wavBytes, request, 'MISS', gemAudio.mimeType);
          } catch (gemErr) {
            const gemDetail = gemErr instanceof Error ? gemErr.message : 'Gemini TTS failed.';
            console.error('[free-tts] worker Gemini fallback error:', gemDetail);
            return Response.json(
              {
                error: 'Could not generate voice audio right now. Please try again.',
                detail: `Edge: ${edgeDetail} | Gemini: ${gemDetail}`,
              },
              { status: 502 }
            );
          }
        }
        return Response.json(
          {
            error: 'Could not generate voice audio right now. Please try again.',
            detail: edgeDetail,
          },
          { status: 502 }
        );
      }
    }

    if (url.pathname === '/api/free-tts/speak-block') {
      if (request.method !== 'POST') {
        return Response.json({ error: 'Use POST for block narration.' }, { status: 405 });
      }
      let text = '';
      let profileId = 'clara-us';
      let rate = 1.5;
      let pitch = 1.0;

      try {
        const body = (await request.json()) as Record<string, unknown>;
        text = typeof body.text === 'string' ? body.text.trim() : '';
        if (typeof body.profileId === 'string' && body.profileId.trim()) {
          profileId = body.profileId.trim();
        }
        if (body.rate !== undefined) rate = Number(body.rate);
        if (body.pitch !== undefined) pitch = Number(body.pitch);
      } catch {
        return Response.json({ error: 'Invalid JSON request.' }, { status: 400 });
      }

      if (!text) {
        return Response.json({ error: 'Missing text for narration.' }, { status: 400 });
      }

      const entry = FREE_NEURAL_VOICE_MAP[profileId] ?? FREE_NEURAL_VOICE_MAP['clara-us'];
      const clampedRate = Math.max(0.6, Math.min(2.0, Number.isFinite(rate) ? rate : 1.5));
      const clampedPitch = Math.max(0.7, Math.min(1.35, Number.isFinite(pitch) ? pitch : 1.0));
      const ratePct = Math.round((clampedRate - 1) * 100);
      const rateStr = `${ratePct >= 0 ? '+' : ''}${ratePct}%`;
      const pitchHz = (entry.basePitchHz ?? 0) + Math.round((clampedPitch - 1) * 60);
      const clampedHz = Math.max(-45, Math.min(45, pitchHz));
      const pitchStr = `${clampedHz >= 0 ? '+' : ''}${clampedHz}Hz`;
      const cleanText = text.slice(0, 1600);
      const memKey = `blk|${entry.voiceName}|${rateStr}|${pitchStr}|${cleanText}`;

      const memCached = TTS_BLOCK_CACHE.get(memKey);
      if (memCached) {
        TTS_BLOCK_CACHE.delete(memKey);
        TTS_BLOCK_CACHE.set(memKey, memCached);
        return Response.json(
          {
            audioBase64: memCached.audioBase64,
            contentType: memCached.contentType || 'audio/mpeg',
            boundaries: memCached.boundaries,
          },
          {
            headers: {
              'Cache-Control': 'private, max-age=3600',
              'Access-Control-Allow-Origin': '*',
              'X-TTS-Cache': 'HIT',
            },
          }
        );
      }

      const edgeCache = getEdgeCache();
      let edgeCacheReq: Request | null = null;
      if (edgeCache) {
        try {
          const digest = await hashCacheKey(memKey);
          edgeCacheReq = new Request(`https://folio-tts-cache.internal/v1/blk-${digest}.json`);
          const hit = await edgeCache.match(edgeCacheReq);
          if (hit) {
            const payload = (await hit.json()) as WorkerBlockResult;
            if (payload && typeof payload.audioBase64 === 'string' && payload.audioBase64.length > 64) {
              const normalizedPayload: WorkerBlockResult = {
                audioBase64: payload.audioBase64,
                contentType: payload.contentType || 'audio/mpeg',
                boundaries: Array.isArray(payload.boundaries) ? payload.boundaries : [],
              };
              storeWorkerBlockCache(memKey, normalizedPayload);
              return Response.json(normalizedPayload, {
                headers: {
                  'Cache-Control': 'private, max-age=3600',
                  'Access-Control-Allow-Origin': '*',
                  'X-TTS-Cache': 'EDGE',
                },
              });
            }
          }
        } catch {
          edgeCacheReq = null;
        }
      }

      let synthesisPromise = TTS_BLOCK_IN_FLIGHT.get(memKey);
      if (!synthesisPromise) {
        synthesisPromise = (async () => {
          const attempts: Array<{ voice: string; backoffMs: number }> = [
            { voice: entry.voiceName, backoffMs: 0 },
            { voice: entry.fallbackVoice, backoffMs: 120 },
          ];
          let lastErr: unknown = null;
          for (const attempt of attempts) {
            if (attempt.backoffMs > 0) await delayMs(attempt.backoffMs);
            try {
              const out = await synthesizeEdgeAudio(
                cleanText,
                attempt.voice,
                rateStr,
                pitchStr,
                true,
                true
              );
              const payload: WorkerBlockResult = {
                audioBase64: uint8ArrayToBase64(out.bytes),
                contentType: 'audio/mpeg',
                boundaries: out.boundaries,
              };
              storeWorkerBlockCache(memKey, payload);
              if (edgeCache && edgeCacheReq) {
                const putPromise = edgeCache
                  .put(
                    edgeCacheReq,
                    new Response(JSON.stringify(payload), {
                      status: 200,
                      headers: {
                        'Content-Type': 'application/json',
                        'Cache-Control': 'public, max-age=86400',
                      },
                    })
                  )
                  .catch(() => {});
                if (ctx?.waitUntil) ctx.waitUntil(putPromise);
              }
              return payload;
            } catch (err) {
              lastErr = err;
              const msg = err instanceof Error ? err.message : String(err);
              console.error(
                `[free-tts] worker block synthesis error (${attempt.voice}):`,
                msg
              );
              if (/upgrade failed \((401|403|429|503)\)/i.test(msg)) {
                break;
              }
            }
          }
          const geminiKey = env.GEMINI_API_KEY?.trim();
          if (geminiKey) {
            try {
              const gemAudio = await synthesizeGeminiTtsFallback(
                geminiKey,
                cleanText,
                profileId,
                clampedRate
              );
              const payload: WorkerBlockResult = {
                audioBase64: gemAudio.dataBase64,
                contentType: gemAudio.mimeType || 'audio/wav',
                boundaries: [],
              };
              storeWorkerBlockCache(memKey, payload);
              return payload;
            } catch (gemErr) {
              const edgeMsg = lastErr instanceof Error ? lastErr.message : 'Edge TTS failed.';
              const gemMsg = gemErr instanceof Error ? gemErr.message : 'Gemini TTS failed.';
              throw new Error(`Edge: ${edgeMsg} | Gemini: ${gemMsg}`);
            }
          }
          throw lastErr instanceof Error ? lastErr : new Error('Unknown synthesis error.');
        })().finally(() => {
          TTS_BLOCK_IN_FLIGHT.delete(memKey);
        });
        TTS_BLOCK_IN_FLIGHT.set(memKey, synthesisPromise);
      }

      try {
        const result = await synthesisPromise;
        return Response.json(
          {
            audioBase64: result.audioBase64,
            contentType: result.contentType || 'audio/mpeg',
            boundaries: result.boundaries,
          },
          {
            headers: {
              'Cache-Control': 'private, max-age=3600',
              'Access-Control-Allow-Origin': '*',
              'X-TTS-Cache': 'MISS',
            },
          }
        );
      } catch (err) {
        const detail = err instanceof Error ? err.message : 'Unknown synthesis error.';
        return Response.json(
          {
            error: 'Could not generate voice audio right now. Please try again.',
            detail,
          },
          { status: 502 }
        );
      }
    }

    if (url.pathname === '/api/book-companion/learn') {
      if (request.method !== 'POST') {
        return Response.json({ error: 'Method not allowed.' }, { status: 405 });
      }
      const geminiKey = env.GEMINI_API_KEY?.trim();
      if (!geminiKey) {
        return Response.json(
          { error: 'The AI book companion needs GEMINI_API_KEY configured in Cloudflare.' },
          { status: 503 }
        );
      }
      try {
        const body = (await request.json()) as Record<string, unknown> | null;
        if (!body || typeof body !== 'object') {
          return Response.json({ error: 'Invalid request body.' }, { status: 400 });
        }
        const bookTitle =
          typeof body.bookTitle === 'string'
            ? body.bookTitle.trim().slice(0, 240)
            : 'Untitled Book';
        const bookAuthor =
          typeof body.bookAuthor === 'string'
            ? body.bookAuthor.trim().slice(0, 160)
            : 'Unknown author';
        const hasTranscript = body.hasTranscript !== false;
        const sourceText =
          typeof body.sourceText === 'string'
            ? body.sourceText.trim().slice(0, 260_000)
            : '';

        if (!sourceText) {
          return Response.json({ error: 'No book content provided to learn.' }, { status: 400 });
        }

        const learnSchema = {
          type: 'object',
          properties: {
            overview: { type: 'string', description: 'Concise 2-3 sentence summary of the book.' },
            setting: { type: 'string', description: 'Time period, locations, atmosphere, and tone.' },
            spoilerFreeTeaser: {
              type: 'string',
              description:
                'Strictly spoiler-free 2-3 sentence intro suitable before reading Chapter 1 (premise, mood, setting only — zero twists, deaths, hidden motives, betrayals, or endings).',
            },
            mainPlotArc: {
              type: 'string',
              description: 'Clear chronological plot summary covering beginning, middle, climax, and ending (from provided text).',
            },
            themes: { type: 'array', items: { type: 'string' }, description: '3 to 6 core themes or ideas.' },
            characters: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  role: { type: 'string' },
                  summary: { type: 'string' },
                  relationships: { type: 'string' },
                  firstChapter: { type: 'integer' },
                },
                required: ['name', 'role', 'summary'],
              },
            },
            chapterSummaries: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  number: { type: 'integer' },
                  title: { type: 'string' },
                  summary: {
                    type: 'string',
                    description: 'Chapter-local summary of ONLY what happens inside this chapter. Zero foreshadowing or references to later chapters.',
                  },
                  keyEvents: { type: 'array', items: { type: 'string' } },
                  characters: { type: 'array', items: { type: 'string' } },
                },
                required: ['number', 'title', 'summary', 'keyEvents', 'characters'],
              },
            },
            keyTerms: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  term: { type: 'string' },
                  meaning: { type: 'string' },
                },
                required: ['term', 'meaning'],
              },
            },
          },
          required: [
            'overview',
            'setting',
            'spoilerFreeTeaser',
            'mainPlotArc',
            'themes',
            'characters',
            'chapterSummaries',
            'keyTerms',
          ],
        };

        const systemInstruction = [
          `You are building a fast, accurate, reusable study memory for "${bookTitle}" by ${bookAuthor}.`,
          hasTranscript
            ? 'Extract facts strictly from the supplied book text. Look past blurbs/frontmatter noise to capture real characters, relationships, plot progression, chapter events, setting, and themes. Keep every entry crisp and dense so future Q&A can answer instantly.'
            : 'Only limited metadata (title, author, description) is available. Fill concise entries carefully without inventing unverified plot details, and keep chapterSummaries empty if no chapters are provided.',
          'STRICT SPOILER RULES FOR DIGEST: (1) spoilerFreeTeaser MUST reveal zero twists, deaths, betrayals, secret identities, or endings. (2) Every entry in chapterSummaries MUST describe ONLY events that occur within that specific chapter—NEVER add foreshadowing like "which later leads to" or mention future chapters.',
          'Return only valid JSON matching the requested schema.',
        ].join(' ');

        const response = await callGeminiInteraction(
          geminiKey,
          {
            model: 'gemini-3.5-flash-lite',
            system_instruction: systemInstruction,
            input: `Study this book content and produce its structured memory digest:\n\n"""\n${sourceText}\n"""`,
            generation_config: { thinking_level: 'minimal' },
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: learnSchema,
            },
            store: false,
          },
          45_000
        );

        const rawJson = extractGeminiOutputText(response);
        if (!rawJson) {
          return Response.json(
            { error: 'The learning step returned an empty summary. Please retry.' },
            { status: 502 }
          );
        }

        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(rawJson) as Record<string, unknown>;
        } catch {
          return Response.json(
            { error: 'Could not parse the learned book summary. Please retry.' },
            { status: 502 }
          );
        }

        const asStr = (v: unknown, max = 1200) =>
          typeof v === 'string' ? v.trim().slice(0, max) : '';
        const asStrArr = (v: unknown, limit: number, maxLen = 180) =>
          Array.isArray(v)
            ? v.map((x) => asStr(x, maxLen)).filter(Boolean).slice(0, limit)
            : [];

        const digest = {
          overview: asStr(parsed.overview, 1000) || `${bookTitle} by ${bookAuthor}.`,
          setting: asStr(parsed.setting, 500),
          spoilerFreeTeaser: asStr(parsed.spoilerFreeTeaser, 800),
          mainPlotArc: asStr(parsed.mainPlotArc, 2200),
          themes: asStrArr(parsed.themes, 8, 80),
          characters: Array.isArray(parsed.characters)
            ? parsed.characters
                .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === 'object')
                .slice(0, 25)
                .map((c) => ({
                  name: asStr(c.name, 100),
                  role: asStr(c.role, 100) || 'Character',
                  summary: asStr(c.summary, 420),
                  relationships: asStr(c.relationships, 260) || undefined,
                  firstChapter:
                    typeof c.firstChapter === 'number' && Number.isFinite(c.firstChapter) && c.firstChapter > 0
                      ? Math.round(c.firstChapter)
                      : undefined,
                }))
                .filter((c) => Boolean(c.name && c.summary))
            : [],
          chapterSummaries: Array.isArray(parsed.chapterSummaries)
            ? parsed.chapterSummaries
                .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === 'object')
                .slice(0, 45)
                .map((c, idx) => ({
                  number:
                    typeof c.number === 'number' && Number.isFinite(c.number) && c.number > 0
                      ? Math.round(c.number)
                      : idx + 1,
                  title: asStr(c.title, 160),
                  summary: asStr(c.summary, 460),
                  keyEvents: asStrArr(c.keyEvents, 5, 180),
                  characters: asStrArr(c.characters, 10, 80),
                }))
                .filter((c) => Boolean(c.summary))
            : [],
          keyTerms: Array.isArray(parsed.keyTerms)
            ? parsed.keyTerms
                .filter((k): k is Record<string, unknown> => Boolean(k) && typeof k === 'object')
                .slice(0, 14)
                .map((k) => ({
                  term: asStr(k.term, 80),
                  meaning: asStr(k.meaning, 260),
                }))
                .filter((k) => Boolean(k.term && k.meaning))
            : [],
        };

        return Response.json({ digest });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unexpected learning error.';
        const lower = msg.toLowerCase();
        if (lower.includes('api_key') || lower.includes('permission_denied') || lower.includes('403')) {
          return Response.json(
            { error: 'Could not reach Gemini with the configured Cloudflare API key.' },
            { status: 403 }
          );
        }
        if (lower.includes('resource_exhausted') || lower.includes('429')) {
          return Response.json(
            { error: 'The AI companion is temporarily rate-limited. It will retry shortly.' },
            { status: 429 }
          );
        }
        console.error('[book-companion/learn] worker error:', msg);
        return Response.json(
          { error: 'Could not learn this book right now. Please retry.', detail: msg },
          { status: 500 }
        );
      }
    }

    if (url.pathname === '/api/book-companion') {
      if (request.method !== 'POST') {
        return Response.json({ error: 'Method not allowed.' }, { status: 405 });
      }
      const geminiKey = env.GEMINI_API_KEY?.trim();
      if (!geminiKey) {
        return Response.json(
          { error: 'The AI book companion needs GEMINI_API_KEY configured in Cloudflare.' },
          { status: 503 }
        );
      }
      try {
        const body = (await request.json()) as Record<string, unknown> | null;
        if (!body || typeof body !== 'object') {
          return Response.json({ error: 'Invalid request body.' }, { status: 400 });
        }
        const question =
          typeof body.question === 'string' ? body.question.trim().slice(0, 1200) : '';
        if (!question) {
          return Response.json({ error: 'Please enter a question about the book.' }, { status: 400 });
        }

        const rawMode = typeof body.mode === 'string' ? body.mode : 'up_to_spot';
        const mode: 'before_reading' | 'up_to_spot' | 'full_book' =
          rawMode === 'before_reading' || rawMode === 'up_to_spot' || rawMode === 'full_book'
            ? rawMode
            : 'up_to_spot';

        const bookTitle =
          typeof body.bookTitle === 'string'
            ? body.bookTitle.trim().slice(0, 240)
            : 'Untitled Book';
        const bookAuthor =
          typeof body.bookAuthor === 'string'
            ? body.bookAuthor.trim().slice(0, 160)
            : 'Unknown author';
        const chapterLabel =
          typeof body.chapterLabel === 'string' ? body.chapterLabel.trim().slice(0, 180) : '';
        const spotPositionLabel =
          typeof body.spotPositionLabel === 'string'
            ? body.spotPositionLabel.trim().slice(0, 180)
            : '';
        const lastSentenceText =
          typeof body.lastSentenceText === 'string'
            ? body.lastSentenceText.trim().slice(0, 500)
            : '';
        const hasTranscript = body.hasTranscript !== false;
        const hasDigest = body.hasDigest === true;
        const contextText =
          typeof body.contextText === 'string' ? body.contextText.trim().slice(0, 65_000) : '';
        const targetedExcerpts =
          typeof body.targetedExcerpts === 'string'
            ? body.targetedExcerpts.trim().slice(0, 4_000)
            : '';

        const rawHistory = Array.isArray(body.history) ? body.history.slice(-6) : [];
        const historyTurns = rawHistory
          .filter(
            (item): item is { role: 'user' | 'assistant'; text: string } =>
              Boolean(item) &&
              typeof item === 'object' &&
              ((item as { role?: unknown }).role === 'user' ||
                (item as { role?: unknown }).role === 'assistant') &&
              typeof (item as { text?: unknown }).text === 'string'
          )
          .map((item) => ({
            role: item.role,
            text: item.text.trim().slice(0, 2000),
          }))
          .filter((item) => item.text.length > 0);

        const modeGuidance =
          mode === 'before_reading'
            ? [
                'MODE: BEFORE READING (STRICT ZERO-SPOILER FIREWALL).',
                '1. PURPOSE: Give a thorough, engaging orientation before the reader starts Chapter 1—covering the core premise, world/setting, mood, narrative style, major themes to watch for, historical/background context, and surface-level introductions to the starting cast.',
                '2. ABSOLUTE SPOILER BAN: Reveal ZERO plot twists, later character arcs, hidden identities, secret motives, romances, betrayals, deaths, or endings. EVEN IF you recognize this published book from pre-training knowledge, completely ignore everything beyond the opening premise.',
                '3. NO HINTS OR FORESHADOWING: Never tease ("keep an eye on...", "things soon turn dark for...", "little does she know...").',
                '4. IF ASKED ABOUT LATER EVENTS OR SPOILERS: Politely decline to spoil in Before Reading mode, offer only safe thematic/premise framing, and note they can switch to Up to My Spot or Full Book.',
              ].join('\n')
            : mode === 'up_to_spot'
            ? [
                `MODE: UP TO MY SPOT (${spotPositionLabel || chapterLabel || 'Current spot'}) — HARD TEMPORAL SPOILER FIREWALL.`,
                lastSentenceText
                  ? `EXACT VOICE BOUNDARY: The narrator voice stopped at this exact line: "${lastSentenceText}". Treat this line as a solid brick wall in time. Everything before and including this line is KNOWN; everything after this line DOES NOT EXIST YET.`
                  : 'EXACT VOICE BOUNDARY: Treat the supplied text as the complete universe of the story so far. Anything beyond it DOES NOT EXIST YET.',
                '1. SUPPRESS OUTSIDE BOOK KNOWLEDGE: Even if this is a famous book you recognize from pre-training memory, you are STRICTLY FORBIDDEN from using any knowledge of later sentences in this chapter, future chapters, future character roles, secret motives, twists, deaths, betrayals, or the ending.',
                '2. PRESENT-TENSE FRAMING ONLY: Explain characters, mysteries, and suspicions strictly as they stand up to the last voice-read sentence. Never hint, wink, or foreshadow ("for now", "at this point before...", "watch out for...", "she is secretly...").',
                '3. BE COMPREHENSIVE WITHIN THE BOUNDARY: Give rich, thorough, well-structured answers grounded in every chapter and sentence already read—covering events in chronological order, character relationships and motives shown so far, important details/dialogue, and themes emerging so far.',
                '4. UNREACHED CHARACTERS OR FUTURE QUESTIONS: If the reader asks about someone/something not yet reached up to the last spoken line, or asks what happens next, clearly state that the voice has not reached that part yet (referencing their current spot), refuse to spoil ahead, and invite them to switch to Full Book mode if they want spoilers.',
              ].join('\n')
            : [
                'MODE: FULL BOOK (COMPLETE ANALYSIS).',
                'Answer comprehensively using the full learned book memory and matching passages below. Connect characters, arcs, relationships, themes, payoffs, and chapter references clearly.',
              ].join('\n');

        const systemInstruction = [
          `You are Folio's deeply knowledgeable, spoiler-disciplined reading companion for "${bookTitle}" by ${bookAuthor}.`,
          modeGuidance,
          hasTranscript
            ? mode === 'up_to_spot'
              ? 'Ground every single plot fact, character detail, and timeline point strictly in the supplied read-so-far text and passages—never invent or pull from unread sections.'
              : hasDigest
              ? 'Answer promptly and comprehensively from the pre-learned book memory and matching passages provided without violating the mode spoiler rules.'
              : 'Ground every answer thoroughly in the supplied excerpt and state clearly if a detail is absent.'
            : 'No full text transcript is attached yet. Answer carefully from the available metadata and chapter position without spoiling ahead.',
          'Formatting: Write naturally, clearly, and thoroughly so answers work well both on screen and read aloud by a narrator voice. Use short paragraphs or clean numbered/plain points when helpful, and avoid markdown headers (#), tables, or code fences.',
        ].join('\n\n');

        const contextParts: string[] = [];
        if (contextText) {
          contextParts.push(
            `${
              mode === 'up_to_spot'
                ? 'Authorized book text strictly up to the last sentence the voice read'
                : hasDigest
                ? 'Pre-learned book memory'
                : 'Book excerpt'
            }:\n"""\n${contextText}\n"""`
          );
        }
        if (targetedExcerpts) {
          contextParts.push(
            `Relevant passages strictly within allowed reading scope:\n"""\n${targetedExcerpts}\n"""`
          );
        }
        const contextBlock =
          contextParts.length > 0 ? contextParts.join('\n\n') : 'No book text excerpt is available.';

        const normalizedHistory: Array<{ role: 'user' | 'assistant'; text: string }> = [];
        for (const turn of historyTurns) {
          if (normalizedHistory.length === 0 && turn.role !== 'user') continue;
          const prev = normalizedHistory[normalizedHistory.length - 1];
          if (prev && prev.role === turn.role) {
            normalizedHistory[normalizedHistory.length - 1] = turn;
          } else {
            normalizedHistory.push(turn);
          }
        }
        if (
          normalizedHistory.length > 0 &&
          normalizedHistory[normalizedHistory.length - 1].role === 'user'
        ) {
          normalizedHistory.pop();
        }

        const inputMessages: Array<{
          type: 'user_input' | 'model_output';
          content: Array<{ type: 'text'; text: string }>;
        }> = [];

        if (normalizedHistory.length === 0) {
          inputMessages.push({
            type: 'user_input',
            content: [{ type: 'text', text: `${contextBlock}\n\nReader question: ${question}` }],
          });
        } else {
          inputMessages.push({
            type: 'user_input',
            content: [
              {
                type: 'text',
                text: `${contextBlock}\n\nReader question: ${normalizedHistory[0].text}`,
              },
            ],
          });
          for (let i = 1; i < normalizedHistory.length; i += 1) {
            const turn = normalizedHistory[i];
            inputMessages.push({
              type: turn.role === 'user' ? 'user_input' : 'model_output',
              content: [{ type: 'text', text: turn.text }],
            });
          }
          inputMessages.push({
            type: 'user_input',
            content: [{ type: 'text', text: question }],
          });
        }

        const response = await callGeminiInteraction(
          geminiKey,
          {
            model: 'gemini-helium',
            system_instruction: systemInstruction,
            input: inputMessages,
            generation_config: { thinking_level: 'minimal' },
            store: false,
          },
          35_000
        );

        const answer = extractGeminiOutputText(response);
        if (!answer) {
          return Response.json(
            { error: 'The companion returned an empty response. Please try asking again.' },
            { status: 502 }
          );
        }

        return Response.json({ answer, mode });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unexpected companion error.';
        const lower = msg.toLowerCase();
        if (lower.includes('api_key') || lower.includes('permission_denied') || lower.includes('403')) {
          return Response.json(
            { error: 'Could not reach Gemini with the configured Cloudflare API key.' },
            { status: 403 }
          );
        }
        if (lower.includes('resource_exhausted') || lower.includes('429')) {
          return Response.json(
            { error: 'The AI companion is temporarily rate-limited. Please wait a moment and try again.' },
            { status: 429 }
          );
        }
        console.error('[book-companion] worker error:', msg);
        return Response.json(
          { error: 'Could not get an answer right now. Please try again.', detail: msg },
          { status: 500 }
        );
      }
    }

    if (env.ASSETS) {
      const assetRes = await env.ASSETS.fetch(request);
      if (
        NO_CACHE_ASSET_PATHS.has(url.pathname) ||
        /^\/workbox-[^/]+\.js$/.test(url.pathname)
      ) {
        const headers = new Headers(assetRes.headers);
        headers.set(
          'Cache-Control',
          'no-store, no-cache, must-revalidate, proxy-revalidate'
        );
        return new Response(assetRes.body, {
          status: assetRes.status,
          statusText: assetRes.statusText,
          headers,
        });
      }
      return assetRes;
    }

    return new Response('Not Found', { status: 404 });
  },
};
