import type { Chapter, SentenceSpan } from '../types/audiobook';

/** Approximate speaking rate at 1.0x speed (words per minute) */
export const BASE_WPM = 152;
/** Maximum characters per individual Web Speech utterance so Chromium never freezes mid-sentence */
const MAX_UTTERANCE_CHARS = 210;
/** Ideal smooth narration block size so prosody flows naturally across paragraphs */
export const ELEVENLABS_BATCH_MAX_CHARS = 950;
/** Hard safety cap below the server's 2,000-char limit */
export const ELEVENLABS_HARD_MAX_CHARS = 1600;

const CHAPTER_HEADING_RE =
  /^(?:chapter|part|book|section|act|prologue|epilogue)\s+(?:\d+|[ivxlcdm]+)\b.{0,80}$|^#{1,3}\s+.{1,90}$/i;

/**
 * Normalizes messy whitespace, PDF kerning/hyphenation artifacts, and awkward punctuation spacing
 * so both the transcript and spoken narration flow smoothly without unnatural pauses.
 */
export function normalizeSpeechText(raw: string): string {
  if (!raw) return '';
  let text = raw
    // Remove soft hyphens and zero-width / BOM joiners that cause stutters
    .replace(/\u00AD/g, '')
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    // Normalize non-breaking and exotic Unicode spaces
    .replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, ' ')
    // Normalize Windows/old-Mac newlines
    .replace(/\r\n?/g, '\n')
    // Rejoin hyphenated line-wraps like "won-\nderful" -> "wonderful"
    .replace(/([A-Za-z])-\s*\n\s*([a-z])/g, '$1$2')
    // Convert remaining line breaks and tabs to spaces
    .replace(/[\n\t]+/g, ' ')
    // Strip decorative divider runs that TTS voices pause on or read aloud awkwardly
    .replace(/(?:\*\s*){3,}|(?:_\s*){3,}|(?:-\s*){4,}|(?:=\s*){3,}|(?:·\s*){3,}|(?:•\s*){3,}/g, ' ');

  // Normalize spaced ellipses like ". . ." -> "..."
  text = text.replace(/\.\s+\.\s+\./g, '...');
  // Collapse runs of more than 3 dots
  text = text.replace(/\.{4,}/g, '...');
  // Normalize double-hyphens to an em-dash with crisp spacing
  text = text.replace(/\s*--\s*/g, ' — ');
  text = text.replace(/\s*—\s*/g, ' — ');

  // Remove stray spaces BEFORE punctuation: "hello ," -> "hello,"
  text = text.replace(/\s+([,.;:!?%)\]}])/g, '$1');
  // Remove stray spaces AFTER opening brackets/parens: "( hello" -> "(hello"
  text = text.replace(/([(\[{])\s+/g, '$1');
  // Ensure a space after closing punctuation when glued directly to the next word (skip decimals, URLs, times)
  text = text.replace(/([!?])([A-Za-z])/g, '$1 $2');
  text = text.replace(/([;])([A-Za-z])/g, '$1 $2');
  text = text.replace(/([,])([A-Za-z])/g, '$1 $2');
  // Space after period+closing quote if glued to next sentence: `said."She` -> `said." She`
  text = text.replace(/([.!?]["'”’)\]]+)([A-Z])/g, '$1 $2');
  // Space after period between lowercase end of sentence and capitalized new sentence: `end.The` -> `end. The`
  text = text.replace(/([a-z]{2,})\.([A-Z][a-z])/g, '$1. $2');
  // Clean stray spaces inside smart/straight double quotes at edges of quoted text
  text = text.replace(/“\s+/g, '“').replace(/\s+”/g, '”');
  // Collapse repeated spaces
  text = text.replace(/ {2,}/g, ' ').trim();

  return text;
}

/**
 * Joins consecutive paragraphs that were clearly broken mid-sentence by PDF line wraps
 * or page boundaries, while keeping true paragraphs and headings separate.
 */
export function mergeBrokenParagraphs(paragraphs: string[]): string[] {
  const result: string[] = [];
  for (const raw of paragraphs) {
    const cleaned = normalizeSpeechText(raw);
    if (!cleaned) continue;

    const prev = result[result.length - 1];
    if (prev) {
      const prevWords = prev.split(/\s+/).length;
      const prevIsHeading = prev.length <= 90 && CHAPTER_HEADING_RE.test(prev);
      const prevEndsSentence = /[.!?:"'”’…)\]]$/.test(prev);
      const nextIsContinuation = /^[a-z,;)\]]/.test(cleaned);
      const prevEndsWithHyphen = /[A-Za-z]-$/.test(prev) && /^[a-z]/.test(cleaned);

      if (prevEndsWithHyphen) {
        result[result.length - 1] = `${prev.slice(0, -1)}${cleaned}`;
        continue;
      }
      if (!prevIsHeading && prevWords >= 4 && !prevEndsSentence && nextIsContinuation) {
        result[result.length - 1] = `${prev} ${cleaned}`;
        continue;
      }
    }
    result.push(cleaned);
  }
  return result;
}

export function estimateTextSeconds(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1.5, Math.round(((words / BASE_WPM) * 60) * 10) / 10);
}

function splitOverlongChunk(sentence: string, maxLen = MAX_UTTERANCE_CHARS): string[] {
  const trimmed = normalizeSpeechText(sentence);
  if (trimmed.length <= maxLen) return trimmed ? [trimmed] : [];

  const out: string[] = [];
  let remaining = trimmed;

  while (remaining.length > maxLen) {
    const slice = remaining.slice(0, maxLen);
    // Prefer natural pause boundaries: semicolon, colon, em-dash, comma
    let splitAt = Math.max(
      slice.lastIndexOf('; '),
      slice.lastIndexOf(': '),
      slice.lastIndexOf('— '),
      slice.lastIndexOf(', ')
    );
    if (splitAt < maxLen * 0.45) {
      splitAt = slice.lastIndexOf(' ');
    }
    if (splitAt <= 0) {
      splitAt = maxLen;
    }
    const piece = remaining.slice(0, splitAt + 1).trim();
    if (piece) out.push(piece);
    remaining = remaining.slice(splitAt + 1).trim();
  }
  if (remaining) out.push(remaining);
  return out;
}

const ABBREVIATION_END_RE =
  /(?:Mr|Mrs|Ms|Mx|Dr|St|Jr|Sr|Prof|Gen|Col|Lt|Capt|Sgt|Rev|Hon|No|Vol|Ch|Fig|Eq|Sec|Dept|Ave|Blvd|Rd|vs|etc|e\.g|i\.e|p|pp|U\.S|U\.K|[A-Z])\.$/i;

export function splitParagraphIntoSentences(paragraph: string): string[] {
  const cleaned = normalizeSpeechText(paragraph);
  if (!cleaned) return [];

  // Split on sentence boundaries while keeping common abbreviations & initials intact
  const matches = cleaned.match(/[^.!?]+(?:[.!?]+["'”’)\]]*|\s*$)/g);
  if (!matches) return splitOverlongChunk(cleaned);

  const merged = matches
    .map((s) => s.trim())
    .filter(Boolean)
    .reduce<string[]>((acc, chunk) => {
      const prev = acc[acc.length - 1];
      if (
        prev &&
        (ABBREVIATION_END_RE.test(prev) ||
          // Keep ellipses followed by lowercase continuation in the same sentence
          (/\.{3}["'”’]?$/.test(prev) && /^[a-z]/.test(chunk)) ||
          // Keep very short stray punctuation chunks merged with the sentence before them
          /^["'”’)\]]+$/.test(chunk))
      ) {
        acc[acc.length - 1] = `${prev} ${chunk}`;
      } else {
        acc.push(chunk);
      }
      return acc;
    }, []);

  return merged.flatMap((sentence) => splitOverlongChunk(sentence));
}

export function isCompleteSentenceEnd(text: string): boolean {
  return /[.!?…]["'”’)\]]*$/.test(text.trim());
}

const chapterSentenceCache = new WeakMap<Chapter, SentenceSpan[]>();

export function buildChapterSentences(chapter: Chapter): SentenceSpan[] {
  const cached = chapterSentenceCache.get(chapter);
  if (cached) return cached;

  const spans: SentenceSpan[] = [];
  let cursor = 0;
  let sentenceIdx = 0;

  // Repair broken PDF wraps dynamically so already-imported books sound smooth right away
  const paragraphs = mergeBrokenParagraphs(chapter.paragraphs);

  paragraphs.forEach((paragraph, paragraphIndex) => {
    const sentences = splitParagraphIntoSentences(paragraph);
    sentences.forEach((text) => {
      const dur = estimateTextSeconds(text);
      spans.push({
        index: sentenceIdx++,
        paragraphIndex,
        text,
        estimatedStartSec: cursor,
        estimatedDurationSec: dur,
      });
      cursor += dur;
    });
  });

  chapterSentenceCache.set(chapter, spans);
  return spans;
}

export interface ElevenLabsBatch {
  text: string;
  startIdx: number;
  endIdx: number;
  paragraphIndex: number;
  spans: SentenceSpan[];
  estimatedStartSec: number;
  estimatedDurationSec: number;
  charWeights: number[];
  totalWeight: number;
}

/**
 * Groups consecutive sentence spans within the same paragraph into one smooth, natural
 * narration block for ElevenLabs (up to ~680 chars, never breaking a sentence in the middle
 * unless it exceeds the hard cap). Eliminates robotic mid-sentence and clip-gap pauses.
 */
export function buildElevenLabsBatch(
  spans: SentenceSpan[],
  startIdx: number,
  maxChars = ELEVENLABS_BATCH_MAX_CHARS,
  allowMultiParagraph = false
): ElevenLabsBatch | null {
  if (spans.length === 0 || startIdx < 0 || startIdx >= spans.length) return null;

  const first = spans[startIdx];
  const group: SentenceSpan[] = [first];
  let combinedLen = first.text.length;
  let idx = startIdx + 1;

  while (idx < spans.length) {
    const next = spans[idx];
    if (!allowMultiParagraph && next.paragraphIndex !== first.paragraphIndex) break;

    const candidateLen = combinedLen + 2 + next.text.length;
    const prevText = group[group.length - 1].text;
    const prevWasMidSentenceCut = !isCompleteSentenceEnd(prevText);

    // Always finish an incomplete sentence fragment up to the hard cap
    if (prevWasMidSentenceCut && candidateLen <= ELEVENLABS_HARD_MAX_CHARS) {
      group.push(next);
      combinedLen = candidateLen;
      idx++;
      continue;
    }

    if (candidateLen > maxChars) break;

    group.push(next);
    combinedLen = candidateLen;
    idx++;
  }

  const joinedParts: string[] = [];
  for (let i = 0; i < group.length; i++) {
    const cur = group[i];
    const next = group[i + 1];
    let chunkText = cur.text;
    if (next && next.paragraphIndex !== cur.paragraphIndex && !isCompleteSentenceEnd(chunkText)) {
      // Ensure headings/list items pause naturally before the following paragraph
      chunkText = `${chunkText}.`;
    }
    joinedParts.push(chunkText);
  }

  const text = normalizeSpeechText(joinedParts.join(' '));
  const charWeights = group.map((s) => Math.max(8, s.text.length));
  const totalWeight = charWeights.reduce((sum, w) => sum + w, 0);
  const estimatedDurationSec = group.reduce((sum, s) => sum + s.estimatedDurationSec, 0);

  return {
    text,
    startIdx,
    endIdx: startIdx + group.length - 1,
    paragraphIndex: first.paragraphIndex,
    spans: group,
    estimatedStartSec: first.estimatedStartSec,
    estimatedDurationSec,
    charWeights,
    totalWeight,
  };
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) {
    return `${hrs}:${pad(mins)}:${pad(secs)}`;
  }
  return `${mins}:${pad(secs)}`;
}

export function formatTotalLabel(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.max(0, Math.round((safe % 3600) / 60));
  if (hrs === 0) return `${Math.max(1, mins)} min`;
  if (mins === 0) return `${hrs} hr`;
  if (mins === 60) return `${hrs + 1} hr`;
  return `${hrs} hr ${mins} min`;
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024 * 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function todayIsoDate(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function extractTitleFromFilename(fileName: string): string {
  const stem = fileName
    .replace(/\.[^.]+$/, '')
    .replace(/^\d{6,8}[_-]+/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!stem) return '';
  // Title-case all-lowercase or all-uppercase filenames nicely
  if (stem === stem.toLowerCase() || stem === stem.toUpperCase()) {
    const minor = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'via']);
    return stem
      .split(' ')
      .map((w, i) => {
        const lower = w.toLowerCase();
        if (i > 0 && minor.has(lower)) return lower;
        return lower.charAt(0).toUpperCase() + lower.slice(1);
      })
      .join(' ');
  }
  return stem;
}

export function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/**
 * Cleans imported archive/filename artifacts from book titles on display
 * (e.g. "(z library.sk,...)", "(OceanofPDF.com)", trailing "(Author Name)", ".epub").
 */
export function formatCleanBookTitle(rawTitle: string, author?: string): string {
  const original = (rawTitle || '').replace(/\s+/g, ' ').trim();
  if (!original) return 'Untitled Reading';

  let cleaned = original
    // Remove common ebook/document extensions
    .replace(/\.(?:epub|pdf|txt|mobi|azw3?|mp3|m4a|m4b|wav|ogg|aac)$/i, '')
    // Strip archive/source parenthetical tags (closed or truncated by ellipsis/UI)
    .replace(
      /\s*[\(\[][^)\]]*(?:z-?lib(?:rary)?(?:\.[a-z]{2,5})?|oceanofpdf|anna['’]?s\s+archive|libgen|pdfdrive|manybooks|gutenberg|v?\d+\.\d+|epub|retail)[^)\]]*[\)\]]?/gi,
      ''
    )
    // Strip incomplete trailing Z-Library / source parentheticals
    .replace(/\s*\((?:z[- ]?lib|oceanofpdf|anna|libgen)[^)]*$/gi, '')
    .trim();

  // Strip trailing "(Author Name)" if it duplicates the known author (or looks like "(First M. Last)")
  if (author && author.trim() && author.trim().toLowerCase() !== 'personal library') {
    const escapedAuthor = author
      .trim()
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\s+/g, '\\s+');
    cleaned = cleaned.replace(new RegExp(`\\s*\\(${escapedAuthor}\\)\\s*$`, 'i'), '').trim();
  }

  // Also strip trailing unclosed "(Author...)" only if author starts inside it, or trailing "(...)" matching author words
  if (author && author.trim().length >= 3) {
    const authorNorm = author.toLowerCase().replace(/[^a-z0-9]/g, '');
    const parenMatch = cleaned.match(/\s*\(([^()]{3,60})\)\s*$/);
    if (parenMatch) {
      const insideNorm = parenMatch[1].toLowerCase().replace(/[^a-z0-9]/g, '');
      if (insideNorm && (insideNorm === authorNorm || authorNorm.includes(insideNorm))) {
        cleaned = cleaned.slice(0, parenMatch.index).trim();
      }
    }
  }

  return cleaned || original;
}

/**
 * Intelligently formats chapter number + title so strings like "Chapter 3: The Storm",
 * "Part 2", or bare spine titles like "1" / "IV" never display awkwardly.
 */
export function formatChapterDisplay(
  chapterNumber: number | undefined,
  chapterTitle: string | undefined,
  totalChapters?: number
): {
  kicker: string;
  compact: string;
  cleanTitle: string;
  hasCustomTitle: boolean;
} {
  const num = Math.max(1, chapterNumber ?? 1);
  const padded = String(num).padStart(2, '0');
  const rawTitle = (chapterTitle || '').trim();
  const kicker =
    totalChapters && totalChapters > 1
      ? `Chapter ${padded} of ${String(totalChapters).padStart(2, '0')}`
      : `Chapter ${padded}`;

  // Strip redundant leading "Chapter N:" / "Ch. N -" when we already show the chapter number
  const stripped = rawTitle
    .replace(
      /^(?:chapter|ch\.?)\s+(?:\d+|[ivxlcdm]+)\s*(?:[:.\-–—]\s*|\s+(?=\S))?/i,
      ''
    )
    .trim();

  const isBareChapterNumber =
    !rawTitle ||
    /^(?:(?:chapter|ch\.?|part|section|book|act)\s+)?(?:\d+|[ivxlcdm]{1,6})$/i.test(rawTitle);

  const cleanTitle = isBareChapterNumber
    ? `Chapter ${num}`
    : stripped || rawTitle;

  const compact = isBareChapterNumber
    ? totalChapters && totalChapters > 1
      ? `Ch. ${num}/${totalChapters}`
      : `Ch. ${num}`
    : totalChapters && totalChapters > 1
    ? `Ch. ${num}/${totalChapters} · ${cleanTitle}`
    : `Ch. ${num} · ${cleanTitle}`;

  return {
    kicker,
    compact,
    cleanTitle,
    hasCustomTitle: !isBareChapterNumber,
  };
}

export function formatTimeRange(startSec: number, endSec?: number): string {
  const startStr = formatDuration(startSec);
  if (typeof endSec === 'number' && Number.isFinite(endSec) && endSec > startSec + 1.5) {
    return `${startStr} – ${formatDuration(endSec)}`;
  }
  return startStr;
}
