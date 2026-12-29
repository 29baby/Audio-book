import 'dotenv/config';
import dns from 'node:dns/promises';
import { existsSync, mkdirSync, promises as fsp } from 'node:fs';
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { GoogleGenAI } from '@google/genai';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { MUSIC_ARTWORK_URLS, MUSIC_CATALOG, MUSIC_STREAM_URLS } from './src/data/musicCatalog.ts';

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

  // Google Docs: /document/d/<ID>/edit -> plain text export
  if (host === 'docs.google.com') {
    const docMatch = parsed.pathname.match(/\/document\/d\/([a-zA-Z0-9_-]+)/);
    if (docMatch) {
      return `https://docs.google.com/document/d/${docMatch[1]}/export?format=txt`;
    }
  }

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

  // GitHub Gist -> raw text
  if (host === 'gist.github.com') {
    const gistMatch = parsed.pathname.match(/^\/([^/]+)\/([a-f0-9]+)\/?$/i);
    if (gistMatch) {
      return `https://gist.githubusercontent.com/${gistMatch[1]}/${gistMatch[2]}/raw`;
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
        const httpErr = new Error(
          res.status === 401 || res.status === 403
            ? 'This website blocked automated access or requires sign-in.'
            : `Could not load that link (HTTP ${res.status}).`
        ) as Error & { status?: number; finalUrl?: string };
        httpErr.status = res.status;
        httpErr.finalUrl = currentUrl.toString();
        throw httpErr;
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

const KNOWN_BRAND_HOSTS: Record<string, string> = {
  'medium.com': 'Medium',
  'towardsdatascience.com': 'Towards Data Science',
  'betterhumans.pub': 'Better Humans',
  'betterprogramming.pub': 'Better Programming',
  'uxdesign.cc': 'UX Collective',
  'uxplanet.org': 'UX Planet',
  'levelup.gitconnected.com': 'Level Up Coding',
  'substack.com': 'Substack',
  'wikipedia.org': 'Wikipedia',
  'github.com': 'GitHub',
  'gist.github.com': 'GitHub Gist',
  'raw.githubusercontent.com': 'GitHub',
  'arxiv.org': 'arXiv',
  'nytimes.com': 'The New York Times',
  'theatlantic.com': 'The Atlantic',
  'newyorker.com': 'The New Yorker',
  'theguardian.com': 'The Guardian',
  'bbc.com': 'BBC',
  'bbc.co.uk': 'BBC',
  'cnn.com': 'CNN',
  'reuters.com': 'Reuters',
  'apnews.com': 'AP News',
  'npr.org': 'NPR',
  'wired.com': 'WIRED',
  'arstechnica.com': 'Ars Technica',
  'theverge.com': 'The Verge',
  'techcrunch.com': 'TechCrunch',
  'hbr.org': 'Harvard Business Review',
  'economist.com': 'The Economist',
  'forbes.com': 'Forbes',
  'bloomberg.com': 'Bloomberg',
  'washingtonpost.com': 'The Washington Post',
  'wsj.com': 'The Wall Street Journal',
  'developer.mozilla.org': 'MDN Web Docs',
  'docs.google.com': 'Google Docs',
  'drive.google.com': 'Google Drive',
  'notion.so': 'Notion',
  'notion.site': 'Notion',
  'wordpress.com': 'WordPress',
  'blogspot.com': 'Blogger',
  'paulgraham.com': 'Paul Graham',
  'stratechery.com': 'Stratechery',
  'aeon.co': 'Aeon',
  'psyche.co': 'Psyche',
  'lithub.com': 'Literary Hub',
  'longreads.com': 'Longreads',
  'nature.com': 'Nature',
  'science.org': 'Science',
};

function formatHostBrand(rawHostOrUrl: string): string {
  let host = rawHostOrUrl.trim().toLowerCase();
  try {
    if (host.includes('://')) {
      host = new URL(host).hostname.toLowerCase();
    }
  } catch {
    // Keep raw host
  }
  host = host.replace(/^(?:www|m|amp|mobile)\./, '');
  if (!host || host === 'imported.page') return 'Web Article';
  if (KNOWN_BRAND_HOSTS[host]) return KNOWN_BRAND_HOSTS[host];

  // Check parent domain match (e.g. newsletter.substack.com -> Newsletter · Substack)
  const parts = host.split('.').filter(Boolean);
  if (parts.length >= 2) {
    const base2 = parts.slice(-2).join('.');
    if (base2 === 'medium.com' && parts.length >= 3) {
      const sub = parts[0].replace(/[-_]+/g, ' ');
      return `${sub.charAt(0).toUpperCase()}${sub.slice(1)} · Medium`;
    }
    if (base2 === 'substack.com' && parts.length >= 3) {
      const sub = parts[0].replace(/[-_]+/g, ' ');
      return `${sub.charAt(0).toUpperCase()}${sub.slice(1)} · Substack`;
    }
    if (KNOWN_BRAND_HOSTS[base2]) return KNOWN_BRAND_HOSTS[base2];
  }

  // Fallback: turn primary domain label into clean Title Case ("my-awesome-blog.io" -> "My Awesome Blog")
  const primary = parts.length >= 2 ? parts[parts.length - 2] : parts[0];
  return primary
    .replace(/[-_]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function titleFromUrlSlug(pageUrl: string): string {
  try {
    const u = new URL(pageUrl);
    const segments = u.pathname
      .split('/')
      .map((s) => decodeURIComponent(s).trim())
      .filter((s) => s && !/^(?:index|export|raw|download|view|edit|article|post|posts|blog|p|s|\d{4}|\d{1,2})$/i.test(s));
    const last = segments[segments.length - 1];
    if (!last) return '';
    const cleaned = last
      .replace(/\.[a-z0-9]{1,5}$/i, '')
      .replace(/-[a-f0-9]{8,14}$/i, '')
      .replace(/[-_]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned.length < 4) return '';
    return cleaned
      .split(' ')
      .map((w) => (w.length <= 3 && /^[a-z]+$/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
      .join(' ');
  } catch {
    return '';
  }
}

const JUNK_PAGE_TITLE_RE =
  /^(?:untitled|home|homepage|index|export|raw|download|article|post|page|document|read|markdown content|loading\.{0,3}|welcome)$/i;

function isJunkPageTitle(title: string): boolean {
  const t = cleanTextBlock(title);
  if (!t || t.length < 2) return true;
  if (JUNK_PAGE_TITLE_RE.test(t)) return true;
  if (/^https?:\/\//i.test(t)) return true;
  return false;
}

function cleanExtractedTitle(
  rawTitle: string,
  opts: {
    siteName?: string;
    pageUrl?: string;
    h1Title?: string;
    ogTitle?: string;
  } = {}
): string {
  const candidates = [opts.ogTitle, rawTitle, opts.h1Title]
    .map((c) => cleanTextBlock(c || ''))
    .filter((c) => !isJunkPageTitle(c));

  let best = candidates[0] || '';
  if (!best) return '';

  const siteBrand = cleanTextBlock(opts.siteName || '');
  const hostBrand = opts.pageUrl ? formatHostBrand(opts.pageUrl) : '';
  let hostname = '';
  try {
    hostname = opts.pageUrl ? new URL(opts.pageUrl).hostname.toLowerCase().replace(/^www\./, '') : '';
  } catch {
    hostname = '';
  }

  const brandTokens = new Set(
    [siteBrand, hostBrand, hostname, hostname.split('.')[0]]
      .filter(Boolean)
      .flatMap((b) => [b.toLowerCase(), ...b.toLowerCase().split(/\s+/).filter((w) => w.length > 2)])
  );

  // Strip trailing SEO publication tags like "Article Title | The Atlantic" or "Title — Medium"
  const seps = [' | ', ' — ', ' – ', ' :: ', ' · ', ' - '];
  for (const sep of seps) {
    if (!best.includes(sep)) continue;
    const parts = best.split(sep).map((p) => p.trim()).filter(Boolean);
    if (parts.length < 2) continue;

    const tail = parts[parts.length - 1];
    const head = parts[0];
    const tailLower = tail.toLowerCase();
    const headLower = head.toLowerCase();

    const tailLooksLikeBrand =
      tail.length <= 42 &&
      (Array.from(brandTokens).some((tok) => tailLower === tok || tailLower.includes(tok)) ||
        /^(?:medium|substack|wikipedia|github|arxiv|youtube|reddit|notion|google docs|nytimes|new york times|the guardian|bbc|techcrunch|forbes|blog|news|docs|documentation)$/i.test(
          tail
        ) ||
        (opts.h1Title &&
          parts.slice(0, -1).join(sep).toLowerCase() === cleanTextBlock(opts.h1Title).toLowerCase()));

    const headLooksLikeBrand =
      head.length <= 36 &&
      parts.length >= 2 &&
      Array.from(brandTokens).some((tok) => headLower === tok || headLower.includes(tok)) &&
      parts.slice(1).join(sep).length >= 8;

    if (tailLooksLikeBrand && parts.slice(0, -1).join(sep).length >= 6) {
      best = parts.slice(0, -1).join(sep).trim();
      break;
    }
    if (headLooksLikeBrand) {
      best = parts.slice(1).join(sep).trim();
      break;
    }
  }

  // If clean H1 matches prefix of bloated title, prefer clean H1
  if (opts.h1Title) {
    const cleanH1 = cleanTextBlock(opts.h1Title);
    if (
      cleanH1.length >= 6 &&
      cleanH1.length < best.length - 3 &&
      best.toLowerCase().startsWith(cleanH1.toLowerCase())
    ) {
      best = cleanH1;
    }
  }

  return best.replace(/^["“]|["”]$/g, '').trim();
}

function cleanAuthorName(raw: string, pageUrl?: string): string {
  let author = cleanTextBlock(raw || '');
  if (!author) return '';

  // Convert Medium profile URLs (`https://medium.com/@jane`) into clean handles if needed, ignore social root URLs
  if (/^https?:\/\//i.test(author)) {
    const atMatch = author.match(/\/(@[a-zA-Z0-9._-]+)/);
    if (atMatch) author = atMatch[1];
    else return '';
  }

  author = author
    .replace(/^(?:by|written\s+by|posted\s+by|author\s*:?)\s+/i, '')
    .replace(/\s*(?:\||·|•|—)\s*(?:\d+\s*min\s*read|updated.*|published.*|\d{4}-\d{2}-\d{2}.*|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2},?\s+\d{4}.*)$/i, '')
    .replace(/,\s*(?:staff writer|senior editor|contributing writer|correspondent).*$/i, '')
    .trim();

  if (!author || author.length < 2 || author.length > 90) return '';
  if (/^(?:admin|administrator|staff|editor|editorial|guest|unknown|null|undefined|user|www\.|http)$/i.test(author)) {
    return '';
  }
  if (pageUrl) {
    try {
      const host = new URL(pageUrl).hostname.toLowerCase().replace(/^www\./, '');
      if (author.toLowerCase() === host) return formatHostBrand(host);
    } catch {
      // Ignore
    }
  }
  return author;
}

function extractMarkdownTitleAndAuthor(
  rawText: string,
  fallbackTitle: string
): { title: string; author: string } {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  let yamlTitle = '';
  let yamlAuthor = '';
  let idx = 0;

  if (lines[0]?.trim() === '---') {
    for (let i = 1; i < Math.min(lines.length, 30); i++) {
      const line = lines[i].trim();
      if (line === '---') {
        idx = i + 1;
        break;
      }
      const tm = line.match(/^title\s*:\s*(.+)$/i);
      if (tm) yamlTitle = tm[1].replace(/^["']|["']$/g, '').trim();
      const am = line.match(/^author\s*:\s*(.+)$/i);
      if (am) yamlAuthor = am[1].replace(/^["']|["']$/g, '').trim();
    }
  }

  let headingTitle = '';
  let bylineAuthor = '';
  const headSlice = lines.slice(idx, idx + 25);
  for (const raw of headSlice) {
    const t = raw.trim();
    if (!t) continue;
    if (!headingTitle) {
      const hMatch = t.match(/^#{1,2}\s+(.{3,130})$/);
      if (hMatch) {
        headingTitle = cleanTextBlock(hMatch[1].replace(/\[([^\]]+)\]\([^)]*\)/g, '$1'));
        continue;
      }
      if (
        !yamlTitle &&
        t.length >= 4 &&
        t.length <= 120 &&
        !/[.!?,;]$/.test(t) &&
        !/^https?:\/\//i.test(t) &&
        !/^(?:by|written by|author:)\s+/i.test(t)
      ) {
        headingTitle = cleanTextBlock(t);
        continue;
      }
    }
    if (!bylineAuthor) {
      const bm = t.match(/^(?:by|written\s+by|author\s*:)\s+([A-Z][\w .'-]{1,70})$/i);
      if (bm) {
        bylineAuthor = cleanAuthorName(bm[1]);
      }
    }
  }

  const candidateTitle = [yamlTitle, headingTitle, fallbackTitle].find((t) => !isJunkPageTitle(t)) || fallbackTitle;
  return {
    title: cleanTextBlock(candidateTitle),
    author: cleanAuthorName(yamlAuthor || bylineAuthor),
  };
}

function extractJsonLdMetadata(
  document: Document,
  pageUrl: string
): {
  title: string;
  author: string;
  siteName: string;
  coverImage: string;
  paragraphs: string[];
} {
  let title = '';
  let author = '';
  let siteName = '';
  let coverImage = '';
  let paragraphs: string[] = [];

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

        const nodeType = String(node['@type'] || '').toLowerCase();
        const isArticleLike =
          !nodeType ||
          /article|blogposting|newsarticle|scholarlyarticle|book|report|webpage|story|creativework/i.test(
            nodeType
          );

        if (isArticleLike) {
          if (!title) {
            if (typeof node.headline === 'string' && !isJunkPageTitle(node.headline)) {
              title = cleanTextBlock(node.headline);
            } else if (typeof node.name === 'string' && !isJunkPageTitle(node.name) && /article|book|story/i.test(nodeType)) {
              title = cleanTextBlock(node.name);
            }
          }
          if (!author && node.author) {
            const rawAuthor = node.author;
            if (typeof rawAuthor === 'string') {
              author = cleanAuthorName(rawAuthor, pageUrl);
            } else if (Array.isArray(rawAuthor)) {
              const names = rawAuthor
                .map((item) =>
                  typeof item === 'string'
                    ? cleanAuthorName(item, pageUrl)
                    : item && typeof item === 'object' && typeof (item as Record<string, unknown>).name === 'string'
                    ? cleanAuthorName(String((item as Record<string, unknown>).name), pageUrl)
                    : ''
                )
                .filter(Boolean);
              if (names.length > 0) author = names.slice(0, 3).join(', ');
            } else if (typeof rawAuthor === 'object') {
              const a = rawAuthor as Record<string, unknown>;
              if (typeof a.name === 'string') author = cleanAuthorName(a.name, pageUrl);
            }
          }
          if (!siteName && node.publisher && typeof node.publisher === 'object') {
            const pub = node.publisher as Record<string, unknown>;
            if (typeof pub.name === 'string') siteName = cleanTextBlock(pub.name);
          }
          if (!coverImage) {
            coverImage =
              extractImageUrlFromJsonLdValue(node.image, pageUrl) ||
              extractImageUrlFromJsonLdValue(node.thumbnailUrl, pageUrl);
          }
        }

        const body = node.articleBody;
        if (paragraphs.length === 0 && typeof body === 'string' && body.trim().length > 180) {
          const parsedBody = body
            .split(/\r?\n\s*\r?\n|\r?\n/)
            .map(cleanTextBlock)
            .filter((p) => p.length >= 20);
          if (parsedBody.length > 0) {
            paragraphs = parsedBody;
          }
        }
      }
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }

  return { title, author, siteName, coverImage, paragraphs };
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

function extractFromEmbeddedAppState(document: Document): {
  title: string;
  author: string;
  paragraphs: string[];
} | null {
  const scriptSelectors = [
    'script#__NEXT_DATA__',
    'script#__NUXT_DATA__',
    'script[type="application/json"]',
  ];
  const visited = new Set<unknown>();
  const collectedHtml: string[] = [];
  const collectedText: string[] = [];
  let foundTitle = '';
  let foundAuthor = '';

  const walk = (node: unknown, depth: number) => {
    if (!node || typeof node !== 'object' || depth > 10 || visited.has(node)) return;
    visited.add(node);

    if (Array.isArray(node)) {
      for (const item of node.slice(0, 80)) walk(item, depth + 1);
      return;
    }

    const obj = node as Record<string, unknown>;
    if (!foundTitle && typeof obj.headline === 'string' && obj.headline.trim().length > 4) {
      foundTitle = cleanTextBlock(obj.headline);
    } else if (!foundTitle && typeof obj.title === 'string' && obj.title.trim().length > 8 && obj.title.length < 180) {
      foundTitle = cleanTextBlock(obj.title);
    }
    if (!foundAuthor && typeof obj.authorName === 'string' && obj.authorName.trim()) {
      foundAuthor = cleanTextBlock(obj.authorName);
    }

    for (const key of ['bodyHtml', 'body_html', 'articleBody', 'articleHtml', 'contentHtml', 'htmlContent']) {
      const v = obj[key];
      if (typeof v === 'string' && v.trim().length > 220) {
        collectedHtml.push(v);
      }
    }

    for (const key of ['body', 'content', 'markdown', 'story', 'fullText']) {
      const v = obj[key];
      if (typeof v === 'string' && v.trim().length > 280) {
        if (/<p[\s>]|<h[1-6][\s>]|<div[\s>]/i.test(v)) collectedHtml.push(v);
        else collectedText.push(v);
      }
    }

    for (const val of Object.values(obj)) {
      if (val && typeof val === 'object') walk(val, depth + 1);
    }
  };

  for (const sel of scriptSelectors) {
    const scripts = Array.from(document.querySelectorAll(sel));
    for (const s of scripts.slice(0, 5)) {
      const raw = (s.textContent || '').trim();
      if (raw.length < 200 || raw.length > 2_500_000) continue;
      try {
        walk(JSON.parse(raw), 0);
      } catch {
        // Ignore non-JSON scripts
      }
    }
  }

  const paragraphs: string[] = [];
  for (const htmlFrag of collectedHtml.slice(0, 4)) {
    paragraphs.push(...htmlFragmentToParagraphs(htmlFrag));
  }
  if (paragraphs.length < 3) {
    for (const txt of collectedText.slice(0, 4)) {
      txt
        .split(/\r?\n\s*\r?\n|\r?\n/)
        .map(cleanTextBlock)
        .filter((p) => p.length >= 30)
        .forEach((p) => paragraphs.push(p));
    }
  }

  const words = paragraphs.join(' ').split(/\s+/).filter(Boolean).length;
  if (words < 55) return null;
  return {
    title: foundTitle,
    author: foundAuthor,
    paragraphs,
  };
}

function isBlockedOrGatePage(title: string, textSample: string): boolean {
  const combinedTitle = cleanTextBlock(title || '');
  const sample = (textSample || '').slice(0, 5000);

  if (
    /Attention Required!\s*\|\s*Cloudflare|Just a moment\.{0,3}|Access Denied|Pardon Our Interruption|Verify you are human|Are you a robot\??|403 Forbidden|Security Check/i.test(
      combinedTitle
    )
  ) {
    return true;
  }

  if (
    /Why have I been blocked\?|This website is using a security service to protect itself from online attacks|Cloudflare Ray ID:|Sorry,\s*you have been blocked|Target URL returned error (?:401|403|406|429)|Enable JavaScript and cookies to continue|Checking if the site connection is secure|Please enable JS and disable any ad blocker|DDoS protection by|The action you just performed triggered the security solution|Please verify you are a human|Pardon Our Interruption/i.test(
      sample
    )
  ) {
    return true;
  }

  const wordCount = sample.split(/\s+/).filter(Boolean).length;
  if (
    wordCount < 220 &&
    /you have been blocked|security service to protect itself|complete the security check|performing security verification|unusual traffic from your computer/i.test(
      sample
    )
  ) {
    return true;
  }

  return false;
}

function isBotChallengeOrJsWall(html: string, extractedWords: number): boolean {
  const sample = html.slice(0, 12_000);
  if (
    /Just a moment\.\.\.|cf-browser-verification|challenge-platform|Attention Required! \| Cloudflare|Why have I been blocked\?|Cloudflare Ray ID|Please enable JS and disable any ad blocker|Checking if the site connection is secure|Access Denied|Are you a robot|Verify you are human|Pardon Our Interruption/i.test(
      sample
    )
  ) {
    return true;
  }
  if (
    extractedWords < 85 &&
    /<div id="(?:root|app|__next|__nuxt)"|Please turn JavaScript on|JavaScript is required|Enable JavaScript|You need to enable JavaScript/i.test(
      html.slice(0, 20_000)
    )
  ) {
    return true;
  }
  return false;
}

function markdownToReadableParagraphs(markdown: string): string[] {
  const withoutCode = markdown.replace(/```[\s\S]*?```/g, ' ');
  const lines = withoutCode.split(/\r?\n/);
  const paragraphs: string[] = [];
  let buffer: string[] = [];

  const flush = () => {
    if (buffer.length === 0) return;
    const joined = buffer.join(' ').replace(/\s+/g, ' ').trim();
    buffer = [];
    if (joined.length < 3) return;
    // Skip pure UI/nav/cookie boilerplate lines
    if (
      /^(?:skip to (?:main )?content|sign in|log in|sign up|subscribe|cookie policy|accept cookies|accept all|privacy policy|terms of service|share this|follow us|advertisement|menu|search|close|open navigation)\.?$/i.test(
        joined
      )
    ) {
      return;
    }
    paragraphs.push(joined);
  };

  for (let rawLine of lines) {
    rawLine = rawLine.trim();
    if (!rawLine) {
      flush();
      continue;
    }
    // Skip markdown images, horizontal rules, table separator rows, and bare URL lines
    if (
      /^!\[[^\]]*\]\([^)]*\)$/.test(rawLine) ||
      /^[-*_]{3,}$/.test(rawLine) ||
      /^\|?[\s:-]+\|[\s|:-]*$/.test(rawLine) ||
      /^https?:\/\/\S+$/i.test(rawLine)
    ) {
      flush();
      continue;
    }

    // Drop pure bullet navigation links like `* [Pricing](https://...)`
    if (/^(?:[-*+]|\d+\.)\s+\[[^\]]{1,55}\]\([^)]+\)\s*$/.test(rawLine)) {
      continue;
    }

    // Clean markdown syntax into natural spoken prose
    let cleaned = rawLine
      // Images inline
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      // Markdown links [label](url "opt") -> label
      .replace(/\[([^\]]+)\]\((?:[^()]+|\([^()]*\))*\)/g, '$1')
      // Heading markers -> clean text (flush as own paragraph)
      .replace(/^#{1,6}\s+/, '')
      // Blockquotes & list bullets
      .replace(/^>\s*/, '')
      .replace(/^(?:[-*+]|\d+\.)\s+/, '')
      // Emphasis / inline code
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/\*([^*]+)\*/g, '$1')
      .replace(/~~([^~]+)~~/g, '$1')
      // Pipe-separated table rows -> natural pause
      .replace(/^\|(.*)\|$/, '$1')
      .replace(/\s*\|\s*/g, ', ')
      // Strip residual HTML tags and reference brackets like [1], [edit]
      .replace(/<[^>]+>/g, ' ')
      .replace(/\[(?:\d+|edit|citation needed)\]/gi, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (!cleaned) continue;

    if (/^#{1,6}\s+/.test(rawLine)) {
      flush();
      paragraphs.push(cleaned);
      continue;
    }

    // Treat standalone bullet items as individual paragraphs
    if (/^(?:[-*+]|\d+\.)\s+/.test(rawLine)) {
      flush();
      paragraphs.push(cleaned);
      continue;
    }

    buffer.push(cleaned);
  }
  flush();

  return paragraphs.filter((p) => {
    // Filter out tiny isolated chrome words unless punctuated sentence
    if (p.length < 18 && !/[.!?:]$/.test(p) && p.split(/\s+/).length < 3) return false;
    return true;
  });
}

function pickBestCoverFromJina(
  metadata: Record<string, unknown> | undefined,
  images: Record<string, unknown> | undefined,
  pageUrl: string
): string {
  if (metadata && typeof metadata === 'object') {
    for (const key of ['og:image:secure_url', 'og:image', 'twitter:image:src', 'twitter:image']) {
      const val = metadata[key];
      const url = resolveCoverImageUrl(Array.isArray(val) ? val[0] : val, pageUrl);
      if (url) return url;
    }
  }
  if (images && typeof images === 'object') {
    for (const [label, raw] of Object.entries(images)) {
      if (typeof raw !== 'string') continue;
      if (/logo|wordmark|tagline|icon|avatar|badge|pixel|1x1|sprite|emoji|footer|wikimedia\.svg/i.test(`${label} ${raw}`)) {
        continue;
      }
      if (/\/\d{1,2}px-/i.test(raw)) continue;
      const resolved = resolveCoverImageUrl(raw, pageUrl);
      if (resolved) return resolved;
    }
  }
  return '';
}

interface ExtractedLinkContent {
  title: string;
  author: string;
  coverImage: string;
  paragraphs: string[];
  finalUrl?: string;
}

const KNOWN_MEDIUM_PUBLICATION_HOSTS = new Set([
  'towardsdatascience.com',
  'betterhumans.pub',
  'betterprogramming.pub',
  'uxdesign.cc',
  'uxplanet.org',
  'levelup.gitconnected.com',
  'javascript.plainenglish.io',
  'python.plainenglish.io',
  'blog.pragmaticengineer.com',
  'infosecwriteups.com',
  'proandroiddev.com',
  'itnext.io',
  'netflixtechblog.com',
  'entrepreneurshandbook.co',
  'psiloveyou.xyz',
  'writingcooperative.com',
  'medium.datadriveninvestor.com',
]);

function isExplicitMediumHost(host: string): boolean {
  return host === 'medium.com' || host.endsWith('.medium.com');
}

function looksLikeMediumArticleUrl(parsedUrl: URL): boolean {
  const host = parsedUrl.hostname.toLowerCase();
  if (isExplicitMediumHost(host) || KNOWN_MEDIUM_PUBLICATION_HOSTS.has(host)) {
    return true;
  }
  const cleanPath = parsedUrl.pathname.replace(/\/+$/, '');
  return /-[a-f0-9]{10,12}$/i.test(cleanPath) || /^\/@[^/]+\/[^/]+/.test(cleanPath);
}

function stripMediumTrackingParams(parsedUrl: URL): string {
  const clean = new URL(parsedUrl.toString());
  for (const key of ['source', 'sk', 'gi', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']) {
    clean.searchParams.delete(key);
  }
  clean.hash = '';
  return clean.toString();
}

function canonicalizeMediumCoverUrl(rawUrl: string): string {
  if (!rawUrl) return '';
  const freediumImg = rawUrl.match(/^https?:\/\/freedium-mirror\.cfd\/img\/medium\/(\d+)\/(.+)$/i);
  if (freediumImg) {
    return `https://miro.medium.com/v2/resize:fit:${freediumImg[1]}/${freediumImg[2]}`;
  }
  return rawUrl;
}

function buildMediumFeedCandidates(parsedUrl: URL): string[] {
  const host = parsedUrl.hostname.toLowerCase();
  const segments = parsedUrl.pathname.split('/').filter(Boolean);
  const candidates: string[] = [];

  if (host === 'medium.com' || host === 'www.medium.com') {
    if (segments[0]?.startsWith('@')) {
      candidates.push(`https://medium.com/feed/${segments[0]}`);
    } else if (segments[0] && segments.length >= 2) {
      candidates.push(`https://medium.com/feed/${segments[0]}`);
    }
  } else if (host.endsWith('.medium.com')) {
    candidates.push(`https://${host}/feed`);
  } else {
    candidates.push(`https://${host}/feed`);
  }
  return candidates;
}

async function tryExtractMediumMirror(parsedUrl: URL): Promise<ExtractedLinkContent | null> {
  const cleanArticleUrl = stripMediumTrackingParams(parsedUrl);
  const host = parsedUrl.hostname.toLowerCase();
  const cleanPath = parsedUrl.pathname.replace(/\/+$/, '');
  const hexIdMatch = cleanPath.match(/([a-f0-9]{8,12})$/i);
  const targetHexId = hexIdMatch ? hexIdMatch[1].toLowerCase() : '';
  const userHandleMatch = cleanPath.match(/^\/(@[^/]+)/);
  const fallbackHandle = userHandleMatch ? userHandleMatch[1] : '';

  // Tier A: Freedium mirror (renders public & paywalled Medium articles with full prose)
  try {
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), 14_000);
    try {
      const mirrorRes = await fetch(`https://freedium-mirror.cfd/${cleanArticleUrl}`, {
        method: 'GET',
        signal: ctrl.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });
      if (mirrorRes.ok) {
        const html = await mirrorRes.text();
        const isFreediumError =
          /Error\.\s*Page cannot be displayed|Unable to identify the page|Invalid Medium link|Article not found/i.test(
            html
          );
        if (!isFreediumError && !isBotChallengeOrJsWall(html, 0)) {
          const { document } = parseHTML(html);
          const rawDocTitle = cleanTextBlock(document.querySelector('title')?.textContent ?? '');
          const isEmptyShellTitle = /^(?:Freedium\s*[-|–]\s*Freedium|Freedium)$/i.test(rawDocTitle);

          if (!isEmptyShellTitle) {
            const extracted = extractReadableTextFromHtml(html, 'https://freedium-mirror.cfd/');
            const cleanTitle = cleanTextBlock(
              (extracted.title || rawDocTitle).replace(/\s*[-|–]\s*Freedium\s*$/i, '')
            );

            // Extract real Medium author from Freedium header ("By <Name>")
            let author = '';
            const authorCandidates = Array.from(document.querySelectorAll('p, a, span'));
            for (const el of authorCandidates.slice(0, 80)) {
              const t = cleanTextBlock(el.textContent ?? '');
              const byMatch = t.match(/^By\s+(.{2,70})$/i);
              if (byMatch && !/^freedium\.?$/i.test(byMatch[1].trim())) {
                author = cleanTextBlock(byMatch[1]);
                break;
              }
            }
            if (!author && extracted.author && !/freedium/i.test(extracted.author)) {
              author = extracted.author;
            }
            if (!author && fallbackHandle) {
              author = fallbackHandle;
            }

            // Pick genuine post cover image from Freedium (ignoring UI avatars)
            let coverImage = '';
            const coverEl = document.querySelector('img[alt*="cover" i]');
            const coverRaw = coverEl?.getAttribute('src') || extracted.coverImage || '';
            if (coverRaw && !/w-12\s+h-12/i.test(coverEl?.getAttribute('class') || '')) {
              coverImage = canonicalizeMediumCoverUrl(
                resolveCoverImageUrl(coverRaw, 'https://freedium-mirror.cfd/')
              );
            }

            const paragraphs = extracted.paragraphs.filter(
              (p) => !/^(?:Freedium|Open in app|Sign in|Get app|Browser extensions|Support Freedium)$/i.test(p)
            );
            const wordCount = paragraphs.join(' ').split(/\s+/).filter(Boolean).length;
            if (
              wordCount >= 30 &&
              cleanTitle &&
              !isBlockedOrGatePage(cleanTitle, paragraphs.slice(0, 8).join(' '))
            ) {
              return {
                title: cleanTitle,
                author: author || host,
                coverImage,
                paragraphs,
                finalUrl: cleanArticleUrl,
              };
            }
          }
        }
      }
    } finally {
      clearTimeout(to);
    }
  } catch {
    // Fall through to RSS feed bridge
  }

  // Tier B: Medium RSS Feed via rss2json (recovers recent Medium stories & custom-domain posts)
  const feedCandidates = buildMediumFeedCandidates(parsedUrl);
  for (const feedUrl of feedCandidates) {
    try {
      const ctrl = new AbortController();
      const to = setTimeout(() => ctrl.abort(), 9_000);
      try {
        const rssRes = await fetch(
          `https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(feedUrl)}`,
          { signal: ctrl.signal, headers: { Accept: 'application/json' } }
        );
        if (!rssRes.ok) continue;
        const payload = (await rssRes.json()) as {
          status?: string;
          feed?: { title?: string; image?: string };
          items?: Array<{
            title?: string;
            link?: string;
            guid?: string;
            author?: string;
            thumbnail?: string;
            content?: string;
            description?: string;
          }>;
        };
        if (payload.status !== 'ok' || !Array.isArray(payload.items)) continue;

        const match = payload.items.find((item) => {
          const link = `${item.link || ''} ${item.guid || ''}`.toLowerCase();
          if (targetHexId && link.includes(targetHexId)) return true;
          try {
            if (item.link) {
              const itemPath = new URL(item.link).pathname.replace(/\/+$/, '').toLowerCase();
              if (itemPath && cleanPath.toLowerCase() === itemPath) return true;
            }
          } catch {
            // Ignore URL parse
          }
          return false;
        });

        if (match) {
          const htmlBody = match.content || match.description || '';
          const paragraphs = htmlFragmentToParagraphs(htmlBody);
          const wordCount = paragraphs.join(' ').split(/\s+/).filter(Boolean).length;
          const title = cleanTextBlock(match.title || '');
          if (wordCount >= 25 && !isBlockedOrGatePage(title, paragraphs.slice(0, 8).join(' '))) {
            const cover =
              resolveCoverImageUrl(match.thumbnail, cleanArticleUrl) ||
              extractFirstArticleImage(htmlBody, cleanArticleUrl);
            return {
              title: title || host,
              author: cleanTextBlock(match.author || fallbackHandle || payload.feed?.title || host),
              coverImage: cover,
              paragraphs,
              finalUrl: cleanArticleUrl,
            };
          }
        }
      } finally {
        clearTimeout(to);
      }
    } catch {
      // Try next feed candidate
    }
  }

  return null;
}

async function tryExtractPlatformNative(parsedUrl: URL): Promise<ExtractedLinkContent | null> {
  const host = parsedUrl.hostname.toLowerCase();

  // 0. Medium & Medium subdomains -> direct mirror & RSS feed extractor (avoids Cloudflare 403 wall)
  if (isExplicitMediumHost(host) && parsedUrl.pathname.length > 2 && !/^\/feed(?:\/|$)/i.test(parsedUrl.pathname)) {
    const mediumResult = await tryExtractMediumMirror(parsedUrl);
    if (mediumResult && mediumResult.paragraphs.length > 0) {
      return mediumResult;
    }
  }

  // 1. Wikipedia / Wikimedia articles -> clean REST HTML + summary thumbnail
  if (/^[a-z-]+\.(?:m\.)?wikipedia\.org$/i.test(host) && parsedUrl.pathname.startsWith('/wiki/')) {
    const langHost = host.replace('.m.', '.');
    const slug = parsedUrl.pathname.slice('/wiki/'.length).split('/')[0];
    if (slug && !slug.includes(':')) {
      try {
        const ctrl = new AbortController();
        const to = setTimeout(() => ctrl.abort(), 10_000);
        try {
          const [sumRes, htmlRes] = await Promise.all([
            fetch(`https://${langHost}/api/rest_v1/page/summary/${encodeURIComponent(slug)}`, {
              signal: ctrl.signal,
              headers: { 'User-Agent': 'FolioReader/1.0', Accept: 'application/json' },
            }),
            fetch(`https://${langHost}/api/rest_v1/page/html/${encodeURIComponent(slug)}`, {
              signal: ctrl.signal,
              headers: { 'User-Agent': 'FolioReader/1.0', Accept: 'text/html' },
            }),
          ]);
          if (htmlRes.ok) {
            const html = await htmlRes.text();
            const sumData = sumRes.ok
              ? ((await sumRes.json()) as {
                  title?: string;
                  description?: string;
                  originalimage?: { source?: string };
                  thumbnail?: { source?: string };
                })
              : null;
            const { document } = parseHTML(html);
            document
              .querySelectorAll('sup.reference, .mw-editsection, .navbox, .infobox, table, style, script, .hatnote, .shortdescription, .sistersitebox, .reflist, ol.references')
              .forEach((el: Element) => el.remove());
            const paragraphs = htmlFragmentToParagraphs(document.body?.innerHTML || '')
              .map((p) => p.replace(/\[\d+\]/g, '').replace(/\s+/g, ' ').trim())
              .filter((p) => p.length >= 16);
            if (paragraphs.length >= 3) {
              const cover =
                resolveCoverImageUrl(sumData?.originalimage?.source, parsedUrl.toString()) ||
                resolveCoverImageUrl(sumData?.thumbnail?.source, parsedUrl.toString());
              return {
                title: cleanTextBlock(sumData?.title || decodeURIComponent(slug).replace(/_/g, ' ')),
                author: 'Wikipedia',
                coverImage: cover,
                paragraphs,
                finalUrl: parsedUrl.toString(),
              };
            }
          }
        } finally {
          clearTimeout(to);
        }
      } catch {
        // Fall through
      }
    }
  }

  // 2. Reddit posts & discussion -> public JSON endpoint
  if (/(?:^|\.)reddit\.com$/i.test(host) && /\/comments\//i.test(parsedUrl.pathname)) {
    try {
      const jsonUrl = new URL(parsedUrl.toString());
      jsonUrl.hostname = 'www.reddit.com';
      jsonUrl.pathname = `${jsonUrl.pathname.replace(/\/$/, '')}.json`;
      jsonUrl.searchParams.set('raw_json', '1');
      const ctrl = new AbortController();
      const to = setTimeout(() => ctrl.abort(), 10_000);
      try {
        const res = await fetch(jsonUrl.toString(), {
          signal: ctrl.signal,
          headers: {
            'User-Agent': 'FolioReader/1.0 (https://folio.app)',
            Accept: 'application/json',
          },
        });
        if (res.ok) {
          const payload = (await res.json()) as Array<{
            data?: { children?: Array<{ data?: Record<string, unknown> }> };
          }>;
          const post = payload?.[0]?.data?.children?.[0]?.data;
          if (post) {
            const postTitle = cleanTextBlock(String(post.title || 'Reddit Post'));
            const postAuthor = cleanTextBlock(
              `${post.subreddit_name_prefixed || 'Reddit'}${post.author ? ` · u/${post.author}` : ''}`
            );
            const paragraphs: string[] = [postTitle];
            if (typeof post.selftext === 'string' && post.selftext.trim()) {
              paragraphs.push(...markdownToReadableParagraphs(post.selftext));
            }
            const commentNodes = payload?.[1]?.data?.children ?? [];
            for (const c of commentNodes.slice(0, 25)) {
              const cd = c.data;
              if (!cd || typeof cd.body !== 'string' || cd.body === '[deleted]' || cd.body === '[removed]') {
                continue;
              }
              const who = typeof cd.author === 'string' ? `${cd.author} commented: ` : '';
              const cParas = markdownToReadableParagraphs(cd.body);
              if (cParas.length > 0) {
                paragraphs.push(`${who}${cParas[0]}`, ...cParas.slice(1));
              }
            }
            const previewObj = post.preview as { images?: Array<{ source?: { url?: string } }> } | undefined;
            const rawThumb =
              previewObj?.images?.[0]?.source?.url ||
              (typeof post.thumbnail === 'string' && post.thumbnail.startsWith('http') ? post.thumbnail : '');
            if (paragraphs.length >= 2 || (typeof post.selftext === 'string' && post.selftext.trim().length > 40)) {
              return {
                title: postTitle,
                author: postAuthor,
                coverImage: resolveCoverImageUrl(rawThumb, parsedUrl.toString()),
                paragraphs,
                finalUrl: parsedUrl.toString(),
              };
            }
          }
        }
      } finally {
        clearTimeout(to);
      }
    } catch {
      // Fall through
    }
  }

  // 3. GitHub repo root -> README.md
  if (host === 'github.com') {
    const repoMatch = parsedUrl.pathname.match(/^\/([^/]+)\/([^/]+)\/?$/);
    if (repoMatch) {
      const [, owner, repo] = repoMatch;
      for (const branch of ['HEAD', 'main', 'master']) {
        try {
          const ctrl = new AbortController();
          const to = setTimeout(() => ctrl.abort(), 8_000);
          try {
            const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/README.md`;
            const res = await fetch(rawUrl, { signal: ctrl.signal });
            if (res.ok) {
              const md = await res.text();
              const paragraphs = markdownToReadableParagraphs(md);
              if (paragraphs.length > 0) {
                return {
                  title: `${owner}/${repo}`,
                  author: owner,
                  coverImage: '',
                  paragraphs,
                  finalUrl: parsedUrl.toString(),
                };
              }
            }
          } finally {
            clearTimeout(to);
          }
        } catch {
          // Try next branch
        }
      }
    }
  }

  // 4. Hacker News discussion item -> HN Algolia API
  if (host === 'news.ycombinator.com' && parsedUrl.pathname === '/item') {
    const itemId = parsedUrl.searchParams.get('id');
    if (itemId && /^\d+$/.test(itemId)) {
      try {
        const ctrl = new AbortController();
        const to = setTimeout(() => ctrl.abort(), 8_000);
        try {
          const res = await fetch(`https://hn.algolia.com/api/v1/items/${itemId}`, {
            signal: ctrl.signal,
            headers: { Accept: 'application/json' },
          });
          if (res.ok) {
            const data = (await res.json()) as {
              title?: string;
              author?: string;
              text?: string;
              children?: Array<{ author?: string; text?: string }>;
            };
            const paragraphs: string[] = [];
            if (data.title) paragraphs.push(cleanTextBlock(data.title));
            if (data.text) paragraphs.push(...htmlFragmentToParagraphs(data.text));
            for (const c of (data.children || []).slice(0, 25)) {
              if (!c.text) continue;
              const cParas = htmlFragmentToParagraphs(c.text);
              if (cParas.length > 0) {
                const who = c.author ? `${c.author}: ` : '';
                paragraphs.push(`${who}${cParas[0]}`, ...cParas.slice(1));
              }
            }
            if (paragraphs.length > 0) {
              return {
                title: cleanTextBlock(data.title || `Hacker News #${itemId}`),
                author: data.author ? `HN · ${data.author}` : 'Hacker News',
                coverImage: '',
                paragraphs,
                finalUrl: parsedUrl.toString(),
              };
            }
          }
        } finally {
          clearTimeout(to);
        }
      } catch {
        // Fall through
      }
    }
  }

  return null;
}

async function extractViaJinaReader(publicUrl: string): Promise<ExtractedLinkContent | null> {
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), 18_000);
  try {
    const res = await fetch(`https://r.jina.ai/${publicUrl}`, {
      method: 'GET',
      signal: ctrl.signal,
      headers: {
        Accept: 'application/json',
        'X-With-Images-Summary': 'true',
      },
    });
    if (!res.ok) return null;

    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('application/json')) {
      const payload = (await res.json()) as {
        data?: {
          title?: string;
          url?: string;
          finalUrl?: string;
          warning?: string;
          content?: string;
          images?: Record<string, unknown>;
          metadata?: Record<string, unknown>;
        };
      };
      const d = payload?.data;
      const content = typeof d?.content === 'string' ? d.content : '';
      if (!content) return null;

      const title = cleanTextBlock(d?.title || '');
      const warningText = typeof d?.warning === 'string' ? d.warning : '';
      if (isBlockedOrGatePage(title, `${warningText}\n${content.slice(0, 4500)}`)) {
        return null;
      }

      const paragraphs = markdownToReadableParagraphs(content);
      const wordCount = paragraphs.join(' ').split(/\s+/).filter(Boolean).length;
      if (wordCount < 25) return null;
      if (isBlockedOrGatePage(title, paragraphs.slice(0, 8).join(' '))) {
        return null;
      }

      const resolvedUrl = d?.finalUrl || d?.url || publicUrl;
      const metaSiteName =
        d?.metadata && typeof d.metadata['og:site_name'] === 'string'
          ? cleanTextBlock(d.metadata['og:site_name'])
          : '';
      const metaOgTitle =
        d?.metadata && typeof d.metadata['og:title'] === 'string'
          ? cleanTextBlock(d.metadata['og:title'])
          : '';
      const mdMeta = extractMarkdownTitleAndAuthor(content, title);

      let author = '';
      if (d?.metadata && typeof d.metadata === 'object') {
        const rawAuthor = d.metadata.author || d.metadata['article:author'] || d.metadata['twitter:creator'];
        if (typeof rawAuthor === 'string') author = cleanAuthorName(rawAuthor, resolvedUrl);
      }
      if (!author) author = mdMeta.author;

      const cleanedTitle = cleanExtractedTitle(title || mdMeta.title, {
        siteName: metaSiteName,
        pageUrl: resolvedUrl,
        h1Title: mdMeta.title,
        ogTitle: metaOgTitle,
      });

      return {
        title: cleanedTitle || titleFromUrlSlug(resolvedUrl) || formatHostBrand(resolvedUrl),
        author: author || metaSiteName || formatHostBrand(resolvedUrl),
        coverImage: pickBestCoverFromJina(d?.metadata, d?.images, resolvedUrl),
        paragraphs,
        finalUrl: resolvedUrl,
      };
    }

    const rawText = await res.text();
    const titleMatch = rawText.match(/^Title:\s*(.+)$/m);
    const rawJinaTitle = titleMatch ? cleanTextBlock(titleMatch[1]) : '';
    if (isBlockedOrGatePage(rawJinaTitle, rawText.slice(0, 4500))) {
      return null;
    }

    const bodyMatch = rawText.split(/Markdown Content:\s*\r?\n/);
    const md = bodyMatch.length > 1 ? bodyMatch.slice(1).join('\n') : rawText;
    const paragraphs = markdownToReadableParagraphs(md);
    if (paragraphs.length === 0) return null;
    if (isBlockedOrGatePage(rawJinaTitle, paragraphs.slice(0, 8).join(' '))) {
      return null;
    }
    const mdMeta = extractMarkdownTitleAndAuthor(md, rawJinaTitle);
    const cleanedTitle = cleanExtractedTitle(rawJinaTitle || mdMeta.title, {
      pageUrl: publicUrl,
      h1Title: mdMeta.title,
    });
    return {
      title: cleanedTitle || titleFromUrlSlug(publicUrl) || formatHostBrand(publicUrl),
      author: mdMeta.author || formatHostBrand(publicUrl),
      coverImage: '',
      paragraphs,
      finalUrl: publicUrl,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(to);
  }
}

async function extractViaWaybackArchive(publicUrl: string): Promise<ExtractedLinkContent | null> {
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), 14_000);
  try {
    const availRes = await fetch(
      `https://archive.org/wayback/available?url=${encodeURIComponent(publicUrl)}`,
      { signal: ctrl.signal, headers: { Accept: 'application/json' } }
    );
    if (!availRes.ok) return null;
    const availData = (await availRes.json()) as {
      archived_snapshots?: { closest?: { available?: boolean; status?: string; url?: string } };
    };
    const snap = availData?.archived_snapshots?.closest;
    if (!snap?.available || !snap.url) return null;

    const snapUrl = new URL(snap.url);
    if (snapUrl.hostname !== 'web.archive.org') return null;
    // Use `id_` modifier so Wayback serves raw unframed page HTML without Wayback toolbar
    snapUrl.pathname = snapUrl.pathname.replace(/^(\/web\/\d+)(\/)/, '$1id_$2');

    const pageRes = await fetch(snapUrl.toString(), {
      signal: ctrl.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      },
    });
    if (!pageRes.ok) return null;
    const html = await pageRes.text();
    const extracted = extractReadableTextFromHtml(html, publicUrl);
    const words = extracted.paragraphs.join(' ').split(/\s+/).filter(Boolean).length;
    if (words < 35) return null;
    if (
      isBotChallengeOrJsWall(html, words) ||
      isBlockedOrGatePage(extracted.title, extracted.paragraphs.slice(0, 8).join(' '))
    ) {
      return null;
    }
    return extracted;
  } catch {
    return null;
  } finally {
    clearTimeout(to);
  }
}

