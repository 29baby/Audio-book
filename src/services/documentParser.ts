import JSZip from 'jszip';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { Chapter } from '../types/audiobook';
import {
  estimateTextSeconds,
  extractTitleFromFilename,
  mergeBrokenParagraphs,
  normalizeSpeechText,
} from '../utils/textAndTime';
import { blobToCompactCoverDataUrl } from '../utils/audioCover';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface ParsedDocument {
  title: string;
  author: string;
  description: string;
  chapters: Chapter[];
  totalDurationSeconds: number;
  totalWords: number;
  sourceUrl?: string;
  coverUrl?: string;
}

const TARGET_WORDS_PER_CHAPTER = 2600;
const CHAPTER_HEADING_RE =
  /^(?:chapter|part|book|section|act)\s+(?:\d+|[ivxlcdm]+)\b.{0,80}$|^#{1,3}\s+.{1,90}$/i;

function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function finalizeChapters(
  idPrefix: string,
  rawSections: { title: string; paragraphs: string[] }[]
): { chapters: Chapter[]; totalDurationSeconds: number; totalWords: number } {
  const cleanedSections = rawSections
    .map((sec) => ({
      title: normalizeSpeechText(sec.title),
      paragraphs: mergeBrokenParagraphs(sec.paragraphs),
    }))
    .filter((sec) => sec.paragraphs.length > 0);

  if (cleanedSections.length === 0) {
    throw new Error('No readable text could be extracted from this source.');
  }

  let totalDurationSeconds = 0;
  let totalWords = 0;

  const chapters: Chapter[] = cleanedSections.map((sec, idx) => {
    const durationSeconds = sec.paragraphs.reduce(
      (sum, p) => sum + estimateTextSeconds(p),
      0
    );
    const words = sec.paragraphs.reduce((sum, p) => sum + countWords(p), 0);
    totalDurationSeconds += durationSeconds;
    totalWords += words;

    return {
      id: `${idPrefix}-ch-${idx + 1}`,
      number: idx + 1,
      title: sec.title || `Section ${idx + 1}`,
      durationSeconds,
      paragraphs: sec.paragraphs,
    };
  });

  return { chapters, totalDurationSeconds, totalWords };
}

/**
 * Splits a flat array of paragraphs into logical chapters using headings or ~2,600-word sections
 * so even 15+ hour books stay responsive and easy to navigate.
 */
