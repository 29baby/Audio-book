const DEFAULT_MAX_COVER_DATA_URL_CHARS = 120_000;

/**
 * Encodes a canvas into a compact JPEG data URL guaranteed to stay under `maxChars`
 * so original PDF/EPUB/audio cover graphics persist safely in localStorage and Firestore.
 */
export function canvasToCompactCoverDataUrl(
  canvas: HTMLCanvasElement,
  quality = 0.78,
  maxChars = DEFAULT_MAX_COVER_DATA_URL_CHARS
): string | undefined {
  if (typeof document === 'undefined' || canvas.width <= 0 || canvas.height <= 0) {
    return undefined;
  }

  const qualities = [quality, 0.7, 0.6, 0.5].filter(
    (q, idx, arr) => q > 0 && q <= 1 && arr.indexOf(q) === idx
  );

  for (const q of qualities) {
    try {
      const encoded = canvas.toDataURL('image/jpeg', q);
      if (encoded.length <= maxChars) return encoded;
    } catch {
      return undefined;
    }
  }

  // Progressively downscale if a very intricate cover exceeds maxChars even at lower quality
  let w = canvas.width;
  let h = canvas.height;
  for (let step = 0; step < 3; step += 1) {
    w = Math.max(120, Math.round(w * 0.76));
    h = Math.max(160, Math.round(h * 0.76));
    const scaled = document.createElement('canvas');
    scaled.width = w;
    scaled.height = h;
    const ctx = scaled.getContext('2d');
    if (!ctx) break;
    ctx.drawImage(canvas, 0, 0, w, h);
    try {
      const encoded = scaled.toDataURL('image/jpeg', 0.62);
      if (encoded.length <= maxChars) return encoded;
    } catch {
      return undefined;
    }
  }

  return undefined;
}

/**
 * Downscales an image blob to a compact JPEG data URL suitable for localStorage & cloud persistence
 * and crisp display across Library, Player, MiniPlayer, and mobile lock-screen artwork.
 */
export async function blobToCompactCoverDataUrl(
  blob: Blob,
  maxWidth = 380,
  maxHeight = 560,
  quality = 0.76
): Promise<string | undefined> {
  if (typeof document === 'undefined' || !blob.size) return undefined;
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Invalid cover image'));
      el.src = url;
    });
    const ratio = Math.min(1, maxWidth / Math.max(1, img.naturalWidth), maxHeight / Math.max(1, img.naturalHeight));
    const width = Math.max(1, Math.round(img.naturalWidth * ratio));
    const height = Math.max(1, Math.round(img.naturalHeight * ratio));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    return canvasToCompactCoverDataUrl(canvas, quality);
  } catch {
    return undefined;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function readSynchsafeInt(view: DataView, offset: number): number {
  return (
    ((view.getUint8(offset) & 0x7f) << 21) |
    ((view.getUint8(offset + 1) & 0x7f) << 14) |
    ((view.getUint8(offset + 2) & 0x7f) << 7) |
    (view.getUint8(offset + 3) & 0x7f)
  );
}

function findAscii(bytes: Uint8Array, needle: string, start: number, end: number): number {
  const nLen = needle.length;
  const limit = Math.min(bytes.length, end) - nLen;
  for (let i = start; i <= limit; i++) {
    let matched = true;
    for (let j = 0; j < nLen; j++) {
      if (bytes[i + j] !== needle.charCodeAt(j)) {
        matched = false;
        break;
      }
    }
    if (matched) return i;
  }
  return -1;
}

/**
 * Extracts embedded front cover art from MP3 (ID3v2 APIC) or M4A/M4B (MP4 covr atom).
 * Only reads the first ~4 MB so huge multi-hour audiobook files import instantaneously.
 */
export async function extractAudioCoverDataUrl(file: Blob): Promise<string | undefined> {
  try {
    const sliceSize = Math.min(file.size, 4 * 1024 * 1024);
    const buffer = await file.slice(0, sliceSize).arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const view = new DataView(buffer);

    // 1. MP3 ID3v2 APIC frame
    if (
      bytes.length > 20 &&
      bytes[0] === 0x49 && // 'I'
      bytes[1] === 0x44 && // 'D'
      bytes[2] === 0x33    // '3'
    ) {
      const majorVersion = bytes[3];
      const tagSize = Math.min(bytes.length - 10, readSynchsafeInt(view, 6));
      let pos = 10;
      const limit = 10 + tagSize;

      while (pos + 10 < limit) {
        const frameId = String.fromCharCode(
          bytes[pos],
          bytes[pos + 1],
          bytes[pos + 2],
          bytes[pos + 3]
        );
        if (!/^[A-Z0-9]{4}$/.test(frameId)) break;
        const frameSize =
          majorVersion === 4
            ? readSynchsafeInt(view, pos + 4)
            : view.getUint32(pos + 4, false);
        if (frameSize <= 0 || pos + 10 + frameSize > bytes.length) break;

        if (frameId === 'APIC') {
          const frameStart = pos + 10;
          const frameEnd = frameStart + frameSize;
          const encoding = bytes[frameStart];
          let cursor = frameStart + 1;
          let mimeEnd = cursor;
          while (mimeEnd < frameEnd && bytes[mimeEnd] !== 0) mimeEnd++;
          const mime =
            new TextDecoder('ascii').decode(bytes.subarray(cursor, mimeEnd)) || 'image/jpeg';
          cursor = mimeEnd + 1; // skip null
          cursor += 1; // skip picture type byte

          // Skip description (terminated by 0x00 or 0x00 0x00 for UTF-16)
          if (encoding === 1 || encoding === 2) {
            while (cursor + 1 < frameEnd && !(bytes[cursor] === 0 && bytes[cursor + 1] === 0)) {
              cursor += 2;
            }
            cursor += 2;
          } else {
            while (cursor < frameEnd && bytes[cursor] !== 0) cursor++;
            cursor += 1;
          }

          if (cursor < frameEnd) {
            const imgBytes = bytes.subarray(cursor, frameEnd);
            const blob = new Blob([imgBytes], { type: mime.startsWith('image/') ? mime : 'image/jpeg' });
            const compact = await blobToCompactCoverDataUrl(blob);
            if (compact) return compact;
          }
        }
        pos += 10 + frameSize;
      }
    }

    // 2. MP4 / M4A / M4B `covr` atom -> nested `data` box
    const covrIdx = findAscii(bytes, 'covr', 0, bytes.length);
    if (covrIdx > 4) {
      const covrSize = view.getUint32(covrIdx - 4, false);
      const covrEnd = Math.min(bytes.length, covrIdx - 4 + Math.max(covrSize, 24));
      const dataIdx = findAscii(bytes, 'data', covrIdx + 4, covrEnd);
      if (dataIdx > 4 && dataIdx + 12 < bytes.length) {
        const dataBoxSize = view.getUint32(dataIdx - 4, false);
        const typeFlag = view.getUint32(dataIdx + 4, false);
        const payloadStart = dataIdx + 12;
        const payloadEnd = Math.min(bytes.length, dataIdx - 4 + dataBoxSize);
        if (payloadEnd > payloadStart) {
          const imgBytes = bytes.subarray(payloadStart, payloadEnd);
          const mime = typeFlag === 14 ? 'image/png' : 'image/jpeg';
          const blob = new Blob([imgBytes], { type: mime });
          const compact = await blobToCompactCoverDataUrl(blob);
          if (compact) return compact;
        }
      }
    }
  } catch {
    // Gracefully fall back to abstract cover art
  }
  return undefined;
}