function extractDomAuthor(document: Document, pageUrl: string): string {
  const selectors = [
    '[rel="author"]',
    '[itemprop="author"] [itemprop="name"]',
    '[itemprop="author"]',
    '[data-testid*="author" i]',
    '.author-name',
    '.byline-name',
    '.byline a',
    '.byline',
    'a[href*="/author/"]',
    'a[href*="/@"]',
  ];
  for (const sel of selectors) {
    const el = document.querySelector(sel);
    if (!el) continue;
    const cleaned = cleanAuthorName(el.textContent ?? '', pageUrl);
    if (cleaned && cleaned.split(/\s+/).length <= 6) {
      return cleaned;
    }
  }
  return '';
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
  rssUrl: string;
} {
  const { document } = parseHTML(html);

  const metaContent = (selector: string) =>
    cleanTextBlock(document.querySelector(selector)?.getAttribute('content') ?? '');

  const ogTitle = metaContent('meta[property="og:title"]') || metaContent('meta[name="twitter:title"]');
  const docTitle = cleanTextBlock(document.querySelector('title')?.textContent ?? '');
  const siteName =
    metaContent('meta[property="og:site_name"]') ||
    metaContent('meta[name="application-name"]');
  const h1Title = cleanTextBlock(
    (document.querySelector('article h1, main h1, h1')?.textContent ?? '')
  );
  const ld = extractJsonLdMetadata(document, pageUrl);
  const domAuthor = extractDomAuthor(document, pageUrl);

  const rawMetaAuthor =
    metaContent('meta[name="author"]') ||
    metaContent('meta[name="byl"]') ||
    metaContent('meta[property="article:author"]') ||
    metaContent('meta[name="twitter:creator"]') ||
    metaContent('meta[name="citation_author"]');
  const metaAuthor = cleanAuthorName(rawMetaAuthor, pageUrl);

  const effectiveSiteName = siteName || ld.siteName || formatHostBrand(pageUrl);

  const ampHref = document.querySelector('link[rel="amphtml"]')?.getAttribute('href') ?? '';
  let ampUrl = '';
  if (ampHref) {
    try {
      ampUrl = new URL(ampHref, pageUrl).toString();
    } catch {
      ampUrl = '';
    }
  }

  const rssHref =
    document.querySelector('link[rel="alternate"][type="application/rss+xml"]')?.getAttribute('href') ||
    document.querySelector('link[rel="alternate"][type="application/atom+xml"]')?.getAttribute('href') ||
    '';
  let rssUrl = '';
  if (rssHref) {
    try {
      rssUrl = new URL(rssHref, pageUrl).toString();
    } catch {
      rssUrl = '';
    }
  }

  const metaCoverRaw =
    metaContent('meta[property="og:image:secure_url"]') ||
    metaContent('meta[property="og:image"]') ||
    metaContent('meta[name="twitter:image:src"]') ||
    metaContent('meta[name="twitter:image"]') ||
    document.querySelector('link[rel="image_src"]')?.getAttribute('href') ||
    '';
  const metaCoverImage = resolveCoverImageUrl(metaCoverRaw, pageUrl) || ld.coverImage;

  const resolveTitle = (primaryTitle: string) =>
    cleanExtractedTitle(primaryTitle || ld.title || ogTitle || docTitle, {
      siteName: effectiveSiteName,
      pageUrl,
      h1Title,
      ogTitle: ld.title || ogTitle,
    }) ||
    titleFromUrlSlug(pageUrl) ||
    effectiveSiteName;

  const resolveAuthor = (readabilityByline?: string | null, readabilitySite?: string | null) =>
    ld.author ||
    metaAuthor ||
    domAuthor ||
    cleanAuthorName(readabilityByline || '', pageUrl) ||
    cleanTextBlock(readabilitySite || '') ||
    effectiveSiteName;

  // Stage 1: Mozilla Readability (Firefox Reader View engine)
  try {
    const cloned = parseHTML(html).document;
    const reader = new Readability(cloned, { charThreshold: 60 });
    const article = reader.parse();
    if (article?.content) {
      const paragraphs = htmlFragmentToParagraphs(article.content);
      const wordCount = paragraphs.join(' ').split(/\s+/).filter(Boolean).length;
      if (wordCount >= 30) {
        const coverImage =
          metaCoverImage || extractFirstArticleImage(article.content, pageUrl);
        return {
          title: resolveTitle(article.title || ''),
          author: resolveAuthor(article.byline, article.siteName),
          coverImage,
          paragraphs,
          ampUrl,
          rssUrl,
        };
      }
    }
  } catch {
    // Fall through to structured extraction
  }

  // Stage 2: JSON-LD structured articleBody (great for Next.js / modern news sites)
  if (ld.paragraphs.length > 0) {
    return {
      title: resolveTitle(ld.title),
      author: resolveAuthor(),
      coverImage: metaCoverImage,
      paragraphs: ld.paragraphs,
      ampUrl,
      rssUrl,
    };
  }

  // Stage 3: Next.js / Nuxt / Hydration JSON blobs
  const appState = extractFromEmbeddedAppState(document);
  if (appState && appState.paragraphs.length > 0) {
    return {
      title: resolveTitle(appState.title),
      author: cleanAuthorName(appState.author, pageUrl) || resolveAuthor(),
      coverImage: metaCoverImage,
      paragraphs: appState.paragraphs,
      ampUrl,
      rssUrl,
    };
  }

  // Stage 4: Semantic DOM fallback (strip chrome/headers/footers/cookies first)
  document
    .querySelectorAll('header, footer, nav, aside, [role="banner"], [role="navigation"], [aria-label*="cookie" i], [id*="cookie" i], [class*="cookie" i], sup.reference')
    .forEach((el: Element) => el.remove());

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
    title: resolveTitle(''),
    author: resolveAuthor(),
    coverImage:
      metaCoverImage || (container ? extractFirstArticleImage(container.innerHTML, pageUrl) : ''),
    paragraphs: fallbackParagraphs,
    ampUrl,
    rssUrl,
  };
}