export function segmentParagraphsIntoChapters(
  paragraphs: string[],
  defaultTitlePrefix = 'Part'
): { title: string; paragraphs: string[] }[] {
  const sections: { title: string; paragraphs: string[] }[] = [];
  let currentTitle = `${defaultTitlePrefix} 1`;
  let currentParagraphs: string[] = [];
  let currentWords = 0;

  const flush = () => {
    if (currentParagraphs.length > 0) {
      sections.push({ title: currentTitle, paragraphs: currentParagraphs });
      currentParagraphs = [];
      currentWords = 0;
    }
  };

  for (const raw of paragraphs) {
    const p = raw.replace(/\s+/g, ' ').trim();
    if (!p) continue;

    if (p.length <= 100 && CHAPTER_HEADING_RE.test(p)) {
      if (currentWords > 120) {
        flush();
      }
      currentTitle = p.replace(/^#{1,3}\s+/, '').trim();
      continue;
    }

    currentParagraphs.push(p);
    currentWords += countWords(p);

    if (currentWords >= TARGET_WORDS_PER_CHAPTER) {
      flush();
      currentTitle = `${defaultTitlePrefix} ${sections.length + 1}`;
    }
  }

  flush();
  return sections;
}

function resolveRelativePath(baseDir: string, relativePath: string): string {
  const cleanRel = relativePath.split('#')[0];
  const stack = (baseDir ? baseDir.split('/') : []).filter(Boolean);
  for (const seg of cleanRel.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') stack.pop();
    else stack.push(seg);
  }
  return stack.join('/');
}

function extractParagraphsFromXhtml(markup: string): {
  heading: string;
  paragraphs: string[];
} {
  const parser = new DOMParser();
  const doc = parser.parseFromString(markup, 'text/html');

  // Remove non-readable elements
  doc
    .querySelectorAll('script, style, nav, svg, noscript, iframe, form')
    .forEach((el) => el.remove());

  // Replace <br> with spaces so adjacent lines never glue words together
  doc.querySelectorAll('br').forEach((br) => {
    br.replaceWith(doc.createTextNode(' '));
  });

  const headingEl = doc.querySelector('h1, h2, h3');
  const heading = normalizeSpeechText(headingEl?.textContent ?? '');

  const blockEls = doc.querySelectorAll('h1, h2, h3, h4, p, blockquote, li');
  const paragraphs: string[] = [];

  if (blockEls.length > 0) {
    blockEls.forEach((el) => {
      // Avoid double-reading paragraphs nested inside blockquotes/lists
      if (el.tagName !== 'P' && el.querySelector('p')) return;
      const text = normalizeSpeechText(el.textContent ?? '');
      if (text.length >= 2) {
        paragraphs.push(text);
      }
    });
  } else {
    const bodyText = doc.body?.textContent ?? '';
    bodyText
      .split(/\n{2,}/)
      .map((s) => normalizeSpeechText(s))
      .filter(Boolean)
      .forEach((p) => paragraphs.push(p));
  }

  return { heading, paragraphs };
}

export async function parseEpubBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  idPrefix: string,
  onProgress?: (label: string) => void
): Promise<ParsedDocument> {
  onProgress?.('Opening EPUB archive...');
  const zip = await JSZip.loadAsync(buffer);

  const containerEntry =
    zip.file('META-INF/container.xml') ??
    zip.file(/^META-INF\/container\.xml$/i)[0];
  if (!containerEntry) {
    throw new Error('This EPUB file is missing its container metadata (it may be DRM-protected or corrupted).');
  }

  const parser = new DOMParser();
  const containerXml = await containerEntry.async('text');
  const containerDoc = parser.parseFromString(containerXml, 'application/xml');
  const rootfileEl = containerDoc.querySelector('rootfile');
  const opfPath = rootfileEl?.getAttribute('full-path');
  if (!opfPath) {
    throw new Error('Could not locate the EPUB reading order.');
  }

  const opfFile = zip.file(opfPath);
  if (!opfFile) {
    throw new Error('The EPUB package file could not be opened.');
  }

  const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/')) : '';
  const opfXml = await opfFile.async('text');
  const opfDoc = parser.parseFromString(opfXml, 'application/xml');

  const getMetaText = (localName: string) => {
    const els = Array.from(opfDoc.getElementsByTagName('*'));
    const match = els.find((el) => el.localName === localName);
    return match?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  };

  const title = getMetaText('title') || extractTitleFromFilename(fileName);
  const author = getMetaText('creator') || 'Unknown Author';

  const manifestMap = new Map<string, { href: string; mediaType: string; properties: string }>();
  Array.from(opfDoc.getElementsByTagName('*'))
    .filter((el) => el.localName === 'item')
    .forEach((item) => {
      const id = item.getAttribute('id');
      const href = item.getAttribute('href');
      const mediaType = item.getAttribute('media-type') ?? '';
      const properties = item.getAttribute('properties') ?? '';
      if (id && href) {
        manifestMap.set(id, { href, mediaType, properties });
      }
    });

  // Extract original EPUB cover image (EPUB 3 properties="cover-image" -> EPUB 2 meta cover -> id/href match)
  let coverUrl: string | undefined;
  try {
    let coverHref = '';
    let coverMime = '';
    for (const item of manifestMap.values()) {
      if (item.properties.split(/\s+/).includes('cover-image') && item.mediaType.startsWith('image/')) {
        coverHref = item.href;
        coverMime = item.mediaType;
        break;
      }
    }
    if (!coverHref) {
      const metaCoverEl = Array.from(opfDoc.getElementsByTagName('*')).find(
        (el) => el.localName === 'meta' && el.getAttribute('name')?.toLowerCase() === 'cover'
      );
      const coverId = metaCoverEl?.getAttribute('content');
      if (coverId) {
        const match = manifestMap.get(coverId);
        if (match && match.mediaType.startsWith('image/')) {
          coverHref = match.href;
          coverMime = match.mediaType;
        }
      }
    }
    if (!coverHref) {
      for (const [id, item] of manifestMap.entries()) {
        if (item.mediaType.startsWith('image/') && /cover/i.test(`${id} ${item.href}`)) {
          coverHref = item.href;
          coverMime = item.mediaType;
          break;
        }
      }
    }
    if (coverHref) {
      const coverPath = resolveRelativePath(opfDir, decodeURIComponent(coverHref));
      const coverEntry = zip.file(coverPath) ?? zip.file(resolveRelativePath(opfDir, coverHref));
      if (coverEntry) {
        const rawBytes = await coverEntry.async('arraybuffer');
        const blob = new Blob([rawBytes], { type: coverMime || 'image/jpeg' });
        coverUrl = await blobToCompactCoverDataUrl(blob);
      }
    }
  } catch {
    // Gracefully fall back to abstract cover art
  }

  const spineIds = Array.from(opfDoc.getElementsByTagName('*'))
    .filter((el) => el.localName === 'itemref')
    .map((el) => el.getAttribute('idref'))
    .filter((id): id is string => Boolean(id));

  const rawSections: { title: string; paragraphs: string[] }[] = [];
  for (let i = 0; i < spineIds.length; i++) {
    const item = manifestMap.get(spineIds[i]);
    if (!item) continue;
    const isHtml =
      item.mediaType.includes('html') ||
      item.mediaType.includes('xml') ||
      /\.(xhtml|html|htm)$/i.test(item.href);
    if (!isHtml) continue;

    const fullPath = resolveRelativePath(opfDir, decodeURIComponent(item.href));
    const entry = zip.file(fullPath) ?? zip.file(resolveRelativePath(opfDir, item.href));
    if (!entry) continue;

    onProgress?.(`Reading chapter ${i + 1} of ${spineIds.length}...`);
    const markup = await entry.async('text');
    const { heading, paragraphs } = extractParagraphsFromXhtml(markup);
    const wordTotal = paragraphs.reduce((s, p) => s + countWords(p), 0);
    if (wordTotal < 12) continue; // Skip blank title/cover pages

    rawSections.push({
      title: heading || `Chapter ${rawSections.length + 1}`,
      paragraphs,
    });
  }

  const { chapters, totalDurationSeconds, totalWords } = finalizeChapters(
    idPrefix,
    rawSections
  );

  return {
    title,
    author,
    description: `Imported EPUB (${chapters.length} chapters, ${totalWords.toLocaleString()} words). Stored privately in your browser.`,
    chapters,
    totalDurationSeconds,
    totalWords,
    coverUrl,
  };
}

