import 'dotenv/config';
import dns from 'node:dns/promises';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import express, { type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;

const MAX_HTML_BYTES = 8 * 1024 * 1024; // 8 MB for HTML / text / Markdown
const MAX_DOC_BYTES = 35 * 1024 * 1024; // 35 MB for direct PDF / EPUB links
const MAX_AUDIO_BYTES = 40 * 1024 * 1024; // 40 MB for direct audio file links
const FETCH_TIMEOUT_MS = 22_000;
const MAX_REDIRECTS = 5;

const ALLOWED_AUDIO_EXT_RE = /\.(mp3|m4b|m4a|wav|ogg|flac|aac|opus)$/i;

function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function isPrivateIPv6(ip: string): boolean {
  const lower = ip.toLowerCase().split('%')[0];
  if (lower === '::' || lower === '::1') return true;
  // IPv4-mapped IPv6 address ::ffff:a.b.c.d
  const v4Mapped = lower.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (v4Mapped) return isPrivateIPv4(v4Mapped[1]);
  // Unique local (fc00::/7), link-local (fe80::/10), multicast (ff00::/8)
  if (/^(fc|fd|fe8|fe9|fea|feb|ff)/.test(lower)) return true;
  return false;
}

function isBlockedIp(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) return isPrivateIPv4(ip);
  if (family === 6) return isPrivateIPv6(ip);
  return true;
}

/**
 * Converts common share/viewer URLs (Google Drive, Dropbox, GitHub, arXiv)
 * into their direct readable/downloadable equivalents — just like modern reader apps.
 */
function rewriteKnownShareUrl(raw: string): string {
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return candidate;
  }
  const host = parsed.hostname.toLowerCase();

  // Google Drive: /file/d/<ID>/view -> /uc?export=download&id=<ID>
  if (host === 'drive.google.com') {
    const fileMatch = parsed.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
    if (fileMatch) {
      return `https://drive.google.com/uc?export=download&id=${fileMatch[1]}`;
    }
    const openId = parsed.searchParams.get('id');
    if (parsed.pathname === '/open' && openId && /^[a-zA-Z0-9_-]+$/.test(openId)) {
      return `https://drive.google.com/uc?export=download&id=${openId}`;
    }
  }

  // Dropbox share links: force direct download (?dl=1)
  if (host === 'www.dropbox.com' || host === 'dropbox.com') {
    parsed.searchParams.set('dl', '1');
    return parsed.toString();
  }

  // GitHub file viewer -> raw file content
  if (host === 'github.com') {
    const blobMatch = parsed.pathname.match(/^\/([^/]+)\/([^/]+)\/blob\/(.+)$/);
    if (blobMatch) {
      return `https://raw.githubusercontent.com/${blobMatch[1]}/${blobMatch[2]}/${blobMatch[3]}`;
    }
  }

  // arXiv abstract page -> direct PDF
  if (host === 'arxiv.org' || host === 'www.arxiv.org') {
    const absMatch = parsed.pathname.match(/^\/abs\/([^?#]+)/);
    if (absMatch) {
      return `https://arxiv.org/pdf/${absMatch[1]}.pdf`;
    }
  }

  return parsed.toString();
}

async function assertPublicHttpUrl(raw: string): Promise<URL> {
  const candidate = rewriteKnownShareUrl(raw);
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('Please enter a valid web address starting with https://.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// links are supported.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Links with embedded credentials are not allowed.');
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) {
    throw new Error('Local or private network links cannot be fetched.');
  }

  if (net.isIP(host)) {
    if (isBlockedIp(host)) {
      throw new Error('Private or internal network addresses cannot be fetched.');
    }
    return parsed;
  }

  let addresses: { address: string; family: number }[];
  try {
    addresses = await dns.lookup(host, { all: true });
  } catch {
    throw new Error('Could not find that website. Check the link and try again.');
  }
  if (!addresses.length || addresses.some((a) => isBlockedIp(a.address))) {
    throw new Error('That link resolves to a private or restricted network address.');
  }
  return parsed;
}

function extractDispositionFilename(header: string | null): string {
  if (!header) return '';
  const utf8Match = header.match(/filename\*\s*=\s*UTF-8''([^;\r\n]+)/i);
  if (utf8Match) {
    try {
      return decodeURIComponent(utf8Match[1].trim().replace(/^["']|["']$/g, ''));
    } catch {
      return utf8Match[1].trim();
    }
  }
  const plainMatch = header.match(/filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;\r\n]+)/i);
  return (plainMatch?.[1] ?? plainMatch?.[2] ?? '').trim().replace(/^["']|["']$/g, '');
}

function detectKindFromMagicBytes(
  buffer: Buffer,
  fallback: 'pdf' | 'epub' | 'audio' | 'text'
): 'pdf' | 'epub' | 'audio' | 'text' {
  if (fallback !== 'text' || buffer.length < 12) return fallback;
  const ascii4 = buffer.subarray(0, 4).toString('ascii');
  const ascii5 = buffer.subarray(0, 5).toString('ascii');
  if (ascii5 === '%PDF-') return 'pdf';
  if (
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04 &&
    buffer.subarray(0, 160).toString('latin1').includes('epub')
  ) {
    return 'epub';
  }
  if (ascii4 === 'fLaC' || ascii4 === 'OggS' || ascii5.startsWith('ID3')) return 'audio';
  if (ascii4 === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WAVE') return 'audio';
  if (buffer.subarray(4, 8).toString('ascii') === 'ftyp') return 'audio';
  if (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0) return 'audio';
  return fallback;
}

function mergeCookiesFromHeaders(
  jar: Map<string, Map<string, string>>,
  origin: string,
  headers: Headers
): void {
  const getSetCookie = (headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
  const rawCookies = typeof getSetCookie === 'function' ? getSetCookie.call(headers) : [];
  if (rawCookies.length === 0) {
    const single = headers.get('set-cookie');
    if (single) rawCookies.push(single);
  }
  if (rawCookies.length === 0) return;

  let originJar = jar.get(origin);
  if (!originJar) {
    originJar = new Map();
    jar.set(origin, originJar);
  }
  for (const cookieStr of rawCookies) {
    const firstPart = cookieStr.split(';')[0];
    const eqIdx = firstPart.indexOf('=');
    if (eqIdx > 0) {
      const name = firstPart.slice(0, eqIdx).trim();
      const val = firstPart.slice(eqIdx + 1).trim();
      originJar.set(name, val);
    }
  }
}

function buildCookieHeader(jar: Map<string, Map<string, string>>, origin: string): string {
  const originJar = jar.get(origin);
  if (!originJar || originJar.size === 0) return '';
  return Array.from(originJar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function buildBrowserHeaders(variant: 'chrome' | 'minimal', cookieHeader: string): Record<string, string> {
  if (variant === 'minimal') {
    const headers: Record<string, string> = {
      'User-Agent':
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
    };
    if (cookieHeader) headers.Cookie = cookieHeader;
    return headers;
  }

  const headers: Record<string, string> = {
    'User-Agent':
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    Accept:
      'text/html,application/xhtml+xml,application/xml;q=0.9,application/pdf,application/epub+zip,audio/*;q=0.8,*/*;q=0.7',
    'Accept-Language': 'en-US,en;q=0.9',
    'Sec-CH-UA': '"Not/A)Brand";v="8", "Chromium";v="126", "Google Chrome";v="126"',
    'Sec-CH-UA-Mobile': '?0',
    'Sec-CH-UA-Platform': '"macOS"',
    'Sec-Fetch-Dest': 'document',
    'Sec-Fetch-Mode': 'navigate',
    'Sec-Fetch-Site': 'none',
    'Sec-Fetch-User': '?1',
    'Upgrade-Insecure-Requests': '1',
  };
  if (cookieHeader) headers.Cookie = cookieHeader;
  return headers;
}

async function safeFetchPublicUrl(rawUrl: string): Promise<{
  finalUrl: string;
  contentType: string;
  fileName: string;
  buffer: Buffer;
  kind: 'pdf' | 'epub' | 'audio' | 'text';
}> {
  let currentUrl = await assertPublicHttpUrl(rawUrl);
  const cookieJar = new Map<string, Map<string, string>>();
  let usedMinimalFallback = false;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
      const cookieHeader = buildCookieHeader(cookieJar, currentUrl.origin);
      const res = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: buildBrowserHeaders(usedMinimalFallback ? 'minimal' : 'chrome', cookieHeader),
      });

      mergeCookiesFromHeaders(cookieJar, currentUrl.origin, res.headers);

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) throw new Error('The link redirected without a destination.');
        const nextRaw = new URL(loc, currentUrl).toString();
        currentUrl = await assertPublicHttpUrl(nextRaw);
        continue;
      }

      if ((res.status === 403 || res.status === 406) && !usedMinimalFallback) {
        usedMinimalFallback = true;
        hop--;
        continue;
      }

      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          throw new Error(
            'This website blocked automated access or requires sign-in. Try saving the file or pasting the text instead.'
          );
        }
        throw new Error(`Could not load that link (HTTP ${res.status}).`);
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const dispName = extractDispositionFilename(res.headers.get('content-disposition'));
      const pathname = currentUrl.pathname.toLowerCase();
      const checkName = (dispName || pathname).toLowerCase();

      let kind: 'pdf' | 'epub' | 'audio' | 'text' = 'text';
      if (contentType.includes('application/pdf') || checkName.endsWith('.pdf')) {
        kind = 'pdf';
      } else if (
        contentType.includes('application/epub+zip') ||
        checkName.endsWith('.epub')
      ) {
        kind = 'epub';
      } else if (contentType.startsWith('audio/') || ALLOWED_AUDIO_EXT_RE.test(checkName)) {
        kind = 'audio';
      }

      const maxBytes =
        kind === 'audio'
          ? MAX_AUDIO_BYTES
          : kind === 'pdf' || kind === 'epub'
          ? MAX_DOC_BYTES
          : MAX_HTML_BYTES;

      const contentLength = Number(res.headers.get('content-length') || '0');
      if (contentLength > maxBytes) {
        throw new Error(
          `This file is too large to fetch by link (max ${Math.round(
            maxBytes / (1024 * 1024)
          )} MB). Try downloading and uploading it directly.`
        );
      }

      const reader = res.body?.getReader();
      if (!reader) {
        throw new Error('The link returned an empty response.');
      }

      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel();
            throw new Error(
              `This link exceeds the ${Math.round(
                maxBytes / (1024 * 1024)
              )} MB limit. Try downloading and uploading the file instead.`
            );
          }
          chunks.push(value);
        }
      }

      const buffer = Buffer.concat(chunks);
      kind = detectKindFromMagicBytes(buffer, kind);

      let rawName = dispName;
      if (!rawName) {
        try {
          rawName = decodeURIComponent(path.basename(currentUrl.pathname));
        } catch {
          rawName = path.basename(currentUrl.pathname);
        }
      }
      const safeFileName =
        rawName.replace(/[^\w.\- ()]/g, '_').slice(0, 120) ||
        (kind === 'text' ? 'linked-article' : `imported.${kind}`);

      return {
        finalUrl: currentUrl.toString(),
        contentType,
        fileName: safeFileName,
        buffer,
        kind,
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  throw new Error('Too many redirects while loading that link.');
}

function decodeHtmlEntities(input: string): string {
  const named: Record<string, string> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
    mdash: '—',
    ndash: '–',
    hellip: '…',
    lsquo: '‘',
    rsquo: '’',
    ldquo: '“',
    rdquo: '”',
    copy: '©',
  };
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&([a-zA-Z]+);/g, (full, name) => named[name.toLowerCase()] ?? full);
}