const MAX_TTS_CHARS = 2000;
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
  // American & British Female (top)
  { profileId: 'clara-us', voiceId: 'en-US-AvaNeural', name: 'Clara', gender: 'female', accent: 'American' },
  { profileId: 'emma-us', voiceId: 'en-US-EmmaMultilingualNeural', name: 'Emma', gender: 'female', accent: 'American' },
  { profileId: 'ava-multi-us', voiceId: 'en-US-AvaMultilingualNeural', name: 'Ava', gender: 'female', accent: 'American' },
  { profileId: 'jenny-us', voiceId: 'en-US-JennyNeural', name: 'Jenny', gender: 'female', accent: 'American' },
  { profileId: 'aria-us', voiceId: 'en-US-AriaNeural', name: 'Aria', gender: 'female', accent: 'American' },
  { profileId: 'michelle-us', voiceId: 'en-US-MichelleNeural', name: 'Michelle', gender: 'female', accent: 'American' },
  { profileId: 'eleanor-gb', voiceId: 'en-GB-SoniaNeural', name: 'Eleanor', gender: 'female', accent: 'British' },
  { profileId: 'libby-gb', voiceId: 'en-GB-LibbyNeural', name: 'Libby', gender: 'female', accent: 'British' },
  { profileId: 'hollie-gb', voiceId: 'en-GB-HollieNeural', name: 'Hollie', gender: 'female', accent: 'British' },
  // American & British Male (top)
  { profileId: 'andrew-us', voiceId: 'en-US-AndrewMultilingualNeural', name: 'Andrew', gender: 'male', accent: 'American' },
  { profileId: 'brian-us', voiceId: 'en-US-BrianMultilingualNeural', name: 'Brian', gender: 'male', accent: 'American' },
  { profileId: 'marcus-us', voiceId: 'en-US-ChristopherNeural', name: 'Marcus', gender: 'male', accent: 'American' },
  { profileId: 'guy-us', voiceId: 'en-US-GuyNeural', name: 'Guy', gender: 'male', accent: 'American' },
  { profileId: 'eric-us', voiceId: 'en-US-EricNeural', name: 'Eric', gender: 'male', accent: 'American' },
  { profileId: 'steffan-us', voiceId: 'en-US-SteffanNeural', name: 'Steffan', gender: 'male', accent: 'American' },
  { profileId: 'roger-us', voiceId: 'en-US-RogerNeural', name: 'Roger', gender: 'male', accent: 'American' },
  { profileId: 'thomas-gb', voiceId: 'en-GB-ThomasNeural', name: 'Thomas', gender: 'male', accent: 'British' },
  { profileId: 'arthur-gb', voiceId: 'en-GB-RyanNeural', name: 'Arthur', gender: 'male', accent: 'British' },
  { profileId: 'oliver-gb', voiceId: 'en-GB-OliverNeural', name: 'Oliver', gender: 'male', accent: 'British' },
  // Other accents
  { profileId: 'sienna-au', voiceId: 'en-AU-NatashaNeural', name: 'Sienna', gender: 'female', accent: 'Australian' },
  { profileId: 'aoife-ie', voiceId: 'en-GB-HollieNeural', name: 'Aoife', gender: 'female', accent: 'Irish' },
  { profileId: 'emily-ie', voiceId: 'en-IE-EmilyNeural', name: 'Emily', gender: 'female', accent: 'Irish' },
  { profileId: 'chloe-ca', voiceId: 'en-CA-ClaraNeural', name: 'Chloe', gender: 'female', accent: 'Canadian' },
  { profileId: 'liam-au', voiceId: 'en-NZ-MitchellNeural', name: 'Liam', gender: 'male', accent: 'Australian' },
  { profileId: 'william-au', voiceId: 'en-AU-WilliamMultilingualNeural', name: 'William', gender: 'male', accent: 'Australian' },
  { profileId: 'noah-ca', voiceId: 'en-CA-LiamNeural', name: 'Noah', gender: 'male', accent: 'Canadian' },
] as const;

