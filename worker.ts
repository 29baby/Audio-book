// Lightweight Cloudflare Worker providing zero-API-key Free Neural Voices
// alongside static Vite dist assets for Cloudflare Workers hosting.

interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

interface WorkerEnv {
  ASSETS?: AssetsBinding;
}

const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const WIN_EPOCH_SECS = 11644473600n;
const CHROMIUM_FULL_VERSION = '130.0.2849.68';
const OUTPUT_FORMAT = 'audio-24khz-48kbitrate-mono-mp3';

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

async function generateSecMsGecToken(): Promise<string> {
  const secs = BigInt(Math.floor(Date.now() / 1000)) + WIN_EPOCH_SECS;
  const rounded = secs - (secs % 300n);
  const ticks = rounded * 10000000n;
  const input = new TextEncoder().encode(`${ticks.toString()}${TRUSTED_CLIENT_TOKEN}`);
  const digest = await crypto.subtle.digest('SHA-256', input);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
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

async function synthesizeEdgeAudioBytes(
  text: string,
  voiceName: string,
  rateStr: string,
  pitchStr: string
): Promise<Uint8Array> {
  const gec = await generateSecMsGecToken();
  const connId = randomHex(16);
  const reqId = randomHex(16);
  const wsUrl =
    `https://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1` +
    `?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}` +
    `&Sec-MS-GEC=${gec}` +
    `&Sec-MS-GEC-Version=1-${CHROMIUM_FULL_VERSION}` +
    `&ConnectionId=${connId}`;

  const resp = await fetch(wsUrl, {
    headers: {
      Upgrade: 'websocket',
      Pragma: 'no-cache',
      'Cache-Control': 'no-cache',
      Origin: 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0',
      'Accept-Encoding': 'gzip, deflate, br',
      'Accept-Language': 'en-US,en;q=0.9',
    },
  });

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
              sentenceBoundaryEnabled: 'false',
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
    `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='${xmlLang}'>` +
    `<voice name='${voiceName}'>` +
    `<prosody pitch='${pitchStr}' rate='${rateStr}' volume='+0%'>${escapeSsmlText(text)}</prosody>` +
    `</voice></speak>`;

  const ssmlMsg =
    `X-RequestId:${reqId}\r\n` +
    `Content-Type:application/ssml+xml\r\n` +
    `X-Timestamp:${timestamp}\r\n` +
    `Path:ssml\r\n\r\n${ssml}`;

  const decoder = new TextDecoder();
  const audioChunks: Uint8Array[] = [];

  return await new Promise<Uint8Array>((resolve, reject) => {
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
    }, 10_000);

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
      resolve(combined);
    };

    ws.addEventListener('message', (event: MessageEvent) => {
      if (typeof event.data === 'string') {
        if (event.data.includes('Path:turn.end')) {
          finishSuccess();
        }
        return;
      }

      if (event.data instanceof ArrayBuffer) {
        const view = new DataView(event.data);
        if (event.data.byteLength < 2) return;
        const headerLen = view.getUint16(0, false);
        const headerEnd = 2 + headerLen;
        if (headerEnd > event.data.byteLength) return;
        const headerText = decoder.decode(new Uint8Array(event.data, 2, headerLen));
        if (headerText.includes('Path:audio')) {
          audioChunks.push(new Uint8Array(event.data, headerEnd));
        }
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

function buildAudioResponse(bytes: Uint8Array, request: Request): Response {
  const total = bytes.byteLength;
  const headers = new Headers({
    'Content-Type': 'audio/mpeg',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=3600',
    'Access-Control-Allow-Origin': '*',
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
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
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
      let rate = 0.98;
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
        rate = Number(url.searchParams.get('rate') ?? 0.98);
        pitch = Number(url.searchParams.get('pitch') ?? 1.0);
      }

      if (!text) {
        return Response.json({ error: 'Missing text for narration.' }, { status: 400 });
      }

      const entry = FREE_NEURAL_VOICE_MAP[profileId] ?? FREE_NEURAL_VOICE_MAP['clara-us'];
      const clampedRate = Math.max(0.6, Math.min(2.0, Number.isFinite(rate) ? rate : 0.98));
      const clampedPitch = Math.max(0.7, Math.min(1.35, Number.isFinite(pitch) ? pitch : 1.0));
      const ratePct = Math.round((clampedRate - 1) * 100);
      const rateStr = `${ratePct >= 0 ? '+' : ''}${ratePct}%`;
      const pitchHz = (entry.basePitchHz ?? 0) + Math.round((clampedPitch - 1) * 60);
      const clampedHz = Math.max(-45, Math.min(45, pitchHz));
      const pitchStr = `${clampedHz >= 0 ? '+' : ''}${clampedHz}Hz`;
      const cleanText = text.slice(0, 1800);

      for (const voiceName of [entry.voiceName, entry.fallbackVoice]) {
        try {
          const bytes = await synthesizeEdgeAudioBytes(cleanText, voiceName, rateStr, pitchStr);
          return buildAudioResponse(bytes, request);
        } catch {
          // Try fallback voice
        }
      }

      return Response.json(
        { error: 'Could not generate voice audio right now. Please try again.' },
        { status: 502 }
      );
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('Not Found', { status: 404 });
  },
};