function cleanTextBlock(input: string): string {
  return decodeHtmlEntities(input)
    .replace(/\u00AD/g, '')
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function htmlFragmentToParagraphs(fragmentHtml: string): string[] {
  const { document } = parseHTML(`<!doctype html><html><body>${fragmentHtml}</body></html>`);
  document
    .querySelectorAll('script, style, noscript, svg, canvas, iframe, form, nav, aside, button, select, textarea')
    .forEach((el: Element) => el.remove());
  document.querySelectorAll('br').forEach((br: Element) => {
    br.replaceWith(document.createTextNode(' '));
  });

  const blocks = document.querySelectorAll('h1, h2, h3, h4, h5, h6, p, blockquote, li, pre');
  const out: string[] = [];

  if (blocks.length > 0) {
    blocks.forEach((el: Element) => {
      if (el.tagName !== 'P' && el.querySelector('p')) return;
      const text = cleanTextBlock(el.textContent ?? '');
      if (text.length >= 3) out.push(text);
    });
  } else {
    const raw = document.body?.textContent ?? '';
    raw
      .split(/\n{2,}/)
      .map(cleanTextBlock)
      .filter((t: string) => t.length >= 3)
      .forEach((t: string) => out.push(t));
  }

  return out;
}

function resolveCoverImageUrl(raw: unknown, baseUrl: string): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) return '';
  if (/\.svg(\?|#|$)/i.test(trimmed)) return '';
  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return '';
    return resolved.toString().slice(0, 1200);
  } catch {
    return '';
  }
}

function extractImageUrlFromJsonLdValue(val: unknown, baseUrl: string): string {
  if (typeof val === 'string') return resolveCoverImageUrl(val, baseUrl);
  if (Array.isArray(val)) {
    for (const item of val) {
      const found = extractImageUrlFromJsonLdValue(item, baseUrl);
      if (found) return found;
    }
    return '';
  }
  if (val && typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    return (
      resolveCoverImageUrl(obj.url, baseUrl) ||
      resolveCoverImageUrl(obj.contentUrl, baseUrl) ||
      resolveCoverImageUrl(obj.thumbnailUrl, baseUrl)
    );
  }
  return '';
}

function extractFirstArticleImage(fragmentHtml: string, baseUrl: string): string {
  try {
    const { document } = parseHTML(`<!doctype html><html><body>${fragmentHtml}</body></html>`);
    const imgs = Array.from(document.querySelectorAll('img'));
    for (const img of imgs) {
      const w = Number(img.getAttribute('width') || '0');
      const h = Number(img.getAttribute('height') || '0');
      if ((w > 0 && w < 120) || (h > 0 && h < 80)) continue;
      const src =
        img.getAttribute('data-src') ||
        img.getAttribute('data-original') ||
        img.getAttribute('src') ||
        '';
      if (/avatar|icon|logo|emoji|pixel|tracking|spacer|badge/i.test(src)) continue;
      const resolved = resolveCoverImageUrl(src, baseUrl);
      if (resolved) return resolved;
    }
  } catch {
    // Ignore
  }
  return '';
}