const FREE_PROFILE_TO_EDGE = new Map<string, string>(
  FREE_NEURAL_VOICES.map((v) => [v.profileId, v.voiceId])
);
const FREE_ALLOWED_EDGE_IDS = new Set<string>(FREE_NEURAL_VOICES.map((v) => v.voiceId));
const FREE_VOICE_FALLBACK_MAP: Record<string, string> = {
  'en-US-AndrewMultilingualNeural': 'en-US-GuyNeural',
  'en-US-BrianMultilingualNeural': 'en-US-ChristopherNeural',
  'en-US-EmmaMultilingualNeural': 'en-US-JennyNeural',
  'en-US-AvaMultilingualNeural': 'en-US-AvaNeural',
  'en-US-AvaNeural': 'en-US-AriaNeural',
  'en-US-EricNeural': 'en-US-GuyNeural',
  'en-US-SteffanNeural': 'en-US-ChristopherNeural',
  'en-US-RogerNeural': 'en-US-ChristopherNeural',
  'en-AU-WilliamMultilingualNeural': 'en-NZ-MitchellNeural',
  'en-GB-HollieNeural': 'en-GB-LibbyNeural',
  'en-GB-ThomasNeural': 'en-GB-RyanNeural',
};
const MAX_FREE_AUDIO_BYTES = 5 * 1024 * 1024;
const FREE_TTS_FIRST_CHUNK_TIMEOUT_MS = 12_000;
const FREE_TTS_TIMEOUT_MS = 26_000;
const FREE_TTS_CACHE_MAX_BYTES = 32 * 1024 * 1024; // ~32 MB LRU audio cache
const FREE_TTS_MAX_CONCURRENT = 6;

const freeTtsCache = new Map<string, Buffer>();
let freeTtsCacheBytes = 0;
const freeTtsInFlight = new Map<string, Promise<Buffer>>();
let freeTtsActiveCount = 0;
const freeTtsWaiters: (() => void)[] = [];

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
  isAborted: () => boolean,
  allowRetryAfterPartial = false
): Promise<Buffer> {
  let sentAny = false;

  const runFreshAttempt = async (voiceToUse: string): Promise<Buffer> => {
    if (isAborted()) {
      throw new Error('Client aborted request.');
    }
    await acquireFreeTtsSlot();
    const tts = new MsEdgeTTS();
    let audioStream: NodeJS.ReadableStream | null = null;
    try {
      if (isAborted()) {
        throw new Error('Client aborted request.');
      }
      await Promise.race([
        tts.setMetadata(voiceToUse, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Voice connection timed out.')), FREE_TTS_FIRST_CHUNK_TIMEOUT_MS)
        ),
      ]);
      if (isAborted()) {
        throw new Error('Client aborted request.');
      }

      const prosody = buildEdgeProsodyOptions(clampedPitch);
      const streamRes = tts.toStream(safeText, prosody);
      audioStream = streamRes.audioStream;

      return await new Promise<Buffer>((resolve, reject) => {
        const chunks: Buffer[] = [];
        let total = 0;
        let gotFirstByte = false;
        let settled = false;

        const destroyStream = () => {
          try {
            (audioStream as { destroy?: () => void } | null)?.destroy?.();
          } catch {
            // Ignore
          }
          try {
            tts.close();
          } catch {
            // Ignore
          }
        };

        const finish = (err: Error | null, combined?: Buffer) => {
          if (settled) return;
          settled = true;
          clearTimeout(firstByteTimer);
          clearTimeout(totalTimer);
          clearInterval(abortCheckTimer);
          if (err) {
            destroyStream();
            reject(err);
          } else {
            try {
              tts.close();
            } catch {
              // Ignore
            }
            resolve(combined ?? Buffer.alloc(0));
          }
        };

        const firstByteTimer = setTimeout(() => {
          if (!gotFirstByte) {
            finish(new Error('Free voice stream stalled before first byte.'));
          }
        }, FREE_TTS_FIRST_CHUNK_TIMEOUT_MS);

        const totalTimer = setTimeout(() => {
          finish(new Error('Free voice narration timed out.'));
        }, FREE_TTS_TIMEOUT_MS);

        const abortCheckTimer = setInterval(() => {
          if (isAborted()) {
            finish(new Error('Client aborted request.'));
          }
        }, 150);

        audioStream!.on('data', (chunk: Buffer | Uint8Array) => {
          if (isAborted()) {
            finish(new Error('Client aborted request.'));
            return;
          }
          gotFirstByte = true;
          sentAny = true;
          const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          total += part.byteLength;
          if (total > MAX_FREE_AUDIO_BYTES) {
            finish(new Error('Generated audio exceeded maximum size limit.'));
            return;
          }
          chunks.push(part);
          onChunk(part);
        });

        audioStream!.on('end', () => {
          const combined = Buffer.concat(chunks);
          const hasMpegOrId3 =
            combined.byteLength >= 4 &&
            ((combined[0] === 0x49 && combined[1] === 0x44 && combined[2] === 0x33) ||
              combined.subarray(0, Math.min(2048, combined.byteLength - 1)).some((b, idx, arr) =>
                b === 0xff && (arr[idx + 1] & 0xe0) === 0xe0
              ));
          const spokenChars = safeText.replace(/<[^>]*>/g, '').replace(/[^a-zA-Z0-9]/g, '').length;
          const minExpectedBytes = spokenChars >= 40 ? Math.min(3600, spokenChars * 24) : 400;
          if (combined.byteLength === 0 || !hasMpegOrId3 || combined.byteLength < minExpectedBytes) {
            finish(new Error('Incomplete or empty audio received from free voice engine.'));
          } else {
            finish(null, combined);
          }
        });

        audioStream!.on('error', (err: Error) => {
          finish(err || new Error('Free voice stream error.'));
        });
      });
    } catch (err) {
      try {
        tts.close();
      } catch {
        // Ignore
      }
      throw err instanceof Error ? err : new Error('Free voice stream error.');
    } finally {
      releaseFreeTtsSlot();
    }
  };

  try {
    return await runFreshAttempt(edgeVoiceId);
  } catch (err) {
    if (isAborted() || (sentAny && !allowRetryAfterPartial)) {
      throw err;
    }
    await new Promise((r) => setTimeout(r, 90));
    if (isAborted()) throw err;
    try {
      return await runFreshAttempt(edgeVoiceId);
    } catch (retryErr) {
      const fallbackVoice = FREE_VOICE_FALLBACK_MAP[edgeVoiceId];
      if (!fallbackVoice || isAborted() || (sentAny && !allowRetryAfterPartial)) {
        throw retryErr;
      }
      await new Promise((r) => setTimeout(r, 150));
      if (isAborted()) throw retryErr;
      return await runFreshAttempt(fallbackVoice);
    }
  }
}

