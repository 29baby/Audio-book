// Lightweight Cloudflare Worker providing zero-API-key Free Neural Voices
// alongside static Vite dist assets for Cloudflare Workers hosting.

interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

interface WorkerEnv {
  ASSETS?: AssetsBinding;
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
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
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
  const timeoutMs = enableSentenceBoundaries ? 14_000 : 10_000;

  return await new Promise<EdgeSynthOutput>((resolve, reject) => {
    let settled = false;
    const timeoutId = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        ws.close();
      } catch {
        // Ignore
      }
      reject(new Error('Edge TTS synthesis timed out.'));
    }, timeoutMs);

    const finishError = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      try {
        ws.close();
      } catch {
        // Ignore
      }
      reject(err);
    };

    const finishSuccess = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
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
  cacheStatus: 'HIT' | 'EDGE' | 'MISS' = 'MISS'
): Response {
  const total = bytes.byteLength;
  const isGet = request.method === 'GET';
  const headers = new Headers({
    'Content-Type': 'audio/mpeg',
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

    if (request.method === 'OPTIONS' && url.pathname.startsWith('/api/free-tts/')) {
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
              console.error(
                `[free-tts] worker synthesis error (${attempt.voice}):`,
                err instanceof Error ? err.message : err
              );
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
        return buildAudioResponse(bytes, request, 'MISS');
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
            contentType: 'audio/mpeg',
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
              storeWorkerBlockCache(memKey, payload);
              return Response.json(
                {
                  audioBase64: payload.audioBase64,
                  contentType: 'audio/mpeg',
                  boundaries: Array.isArray(payload.boundaries) ? payload.boundaries : [],
                },
                {
                  headers: {
                    'Cache-Control': 'private, max-age=3600',
                    'Access-Control-Allow-Origin': '*',
                    'X-TTS-Cache': 'EDGE',
                  },
                }
              );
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
            { voice: entry.voiceName, backoffMs: 180 },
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
              console.error(
                `[free-tts] worker block synthesis error (${attempt.voice}):`,
                err instanceof Error ? err.message : err
              );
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
            contentType: 'audio/mpeg',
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
