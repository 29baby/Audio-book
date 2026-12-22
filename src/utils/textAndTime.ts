import type { Chapter, SentenceSpan } from '../types/audiobook';

/** Approximate speaking rate at 1.0x speed (words per minute) */
export const BASE_WPM = 152;
/** Maximum characters per individual Web Speech utterance so Chromium never freezes mid-sentence */
const MAX_UTTERANCE_CHARS = 210;
/** Ideal smooth narration block size for ElevenLabs so prosody flows naturally across sentences */
export const ELEVENLABS_BATCH_MAX_CHARS = 680;
/** Hard safety cap below the server's 1,500-char limit */
export const ELEVENLABS_HARD_MAX_CHARS = 1200;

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
  maxChars = ELEVENLABS_BATCH_MAX_CHARS
): ElevenLabsBatch | null {
  if (spans.length === 0 || startIdx < 0 || startIdx >= spans.length) return null;

  const first = spans[startIdx];
  const group: SentenceSpan[] = [first];
  let combinedLen = first.text.length;
  let idx = startIdx + 1;

  while (idx < spans.length) {
    const next = spans[idx];
    // Respect paragraph boundaries so paragraph transitions still breathe naturally
    if (next.paragraphIndex !== first.paragraphIndex) break;

    const candidateLen = combinedLen + 1 + next.text.length;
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

  const text = normalizeSpeechText(group.map((s) => s.text).join(' '));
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
  return fileName
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