export async function parsePdfBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  idPrefix: string,
  onProgress?: (label: string) => void
): Promise<ParsedDocument> {
  onProgress?.('Opening PDF document...');
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;

  let metaTitle = '';
  let metaAuthor = '';
  try {
    const meta = await pdf.getMetadata();
    const info = meta?.info as Record<string, unknown> | undefined;
    if (typeof info?.Title === 'string') metaTitle = info.Title.trim();
    if (typeof info?.Author === 'string') metaAuthor = info.Author.trim();
  } catch {
    // Optional metadata
  }

  // Render PDF page 1 as original cover thumbnail
  let coverUrl: string | undefined;
  if (typeof document !== 'undefined' && pdf.numPages >= 1) {
    try {
      const firstPage = await pdf.getPage(1);
      const baseViewport = firstPage.getViewport({ scale: 1 });
      const scale = Math.min(1.5, 420 / Math.max(1, baseViewport.width));
      const viewport = firstPage.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await firstPage.render({ canvas, canvasContext: ctx, viewport }).promise;
        coverUrl = canvas.toDataURL('image/jpeg', 0.76);
      }
    } catch {
      // Gracefully fall back to abstract cover art
    }
  }

  const paragraphs: string[] = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    onProgress?.(`Extracting page ${pageNum} of ${pdf.numPages}...`);
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();

    let currentPara = '';
    let lastY: number | null = null;
    let lastEndX: number | null = null;
    let lastFontSize = 12;

    for (const rawItem of content.items) {
      if (!('str' in rawItem)) continue;
      const str = rawItem.str;
      if (!str && !rawItem.hasEOL) continue;

      const transform = rawItem.transform;
      const scaleX = Array.isArray(transform) ? Number(transform[0]) : 12;
      const skewY = Array.isArray(transform) ? Number(transform[1]) : 0;
      const x = Array.isArray(transform) ? Number(transform[4]) : null;
      const y = Array.isArray(transform) ? Number(transform[5]) : null;
      const fontSize = Math.max(6, Math.hypot(scaleX, skewY) || lastFontSize);
      const itemWidth = typeof rawItem.width === 'number' ? rawItem.width : 0;

      const lineDeltaY = lastY !== null && y !== null ? Math.abs(lastY - y) : 0;
      const isNewParagraph =
        lastY !== null &&
        y !== null &&
        lineDeltaY > Math.max(16, fontSize * 1.45);
      const isNewLine = lastY !== null && y !== null && lineDeltaY > Math.max(2, fontSize * 0.45);

      if (isNewParagraph && currentPara.trim()) {
        paragraphs.push(normalizeSpeechText(currentPara));
        currentPara = str;
      } else {
        const trimmedStr = str;
        if (currentPara && trimmedStr) {
          const prevEndsHyphen = /[A-Za-z]-$/.test(currentPara);
          const nextStartsLower = /^[a-z]/.test(trimmedStr);
          const nextStartsPunct = /^[,.;:!?%)\]}]/.test(trimmedStr);

          if (isNewLine && prevEndsHyphen && nextStartsLower) {
            // Rejoin hyphenated word wrapped across two lines
            currentPara = currentPara.slice(0, -1) + trimmedStr;
          } else if (isNewLine) {
            // Regular line wrap -> single space unless already spaced or punctuation
            if (!currentPara.endsWith(' ') && !trimmedStr.startsWith(' ') && !nextStartsPunct) {
              currentPara += ' ';
            }
            currentPara += trimmedStr;
          } else {
            // Same line -> use real horizontal gap so PDF kerning never splits words ("T he")
            const gap =
              lastEndX !== null && x !== null ? x - lastEndX : fontSize * 0.25;
            const needsSpace =
              !currentPara.endsWith(' ') &&
              !trimmedStr.startsWith(' ') &&
              !nextStartsPunct &&
              gap > fontSize * 0.14;
            currentPara += (needsSpace ? ' ' : '') + trimmedStr;
          }
        } else {
          currentPara += trimmedStr;
        }
      }

      if (y !== null) lastY = y;
      if (x !== null) lastEndX = x + itemWidth;
      lastFontSize = fontSize;

      if (
        rawItem.hasEOL &&
        currentPara.length > 180 &&
        /[.!?]["'”’)]?$/.test(currentPara.trim())
      ) {
        paragraphs.push(normalizeSpeechText(currentPara));
        currentPara = '';
        lastEndX = null;
      }
    }

    if (currentPara.trim()) {
      paragraphs.push(normalizeSpeechText(currentPara));
    }
  }

  const rawSections = segmentParagraphsIntoChapters(paragraphs, 'Part');
  const { chapters, totalDurationSeconds, totalWords } = finalizeChapters(
    idPrefix,
    rawSections
  );

  return {
    title: metaTitle || extractTitleFromFilename(fileName),
    author: metaAuthor || 'PDF Document',
    description: `Imported PDF (${pdf.numPages} pages, ${totalWords.toLocaleString()} words). Stored privately in your browser.`,
    chapters,
    totalDurationSeconds,
    totalWords,
    coverUrl,
  };
}