function extractFromJsonLd(document: Document, pageUrl: string): {
  title: string;
  author: string;
  coverImage: string;
  paragraphs: string[];
} | null {
  const scripts = Array.from(document.querySelectorAll('script[type="application/ld+json"]'));
  for (const script of scripts) {
    try {
      const raw = JSON.parse(script.textContent || '{}');
      const queue: Record<string, unknown>[] = Array.isArray(raw) ? raw : [raw];
      while (queue.length > 0) {
        const node = queue.shift();
        if (!node || typeof node !== 'object') continue;
        if (Array.isArray(node['@graph'])) {
          for (const g of node['@graph']) {
            if (g && typeof g === 'object') queue.push(g as Record<string, unknown>);
          }
        }
        const body = node.articleBody;
        if (typeof body === 'string' && body.trim().length > 180) {
          const title =
            typeof node.headline === 'string'
              ? cleanTextBlock(node.headline)
              : typeof node.name === 'string'
              ? cleanTextBlock(node.name)
              : '';
          let author = '';
          const rawAuthor = node.author;
          if (typeof rawAuthor === 'string') {
            author = cleanTextBlock(rawAuthor);
          } else if (Array.isArray(rawAuthor) && rawAuthor[0]) {
            const first = rawAuthor[0] as Record<string, unknown> | string;
            author =
              typeof first === 'string'
                ? cleanTextBlock(first)
                : typeof first?.name === 'string'
                ? cleanTextBlock(first.name)
                : '';
          } else if (rawAuthor && typeof rawAuthor === 'object') {
            const a = rawAuthor as Record<string, unknown>;
            if (typeof a.name === 'string') author = cleanTextBlock(a.name);
          }

          const coverImage =
            extractImageUrlFromJsonLdValue(node.image, pageUrl) ||
            extractImageUrlFromJsonLdValue(node.thumbnailUrl, pageUrl);

          const paragraphs = body
            .split(/\r?\n\s*\r?\n|\r?\n/)
            .map(cleanTextBlock)
            .filter((p) => p.length >= 20);
          if (paragraphs.length > 0) {
            return { title, author, coverImage, paragraphs };
          }
        }
      }
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }
  return null;
}

function extractFromFeedXml(xml: string, feedUrl: string): {
  title: string;
  author: string;
  coverImage: string;
  paragraphs: string[];
} | null {
  const { document } = parseHTML(xml);
  const items = Array.from(document.querySelectorAll('item, entry'));
  if (items.length === 0) return null;

  const feedTitle = cleanTextBlock(
    document.querySelector('channel > title, feed > title')?.textContent ?? ''
  );
  const paragraphs: string[] = [];

  for (const item of items.slice(0, 30)) {
    const itemTitle = cleanTextBlock(item.querySelector('title')?.textContent ?? '');
    const contentNode =
      item.querySelector('content\\:encoded, content, description, summary');
    const bodyHtml = contentNode?.textContent ?? '';
    const itemParas = htmlFragmentToParagraphs(bodyHtml);
    if (itemTitle) paragraphs.push(itemTitle);
    paragraphs.push(...itemParas);
  }

  const feedCoverRaw =
    document.querySelector('channel > itunes\\:image, feed > itunes\\:image')?.getAttribute('href') ||
    document.querySelector('channel > image > url')?.textContent?.trim() ||
    document.querySelector('media\\:thumbnail')?.getAttribute('url') ||
    document.querySelector('media\\:content[medium="image"]')?.getAttribute('url') ||
    document.querySelector('enclosure[type^="image/"]')?.getAttribute('url') ||
    '';
  const coverImage = resolveCoverImageUrl(feedCoverRaw, feedUrl);

  if (paragraphs.length === 0) return null;
  return {
    title: feedTitle || 'RSS Feed',
    author: feedTitle || 'Feed',
    coverImage,
    paragraphs,
  };
}

function extractReadableTextFromHtml(
  html: string,
  pageUrl: string
): {
  title: string;
  author: string;
  coverImage: string;
  paragraphs: string[];
  ampUrl: string;
} {
  const { document } = parseHTML(html);

  const metaContent = (selector: string) =>
    cleanTextBlock(document.querySelector(selector)?.getAttribute('content') ?? '');

  const ogTitle = metaContent('meta[property="og:title"]') || metaContent('meta[name="twitter:title"]');
  const docTitle = cleanTextBlock(document.querySelector('title')?.textContent ?? '');
  const metaAuthor =
    metaContent('meta[name="author"]') ||
    metaContent('meta[property="article:author"]') ||
    metaContent('meta[name="twitter:creator"]');
  const ampHref = document.querySelector('link[rel="amphtml"]')?.getAttribute('href') ?? '';
  let ampUrl = '';
  if (ampHref) {
    try {
      ampUrl = new URL(ampHref, pageUrl).toString();
    } catch {
      ampUrl = '';
    }
  }

  const metaCoverRaw =
    metaContent('meta[property="og:image:secure_url"]') ||
    metaContent('meta[property="og:image"]') ||
    metaContent('meta[name="twitter:image:src"]') ||
    metaContent('meta[name="twitter:image"]') ||
    document.querySelector('link[rel="image_src"]')?.getAttribute('href') ||
    '';
  const metaCoverImage = resolveCoverImageUrl(metaCoverRaw, pageUrl);

  // Stage 1: Mozilla Readability (Firefox Reader View engine)
  try {
    const cloned = parseHTML(html).document;
    const reader = new Readability(cloned, { charThreshold: 120 });
    const article = reader.parse();
    if (article?.content) {
      const paragraphs = htmlFragmentToParagraphs(article.content);
      const wordCount = paragraphs.join(' ').split(/\s+/).filter(Boolean).length;
      if (wordCount >= 35) {
        const coverImage =
          metaCoverImage || extractFirstArticleImage(article.content, pageUrl);
        return {
          title: cleanTextBlock(article.title || ogTitle || docTitle),
          author: cleanTextBlock(article.byline || metaAuthor || article.siteName || ''),
          coverImage,
          paragraphs,
          ampUrl,
        };
      }
    }
  } catch {
    // Fall through to structured extraction
  }

  // Stage 2: JSON-LD structured articleBody (great for Next.js / modern news sites)
  const ld = extractFromJsonLd(document, pageUrl);
  if (ld && ld.paragraphs.length > 0) {
    return {
      title: ld.title || ogTitle || docTitle,
      author: ld.author || metaAuthor,
      coverImage: metaCoverImage || ld.coverImage,
      paragraphs: ld.paragraphs,
      ampUrl,
    };
  }

  // Stage 3: Semantic DOM fallback (docs, transcripts, Wikipedia-style references)
  const container =
    document.querySelector('article') ??
    document.querySelector('main') ??
    document.querySelector('[role="main"]') ??
    document.body;

  const fallbackParagraphs = container
    ? htmlFragmentToParagraphs(container.innerHTML).filter((p) => {
        if (p.length < 20 && !/[.!?:]$/.test(p) && p.split(/\s+/).length < 3) return false;
        return true;
      })
    : [];

  return {
    title: ogTitle || docTitle || '',
    author: metaAuthor || '',
    coverImage:
      metaCoverImage || (container ? extractFirstArticleImage(container.innerHTML, pageUrl) : ''),
    paragraphs: fallbackParagraphs,
    ampUrl,
  };
}

const MAX_TTS_CHARS = 1500;
const VOICE_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;
const ALLOWED_ELEVENLABS_MODELS = new Set([
  'eleven_flash_v2_5',
  'eleven_multilingual_v2',
  'eleven_turbo_v2_5',
  'eleven_monolingual_v1',
]);

interface CachedVoicesPayload {
  fetchedAt: number;
  voices: {
    voice_id: string;
    name: string;
    category: string;
    description?: string;
    labels: Record<string, string>;
    preview_url: string;
  }[];
}

let voicesCache: CachedVoicesPayload | null = null;
const VOICES_CACHE_TTL_MS = 5 * 60 * 1000;

function getElevenLabsKey(): string {
  return (process.env.ELEVENLABS_API_KEY || '').trim();
}

const DEEPGRAM_VOICES = [
  {
    voice_id: 'aura-2-draco-en',
    name: 'Draco',
    gender: 'male' as const,
    accent: 'British',
    description: 'Warm, approachable, trustworthy baritone.',
    useCase: 'Storytelling',
  },
  {
    voice_id: 'aura-2-pandora-en',
    name: 'Pandora',
    gender: 'female' as const,
    accent: 'British',
    description: 'Smooth, calm, melodic, breathy tone.',
    useCase: 'Narration',
  },
  {
    voice_id: 'aura-2-thalia-en',
    name: 'Thalia',
    gender: 'female' as const,
    accent: 'American',
    description: 'Clear, confident, energetic, enthusiastic.',
    useCase: 'General',
  },
  {
    voice_id: 'aura-2-asteria-en',
    name: 'Asteria',
    gender: 'female' as const,
    accent: 'American',
    description: 'Clear, expressive, natural cadence.',
    useCase: 'Narration',
  },
  {
    voice_id: 'aura-2-athena-en',
    name: 'Athena',
    gender: 'female' as const,
    accent: 'American',
    description: 'Calm, poised, articulate delivery.',
    useCase: 'Essays & Study',
  },
  {
    voice_id: 'aura-2-andromeda-en',
    name: 'Andromeda',
    gender: 'female' as const,
    accent: 'American',
    description: 'Casual, expressive, comfortable tone.',
    useCase: 'Articles',
  },
  {
    voice_id: 'aura-2-helena-en',
    name: 'Helena',
    gender: 'female' as const,
    accent: 'American',
    description: 'Caring, natural, positive, friendly.',
    useCase: 'General',
  },
  {
    voice_id: 'aura-2-aurora-en',
    name: 'Aurora',
    gender: 'female' as const,
    accent: 'American',
    description: 'Bright, warm, inviting presence.',
    useCase: 'Articles',
  },
  {
    voice_id: 'aura-2-apollo-en',
    name: 'Apollo',
    gender: 'male' as const,
    accent: 'American',
    description: 'Confident, comfortable, casual voice.',
    useCase: 'Articles',
  },
  {
    voice_id: 'aura-2-arcas-en',
    name: 'Arcas',
    gender: 'male' as const,
    accent: 'American',
    description: 'Natural, smooth, clear articulation.',
    useCase: 'Narration',
  },
  {
    voice_id: 'aura-2-aries-en',
    name: 'Aries',
    gender: 'male' as const,
    accent: 'American',
    description: 'Warm, energetic, caring tone.',
    useCase: 'General',
  },
  {
    voice_id: 'aura-2-atlas-en',
    name: 'Atlas',
    gender: 'male' as const,
    accent: 'American',
    description: 'Authoritative, grounded, steady baritone.',
    useCase: 'Non-fiction',
  },
  {
    voice_id: 'aura-2-hyperion-en',
    name: 'Hyperion',
    gender: 'male' as const,
    accent: 'Australian',
    description: 'Caring, warm, empathetic cadence.',
    useCase: 'Storytelling',
  },
  {
    voice_id: 'aura-2-theia-en',
    name: 'Theia',
    gender: 'female' as const,
    accent: 'Australian',
    description: 'Expressive, polite, sincere, informative.',
    useCase: 'Essays & Study',
  },
  {
    voice_id: 'aura-angus-en',
    name: 'Angus',
    gender: 'male' as const,
    accent: 'Irish',
    description: 'Warm, friendly, natural storytelling voice.',
    useCase: 'Storytelling',
  },
  {
    voice_id: 'aura-2-amalthea-en',
    name: 'Amalthea',
    gender: 'female' as const,
    accent: 'Filipino',
    description: 'Engaging, natural, cheerful tone.',
    useCase: 'General',
  },
];

const DEEPGRAM_ALLOWED_IDS = new Set(DEEPGRAM_VOICES.map((v) => v.voice_id));

function getDeepgramKey(): string {
  return (process.env.DEEPGRAM_API_KEY || '').trim();
}

const FREE_NEURAL_VOICES = [
  { profileId: 'clara-us', voiceId: 'en-US-AvaNeural', name: 'Clara', gender: 'female', accent: 'American' },
  { profileId: 'eleanor-gb', voiceId: 'en-GB-SoniaNeural', name: 'Eleanor', gender: 'female', accent: 'British' },
  { profileId: 'meera-in', voiceId: 'en-IN-NeerjaExpressiveNeural', name: 'Meera', gender: 'female', accent: 'Indian' },
  { profileId: 'sienna-au', voiceId: 'en-AU-NatashaNeural', name: 'Sienna', gender: 'female', accent: 'Australian' },
  { profileId: 'aoife-ie', voiceId: 'en-GB-HollieNeural', name: 'Aoife', gender: 'female', accent: 'Irish' },
  { profileId: 'marcus-us', voiceId: 'en-US-ChristopherNeural', name: 'Marcus', gender: 'male', accent: 'American' },
  { profileId: 'arthur-gb', voiceId: 'en-GB-RyanNeural', name: 'Arthur', gender: 'male', accent: 'British' },
  { profileId: 'rohan-in', voiceId: 'en-IN-PrabhatNeural', name: 'Rohan', gender: 'male', accent: 'Indian' },
  { profileId: 'callum-sc', voiceId: 'en-IE-ConnorNeural', name: 'Callum', gender: 'male', accent: 'Scottish' },
  { profileId: 'liam-au', voiceId: 'en-NZ-MitchellNeural', name: 'Liam', gender: 'male', accent: 'Australian' },
] as const;

const FREE_PROFILE_TO_EDGE = new Map<string, string>(
  FREE_NEURAL_VOICES.map((v) => [v.profileId, v.voiceId])
);
const FREE_ALLOWED_EDGE_IDS = new Set<string>(FREE_NEURAL_VOICES.map((v) => v.voiceId));
const MAX_FREE_AUDIO_BYTES = 5 * 1024 * 1024;
const FREE_TTS_TIMEOUT_MS = 12_000;
const FREE_TTS_CACHE_MAX_BYTES = 24 * 1024 * 1024; // ~24 MB LRU audio cache
const FREE_TTS_MAX_CONCURRENT = 3;

const freeTtsCache = new Map<string, Buffer>();
let freeTtsCacheBytes = 0;
const freeTtsInFlight = new Map<string, Promise<Buffer>>();
let freeTtsActiveCount = 0;
const freeTtsWaiters: (() => void)[] = [];

interface PooledEdgeClient {
  voiceId: string;
  tts: MsEdgeTTS;
  ready: Promise<void>;
  chain: Promise<void>;
  lastUsed: number;
  broken: boolean;
  idleTimer: ReturnType<typeof setTimeout> | null;
}

const FREE_TTS_POOL_MAX = 3;
const FREE_TTS_IDLE_CLOSE_MS = 90_000;
const freeTtsPool = new Map<string, PooledEdgeClient>();

function disposeEdgeClient(client: PooledEdgeClient): void {
  client.broken = true;
  if (client.idleTimer) {
    clearTimeout(client.idleTimer);
    client.idleTimer = null;
  }
  if (freeTtsPool.get(client.voiceId) === client) {
    freeTtsPool.delete(client.voiceId);
  }
  try {
    client.tts.close();
  } catch {
    // Ignore close errors
  }
}

function touchEdgeClientIdleTimer(client: PooledEdgeClient): void {
  client.lastUsed = Date.now();
  if (client.idleTimer) clearTimeout(client.idleTimer);
  client.idleTimer = setTimeout(() => {
    if (!client.broken) {
      disposeEdgeClient(client);
    }
  }, FREE_TTS_IDLE_CLOSE_MS);
  client.idleTimer.unref?.();
}

function getOrCreateEdgeClient(edgeVoiceId: string): PooledEdgeClient {
  const existing = freeTtsPool.get(edgeVoiceId);
  if (existing && !existing.broken) {
    touchEdgeClientIdleTimer(existing);
    return existing;
  }

  // Evict least-recently-used socket if pool is full
  while (freeTtsPool.size >= FREE_TTS_POOL_MAX) {
    let oldest: PooledEdgeClient | null = null;
    for (const c of freeTtsPool.values()) {
      if (!oldest || c.lastUsed < oldest.lastUsed) oldest = c;
    }
    if (!oldest) break;
    disposeEdgeClient(oldest);
  }

  const tts = new MsEdgeTTS();
  const client: PooledEdgeClient = {
    voiceId: edgeVoiceId,
    tts,
    ready: tts.setMetadata(edgeVoiceId, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3),
    chain: Promise.resolve(),
    lastUsed: Date.now(),
    broken: false,
    idleTimer: null,
  };
  client.ready.catch(() => {
    disposeEdgeClient(client);
  });
  touchEdgeClientIdleTimer(client);
  freeTtsPool.set(edgeVoiceId, client);
  return client;
}

function buildEdgeProsodyOptions(clampedPitch: number): { pitch: string } | undefined {
  // Omitting <prosody> on natural pitch avoids Microsoft's slower SSML path (3x faster TTFB).
  if (Math.abs(clampedPitch) <= 2) return undefined;
  return { pitch: `${clampedPitch > 0 ? '+' : ''}${clampedPitch}%` };
}

function getCachedFreeTts(key: string): Buffer | null {
  const hit = freeTtsCache.get(key);
  if (!hit) return null;
  // Refresh LRU recency
  freeTtsCache.delete(key);
  freeTtsCache.set(key, hit);
  return hit;
}

function setCachedFreeTts(key: string, buf: Buffer): void {
  if (buf.byteLength === 0 || buf.byteLength > 2 * 1024 * 1024) return;
  const existing = freeTtsCache.get(key);
  if (existing) {
    freeTtsCacheBytes -= existing.byteLength;
    freeTtsCache.delete(key);
  }
  while (freeTtsCacheBytes + buf.byteLength > FREE_TTS_CACHE_MAX_BYTES && freeTtsCache.size > 0) {
    const oldestKey = freeTtsCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = freeTtsCache.get(oldestKey);
    freeTtsCache.delete(oldestKey);
    if (oldest) freeTtsCacheBytes -= oldest.byteLength;
  }
  freeTtsCache.set(key, buf);
  freeTtsCacheBytes += buf.byteLength;
}

async function acquireFreeTtsSlot(): Promise<void> {
  if (freeTtsActiveCount < FREE_TTS_MAX_CONCURRENT) {
    freeTtsActiveCount += 1;
    return;
  }
  await new Promise<void>((resolve) => {
    freeTtsWaiters.push(resolve);
  });
  freeTtsActiveCount += 1;
}

function releaseFreeTtsSlot(): void {
  freeTtsActiveCount = Math.max(0, freeTtsActiveCount - 1);
  const next = freeTtsWaiters.shift();
  if (next) next();
}

function escapeSsmlText(input: string): string {
  // Strip illegal XML control characters before escaping SSML entities.
  // eslint-disable-next-line no-control-regex
  const cleaned = input.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ');
  return cleaned
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function resolveFreeNeuralVoiceId(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return FREE_NEURAL_VOICES[0].voiceId;
  const mapped = FREE_PROFILE_TO_EDGE.get(trimmed);
  if (mapped) return mapped;
  if (FREE_ALLOWED_EDGE_IDS.has(trimmed)) return trimmed;
  return null;
}

async function streamFreeNeuralWithPool(
  edgeVoiceId: string,
  safeText: string,
  clampedPitch: number,
  onChunk: (buf: Buffer) => void,
  isAborted: () => boolean
): Promise<Buffer> {
  const runOnce = (forceFresh: boolean): Promise<Buffer> => {
    if (forceFresh) {
      const stale = freeTtsPool.get(edgeVoiceId);
      if (stale) disposeEdgeClient(stale);
    }
    const client = getOrCreateEdgeClient(edgeVoiceId);
    let resolveJob!: (buf: Buffer) => void;
    let rejectJob!: (err: Error) => void;
    const jobPromise = new Promise<Buffer>((res, rej) => {
      resolveJob = res;
      rejectJob = rej;
    });

    // Serialize synthesis on the same WebSocket so concurrent calls never collide.
    client.chain = client.chain
      .catch(() => {})
      .then(async () => {
        if (isAborted()) {
          rejectJob(new Error('Client aborted request.'));
          return;
        }
        await acquireFreeTtsSlot();
        try {
          if (client.broken) {
            throw new Error('Pooled voice socket closed.');
          }
          await client.ready;
          if (isAborted()) {
            throw new Error('Client aborted request.');
          }
          touchEdgeClientIdleTimer(client);

          const prosody = buildEdgeProsodyOptions(clampedPitch);
          const { audioStream } = client.tts.toStream(safeText, prosody);

          const buf = await new Promise<Buffer>((resolve, reject) => {
            const chunks: Buffer[] = [];
            let total = 0;
            let settled = false;

            const finish = (err: Error | null, combined?: Buffer) => {
              if (settled) return;
              settled = true;
              clearTimeout(timer);
              if (abortCheckTimer) clearInterval(abortCheckTimer);
              if (err) reject(err);
              else resolve(combined ?? Buffer.alloc(0));
            };

            const destroyStream = () => {
              try {
                audioStream.destroy();
              } catch {
                // Ignore
              }
            };

            const timer = setTimeout(() => {
              destroyStream();
              disposeEdgeClient(client);
              finish(new Error('Free voice narration timed out.'));
            }, FREE_TTS_TIMEOUT_MS);

            const abortCheckTimer = setInterval(() => {
              if (isAborted()) {
                destroyStream();
                // Closing socket cancels server-side synthesis cleanly on disconnect.
                disposeEdgeClient(client);
                finish(new Error('Client aborted request.'));
              }
            }, 150);

            audioStream.on('data', (chunk: Buffer | Uint8Array) => {
              if (isAborted()) {
                destroyStream();
                disposeEdgeClient(client);
                finish(new Error('Client aborted request.'));
                return;
              }
              const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
              total += part.byteLength;
              if (total > MAX_FREE_AUDIO_BYTES) {
                destroyStream();
                disposeEdgeClient(client);
                finish(new Error('Generated audio exceeded maximum size limit.'));
                return;
              }
              chunks.push(part);
              onChunk(part);
            });

            audioStream.on('end', () => {
              const combined = Buffer.concat(chunks);
              if (combined.byteLength === 0) {
                disposeEdgeClient(client);
                finish(new Error('No audio data received from free voice engine.'));
              } else {
                touchEdgeClientIdleTimer(client);
                finish(null, combined);
              }
            });

            audioStream.on('error', (err: Error) => {
              disposeEdgeClient(client);
              finish(err || new Error('Free voice stream error.'));
            });
          });

          resolveJob(buf);
        } catch (err) {
          if (!client.broken) {
            disposeEdgeClient(client);
          }
          rejectJob(err instanceof Error ? err : new Error('Free voice stream error.'));
        } finally {
          releaseFreeTtsSlot();
        }
      });

    return jobPromise;
  };

  let sentAny = false;
  const wrappedOnChunk = (buf: Buffer) => {
    sentAny = true;
    onChunk(buf);
  };

  try {
    return await runOnce(false);
  } catch (err) {
    if (isAborted() || sentAny) {
      throw err;
    }
    // Retry once on a brand-new WebSocket if the warm socket closed before sending audio.
    const retryBuf = await new Promise<Buffer>((resolve, reject) => {
      setTimeout(() => {
        if (isAborted()) {
          reject(new Error('Client aborted request.'));
          return;
        }
        const stale = freeTtsPool.get(edgeVoiceId);
        if (stale) disposeEdgeClient(stale);
        const client = getOrCreateEdgeClient(edgeVoiceId);
        client.chain = client.chain
          .catch(() => {})
          .then(async () => {
            await acquireFreeTtsSlot();
            try {
              await client.ready;
              if (isAborted()) throw new Error('Client aborted request.');
              const prosody = buildEdgeProsodyOptions(clampedPitch);
              const { audioStream } = client.tts.toStream(safeText, prosody);
              const combined = await new Promise<Buffer>((resStream, rejStream) => {
                const chunks: Buffer[] = [];
                let total = 0;
                let settled = false;
                const finish = (streamErr: Error | null, out?: Buffer) => {
                  if (settled) return;
                  settled = true;
                  clearTimeout(timer);
                  if (streamErr) rejStream(streamErr);
                  else resStream(out ?? Buffer.alloc(0));
                };
                const timer = setTimeout(() => {
                  try {
                    audioStream.destroy();
                  } catch {
                    // Ignore
                  }
                  disposeEdgeClient(client);
                  finish(new Error('Free voice narration timed out.'));
                }, FREE_TTS_TIMEOUT_MS);
                audioStream.on('data', (chunk: Buffer | Uint8Array) => {
                  if (isAborted()) {
                    try {
                      audioStream.destroy();
                    } catch {
                      // Ignore
                    }
                    disposeEdgeClient(client);
                    finish(new Error('Client aborted request.'));
                    return;
                  }
                  const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                  total += part.byteLength;
                  if (total > MAX_FREE_AUDIO_BYTES) {
                    try {
                      audioStream.destroy();
                    } catch {
                      // Ignore
                    }
                    disposeEdgeClient(client);
                    finish(new Error('Generated audio exceeded maximum size limit.'));
                    return;
                  }
                  chunks.push(part);
                  wrappedOnChunk(part);
                });
                audioStream.on('end', () => {
                  const full = Buffer.concat(chunks);
                  if (full.byteLength === 0) {
                    disposeEdgeClient(client);
                    finish(new Error('No audio data received from free voice engine.'));
                  } else {
                    touchEdgeClientIdleTimer(client);
                    finish(null, full);
                  }
                });
                audioStream.on('error', (streamErr: Error) => {
                  disposeEdgeClient(client);
                  finish(streamErr || new Error('Free voice stream error.'));
                });
              });
              resolve(combined);
            } catch (retryErr) {
              disposeEdgeClient(client);
              reject(retryErr instanceof Error ? retryErr : new Error('Free voice stream error.'));
            } finally {
              releaseFreeTtsSlot();
            }
          });
      }, 120);
    });
    return retryBuf;
  }
}

async function synthesizeFreeNeuralMp3(
  text: string,
  edgeVoiceId: string,
  pitchPct: number
): Promise<Buffer> {
  const clampedPitch = Math.max(-18, Math.min(18, Math.round(pitchPct)));
  const effectivePitch = Math.abs(clampedPitch) <= 2 ? 0 : clampedPitch;
  const cacheKey = `${edgeVoiceId}|${effectivePitch}|${text}`;

  const cached = getCachedFreeTts(cacheKey);
  if (cached) return cached;

  const inFlight = freeTtsInFlight.get(cacheKey);
  if (inFlight) return inFlight;

  const safeText = escapeSsmlText(text);

  const work = streamFreeNeuralWithPool(
    edgeVoiceId,
    safeText,
    effectivePitch,
    () => {},
    () => false
  )
    .then((buf) => {
      setCachedFreeTts(cacheKey, buf);
      return buf;
    })
    .finally(() => {
      freeTtsInFlight.delete(cacheKey);
    });

  freeTtsInFlight.set(cacheKey, work);
  return work;
}

function clampNumber(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  // ElevenLabs availability check (never exposes the key)
  app.get('/api/elevenlabs/status', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ configured: Boolean(getElevenLabsKey()) });
  });

  // Fetch available ElevenLabs voices via server-side key
  app.get('/api/elevenlabs/voices', async (_req: Request, res: Response) => {
    const apiKey = getElevenLabsKey();
    if (!apiKey) {
      res.status(503).json({
        error: 'ELEVENLABS_API_KEY is not configured in server secrets.',
      });
      return;
    }

    if (voicesCache && Date.now() - voicesCache.fetchedAt < VOICES_CACHE_TTL_MS) {
      res.json({ voices: voicesCache.voices });
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    try {
      const upstream = await fetch('https://api.elevenlabs.io/v1/voices', {
        method: 'GET',
        headers: {
          'xi-api-key': apiKey,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });

      if (!upstream.ok) {
        const msg =
          upstream.status === 401
            ? 'Your ElevenLabs API key appears invalid or lacks voices permission.'
            : `ElevenLabs voices request failed (HTTP ${upstream.status}).`;
        res.status(upstream.status >= 400 && upstream.status < 500 ? upstream.status : 502).json({
          error: msg,
        });
        return;
      }

      const data = (await upstream.json()) as {
        voices?: {
          voice_id?: string;
          name?: string;
          category?: string;
          description?: string;
          labels?: Record<string, string>;
          preview_url?: string;
        }[];
      };

      const safeVoices = (data.voices ?? [])
        .filter((v): v is Required<Pick<typeof v, 'voice_id' | 'name'>> & typeof v =>
          Boolean(v.voice_id && v.name && VOICE_ID_RE.test(v.voice_id))
        )
        .map((v) => ({
          voice_id: v.voice_id,
          name: v.name,
          category: typeof v.category === 'string' ? v.category : 'premade',
          description:
            typeof v.description === 'string' && v.description.trim()
              ? v.description.trim().slice(0, 260)
              : undefined,
          labels:
            v.labels && typeof v.labels === 'object'
              ? Object.fromEntries(
                  Object.entries(v.labels)
                    .filter(([, val]) => typeof val === 'string')
                    .map(([k, val]) => [k, val])
                )
              : {},
          preview_url:
            typeof v.preview_url === 'string' && v.preview_url.startsWith('https://')
              ? v.preview_url
              : '',
        }))
        .sort((a, b) => a.name.localeCompare(b.name));

      voicesCache = { fetchedAt: Date.now(), voices: safeVoices };
      res.json({ voices: safeVoices });
    } catch (err) {
      const message =
        err instanceof Error && err.name === 'AbortError'
          ? 'Timed out while loading voices from ElevenLabs.'
          : 'Could not reach ElevenLabs right now.';
      res.status(502).json({ error: message });
    } finally {
      clearTimeout(timeout);
    }
  });

  // Synthesize speech chunk via ElevenLabs REST API
  app.post('/api/elevenlabs/tts', async (req: Request, res: Response) => {
    const apiKey = getElevenLabsKey();
    if (!apiKey) {
      res.status(503).json({
        error: 'ELEVENLABS_API_KEY is not configured in server secrets.',
      });
      return;
    }

    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    const voiceId = typeof req.body?.voiceId === 'string' ? req.body.voiceId.trim() : '';
    const rawModel =
      typeof req.body?.modelId === 'string' ? req.body.modelId.trim() : 'eleven_flash_v2_5';
    const modelId = ALLOWED_ELEVENLABS_MODELS.has(rawModel)
      ? rawModel
      : 'eleven_flash_v2_5';

    if (!text) {
      res.status(400).json({ error: 'Text is required for narration.' });
      return;
    }
    if (text.length > MAX_TTS_CHARS) {
      res.status(400).json({ error: `Text chunk exceeds ${MAX_TTS_CHARS} character limit.` });
      return;
    }
    if (!VOICE_ID_RE.test(voiceId)) {
      res.status(400).json({ error: 'Invalid ElevenLabs voice ID.' });
      return;
    }

    const stability = clampNumber(req.body?.stability, 0, 1, 0.5);
    const similarityBoost = clampNumber(req.body?.similarityBoost, 0, 1, 0.75);
    const style = clampNumber(req.body?.style, 0, 1, 0.08);
    const speed = clampNumber(req.body?.speed, 0.7, 1.2, 1.0);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 25_000);

    try {
      const upstream = await fetch(
        `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(
          voiceId
        )}?output_format=mp3_44100_128`,
        {
          method: 'POST',
          headers: {
            'xi-api-key': apiKey,
            'Content-Type': 'application/json',
            Accept: 'audio/mpeg',
          },
          body: JSON.stringify({
            text,
            model_id: modelId,
            voice_settings: {
              stability,
              similarity_boost: similarityBoost,
              style,
              use_speaker_boost: true,
              speed,
            },
          }),
          signal: controller.signal,
        }
      );

      if (!upstream.ok) {
        let errDetail = `ElevenLabs narration failed (HTTP ${upstream.status}).`;
        let errCode = '';
        let upstreamMsg = '';
        try {
          const errJson = (await upstream.json()) as {
            detail?: { status?: string; code?: string; message?: string } | string;
          };
          if (typeof errJson.detail === 'string') {
            upstreamMsg = errJson.detail;
          } else if (errJson.detail && typeof errJson.detail === 'object') {
            errCode = String(errJson.detail.status || errJson.detail.code || '');
            if (errJson.detail.message) upstreamMsg = errJson.detail.message;
          }
        } catch {
          // Keep default message
        }

        const lowerCode = errCode.toLowerCase();
        const lowerMsg = upstreamMsg.toLowerCase();

        if (lowerCode.includes('quota_exceeded') || lowerMsg.includes('quota')) {
          errDetail =
            'Your ElevenLabs character quota has been reached for this period. Top up your plan or switch to Free Voices (unlimited & background ready).';
        } else if (
          lowerCode.includes('detected_unusual_activity') ||
          lowerMsg.includes('unusual activity') ||
          lowerMsg.includes('free tier usage disabled')
        ) {
          errDetail =
            'ElevenLabs temporarily paused free-tier narration from this shared cloud server IP. Upgrade to a paid ElevenLabs plan or switch to Free Voices to keep listening right away.';
        } else if (
          lowerCode.includes('missing_permissions') ||
          lowerMsg.includes('missing the permission')
        ) {
          errDetail =
            'Your ElevenLabs API key is missing the text_to_speech permission. Enable it in ElevenLabs → Developers → API Keys.';
        } else if (lowerCode.includes('invalid_api_key') || upstream.status === 401) {
          errDetail =
            upstreamMsg ||
            'Invalid ElevenLabs API key or missing text-to-speech permission.';
        } else if (upstream.status === 429) {
          errDetail =
            upstreamMsg ||
            'ElevenLabs rate limit or character quota reached. Try again shortly or switch to Free Voices.';
        } else if (upstreamMsg) {
          errDetail = upstreamMsg;
        }

        res.status(upstream.status >= 400 && upstream.status < 500 ? upstream.status : 502).json({
          error: errDetail,
          code: errCode || undefined,
        });
        return;
      }

      const audioBuf = Buffer.from(await upstream.arrayBuffer());
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.send(audioBuf);
    } catch (err) {
      const message =
        err instanceof Error && err.name === 'AbortError'
          ? 'ElevenLabs narration timed out.'
          : 'Could not reach ElevenLabs to generate audio.';
      res.status(502).json({ error: message });
    } finally {
      clearTimeout(timeout);
    }
  });

  // Deepgram Aura availability check (never exposes the key)
  app.get('/api/deepgram/status', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ configured: Boolean(getDeepgramKey()) });
  });

  // Curated Deepgram Aura-2 / Aura-1 English voice catalog
  app.get('/api/deepgram/voices', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.json({ voices: DEEPGRAM_VOICES });
  });

  // Synthesize speech chunk via Deepgram Aura REST API
  app.post('/api/deepgram/tts', async (req: Request, res: Response) => {
    const apiKey = getDeepgramKey();
    if (!apiKey) {
      res.status(503).json({
        error: 'DEEPGRAM_API_KEY is not configured in server secrets.',
      });
      return;
    }

    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    const voiceId =
      typeof req.body?.voiceId === 'string' && req.body.voiceId.trim()
        ? req.body.voiceId.trim()
        : 'aura-2-draco-en';

    if (!text) {
      res.status(400).json({ error: 'Text is required for narration.' });
      return;
    }
    if (text.length > MAX_TTS_CHARS) {
      res.status(400).json({ error: `Text chunk exceeds ${MAX_TTS_CHARS} character limit.` });
      return;
    }
    if (!DEEPGRAM_ALLOWED_IDS.has(voiceId)) {
      res.status(400).json({ error: 'Invalid Deepgram voice ID.' });
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 25_000);

    try {
      const upstream = await fetch(
        `https://api.deepgram.com/v1/speak?model=${encodeURIComponent(voiceId)}&encoding=mp3`,
        {
          method: 'POST',
          headers: {
            Authorization: `Token ${apiKey}`,
            'Content-Type': 'application/json',
            Accept: 'audio/mpeg',
          },
          body: JSON.stringify({ text }),
          signal: controller.signal,
        }
      );

      if (!upstream.ok) {
        let errDetail = `Deepgram narration failed (HTTP ${upstream.status}).`;
        let errCode = '';
        let upstreamMsg = '';
        try {
          const errJson = (await upstream.json()) as {
            err_code?: string;
            err_msg?: string;
            error?: string;
            message?: string;
          };
          errCode = String(errJson.err_code || '');
          upstreamMsg = String(errJson.err_msg || errJson.message || errJson.error || '');
        } catch {
          // Keep default message
        }

        const lowerCode = errCode.toLowerCase();
        const lowerMsg = upstreamMsg.toLowerCase();

        if (upstream.status === 401 || lowerCode.includes('invalid_auth')) {
          errDetail =
            'Your Deepgram API key appears invalid. Double-check DEEPGRAM_API_KEY in Settings → Secrets.';
        } else if (
          upstream.status === 402 ||
          lowerCode.includes('insufficient_funds') ||
          lowerMsg.includes('insufficient') ||
          lowerMsg.includes('credit') ||
          lowerMsg.includes('balance')
        ) {
          errDetail =
            'Your Deepgram account balance or free credit has been reached. Top up in Deepgram Console or switch to Free Voices.';
        } else if (upstream.status === 403 || lowerMsg.includes('permission')) {
          errDetail =
            'Your Deepgram API key lacks permission for Text-to-Speech. Create a key with Speak access in Deepgram Console.';
        } else if (upstream.status === 429) {
          errDetail =
            'Deepgram rate limit reached. Try again shortly or switch to Free Voices.';
        } else if (upstreamMsg) {
          errDetail = upstreamMsg;
        }

        res.status(upstream.status >= 400 && upstream.status < 500 ? upstream.status : 502).json({
          error: errDetail,
          code: errCode || undefined,
        });
        return;
      }

      const audioBuf = Buffer.from(await upstream.arrayBuffer());
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.send(audioBuf);
    } catch (err) {
      const message =
        err instanceof Error && err.name === 'AbortError'
          ? 'Deepgram narration timed out.'
          : 'Could not reach Deepgram to generate audio.';
      res.status(502).json({ error: message });
    } finally {
      clearTimeout(timeout);
    }
  });

  // Free neural TTS availability check (zero API key required, lock-screen MP3 output)
  app.get('/api/free-tts/status', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.json({
      configured: true,
      engine: 'edge-neural',
      voices: FREE_NEURAL_VOICES,
    });
  });

  // Free neural MP3 synthesis so free voices play on the persistent <audio> element in the background
  app.post('/api/free-tts/tts', async (req: Request, res: Response) => {
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    const rawVoiceId = typeof req.body?.voiceId === 'string' ? req.body.voiceId : '';
    const edgeVoiceId = resolveFreeNeuralVoiceId(rawVoiceId);

    if (!text) {
      res.status(400).json({ error: 'Text is required for narration.' });
      return;
    }
    if (text.length > MAX_TTS_CHARS) {
      res.status(400).json({ error: `Text chunk exceeds ${MAX_TTS_CHARS} character limit.` });
      return;
    }
    if (!edgeVoiceId) {
      res.status(400).json({ error: 'Invalid voice ID.' });
      return;
    }

    const pitchMultiplier = clampNumber(req.body?.pitch, 0.7, 1.35, 1.0);
    // Map Folio's 0.7–1.35 pitch slider to a subtle natural SSML percentage (-18% to +18%)
    const pitchPct = Math.round(((pitchMultiplier - 1.0) / 0.35) * 18);

    try {
      const audioBuf = await synthesizeFreeNeuralMp3(text, edgeVoiceId, pitchPct);
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.send(audioBuf);
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Could not generate free voice audio right now.';
      res.status(502).json({ error: message });
    }
  });

  // Low-latency chunked MP3 stream for direct <audio src="..."> playback inside user tap gesture
  app.get('/api/free-tts/stream', async (req: Request, res: Response) => {
    const text = typeof req.query?.text === 'string' ? req.query.text.trim() : '';
    const rawVoiceId = typeof req.query?.voiceId === 'string' ? req.query.voiceId : '';
    const edgeVoiceId = resolveFreeNeuralVoiceId(rawVoiceId);

    if (!text) {
      res.status(400).json({ error: 'Text is required for narration.' });
      return;
    }
    if (text.length > MAX_TTS_CHARS) {
      res.status(400).json({ error: `Text chunk exceeds ${MAX_TTS_CHARS} character limit.` });
      return;
    }
    if (!edgeVoiceId) {
      res.status(400).json({ error: 'Invalid voice ID.' });
      return;
    }

    const pitchMultiplier = clampNumber(req.query?.pitch, 0.7, 1.35, 1.0);
    const pitchPct = Math.round(((pitchMultiplier - 1.0) / 0.35) * 18);
    const effectivePitch = Math.abs(pitchPct) <= 2 ? 0 : pitchPct;
    const cacheKey = `${edgeVoiceId}|${effectivePitch}|${text}`;

    const sendBufferWithRange = (buf: Buffer) => {
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'public, max-age=600');
      const range = req.headers.range;
      if (range) {
        const match = range.match(/bytes=(\d*)-(\d*)/);
        if (match) {
          const total = buf.byteLength;
          const start = match[1] ? parseInt(match[1], 10) : 0;
          const end = match[2] ? Math.min(total - 1, parseInt(match[2], 10)) : total - 1;
          if (!Number.isNaN(start) && !Number.isNaN(end) && start <= end && start < total) {
            res.status(206);
            res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
            res.setHeader('Content-Length', String(end - start + 1));
            res.end(buf.subarray(start, end + 1));
            return;
          }
        }
      }
      res.setHeader('Content-Length', String(buf.byteLength));
      res.end(buf);
    };

    const cached = getCachedFreeTts(cacheKey);
    if (cached) {
      sendBufferWithRange(cached);
      return;
    }

    // If a prefetch request is already synthesizing this exact chunk, await it instead of doubling work
    const inFlight = freeTtsInFlight.get(cacheKey);
    if (inFlight) {
      try {
        const buf = await inFlight;
        sendBufferWithRange(buf);
        return;
      } catch {
        // Fall through to fresh stream attempt
      }
    }

    let aborted = false;
    let headersSent = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        aborted = true;
      }
    });

    const safeText = escapeSsmlText(text);
    try {
      const fullBuf = await streamFreeNeuralWithPool(
        edgeVoiceId,
        safeText,
        effectivePitch,
        (chunk) => {
          if (aborted || res.writableEnded) return;
          if (!headersSent) {
            headersSent = true;
            res.status(200);
            res.setHeader('Content-Type', 'audio/mpeg');
            res.setHeader('Cache-Control', 'no-transform, public, max-age=600');
            res.setHeader('X-Accel-Buffering', 'no');
            res.flushHeaders?.();
          }
          res.write(chunk);
        },
        () => aborted
      );

      if (!aborted) {
        setCachedFreeTts(cacheKey, fullBuf);
        if (!res.writableEnded) {
          res.end();
        }
      }
    } catch (err) {
      if (aborted) return;
      if (headersSent) {
        if (!res.writableEnded) res.end();
        return;
      }
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Could not stream free voice audio right now.';
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/extract-url', async (req: Request, res: Response) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!rawUrl) {
      res.status(400).json({ error: 'Please provide a URL.' });
      return;
    }

    try {
      const result = await safeFetchPublicUrl(rawUrl);

      if (result.kind === 'pdf' || result.kind === 'epub' || result.kind === 'audio') {
        const mime =
          result.kind === 'pdf'
            ? 'application/pdf'
            : result.kind === 'epub'
            ? 'application/epub+zip'
            : result.contentType.startsWith('audio/')
            ? result.contentType.split(';')[0]
            : 'audio/mpeg';
        res.setHeader('Content-Type', mime);
        res.setHeader('X-Folio-Kind', result.kind);
        res.setHeader('X-Folio-Filename', encodeURIComponent(result.fileName));
        res.setHeader('X-Folio-Final-Url', encodeURIComponent(result.finalUrl));
        res.setHeader('Cache-Control', 'no-store');
        res.send(result.buffer);
        return;
      }

      const rawText = result.buffer.toString('utf-8');
      const isFeed =
        result.contentType.includes('rss+xml') ||
        result.contentType.includes('atom+xml') ||
        /<\?xml|<rss|<feed/i.test(rawText.slice(0, 500));

      if (isFeed) {
        const feed = extractFromFeedXml(rawText, result.finalUrl);
        if (feed) {
          res.json({
            kind: 'text',
            url: result.finalUrl,
            title: feed.title,
            author: feed.author,
            coverImage: feed.coverImage,
            paragraphs: feed.paragraphs,
          });
          return;
        }
      }

      const isHtml =
        result.contentType.includes('text/html') ||
        result.contentType.includes('application/xhtml') ||
        /<html|<body|<article|<main|<p[\s>]/i.test(rawText.slice(0, 2000));

      if (!isHtml) {
        const paragraphs = rawText
          .split(/\r?\n\s*\r?\n/)
          .map((p) => p.replace(/\s+/g, ' ').trim())
          .filter(Boolean);
        const urlObj = new URL(result.finalUrl);
        const fallbackTitle =
          result.fileName.replace(/\.[^.]+$/, '') || urlObj.hostname;
        res.json({
          kind: 'text',
          url: result.finalUrl,
          title: fallbackTitle,
          author: urlObj.hostname,
          paragraphs,
        });
        return;
      }

      // Check for Google Drive virus-scan confirmation page on large files
      if (
        result.finalUrl.includes('drive.google.com') &&
        /Google Drive - Virus scan warning|uc-download-link/i.test(rawText)
      ) {
        res.status(422).json({
          error:
            'This Google Drive file is too large for automatic download. Download it to your device and upload it in the File tab.',
        });
        return;
      }

      let extracted = extractReadableTextFromHtml(rawText, result.finalUrl);

      // Stage 3b: Try the page's AMP reader URL if the main page was a thin JS shell
      const wordCount = extracted.paragraphs.join(' ').split(/\s+/).filter(Boolean).length;
      if (wordCount < 60 && extracted.ampUrl && extracted.ampUrl !== result.finalUrl) {
        try {
          const ampResult = await safeFetchPublicUrl(extracted.ampUrl);
          if (ampResult.kind === 'text') {
            const ampExtracted = extractReadableTextFromHtml(
              ampResult.buffer.toString('utf-8'),
              ampResult.finalUrl
            );
            const ampWords = ampExtracted.paragraphs.join(' ').split(/\s+/).filter(Boolean).length;
            if (ampWords > wordCount) {
              extracted = ampExtracted;
            }
          }
        } catch {
          // Keep original extraction
        }
      }

      const urlObj = new URL(result.finalUrl);
      if (extracted.paragraphs.length === 0) {
        res.status(422).json({
          error:
            'No readable text was found at that link. The page may require JavaScript rendering or sign-in.',
        });
        return;
      }

      res.json({
        kind: 'text',
        url: result.finalUrl,
        title: extracted.title || urlObj.hostname,
        author: extracted.author || urlObj.hostname,
        coverImage: extracted.coverImage || '',
        paragraphs: extracted.paragraphs,
      });
    } catch (err) {
      const message =
        err instanceof Error && err.name === 'AbortError'
          ? 'The website took too long to respond. Try pasting the text directly instead.'
          : err instanceof Error
          ? err.message
          : 'Unable to load that link.';
      res.status(400).json({ error: message });
    }
  });

  // SSRF-safe cover image proxy fallback for hotlink-protected OG/article images
  app.get('/api/cover-proxy', async (req: Request, res: Response) => {
    const rawUrl = typeof req.query?.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl) {
      res.status(400).end();
      return;
    }

    try {
      let currentUrl = await assertPublicHttpUrl(rawUrl);
      for (let hop = 0; hop <= 3; hop++) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10_000);
        try {
          const upstream = await fetch(currentUrl.toString(), {
            method: 'GET',
            redirect: 'manual',
            signal: controller.signal,
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
              Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8',
            },
          });

          if (upstream.status >= 300 && upstream.status < 400) {
            const loc = upstream.headers.get('location');
            if (!loc) break;
            currentUrl = await assertPublicHttpUrl(new URL(loc, currentUrl).toString());
            continue;
          }

          if (!upstream.ok) {
            res.status(404).end();
            return;
          }

          const ct = (upstream.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
          if (!ct.startsWith('image/') || ct === 'image/svg+xml') {
            res.status(415).end();
            return;
          }

          const cl = Number(upstream.headers.get('content-length') || '0');
          if (cl > 5 * 1024 * 1024) {
            res.status(413).end();
            return;
          }

          const buf = Buffer.from(await upstream.arrayBuffer());
          if (buf.byteLength > 5 * 1024 * 1024) {
            res.status(413).end();
            return;
          }

          res.setHeader('Content-Type', ct);
          res.setHeader('Cache-Control', 'public, max-age=86400');
          res.send(buf);
          return;
        } finally {
          clearTimeout(timeout);
        }
      }
      res.status(404).end();
    } catch {
      res.status(404).end();
    }
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
        hmr: hmrDisabled ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Folio server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Folio server:', err);
  process.exit(1);
});
