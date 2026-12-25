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
import { blobToCompactCoverDataUrl, canvasToCompactCoverDataUrl } from '../utils/audioCover';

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
  /^(?:chapter|ch\.?|part|book|section|act)\s+(?:\d+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b.{0,80}$|^(?:prologue|epilogue|introduction|preface|foreword|afterword|conclusion|appendix(?:\s+[a-z0-9]+)?)\b.{0,60}$|^#{1,3}\s+.{1,90}$|^(?:[ivxlcdm]+|\d{1,2})\.\s+[A-Z][\w\s,'’"-]{2,70}$/i;

const JUNK_DOC_TITLE_RE =
  /^(?:untitled|document\s*\d*|microsoft\s+word(?:\s*-\s*.*)?|powerpoint\s+presentation|slide\s*\d*|unknown|adobe\s+.*|pages\s+document|google\s+docs?)$/i;

const JUNK_DOC_AUTHOR_RE =
  /^(?:unknown|owner|admin|administrator|user|default|microsoft|adobe|latex|calibre|google|author)$/i;

function isJunkDocTitle(title: string): boolean {
  const t = title.replace(/\s+/g, ' ').trim();
  if (!t || t.length < 2) return true;
  if (JUNK_DOC_TITLE_RE.test(t)) return true;
  if (/^\d{6,}$/.test(t)) return true;
  return false;
}

function isJunkDocAuthor(author: string): boolean {
  const a = author.replace(/\s+/g, ' ').trim();
  if (!a || a.length < 2) return true;
  return JUNK_DOC_AUTHOR_RE.test(a);
}

function inferTitleAndAuthorFromText(
  rawText: string,
  paragraphs: string[],
  titleHint: string,
  authorHint: string
): { title: string; author: string; consumedHeadLines: number } {
  let detectedTitle = '';
  let detectedAuthor = '';
  let consumedHeadLines = 0;

  const lines = rawText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim());

  // 1. YAML frontmatter check
  let bodyStartLine = 0;
  if (lines[0] === '---') {
    for (let i = 1; i < Math.min(lines.length, 30); i++) {
      if (lines[i] === '---') {
        bodyStartLine = i + 1;
        break;
      }
      const tm = lines[i].match(/^title\s*:\s*(.+)$/i);
      if (tm) detectedTitle = tm[1].replace(/^["']|["']$/g, '').trim();
      const am = lines[i].match(/^author\s*:\s*(.+)$/i);
      if (am) detectedAuthor = am[1].replace(/^["']|["']$/g, '').trim();
    }
  }

  // 2. Opening heading / byline lines in text or first 6 paragraphs
  const probeLines =
    lines.slice(bodyStartLine, bodyStartLine + 12).filter(Boolean).length >= 2
      ? lines.slice(bodyStartLine, bodyStartLine + 10).filter(Boolean)
      : paragraphs.slice(0, 6);

  for (let i = 0; i < Math.min(probeLines.length, 5); i++) {
    const line = normalizeSpeechText(probeLines[i].replace(/^#{1,3}\s+/, ''));
    if (!line) continue;

    const byMatch = line.match(/^(?:by|written\s+by|author\s*:)\s+(.{2,75})$/i);
    if (byMatch && !detectedAuthor) {
      const candidate = byMatch[1].trim();
      if (!isJunkDocAuthor(candidate)) {
        detectedAuthor = candidate;
        continue;
      }
    }

    const rawIsMarkdownHeading = /^#{1,2}\s+/.test(probeLines[i]);
    const looksLikeStandaloneTitle =
      line.length >= 4 &&
      line.length <= 115 &&
      line.split(/\s+/).length <= 16 &&
      !/[.!?,;]$/.test(line) &&
      !CHAPTER_HEADING_RE.test(probeLines[i]) &&
      !/^https?:\/\//i.test(line);

    if (!detectedTitle && (rawIsMarkdownHeading || (i === 0 && looksLikeStandaloneTitle))) {
      if (!isJunkDocTitle(line)) {
        detectedTitle = line;
        if (i === 0 && paragraphs[0] && normalizeSpeechText(paragraphs[0]) === line && paragraphs.length > 1) {
          consumedHeadLines = 1;
        }
      }
    }
  }

  const finalTitle =
    titleHint.trim() ||
    detectedTitle ||
    'Untitled Reading';
  const finalAuthor =
    authorHint.trim() ||
    detectedAuthor ||
    'Personal Text';

  return { title: finalTitle, author: finalAuthor, consumedHeadLines };
}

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
      title: sec.title || `Chapter ${idx + 1}`,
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
  defaultTitlePrefix = 'Chapter'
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
      if (currentWords > 90) {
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
  if (sections.length === 0 && paragraphs.length > 0) {
    sections.push({
      title: currentTitle || `${defaultTitlePrefix} 1`,
      paragraphs: paragraphs.map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean),
    });
  }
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

    const cleanHeading =
      heading && heading.toLowerCase() !== title.toLowerCase() ? heading : '';

    rawSections.push({
      title: cleanHeading || `Chapter ${rawSections.length + 1}`,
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
        coverUrl = canvasToCompactCoverDataUrl(canvas, 0.76);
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

  const rawSections = segmentParagraphsIntoChapters(paragraphs, 'Chapter');
  const { chapters, totalDurationSeconds, totalWords } = finalizeChapters(
    idPrefix,
    rawSections
  );

  const validMetaTitle = !isJunkDocTitle(metaTitle) ? normalizeSpeechText(metaTitle) : '';
  const validMetaAuthor = !isJunkDocAuthor(metaAuthor) ? normalizeSpeechText(metaAuthor) : '';
  const inferred = inferTitleAndAuthorFromText(
    '',
    paragraphs,
    validMetaTitle || extractTitleFromFilename(fileName),
    validMetaAuthor || 'PDF Document'
  );

  return {
    title: validMetaTitle || inferred.title || extractTitleFromFilename(fileName),
    author: validMetaAuthor || (inferred.author !== 'PDF Document' ? inferred.author : 'PDF Document'),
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

  // Strip YAML frontmatter block from spoken body
  const bodyWithoutYaml = normalized.replace(/^---\n[\s\S]{1,1200}?\n---\n*/, '');

  const paragraphs = bodyWithoutYaml
    .split(/\n{2,}/)
    .map((p) => normalizeSpeechText(p.replace(/^#{1,4}\s+/, '')))
    .filter(Boolean);

  // If the pasted text had single newlines instead of blank lines, merge/split cleanly
  const effectiveParagraphs =
    paragraphs.length === 1 && bodyWithoutYaml.includes('\n') && paragraphs[0].length > 900
      ? mergeBrokenParagraphs(bodyWithoutYaml.split('\n'))
      : paragraphs;

  const inferred = inferTitleAndAuthorFromText(
    normalized,
    effectiveParagraphs,
    title,
    author
  );

  const rawSections = segmentParagraphsIntoChapters(effectiveParagraphs, 'Chapter');
  // If single-section document and first chapter still says "Chapter 1", give it the inferred title
  if (rawSections.length === 1 && rawSections[0].title === 'Chapter 1' && inferred.title !== 'Untitled Reading') {
    rawSections[0].title = inferred.title;
  }

  const { chapters, totalDurationSeconds, totalWords } = finalizeChapters(
    idPrefix,
    rawSections
  );

  return {
    title: inferred.title,
    author: inferred.author,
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
    const errBody = (await res.json().catch(() => null)) as {
      error?: string;
      blockedBySite?: boolean;
    } | null;
    const err = new Error(
      errBody?.error || `Could not read content from that link (HTTP ${res.status}).`
    ) as Error & { blockedBySite?: boolean };
    if (errBody?.blockedBySite) err.blockedBySite = true;
    throw err;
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

  const resolvedTitle = payload.title?.trim() || 'Linked Article';
  const rawSections = segmentParagraphsIntoChapters(payload.paragraphs, 'Section');
  if (rawSections.length === 1 && rawSections[0].title === 'Section 1') {
    rawSections[0].title = resolvedTitle;
  }
  const { chapters, totalDurationSeconds, totalWords } = finalizeChapters(
    idPrefix,
    rawSections
  );

  return {
    kind: 'document',
    sourceFormat: 'link',
    doc: {
      title: resolvedTitle,
      author: payload.author?.trim() || 'Web Article',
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

/**
 * Bookmarklet that users can drag to their bookmarks bar once and click on ANY open tab
 * (even logged-in, intranet, or paywalled articles) to copy clean readable JSON for Folio.
 */
export const FOLIO_BOOKMARKLET_CODE =
  "javascript:(function(){try{var d=document,m=function(s){var e=d.querySelector(s);return e?e.getAttribute('content')||'':''},r=d.querySelector('article,main,[role=\"main\"]')||d.body,c=r.cloneNode(true);c.querySelectorAll('script,style,nav,header,footer,aside,form,noscript,svg').forEach(function(n){n.remove()});var p=[];c.querySelectorAll('h1,h2,h3,p,blockquote,li').forEach(function(el){if(el.tagName!=='P'&&el.querySelector('p'))return;var t=(el.innerText||el.textContent||'').replace(/\\s+/g,' ').trim();if(t.length>15)p.push(t)});if(!p.length){p=(c.innerText||'').split(/\\n{2,}/).map(function(s){return s.replace(/\\s+/g,' ').trim()}).filter(function(s){return s.length>15})}var out='FOLIO_CLIP:'+JSON.stringify({v:1,title:m('meta[property=\"og:title\"]')||d.title||location.hostname,author:m('meta[name=\"author\"]')||m('meta[property=\"article:author\"]')||location.hostname,url:location.href,coverImage:m('meta[property=\"og:image:secure_url\"]')||m('meta[property=\"og:image\"]')||m('meta[name=\"twitter:image\"]')||'',paragraphs:p.slice(0,800)});var done=function(){var b=d.createElement('div');b.textContent='Copied page for Folio ('+p.length+' sections). Switch to Folio and tap Paste Clipboard.';b.style.cssText='position:fixed;top:16px;right:16px;z-index:2147483647;background:#254636;color:#f6f4ef;padding:12px 16px;border-radius:10px;font:600 13px/1.4 system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.28)';d.body.appendChild(b);setTimeout(function(){b.remove()},4500)};if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(out).then(done).catch(function(){var ta=d.createElement('textarea');ta.value=out;d.body.appendChild(ta);ta.select();d.execCommand('copy');ta.remove();done()})}else{var ta=d.createElement('textarea');ta.value=out;d.body.appendChild(ta);ta.select();d.execCommand('copy');ta.remove();done()}}catch(e){console.error(e)}})();";

export async function parseSmartPageInput(
  rawInput: string,
  baseUrl: string,
  titleHint: string,
  authorHint: string,
  idPrefix: string,
  onProgress?: (label: string) => void
): Promise<ParsedDocument> {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error('Please paste article text, HTML source, or a Folio browser clip.');
  }

  if (trimmed.startsWith('FOLIO_CLIP:')) {
    onProgress?.('Reading Folio browser clip...');
    let parsed: {
      title?: string;
      author?: string;
      url?: string;
      coverImage?: string;
      paragraphs?: string[];
    };
    try {
      parsed = JSON.parse(trimmed.slice('FOLIO_CLIP:'.length));
    } catch {
      throw new Error('That Folio browser clip appears incomplete. Try running the bookmarklet again.');
    }
    const paras = Array.isArray(parsed.paragraphs)
      ? parsed.paragraphs.map((p) => normalizeSpeechText(String(p))).filter(Boolean)
      : [];
    if (paras.length === 0) {
      throw new Error('No readable text was found inside that browser clip.');
    }
    const rawSections = segmentParagraphsIntoChapters(paras, 'Section');
    const { chapters, totalDurationSeconds, totalWords } = finalizeChapters(
      idPrefix,
      rawSections
    );
    return {
      title: titleHint.trim() || parsed.title?.trim() || 'Captured Page',
      author: authorHint.trim() || parsed.author?.trim() || 'Web Tab',
      description: `Captured from open browser tab (${totalWords.toLocaleString()} words, ${chapters.length} ${
        chapters.length === 1 ? 'section' : 'sections'
      }).`,
      chapters,
      totalDurationSeconds,
      totalWords,
      sourceUrl: parsed.url?.trim() || baseUrl || undefined,
      coverUrl: parsed.coverImage?.trim() || undefined,
    };
  }

  if (/<!doctype\s+html|<html[\s>]|<article[\s>]|<body[\s>]|<main[\s>]/i.test(trimmed.slice(0, 2500))) {
    onProgress?.('Extracting article from pasted HTML...');
    const res = await fetch('/api/extract-html', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ html: trimmed, url: baseUrl }),
    });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new Error(errBody?.error || 'Could not extract readable text from that HTML.');
    }
    const payload = (await res.json()) as {
      title?: string;
      author?: string;
      url?: string;
      coverImage?: string;
      paragraphs?: string[];
    };
    const paras = payload.paragraphs ?? [];
    if (paras.length === 0) {
      throw new Error('No readable article text was found in that HTML.');
    }
    const rawSections = segmentParagraphsIntoChapters(paras, 'Section');
    const { chapters, totalDurationSeconds, totalWords } = finalizeChapters(
      idPrefix,
      rawSections
    );
    return {
      title: titleHint.trim() || payload.title?.trim() || 'Web Page Reading',
      author: authorHint.trim() || payload.author?.trim() || 'Web Page',
      description: `Imported from page source (${totalWords.toLocaleString()} words, ${chapters.length} ${
        chapters.length === 1 ? 'section' : 'sections'
      }).`,
      chapters,
      totalDurationSeconds,
      totalWords,
      sourceUrl: payload.url || baseUrl || undefined,
      coverUrl: payload.coverImage?.trim() || undefined,
    };
  }

  return parsePlainText(
    trimmed,
    titleHint,
    authorHint,
    idPrefix,
    'Added from pasted content'
  );
}