export function parsePlainText(
  rawText: string,
  title: string,
  author: string,
  idPrefix: string,
  sourceNote: string
): ParsedDocument {
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!normalized) {
    throw new Error('Please provide some text to read aloud.');
  }

  const paragraphs = normalized
    .split(/\n{2,}/)
    .map((p) => normalizeSpeechText(p))
    .filter(Boolean);

  // If the pasted text had single newlines instead of blank lines, merge/split cleanly
  const effectiveParagraphs =
    paragraphs.length === 1 && normalized.includes('\n') && paragraphs[0].length > 900
      ? mergeBrokenParagraphs(normalized.split('\n'))
      : paragraphs;

  const rawSections = segmentParagraphsIntoChapters(effectiveParagraphs, 'Part');
  const { chapters, totalDurationSeconds, totalWords } = finalizeChapters(
    idPrefix,
    rawSections
  );

  return {
    title: title.trim() || 'Untitled Reading',
    author: author.trim() || 'Personal Text',
    description: `${sourceNote} (${totalWords.toLocaleString()} words, ${chapters.length} ${
      chapters.length === 1 ? 'chapter' : 'chapters'
    }).`,
    chapters,
    totalDurationSeconds,
    totalWords,
  };
}

export type ParsedUrlResult =
  | {
      kind: 'document';
      doc: ParsedDocument;
      sourceFormat: 'pdf' | 'epub' | 'link';
    }
  | {
      kind: 'audio';
      blob: Blob;
      fileName: string;
      mimeType: string;
      title: string;
      author: string;
      sourceUrl: string;
    };