async function synthesizeFreeNeuralMp3(
  text: string,
  edgeVoiceId: string,
  pitchPct: number,
  _isAborted?: () => boolean
): Promise<Buffer> {
  void _isAborted;
  const clampedPitch = Math.max(-18, Math.min(18, Math.round(pitchPct)));
  const effectivePitch = Math.abs(clampedPitch) <= 2 ? 0 : clampedPitch;
  const cacheKey = `${edgeVoiceId}|${effectivePitch}|${text}`;

  const cached = getCachedFreeTts(cacheKey);
  if (cached) return cached;

  const inFlight = freeTtsInFlight.get(cacheKey);
  if (inFlight) return inFlight;

  const safeText = escapeSsmlText(text);

  // Never abort a shared in-flight synthesis if one browser range-probe socket disconnects early;
  // completing and caching it guarantees the immediate next request hits cache in 0ms.
  const work = streamFreeNeuralWithPool(
    edgeVoiceId,
    safeText,
    effectivePitch,
    () => {},
    () => false,
    true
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
  const defaultJsonParser = express.json({ limit: '64kb' });
  const LARGE_JSON_ROUTES = new Set([
    '/api/extract-html',
    '/api/book-companion/learn',
    '/api/book-companion',
  ]);
  app.use((req: Request, res: Response, next: NextFunction) => {
    const normalizedPath = req.path.replace(/\/+$/, '').toLowerCase();
    if (LARGE_JSON_ROUTES.has(normalizedPath)) {
      next();
      return;
    }
    defaultJsonParser(req, res, next);
  });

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

    let clientAborted = false;
    const onResClose = () => {
      if (!res.writableEnded) {
        clientAborted = true;
      }
    };
    res.on('close', onResClose);

    try {
      const audioBuf = await synthesizeFreeNeuralMp3(
        text,
        edgeVoiceId,
        pitchPct,
        () => clientAborted
      );
      if (clientAborted || res.writableEnded) return;
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.send(audioBuf);
    } catch (err) {
      if (clientAborted || res.headersSent || res.writableEnded) return;
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Could not generate free voice audio right now.';
      res.status(502).json({ error: message });
    } finally {
      res.off('close', onResClose);
    }
  });

  const sendAudioBufferWithRange = (req: Request, res: Response, buf: Buffer) => {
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

  // GET stream endpoints for Deepgram & ElevenLabs so backgrounded <audio> transitions can recover synchronously
  app.get('/api/deepgram/stream', async (req: Request, res: Response) => {
    const apiKey = getDeepgramKey();
    if (!apiKey) {
      res.status(503).json({ error: 'DEEPGRAM_API_KEY is not configured in server secrets.' });
      return;
    }
    const text = typeof req.query?.text === 'string' ? req.query.text.trim() : '';
    const voiceId =
      typeof req.query?.voiceId === 'string' && req.query.voiceId.trim()
        ? req.query.voiceId.trim()
        : 'aura-2-draco-en';
    if (!text || text.length > MAX_TTS_CHARS || !DEEPGRAM_ALLOWED_IDS.has(voiceId)) {
      res.status(400).json({ error: 'Invalid Deepgram stream request.' });
      return;
    }
    const cacheKey = `dg|${voiceId}|${text}`;
    const cached = getCachedFreeTts(cacheKey);
    if (cached) {
      sendAudioBufferWithRange(req, res, cached);
      return;
    }
    const inFlight = freeTtsInFlight.get(cacheKey);
    if (inFlight) {
      try {
        const buf = await inFlight;
        sendAudioBufferWithRange(req, res, buf);
        return;
      } catch {
        // Fall through
      }
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 25_000);
    const work = fetch(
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
    )
      .then(async (upstream) => {
        if (!upstream.ok) {
          throw new Error(`Deepgram narration failed (HTTP ${upstream.status}).`);
        }
        const buf = Buffer.from(await upstream.arrayBuffer());
        setCachedFreeTts(cacheKey, buf);
        return buf;
      })
      .finally(() => {
        clearTimeout(timeout);
        freeTtsInFlight.delete(cacheKey);
      });
    freeTtsInFlight.set(cacheKey, work);
    try {
      const audioBuf = await work;
      sendAudioBufferWithRange(req, res, audioBuf);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Could not reach Deepgram.',
      });
    }
  });

  app.get('/api/elevenlabs/stream', async (req: Request, res: Response) => {
    const apiKey = getElevenLabsKey();
    if (!apiKey) {
      res.status(503).json({ error: 'ELEVENLABS_API_KEY is not configured in server secrets.' });
      return;
    }
    const text = typeof req.query?.text === 'string' ? req.query.text.trim() : '';
    const voiceId = typeof req.query?.voiceId === 'string' ? req.query.voiceId.trim() : '';
    const rawModel =
      typeof req.query?.modelId === 'string' ? req.query.modelId.trim() : 'eleven_flash_v2_5';
    const modelId = ALLOWED_ELEVENLABS_MODELS.has(rawModel) ? rawModel : 'eleven_flash_v2_5';
    if (!text || text.length > MAX_TTS_CHARS || !VOICE_ID_RE.test(voiceId)) {
      res.status(400).json({ error: 'Invalid ElevenLabs stream request.' });
      return;
    }
    const stability = clampNumber(req.query?.stability, 0, 1, 0.5);
    const similarityBoost = clampNumber(req.query?.similarityBoost, 0, 1, 0.75);
    const style = clampNumber(req.query?.style, 0, 1, 0.08);
    const speed = clampNumber(req.query?.speed, 0.7, 1.2, 1.0);
    const cacheKey = `el|${voiceId}|${modelId}|${speed}|${stability}|${similarityBoost}|${style}|${text}`;
    const cached = getCachedFreeTts(cacheKey);
    if (cached) {
      sendAudioBufferWithRange(req, res, cached);
      return;
    }
    const inFlight = freeTtsInFlight.get(cacheKey);
    if (inFlight) {
      try {
        const buf = await inFlight;
        sendAudioBufferWithRange(req, res, buf);
        return;
      } catch {
        // Fall through
      }
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 25_000);
    const work = fetch(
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
    )
      .then(async (upstream) => {
        if (!upstream.ok) {
          throw new Error(`ElevenLabs narration failed (HTTP ${upstream.status}).`);
        }
        const buf = Buffer.from(await upstream.arrayBuffer());
        setCachedFreeTts(cacheKey, buf);
        return buf;
      })
      .finally(() => {
        clearTimeout(timeout);
        freeTtsInFlight.delete(cacheKey);
      });
    freeTtsInFlight.set(cacheKey, work);
    try {
      const audioBuf = await work;
      sendAudioBufferWithRange(req, res, audioBuf);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Could not reach ElevenLabs.',
      });
    }
  });

  // Buffered & range-capable MP3 endpoint for <audio src="..."> so Safari/Chrome get Content-Length, Accept-Ranges, and full retry/fallback reliability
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

    let clientAborted = false;
    const onResClose = () => {
      if (!res.writableEnded) {
        clientAborted = true;
      }
    };
    res.on('close', onResClose);

    try {
      const audioBuf = await synthesizeFreeNeuralMp3(
        text,
        edgeVoiceId,
        pitchPct,
        () => clientAborted
      );
      if (clientAborted || res.writableEnded) return;
      sendAudioBufferWithRange(req, res, audioBuf);
    } catch (err) {
      if (clientAborted || res.headersSent || res.writableEnded) return;
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Could not stream free voice audio right now.';
      res.status(502).json({ error: message });
    } finally {
      res.off('close', onResClose);
    }
  });

  app.post('/api/extract-url', async (req: Request, res: Response) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!rawUrl) {
      res.status(400).json({ error: 'Please provide a URL.' });
      return;
    }

    try {
      const publicTarget = await assertPublicHttpUrl(rawUrl);
      const safeTargetUrl = publicTarget.toString();

      // Tier 1: Native APIs / Clean Endpoints for major platforms (Wikipedia, Reddit, GitHub README, Hacker News)
      const nativeResult = await tryExtractPlatformNative(publicTarget);
      if (nativeResult && nativeResult.paragraphs.length > 0) {
        const finalUrl = nativeResult.finalUrl || safeTargetUrl;
        res.json({
          kind: 'text',
          url: finalUrl,
          title: nativeResult.title || titleFromUrlSlug(finalUrl) || formatHostBrand(finalUrl),
          author: nativeResult.author || formatHostBrand(finalUrl),
          coverImage: nativeResult.coverImage || '',
          paragraphs: nativeResult.paragraphs,
        });
        return;
      }

      let directResult: Awaited<ReturnType<typeof safeFetchPublicUrl>> | null = null;
      let directErr: (Error & { status?: number; finalUrl?: string }) | null = null;

      try {
        directResult = await safeFetchPublicUrl(safeTargetUrl);
      } catch (err) {
        directErr = err as Error & { status?: number; finalUrl?: string };
      }

      if (directResult) {
        if (
          directResult.kind === 'pdf' ||
          directResult.kind === 'epub' ||
          directResult.kind === 'audio'
        ) {
          const mime =
            directResult.kind === 'pdf'
              ? 'application/pdf'
              : directResult.kind === 'epub'
              ? 'application/epub+zip'
              : directResult.contentType.startsWith('audio/')
              ? directResult.contentType.split(';')[0]
              : 'audio/mpeg';
          res.setHeader('Content-Type', mime);
          res.setHeader('X-Folio-Kind', directResult.kind);
          res.setHeader('X-Folio-Filename', encodeURIComponent(directResult.fileName));
          res.setHeader('X-Folio-Final-Url', encodeURIComponent(directResult.finalUrl));
          res.setHeader('Cache-Control', 'no-store');
          res.send(directResult.buffer);
          return;
        }

        const rawText = directResult.buffer.toString('utf-8');
        const isFeed =
          directResult.contentType.includes('rss+xml') ||
          directResult.contentType.includes('atom+xml') ||
          /<\?xml|<rss|<feed/i.test(rawText.slice(0, 500));

        if (isFeed) {
          const feed = extractFromFeedXml(rawText, directResult.finalUrl);
          if (feed) {
            res.json({
              kind: 'text',
              url: directResult.finalUrl,
              title: feed.title,
              author: feed.author,
              coverImage: feed.coverImage,
              paragraphs: feed.paragraphs,
            });
            return;
          }
        }

        const isHtml =
          directResult.contentType.includes('text/html') ||
          directResult.contentType.includes('application/xhtml') ||
          /<html|<body|<article|<main|<p[\s>]/i.test(rawText.slice(0, 2000));

        if (!isHtml) {
          const isMarkdown =
            directResult.contentType.includes('markdown') ||
            /\.md$/i.test(directResult.fileName) ||
            /^#{1,3}\s+\S/m.test(rawText.slice(0, 1500));
          const paragraphs = isMarkdown
            ? markdownToReadableParagraphs(rawText)
            : rawText
                .split(/\r?\n\s*\r?\n/)
                .map((p) => p.replace(/\s+/g, ' ').trim())
                .filter(Boolean);
          const rawStem = directResult.fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
          const stemHint = isJunkPageTitle(rawStem) ? '' : rawStem;
          const mdMeta = extractMarkdownTitleAndAuthor(rawText, stemHint);
          const smartTitle =
            (!isJunkPageTitle(mdMeta.title) ? mdMeta.title : '') ||
            titleFromUrlSlug(directResult.finalUrl) ||
            formatHostBrand(directResult.finalUrl);
          res.json({
            kind: 'text',
            url: directResult.finalUrl,
            title: smartTitle,
            author: mdMeta.author || formatHostBrand(directResult.finalUrl),
            paragraphs,
          });
          return;
        }

        if (
          directResult.finalUrl.includes('drive.google.com') &&
          /Google Drive - Virus scan warning|uc-download-link/i.test(rawText)
        ) {
          res.status(422).json({
            error:
              'This Google Drive file is too large for automatic download. Download it to your device and upload it in the File tab.',
          });
          return;
        }

        let extracted: ExtractedLinkContent & { ampUrl?: string; rssUrl?: string } =
          extractReadableTextFromHtml(rawText, directResult.finalUrl);
        let wordCount = extracted.paragraphs.join(' ').split(/\s+/).filter(Boolean).length;
        const botOrJsWall =
          isBotChallengeOrJsWall(rawText, wordCount) ||
          isBlockedOrGatePage(extracted.title, extracted.paragraphs.slice(0, 8).join(' '));

        // Try AMP reader URL if thin
        if (wordCount < 75 && extracted.ampUrl && extracted.ampUrl !== directResult.finalUrl) {
          try {
            const ampResult = await safeFetchPublicUrl(extracted.ampUrl);
            if (ampResult.kind === 'text') {
              const ampHtml = ampResult.buffer.toString('utf-8');
              const ampExtracted = extractReadableTextFromHtml(ampHtml, ampResult.finalUrl);
              const ampWords = ampExtracted.paragraphs.join(' ').split(/\s+/).filter(Boolean).length;
              if (
                ampWords > wordCount &&
                !isBotChallengeOrJsWall(ampHtml, ampWords) &&
                !isBlockedOrGatePage(ampExtracted.title, ampExtracted.paragraphs.slice(0, 8).join(' '))
              ) {
                extracted = ampExtracted;
                wordCount = ampWords;
              }
            }
          } catch {
            // Keep original extraction
          }
        }

        // If direct HTML succeeded cleanly and isn't a bot wall or thin JS shell, return immediately
        if (!botOrJsWall && wordCount >= 85) {
          res.json({
            kind: 'text',
            url: directResult.finalUrl,
            title: extracted.title || titleFromUrlSlug(directResult.finalUrl) || formatHostBrand(directResult.finalUrl),
            author: extracted.author || formatHostBrand(directResult.finalUrl),
            coverImage: extracted.coverImage || '',
            paragraphs: extracted.paragraphs,
          });
          return;
        }

        // Custom-domain Medium publication fallback when blocked or thin
        const finalUrlObj = new URL(directResult.finalUrl);
        if ((botOrJsWall || wordCount < 45) && looksLikeMediumArticleUrl(finalUrlObj)) {
          const mediumFallback = await tryExtractMediumMirror(finalUrlObj);
          if (mediumFallback) {
            const resolved = mediumFallback.finalUrl || directResult.finalUrl;
            res.json({
              kind: 'text',
              url: resolved,
              title: mediumFallback.title || titleFromUrlSlug(resolved) || formatHostBrand(resolved),
              author: mediumFallback.author || formatHostBrand(resolved),
              coverImage: mediumFallback.coverImage || extracted.coverImage || '',
              paragraphs: mediumFallback.paragraphs,
            });
            return;
          }
        }

        // Tier 2: Headless JS Browser Renderer (Jina Reader) for SPAs, Notion, Substack, JS-rendered docs, bot walls
        const jinaResult = await extractViaJinaReader(directResult.finalUrl);
        if (jinaResult) {
          const jinaWords = jinaResult.paragraphs.join(' ').split(/\s+/).filter(Boolean).length;
          if (botOrJsWall || jinaWords > wordCount + 25) {
            const resolved = jinaResult.finalUrl || directResult.finalUrl;
            res.json({
              kind: 'text',
              url: resolved,
              title: jinaResult.title || extracted.title || titleFromUrlSlug(resolved) || formatHostBrand(resolved),
              author: jinaResult.author || extracted.author || formatHostBrand(resolved),
              coverImage: extracted.coverImage || jinaResult.coverImage || '',
              paragraphs: jinaResult.paragraphs,
            });
            return;
          }
        }

        // Tier 3: Wayback Machine snapshot if page was blocked or empty
        if (botOrJsWall || wordCount < 45) {
          const archiveResult = await extractViaWaybackArchive(directResult.finalUrl);
          if (archiveResult) {
            res.json({
              kind: 'text',
              url: directResult.finalUrl,
              title:
                archiveResult.title ||
                extracted.title ||
                titleFromUrlSlug(directResult.finalUrl) ||
                formatHostBrand(directResult.finalUrl),
              author: archiveResult.author || extracted.author || formatHostBrand(directResult.finalUrl),
              coverImage: archiveResult.coverImage || extracted.coverImage || '',
              paragraphs: archiveResult.paragraphs,
            });
            return;
          }
        }

        // Return thin direct extraction if it still had readable sentences (e.g. short poem/note)
        if (!botOrJsWall && extracted.paragraphs.length > 0 && wordCount >= 12) {
          res.json({
            kind: 'text',
            url: directResult.finalUrl,
            title: extracted.title || titleFromUrlSlug(directResult.finalUrl) || formatHostBrand(directResult.finalUrl),
            author: extracted.author || formatHostBrand(directResult.finalUrl),
            coverImage: extracted.coverImage || '',
            paragraphs: extracted.paragraphs,
          });
          return;
        }

        res.status(422).json({
          blockedBySite: true,
          error:
            'This page requires sign-in or strict bot verification. Use the "Copy from Open Tab" bookmarklet or paste the page HTML below to read it anyway.',
        });
        return;
      }

      // Direct fetch threw (e.g. HTTP 401/403/406/429 or timeout): automatically try Medium Mirror (if Medium-shaped), Headless Reader, and Wayback Archive
      const targetAfterRedirects = directErr?.finalUrl || safeTargetUrl;
      const redirectedUrlObj = new URL(targetAfterRedirects);
      if (looksLikeMediumArticleUrl(redirectedUrlObj)) {
        const mediumFallback = await tryExtractMediumMirror(redirectedUrlObj);
        if (mediumFallback) {
          const resolved = mediumFallback.finalUrl || targetAfterRedirects;
          res.json({
            kind: 'text',
            url: resolved,
            title: mediumFallback.title || titleFromUrlSlug(resolved) || formatHostBrand(resolved),
            author: mediumFallback.author || formatHostBrand(resolved),
            coverImage: mediumFallback.coverImage || '',
            paragraphs: mediumFallback.paragraphs,
          });
          return;
        }
      }

      const jinaFallback = await extractViaJinaReader(targetAfterRedirects);
      if (jinaFallback) {
        const resolved = jinaFallback.finalUrl || targetAfterRedirects;
        res.json({
          kind: 'text',
          url: resolved,
          title: jinaFallback.title || titleFromUrlSlug(resolved) || formatHostBrand(resolved),
          author: jinaFallback.author || formatHostBrand(resolved),
          coverImage: jinaFallback.coverImage || '',
          paragraphs: jinaFallback.paragraphs,
        });
        return;
      }

      const waybackFallback = await extractViaWaybackArchive(targetAfterRedirects);
      if (waybackFallback) {
        res.json({
          kind: 'text',
          url: targetAfterRedirects,
          title:
            waybackFallback.title ||
            titleFromUrlSlug(targetAfterRedirects) ||
            formatHostBrand(targetAfterRedirects),
          author: waybackFallback.author || formatHostBrand(targetAfterRedirects),
          coverImage: waybackFallback.coverImage || '',
          paragraphs: waybackFallback.paragraphs,
        });
        return;
      }

      const errStatus = directErr?.status;
      if (errStatus === 401 || errStatus === 403 || errStatus === 406 || errStatus === 429) {
        res.status(422).json({
          blockedBySite: true,
          error:
            'This website blocks automated readers or requires you to be signed in. Use the "Copy from Open Tab" bookmarklet or paste the page source below to read it in Folio.',
        });
        return;
      }

      throw directErr ?? new Error('Unable to load that link.');
    } catch (err) {
      const message =
        err instanceof Error && err.name === 'AbortError'
          ? 'The website took too long to respond. Try pasting the page content below instead.'
          : err instanceof Error
          ? err.message
          : 'Unable to load that link.';
      res.status(400).json({ error: message });
    }
  });

  // Extract clean readable article from raw HTML pasted by the user (logged-in/paywalled bypass)
  app.post('/api/extract-html', express.json({ limit: '4mb' }), (req: Request, res: Response) => {
    const html = typeof req.body?.html === 'string' ? req.body.html : '';
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!html.trim()) {
      res.status(400).json({ error: 'Please paste HTML or webpage content first.' });
      return;
    }

    let safeBase = 'https://imported.page/';
    if (rawUrl) {
      try {
        const parsed = new URL(/^[a-z]+:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          safeBase = parsed.toString();
        }
      } catch {
        // Use fallback base
      }
    }

    const extracted = extractReadableTextFromHtml(html, safeBase);
    if (extracted.paragraphs.length === 0) {
      res.status(422).json({
        error: 'No readable article text was found in that HTML snippet.',
      });
      return;
    }

    const urlObj = new URL(safeBase);
    res.json({
      kind: 'text',
      url: rawUrl ? safeBase : '',
      title:
        extracted.title ||
        (urlObj.hostname !== 'imported.page'
          ? titleFromUrlSlug(safeBase) || formatHostBrand(safeBase)
          : 'Web Page Reading'),
      author:
        extracted.author ||
        (urlObj.hostname !== 'imported.page' ? formatHostBrand(safeBase) : 'Web Page'),
      coverImage: extracted.coverImage || '',
      paragraphs: extracted.paragraphs,
    });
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

  // Server-side AI Book Companion (spoiler-safe reading assistant & story catch-up)
  const getGeminiClient = () => {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) return null;
    return new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  };

  // Pre-learn a book once on upload / library load into a compact reusable BookDigest
  app.post(
    '/api/book-companion/learn',
    express.json({ limit: '2mb' }),
    async (req: Request, res: Response) => {
      try {
        const ai = getGeminiClient();
        if (!ai) {
          res.status(503).json({
            error:
              'The AI book companion needs a configured Gemini API key in Settings > Secrets.',
          });
          return;
        }

        const body = req.body as Record<string, unknown> | null;
        if (!body || typeof body !== 'object') {
          res.status(400).json({ error: 'Invalid request body.' });
          return;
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
          res.status(400).json({ error: 'No book content provided to learn.' });
          return;
        }

        const learnSchema = {
          type: 'object',
          properties: {
            overview: {
              type: 'string',
              description: 'Concise 2-3 sentence summary of the book.',
            },
            setting: {
              type: 'string',
              description: 'Time period, locations, atmosphere, and tone.',
            },
            spoilerFreeTeaser: {
              type: 'string',
              description:
                'Strictly spoiler-free 2-3 sentence intro suitable before reading Chapter 1 (premise, mood, setting only — zero twists, deaths, hidden motives, betrayals, or endings).',
            },
            mainPlotArc: {
              type: 'string',
              description:
                'Clear chronological plot summary covering beginning, middle, climax, and ending (from provided text).',
            },
            themes: {
              type: 'array',
              items: { type: 'string' },
              description: '3 to 6 core themes or ideas.',
            },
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
              description: 'Up to 22 important characters or people mentioned in the text.',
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
                    description:
                      'Chapter-local summary of ONLY what happens inside this chapter. Zero foreshadowing or references to later chapters.',
                  },
                  keyEvents: { type: 'array', items: { type: 'string' } },
                  characters: { type: 'array', items: { type: 'string' } },
                },
                required: ['number', 'title', 'summary', 'keyEvents', 'characters'],
              },
              description: 'Compact chapter-by-chapter guide (up to 40 chapters, grouping if longer). Each entry must stay strictly self-contained to that chapter.',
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
              description: 'Up to 12 notable places, concepts, or recurring terms.',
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

        const interaction = await ai.interactions.create({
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
        });

        const rawJson = interaction.output_text?.trim();
        if (!rawJson) {
          res.status(502).json({
            error: 'The learning step returned an empty summary. Please retry.',
          });
          return;
        }

        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(rawJson) as Record<string, unknown>;
        } catch {
          res.status(502).json({
            error: 'Could not parse the learned book summary. Please retry.',
          });
          return;
        }

        const asStr = (v: unknown, max = 1200) =>
          typeof v === 'string' ? v.trim().slice(0, max) : '';
        const asStrArr = (v: unknown, limit: number, maxLen = 180) =>
          Array.isArray(v)
            ? v
                .map((x) => asStr(x, maxLen))
                .filter(Boolean)
                .slice(0, limit)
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

        res.json({ digest });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unexpected learning error.';
        const lower = msg.toLowerCase();
        if (lower.includes('api_key') || lower.includes('permission_denied') || lower.includes('403')) {
          res.status(403).json({
            error:
              'Could not reach Gemini with the configured key. Please check Settings > Secrets.',
          });
          return;
        }
        if (lower.includes('resource_exhausted') || lower.includes('429')) {
          res.status(429).json({
            error:
              'The AI companion is temporarily rate-limited. It will retry shortly.',
          });
          return;
        }
        console.error('[book-companion/learn] error:', msg);
        res.status(500).json({ error: 'Could not learn this book right now. Please retry.' });
      }
    }
  );

  app.post(
    '/api/book-companion',
    express.json({ limit: '2mb' }),
    async (req: Request, res: Response) => {
      try {
        const ai = getGeminiClient();
        if (!ai) {
          res.status(503).json({
            error:
              'The AI book companion needs a configured Gemini API key in Settings > Secrets.',
          });
          return;
        }

        const body = req.body as Record<string, unknown> | null;
        if (!body || typeof body !== 'object') {
          res.status(400).json({ error: 'Invalid request body.' });
          return;
        }

        const question =
          typeof body.question === 'string' ? body.question.trim().slice(0, 1200) : '';
        if (!question) {
          res.status(400).json({ error: 'Please enter a question about the book.' });
          return;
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
          typeof body.chapterLabel === 'string'
            ? body.chapterLabel.trim().slice(0, 180)
            : '';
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
          typeof body.contextText === 'string'
            ? body.contextText.trim().slice(0, 65_000)
            : '';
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
                '3. BE COMPREHENSIVE WITHIN THE BOUNDARY: Do not be vague or overly brief. Give rich, thorough, well-structured answers grounded in every chapter and sentence already read—covering events in chronological order, character relationships and motives shown so far, important details/dialogue, and themes emerging so far.',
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
          contextParts.length > 0
            ? contextParts.join('\n\n')
            : 'No book text excerpt is available.';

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

        const interaction = await ai.interactions.create({
          model: 'gemini-helium',
          system_instruction: systemInstruction,
          input: inputMessages,
          generation_config: { thinking_level: 'minimal' },
          store: false,
        });

        const answer = interaction.output_text?.trim();
        if (!answer) {
          res.status(502).json({
            error: 'The companion returned an empty response. Please try asking again.',
          });
          return;
        }

        res.json({ answer, mode });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unexpected companion error.';
        const lower = msg.toLowerCase();
        if (lower.includes('api_key') || lower.includes('permission_denied') || lower.includes('403')) {
          res.status(403).json({
            error:
              'Could not reach Gemini with the configured key. Please check Settings > Secrets.',
          });
          return;
        }
        if (lower.includes('resource_exhausted') || lower.includes('429')) {
          res.status(429).json({
            error:
              'The AI companion is temporarily rate-limited. Please wait a moment and try again.',
          });
          return;
        }
        console.error('[book-companion] error:', msg);
        res.status(500).json({ error: 'Could not get an answer right now. Please try again.' });
      }
    }
  );

  // Legacy ambient ID aliases mapped to the shared 91-track MUSIC_STREAM_URLS allow-list
  const LEGACY_TRACK_ALIASES: Record<string, string> = {
    'gymnopedie-1': '601',
    'prelude-c': '599',
    'moonlight-hall': '614',
    'night-docks-sax': '493',
    'smooth-lovin': '39',
    'jazz-brunch': '528',
    'bossa-antigua': '127',
    'lobby-time': '148',
  };

  const resolveMusicEntry = (rawId: string): { key: string; url: string; label: string } | null => {
    const clean = rawId.trim();
    const mappedId = Object.prototype.hasOwnProperty.call(LEGACY_TRACK_ALIASES, clean)
      ? LEGACY_TRACK_ALIASES[clean]
      : clean;
    if (!Object.prototype.hasOwnProperty.call(MUSIC_STREAM_URLS, mappedId)) {
      return null;
    }
    const found = MUSIC_STREAM_URLS[mappedId];
    return { key: mappedId, url: found.url, label: found.label };
  };

  const ALLOWED_GAIN_STEPS = new Set([10, 20, 35, 55, 75, 100]);
  const AMBIENT_CACHE_DIR = path.join(os.tmpdir(), 'folio-ambient-cache');
  const ambientCacheInFlight = new Map<string, Promise<string>>();
  const MAX_CONCURRENT_FFMPEG = 3;
  let activeFfmpegJobs = 0;
  const ffmpegWaitQueue: Array<() => void> = [];

  const withFfmpegSlot = async <T>(fn: () => Promise<T>): Promise<T> => {
    if (activeFfmpegJobs >= MAX_CONCURRENT_FFMPEG) {
      await new Promise<void>((resolve) => ffmpegWaitQueue.push(resolve));
    }
    activeFfmpegJobs += 1;
    try {
      return await fn();
    } finally {
      activeFfmpegJobs -= 1;
      const next = ffmpegWaitQueue.shift();
      if (next) next();
    }
  };

  const ensureAmbientDir = () => {
    if (!existsSync(AMBIENT_CACHE_DIR)) {
      mkdirSync(AMBIENT_CACHE_DIR, { recursive: true });
    }
  };

  const hasValidCachedAudio = async (filePath: string): Promise<boolean> => {
    if (!existsSync(filePath)) return false;
    try {
      const stat = await fsp.stat(filePath);
      return stat.size > 16_000;
    } catch {
      return false;
    }
  };

  const RETRYABLE_HTTP_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);

  const fetchUpstreamWithRetry = async (
    url: string,
    headers: Record<string, string>,
    callerSignal?: AbortSignal,
    maxAttempts = 3,
    attemptTimeoutMs = 14_000
  ): Promise<globalThis.Response> => {
    let lastError: unknown = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      if (callerSignal?.aborted) {
        const abortErr = new Error('Request aborted');
        (abortErr as { name?: string }).name = 'AbortError';
        throw abortErr;
      }

      const attemptController = new AbortController();
      const onCallerAbort = () => attemptController.abort();
      callerSignal?.addEventListener('abort', onCallerAbort, { once: true });
      const timeoutHandle = setTimeout(() => attemptController.abort(), attemptTimeoutMs);

      try {
        const upstream = await fetch(url, {
          headers,
          signal: attemptController.signal,
          redirect: 'follow',
        });
        clearTimeout(timeoutHandle);
        callerSignal?.removeEventListener('abort', onCallerAbort);

        const ct = (upstream.headers.get('content-type') || '').toLowerCase();
        const isRetryableStatus = RETRYABLE_HTTP_STATUSES.has(upstream.status);
        const isHtmlErrorPage = ct.includes('text/html');

        if ((isRetryableStatus || isHtmlErrorPage) && attempt < maxAttempts) {
          try {
            await upstream.body?.cancel();
          } catch {
            // Ignore body cancel errors
          }
          await new Promise((r) => setTimeout(r, 320 * attempt));
          continue;
        }

        return upstream;
      } catch (err) {
        clearTimeout(timeoutHandle);
        callerSignal?.removeEventListener('abort', onCallerAbort);
        lastError = err;
        if (callerSignal?.aborted) {
          throw err;
        }
        if (attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 320 * attempt));
          continue;
        }
      }
    }

    throw lastError ?? new Error('Upstream audio fetch failed');
  };

  const downloadAmbientSource = async (id: string, url: string): Promise<string> => {
    ensureAmbientDir();
    const rawPath = path.join(AMBIENT_CACHE_DIR, `${id}_raw.mp3`);
    if (await hasValidCachedAudio(rawPath)) {
      return rawPath;
    }

    const key = `raw:${id}`;
    const pending = ambientCacheInFlight.get(key);
    if (pending) return pending;

    const task = (async () => {
      const tmpPath = `${rawPath}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
      try {
        const upstream = await fetchUpstreamWithRetry(
          url,
          { 'User-Agent': 'FolioReader/1.0' },
          undefined,
          3,
          45_000
        );
        if (!upstream.ok) {
          throw new Error(`Upstream returned ${upstream.status}`);
        }
        const ct = (upstream.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('text/html')) {
          throw new Error(`Upstream returned non-audio content-type: ${ct}`);
        }
        const buf = Buffer.from(await upstream.arrayBuffer());
        if (buf.byteLength < 16_000) {
          throw new Error(`Upstream audio too small (${buf.byteLength} bytes)`);
        }
        await fsp.writeFile(tmpPath, buf);
        await fsp.rename(tmpPath, rawPath);
        return rawPath;
      } catch (err) {
        await fsp.unlink(tmpPath).catch(() => {});
        throw err;
      }
    })().finally(() => {
      ambientCacheInFlight.delete(key);
    });

    ambientCacheInFlight.set(key, task);
    return task;
  };

  const getAttenuatedAmbientPath = async (
    id: string,
    url: string,
    gainPct: number
  ): Promise<string> => {
    const rawPath = await downloadAmbientSource(id, url);
    if (gainPct >= 100) return rawPath;

    const outPath = path.join(AMBIENT_CACHE_DIR, `${id}_g${gainPct}.mp3`);
    if (await hasValidCachedAudio(outPath)) {
      return outPath;
    }

    const key = `g:${id}:${gainPct}`;
    const pending = ambientCacheInFlight.get(key);
    if (pending) return pending;

    // Perceptual attenuation matching client slider curve (gainPct/100)^2.2
    const linearFactor = Math.max(0.008, Math.pow(gainPct / 100, 2.2));
    const task = withFfmpegSlot(
      () =>
        new Promise<string>((resolve, reject) => {
          const tmpPath = `${outPath}.${Date.now()}.tmp.mp3`;
          const ff = spawn('ffmpeg', [
            '-y',
            '-loglevel',
            'error',
            '-i',
            rawPath,
            '-af',
            `volume=${linearFactor.toFixed(4)}`,
            '-c:a',
            'libmp3lame',
            '-b:a',
            '96k',
            '-compression_level',
            '7',
            tmpPath,
          ]);
          ff.on('error', (err) => {
            fsp.unlink(tmpPath).catch(() => {});
            reject(err);
          });
          ff.on('close', async (code) => {
            if (code !== 0) {
              fsp.unlink(tmpPath).catch(() => {});
              reject(new Error(`ffmpeg exited with code ${code}`));
              return;
            }
            try {
              const stat = await fsp.stat(tmpPath);
              if (stat.size < 4_000) {
                await fsp.unlink(tmpPath).catch(() => {});
                reject(new Error('ffmpeg produced empty file'));
                return;
              }
              await fsp.rename(tmpPath, outPath);
              resolve(outPath);
            } catch (err) {
              fsp.unlink(tmpPath).catch(() => {});
              reject(err);
            }
          });
        })
    ).finally(() => {
      ambientCacheInFlight.delete(key);
    });

    ambientCacheInFlight.set(key, task);
    return task;
  };

  const sendCachedMp3 = (req: Request, res: Response, filePath: string) => {
    if (res.headersSent || req.destroyed || res.writableEnded) return;
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(filePath, (err) => {
      if (err && !res.headersSent && !res.writableEnded) {
        res.status(500).end();
      }
    });
  };

  const handleMusicStream = async (req: Request, res: Response) => {
    const rawId = typeof req.params.id === 'string' ? req.params.id : '';
    const entry = resolveMusicEntry(rawId);
    if (!entry) {
      res.status(404).json({ error: 'Unknown music track.' });
      return;
    }

    const rawGain = Number(req.query.gain);
    const useAttenuated =
      Number.isFinite(rawGain) && ALLOWED_GAIN_STEPS.has(rawGain) && rawGain < 100;

    if (useAttenuated) {
      try {
        const filePath = await getAttenuatedAmbientPath(entry.key, entry.url, rawGain);
        sendCachedMp3(req, res, filePath);
        return;
      } catch {
        if (req.destroyed || res.headersSent) return;
        // Fall through to normal direct fast stream if ffmpeg or download fails
      }
    }

    const cachedRawPath = path.join(AMBIENT_CACHE_DIR, `${entry.key}_raw.mp3`);
    if (await hasValidCachedAudio(cachedRawPath)) {
      sendCachedMp3(req, res, cachedRawPath);
      return;
    }

    const abortController = new AbortController();
    const onClose = () => abortController.abort();
    req.on('close', onClose);

    try {
      const upstreamHeaders: Record<string, string> = {
        'User-Agent': 'FolioReader/1.0',
      };
      const rangeHeader =
        typeof req.headers.range === 'string' ? req.headers.range.trim() : '';
      if (/^bytes=\d*-\d*$/.test(rangeHeader)) {
        upstreamHeaders.Range = rangeHeader;
      }

      const upstream = await fetchUpstreamWithRetry(
        entry.url,
        upstreamHeaders,
        abortController.signal,
        3,
        15_000
      );

      const ct = (upstream.headers.get('content-type') || '').toLowerCase();
      if ((!upstream.ok && upstream.status !== 206) || ct.includes('text/html')) {
        if (!res.headersSent) {
          res.status(502).json({ error: `Could not load ${entry.label} right now.` });
        }
        return;
      }

      if (res.headersSent || req.destroyed) return;

      res.status(upstream.status === 206 ? 206 : 200);
      const responseMime = ct.startsWith('audio/') ? ct.split(';')[0].trim() : 'audio/mpeg';
      res.setHeader('Content-Type', responseMime);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'public, max-age=86400');

      const contentLength = upstream.headers.get('content-length');
      if (contentLength) res.setHeader('Content-Length', contentLength);
      const contentRange = upstream.headers.get('content-range');
      if (contentRange) res.setHeader('Content-Range', contentRange);

      if (!upstream.body) {
        res.end();
        return;
      }

      const nodeStream = Readable.fromWeb(
        upstream.body as unknown as import('node:stream/web').ReadableStream
      );
      nodeStream.on('error', () => {
        if (!res.headersSent) {
          res.status(502).end();
        } else if (!res.writableEnded) {
          res.end();
        }
      });
      nodeStream.pipe(res);

      // Avoid kicking off a duplicate full download during Safari's tiny range probe
      // or when the client itself is explicitly downloading the full file offline.
      const isTinyProbe = /^bytes=0-(?:1|15|63|511|1023)$/.test(rangeHeader);
      const isClientDownload = req.query.download === '1';
      if (!isTinyProbe && !isClientDownload) {
        downloadAmbientSource(entry.key, entry.url).catch(() => {});
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      if (!res.headersSent) {
        res.status(502).json({ error: 'Music stream unavailable right now.' });
      }
    } finally {
      req.off('close', onClose);
    }
  };

  const PREVIEW_DURATION_SEC = 22;
  const PREVIEW_FALLBACK_MAX_BYTES = 220_000;

  const resolveAmbientCachePath = (filename: string): string => {
    const base = path.resolve(AMBIENT_CACHE_DIR);
    const resolved = path.resolve(base, path.basename(filename));
    if (!resolved.startsWith(base + path.sep)) {
      throw new Error('Invalid cache path');
    }
    return resolved;
  };

  const hasValidPreviewAudio = async (filePath: string): Promise<boolean> => {
    if (!existsSync(filePath)) return false;
    try {
      const stat = await fsp.stat(filePath);
      return stat.size > 4_000;
    } catch {
      return false;
    }
  };

  const transcodePreviewMp3 = async (inputSource: string, outPath: string): Promise<string> => {
    const isRemote = /^https?:\/\//i.test(inputSource);
    return withFfmpegSlot(
      () =>
        new Promise<string>((resolve, reject) => {
          const tmpPath = resolveAmbientCachePath(
            `${path.basename(outPath)}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp.mp3`
          );
          const args = [
            '-y',
            '-loglevel',
            'error',
            ...(isRemote ? ['-rw_timeout', '12000000', '-user_agent', 'FolioReader/1.0'] : []),
            '-t',
            String(PREVIEW_DURATION_SEC),
            '-i',
            inputSource,
            '-vn',
            '-ac',
            '1',
            '-ar',
            '22050',
            '-af',
            `afade=t=out:st=${PREVIEW_DURATION_SEC - 3}:d=3`,
            '-c:a',
            'libmp3lame',
            '-b:a',
            '48k',
            '-compression_level',
            '7',
            tmpPath,
          ];
          const ff = spawn('ffmpeg', args, { shell: false });
          const killTimer = setTimeout(() => {
            try {
              ff.kill('SIGKILL');
            } catch {
              // Ignore kill errors
            }
          }, 22_000);
          ff.on('error', (err) => {
            clearTimeout(killTimer);
            fsp.unlink(tmpPath).catch(() => {});
            reject(err);
          });
          ff.on('close', async (code) => {
            clearTimeout(killTimer);
            if (code !== 0) {
              fsp.unlink(tmpPath).catch(() => {});
              reject(new Error(`ffmpeg preview exited with code ${code}`));
              return;
            }
            try {
              const stat = await fsp.stat(tmpPath);
              if (stat.size < 4_000) {
                await fsp.unlink(tmpPath).catch(() => {});
                reject(new Error('ffmpeg produced empty preview'));
                return;
              }
              await fsp.rename(tmpPath, outPath);
              resolve(outPath);
            } catch (err) {
              fsp.unlink(tmpPath).catch(() => {});
              reject(err);
            }
          });
        })
    );
  };

  const getPreviewAudioPath = async (id: string, url: string): Promise<string> => {
    ensureAmbientDir();
    const outPath = resolveAmbientCachePath(`${id}_preview.mp3`);
    if (await hasValidPreviewAudio(outPath)) {
      return outPath;
    }

    const key = `preview:${id}`;
    const pending = ambientCacheInFlight.get(key);
    if (pending) return pending;

    const task = (async () => {
      const rawPath = resolveAmbientCachePath(`${id}_raw.mp3`);
      if (await hasValidCachedAudio(rawPath)) {
        return transcodePreviewMp3(rawPath, outPath);
      }
      // Try fast direct URL preview transcoding first so we avoid downloading full MBs
      try {
        return await transcodePreviewMp3(url, outPath);
      } catch {
        // Fallback: fetch full source into local cache, then slice/transcode preview
        const cachedRaw = await downloadAmbientSource(id, url);
        return transcodePreviewMp3(cachedRaw, outPath);
      }
    })().finally(() => {
      ambientCacheInFlight.delete(key);
    });

    ambientCacheInFlight.set(key, task);
    return task;
  };

  const handleMusicPreview = async (req: Request, res: Response) => {
    const rawId = typeof req.params.id === 'string' ? req.params.id : '';
    const entry = resolveMusicEntry(rawId);
    if (!entry) {
      res.status(404).json({ error: 'Unknown music track.' });
      return;
    }

    let fullBytes: number | null = null;
    try {
      const rawPath = resolveAmbientCachePath(`${entry.key}_raw.mp3`);
      if (await hasValidCachedAudio(rawPath)) {
        const rawStat = await fsp.stat(rawPath);
        fullBytes = rawStat.size;
      }
    } catch {
      fullBytes = null;
    }

    try {
      const previewPath = await getPreviewAudioPath(entry.key, entry.url);
      if (res.headersSent || req.destroyed || res.writableEnded) return;
      const previewStat = await fsp.stat(previewPath);
      res.setHeader('X-Folio-Preview-Duration', String(PREVIEW_DURATION_SEC));
      res.setHeader('X-Folio-Preview-Bytes', String(previewStat.size));
      if (fullBytes && fullBytes > previewStat.size) {
        res.setHeader('X-Folio-Full-Bytes', String(fullBytes));
      }
      sendCachedMp3(req, res, previewPath);
      return;
    } catch {
      if (res.headersSent || req.destroyed || res.writableEnded) return;
    }

    // Bounded byte-slice fallback if ffmpeg preview fails on this host/track
    const abortController = new AbortController();
    const onClose = () => abortController.abort();
    req.on('close', onClose);
    try {
      const upstream = await fetchUpstreamWithRetry(
        entry.url,
        {
          'User-Agent': 'FolioReader/1.0',
          Range: `bytes=0-${PREVIEW_FALLBACK_MAX_BYTES - 1}`,
        },
        abortController.signal,
        2,
        12_000
      );
      const ct = (upstream.headers.get('content-type') || '').toLowerCase();
      if ((!upstream.ok && upstream.status !== 206) || ct.includes('text/html') || !upstream.body) {
        if (!res.headersSent) {
          res.status(502).json({ error: `Could not load preview for ${entry.label}.` });
        }
        return;
      }

      const contentRange = upstream.headers.get('content-range');
      if (contentRange) {
        const totalMatch = contentRange.match(/\/(\d+)$/);
        if (totalMatch) {
          fullBytes = Number(totalMatch[1]);
        }
      } else {
        const cl = upstream.headers.get('content-length');
        if (cl && Number(cl) > 0) fullBytes = Number(cl);
      }

      const chunks: Buffer[] = [];
      let total = 0;
      const reader = upstream.body.getReader();
      try {
        while (total < PREVIEW_FALLBACK_MAX_BYTES) {
          const { done, value } = await reader.read();
          if (done || !value) break;
          const remaining = PREVIEW_FALLBACK_MAX_BYTES - total;
          if (value.byteLength > remaining) {
            chunks.push(Buffer.from(value.subarray(0, remaining)));
            total += remaining;
            break;
          }
          chunks.push(Buffer.from(value));
          total += value.byteLength;
        }
      } finally {
        reader.cancel().catch(() => {});
      }

      if (res.headersSent || req.destroyed || total < 4_000) {
        if (!res.headersSent) {
          res.status(502).json({ error: 'Preview unavailable right now.' });
        }
        return;
      }

      const buf = Buffer.concat(chunks);
      res.setHeader('X-Folio-Preview-Duration', String(PREVIEW_DURATION_SEC));
      res.setHeader('X-Folio-Preview-Bytes', String(buf.byteLength));
      if (fullBytes && fullBytes > buf.byteLength) {
        res.setHeader('X-Folio-Full-Bytes', String(fullBytes));
      }
      sendAudioBufferWithRange(req, res, buf);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      if (!res.headersSent) {
        res.status(502).json({ error: 'Preview unavailable right now.' });
      }
    } finally {
      req.off('close', onClose);
    }
  };

  app.post('/api/music/prefetch/:id', (req: Request, res: Response) => {
    const rawId = typeof req.params.id === 'string' ? req.params.id : '';
    const entry = resolveMusicEntry(rawId);
    if (!entry) {
      res.status(404).json({ error: 'Unknown music track.' });
      return;
    }
    const rawGain = Number(req.query.gain);
    const useAttenuated =
      Number.isFinite(rawGain) && ALLOWED_GAIN_STEPS.has(rawGain) && rawGain < 100;

    res.status(202).json({ queued: true });
    if (useAttenuated) {
      getAttenuatedAmbientPath(entry.key, entry.url, rawGain).catch(() => {});
    } else {
      downloadAmbientSource(entry.key, entry.url).catch(() => {});
    }
  });

  const musicCatalogById = new Map(MUSIC_CATALOG.map((t) => [t.id, t]));
  const MUSIC_COVER_CACHE_DIR = path.join(os.tmpdir(), 'folio-music-cover-cache');
  const MAX_COVER_IMAGE_BYTES = 2_500_000;
  const archiveCoverFileCache = new Map<string, string | null>();
  const musicCoverMissingUntil = new Map<string, number>();
  const musicCoverInFlight = new Map<
    string,
    Promise<{ buffer: Buffer; mime: string } | null>
  >();

  const safeCoverCacheKey = (id: string) =>
    id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 96);

  const isAllowedCoverHost = (rawUrl: string): boolean => {
    try {
      const u = new URL(rawUrl);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
      const host = u.hostname.toLowerCase();
      return (
        host === 'archive.org' ||
        host.endsWith('.archive.org') ||
        host.endsWith('.mzstatic.com') ||
        host === 'mzstatic.com'
      );
    } catch {
      return false;
    }
  };

  const fetchCoverBytes = async (
    rawUrl: string,
    minBytes = 2500
  ): Promise<{ buffer: Buffer; mime: string } | null> => {
    if (!isAllowedCoverHost(rawUrl)) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const resp = await fetch(rawUrl, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'FolioAudioStudio/1.0',
          Accept: 'image/webp,image/jpeg,image/png,image/*;q=0.8',
        },
        redirect: 'follow',
      });
      if (!resp.ok) return null;
      if (resp.url && !isAllowedCoverHost(resp.url)) return null;
      const rawMime = (resp.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (!rawMime.startsWith('image/')) return null;
      const lenHeader = Number(resp.headers.get('content-length') || 0);
      if (lenHeader > MAX_COVER_IMAGE_BYTES) return null;
      const arrayBuf = await resp.arrayBuffer();
      if (arrayBuf.byteLength < minBytes || arrayBuf.byteLength > MAX_COVER_IMAGE_BYTES) {
        return null;
      }
      return { buffer: Buffer.from(arrayBuf), mime: rawMime };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  const resolveArchiveCoverUrl = async (identifier: string): Promise<string | null> => {
    if (archiveCoverFileCache.has(identifier)) {
      return archiveCoverFileCache.get(identifier) ?? null;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const metaUrl = `https://archive.org/metadata/${encodeURIComponent(identifier)}/files`;
      const resp = await fetch(metaUrl, {
        signal: controller.signal,
        headers: { 'User-Agent': 'FolioAudioStudio/1.0' },
      });
      if (!resp.ok) {
        archiveCoverFileCache.set(identifier, null);
        return null;
      }
      const data = (await resp.json()) as {
        result?: Array<{ name?: string; format?: string; source?: string; size?: string }>;
      };
      const files = Array.isArray(data?.result) ? data.result : [];
      const badRe = /(spectrogram|waveform|__ia_thumb|_thumb\.|_itemimage|cd_label)/i;
      const preferredRe = /(cover|front|folder|album|art|jacket|booklet)/i;
      const imgExtRe = /\.(jpe?g|png|webp)$/i;

      const candidates = files
        .filter((f) => {
          const name = typeof f.name === 'string' ? f.name : '';
          if (!name || !imgExtRe.test(name)) return false;
          if (badRe.test(name)) return false;
          return true;
        })
        .sort((a, b) => {
          const aName = a.name || '';
          const bName = b.name || '';
          const aScore =
            (preferredRe.test(aName) ? 10 : 0) +
            (a.source === 'original' ? 4 : 0) +
            (/\.jpe?g$/i.test(aName) ? 1 : 0);
          const bScore =
            (preferredRe.test(bName) ? 10 : 0) +
            (b.source === 'original' ? 4 : 0) +
            (/\.jpe?g$/i.test(bName) ? 1 : 0);
          if (bScore !== aScore) return bScore - aScore;
          return (Number(b.size) || 0) - (Number(a.size) || 0);
        });

      const bestName = candidates[0]?.name;
      if (bestName) {
        const encodedPath = bestName
          .split('/')
          .map((seg) => encodeURIComponent(seg))
          .join('/');
        const fullUrl = `https://archive.org/download/${encodeURIComponent(identifier)}/${encodedPath}`;
        archiveCoverFileCache.set(identifier, fullUrl);
        return fullUrl;
      }
      archiveCoverFileCache.set(identifier, null);
      return null;
    } catch {
      archiveCoverFileCache.set(identifier, null);
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  const normalizeSearchTokens = (input: string): string[] =>
    input
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 3 && !['the', 'and', 'feat', 'with', 'from', 'for', 'track', 'mix', 'cut', 'instrumental', 'vocal', 'edit', 'remaster', 'version', 'op', 'no', 'bwv'].includes(t));

  const resolveItunesCoverUrl = async (title: string, artist: string): Promise<string | null> => {
    const cleanTitle = title
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const cleanArtist = artist
      .split('·')[0]
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (!cleanTitle || cleanTitle.length < 3 || !cleanArtist || cleanArtist.length < 3) {
      return null;
    }

    const titleTokens = normalizeSearchTokens(cleanTitle);
    const artistTokens = normalizeSearchTokens(cleanArtist);
    if (titleTokens.length === 0 || artistTokens.length === 0) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const term = encodeURIComponent(`${cleanArtist} ${cleanTitle}`);
      const resp = await fetch(
        `https://itunes.apple.com/search?term=${term}&entity=song&limit=5`,
        {
          signal: controller.signal,
          headers: { 'User-Agent': 'FolioAudioStudio/1.0' },
        }
      );
      if (!resp.ok) return null;
      const data = (await resp.json()) as {
        results?: Array<{
          trackName?: string;
          artistName?: string;
          artworkUrl100?: string;
        }>;
      };
      const results = Array.isArray(data?.results) ? data.results : [];
      for (const item of results) {
        if (!item.artworkUrl100) continue;
        const rArtist = (item.artistName || '').toLowerCase();
        const rTitle = (item.trackName || '').toLowerCase();
        const artistMatch = artistTokens.some((tok) => rArtist.includes(tok));
        const titleMatches = titleTokens.filter((tok) => rTitle.includes(tok)).length;
        const titleStrong =
          titleMatches >= Math.min(2, titleTokens.length) ||
          (titleTokens.length === 1 && titleMatches === 1 && titleTokens[0].length >= 5);
        if (artistMatch && titleStrong) {
          return item.artworkUrl100.replace(/\/\d+x\d+bb\./i, '/600x600bb.');
        }
      }
      return null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  const resolveMusicCoverBytes = async (
    key: string,
    sourceUrl: string
  ): Promise<{ buffer: Buffer; mime: string } | null> => {
    const cacheBase = path.join(MUSIC_COVER_CACHE_DIR, safeCoverCacheKey(key));
    const dataFile = `${cacheBase}.bin`;
    const metaFile = `${cacheBase}.mime`;
    if (existsSync(dataFile) && existsSync(metaFile)) {
      try {
        const [buffer, mime] = await Promise.all([
          fsp.readFile(dataFile),
          fsp.readFile(metaFile, 'utf8'),
        ]);
        if (buffer.byteLength > 2000 && mime.startsWith('image/')) {
          return { buffer, mime: mime.trim() };
        }
      } catch {
        // fall through to fresh fetch
      }
    }

    let found: { buffer: Buffer; mime: string } | null = null;

    // 0. Pinned exact artwork URL from the curated catalog
    const pinnedCoverUrl = Object.prototype.hasOwnProperty.call(MUSIC_ARTWORK_URLS, key)
      ? MUSIC_ARTWORK_URLS[key]
      : null;
    if (pinnedCoverUrl) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6500);
      try {
        const resp = await fetch(pinnedCoverUrl, {
          signal: controller.signal,
          headers: {
            'User-Agent': 'FolioAudioStudio/1.0',
            Accept: 'image/webp,image/jpeg,image/png,image/*;q=0.8',
          },
          redirect: 'follow',
        });
        if (resp.ok) {
          const finalHost = (() => {
            try {
              return new URL(resp.url || pinnedCoverUrl).hostname.toLowerCase();
            } catch {
              return '';
            }
          })();
          const isPrivateHost =
            !finalHost ||
            finalHost === 'localhost' ||
            finalHost.startsWith('127.') ||
            finalHost.startsWith('10.') ||
            finalHost.startsWith('192.168.') ||
            finalHost === '0.0.0.0';
          const rawMime = (resp.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
          const lenHeader = Number(resp.headers.get('content-length') || 0);
          if (!isPrivateHost && rawMime.startsWith('image/') && lenHeader <= MAX_COVER_IMAGE_BYTES) {
            const arrayBuf = await resp.arrayBuffer();
            if (arrayBuf.byteLength >= 2500 && arrayBuf.byteLength <= MAX_COVER_IMAGE_BYTES) {
              found = { buffer: Buffer.from(arrayBuf), mime: rawMime };
            }
          }
        }
      } catch {
        // fall through to Archive.org / iTunes fallback
      } finally {
        clearTimeout(timer);
      }
    }

    // 1. Internet Archive real album/release artwork
    const iaMatch = !found ? sourceUrl.match(/https?:\/\/archive\.org\/download\/([^/]+)\//i) : null;
    if (iaMatch && iaMatch[1]) {
      const identifier = decodeURIComponent(iaMatch[1]);
      const metaCoverUrl = await resolveArchiveCoverUrl(identifier);
      if (metaCoverUrl) {
        found = await fetchCoverBytes(metaCoverUrl, 2500);
      }
      if (!found) {
        found = await fetchCoverBytes(
          `https://archive.org/services/img/${encodeURIComponent(identifier)}`,
          3500
        );
      }
    }

    // 2. Fallback to strict iTunes Search API match (helpful for classical & indie releases)
    if (!found) {
      const track = musicCatalogById.get(key);
      if (track) {
        const itunesUrl = await resolveItunesCoverUrl(track.title, track.artist);
        if (itunesUrl) {
          found = await fetchCoverBytes(itunesUrl, 3000);
        }
      }
    }

    if (found) {
      try {
        mkdirSync(MUSIC_COVER_CACHE_DIR, { recursive: true });
        await Promise.all([
          fsp.writeFile(dataFile, found.buffer),
          fsp.writeFile(metaFile, found.mime, 'utf8'),
        ]);
      } catch {
        // ignore cache write failure
      }
      return found;
    }

    return null;
  };

  app.get('/api/music/cover/:id', async (req: Request, res: Response) => {
    const rawId = typeof req.params.id === 'string' ? req.params.id : '';
    const entry = resolveMusicEntry(rawId);
    if (!entry) {
      res.status(204).end();
      return;
    }

    const missUntil = musicCoverMissingUntil.get(entry.key) ?? 0;
    if (Date.now() < missUntil) {
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.status(204).end();
      return;
    }

    let pending = musicCoverInFlight.get(entry.key);
    if (!pending) {
      pending = resolveMusicCoverBytes(entry.key, entry.url).finally(() => {
        musicCoverInFlight.delete(entry.key);
      });
      musicCoverInFlight.set(entry.key, pending);
    }

    const result = await pending;
    if (!result) {
      musicCoverMissingUntil.set(entry.key, Date.now() + 6 * 60 * 60 * 1000);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.status(204).end();
      return;
    }

    res.setHeader('Content-Type', result.mime);
    res.setHeader('Content-Length', String(result.buffer.byteLength));
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.status(200).send(result.buffer);
  });

  app.get('/api/music/preview/:id', handleMusicPreview);
  app.get('/api/music/stream/:id', handleMusicStream);
  app.get('/api/ambient/stream/:id', handleMusicStream);

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: hmrDisabled ? false : { server: httpServer },
        hmr: hmrDisabled ? false : { server: httpServer },
        forwardConsole: false,
      },
      appType: 'spa',
    });
    if (hmrDisabled) {
      app.get('/@vite/client', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.status(200).send(`
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if ("document" in globalThis) {
  document.querySelectorAll("style[data-vite-dev-id]").forEach((el) => {
    sheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
}
let lastInsertedStyle;
export function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("type", "text/css");
    style.setAttribute("data-vite-dev-id", id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement("afterend", style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id="' + CSS.escape(id) + '"]').forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style && style.parentNode) {
    style.parentNode.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== "." && url[0] !== "/") return url;
  const pathname = url.replace(/[?#].*$/, "");
  const { search, hash } = new URL(url, "http://vite.dev");
  return pathname + "?" + queryToInject + (search ? "&" + search.slice(1) : "") + (hash || "");
}
const BaseEl = typeof HTMLElement !== "undefined" ? HTMLElement : class {};
export class ErrorOverlay extends BaseEl {}
`);
      });
    }
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    const NO_CACHE_FILES = new Set([
      '/index.html',
      '/sw.js',
      '/registerSW.js',
      '/manifest.webmanifest',
    ]);
    app.use(
      express.static(distPath, {
        index: 'index.html',
        setHeaders: (res, filePath) => {
          const rel = '/' + path.relative(distPath, filePath).replace(/\\/g, '/');
          if (NO_CACHE_FILES.has(rel) || /^\/workbox-[^/]+\.js$/.test(rel)) {
            res.setHeader(
              'Cache-Control',
              'no-store, no-cache, must-revalidate, proxy-revalidate'
            );
          } else if (rel.startsWith('/assets/') && /-[a-zA-Z0-9_-]{6,}\./.test(rel)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get('*', (req: Request, res: Response) => {
      const reqPath = req.path || '/';
      // Never serve index.html for missing API routes, build assets, or files with extensions
      if (
        reqPath.startsWith('/api/') ||
        reqPath.startsWith('/assets/') ||
        /\/[^/]+\.[a-zA-Z0-9]{1,12}$/.test(reqPath)
      ) {
        res.status(404).end();
        return;
      }
      res.setHeader(
        'Cache-Control',
        'no-store, no-cache, must-revalidate, proxy-revalidate'
      );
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