export function normalizeUserUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export async function parseDocumentFromUrl(
  rawUrl: string,
  idPrefix: string,
  onProgress?: (label: string) => void
): Promise<ParsedUrlResult> {
  const normalizedUrl = normalizeUserUrl(rawUrl);
  if (!normalizedUrl) {
    throw new Error('Please enter a valid web link starting with https://.');
  }

  onProgress?.('Fetching link content...');
  const res = await fetch('/api/extract-url', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: normalizedUrl }),
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(
      errBody?.error || `Could not read content from that link (HTTP ${res.status}).`
    );
  }

  const kind = res.headers.get('X-Folio-Kind');
  const encodedName = res.headers.get('X-Folio-Filename');
  const encodedFinalUrl = res.headers.get('X-Folio-Final-Url');
  const fileName = encodedName ? decodeURIComponent(encodedName) : 'linked-item';
  const finalUrl = encodedFinalUrl ? decodeURIComponent(encodedFinalUrl) : normalizedUrl;

  if (kind === 'audio') {
    onProgress?.('Downloading audio...');
    const blob = await res.blob();
    const mimeType = res.headers.get('Content-Type') || blob.type || 'audio/mpeg';
    let hostname = 'Web Audio';
    try {
      hostname = new URL(finalUrl).hostname;
    } catch {
      // Ignore
    }
    return {
      kind: 'audio',
      blob,
      fileName,
      mimeType,
      title: extractTitleFromFilename(fileName) || hostname,
      author: hostname,
      sourceUrl: finalUrl,
    };
  }

  if (kind === 'pdf') {
    const buffer = await res.arrayBuffer();
    const doc = await parsePdfBuffer(buffer, fileName, idPrefix, onProgress);
    return { kind: 'document', sourceFormat: 'pdf', doc: { ...doc, sourceUrl: finalUrl } };
  }

  if (kind === 'epub') {
    const buffer = await res.arrayBuffer();
    const doc = await parseEpubBuffer(buffer, fileName, idPrefix, onProgress);
    return { kind: 'document', sourceFormat: 'epub', doc: { ...doc, sourceUrl: finalUrl } };
  }

  const payload = (await res.json()) as {
    title?: string;
    author?: string;
    url?: string;
    coverImage?: string;
    paragraphs?: string[];
  };

  if (!payload.paragraphs || payload.paragraphs.length === 0) {
    throw new Error('No readable text was found at that link.');
  }

  const rawSections = segmentParagraphsIntoChapters(payload.paragraphs, 'Section');
  const { chapters, totalDurationSeconds, totalWords } = finalizeChapters(
    idPrefix,
    rawSections
  );

  return {
    kind: 'document',
    sourceFormat: 'link',
    doc: {
      title: payload.title?.trim() || 'Linked Article',
      author: payload.author?.trim() || 'Web Link',
      description: `Imported from link (${totalWords.toLocaleString()} words, ${chapters.length} ${
        chapters.length === 1 ? 'section' : 'sections'
      }).`,
      chapters,
      totalDurationSeconds,
      totalWords,
      sourceUrl: payload.url || finalUrl,
      coverUrl: payload.coverImage?.trim() || undefined,
    },
  };
}
