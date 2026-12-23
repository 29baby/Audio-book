import type { Audiobook, Chapter } from '../types/audiobook';

export type CompanionMode = 'before_reading' | 'up_to_spot' | 'full_book';

export interface BookCompanionMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  mode: CompanionMode;
  chapterLabel?: string;
  createdAt: number;
}

const STORAGE_PREFIX = 'folio.companion.v1.';
const MAX_CONTEXT_CHARS = 450_000;
const BEFORE_READING_CHARS = 45_000;

function joinChapterText(chapter: Chapter): string {
  const heading = chapter.title?.trim()
    ? `Chapter ${chapter.number}: ${chapter.title.trim()}`
    : `Chapter ${chapter.number}`;
  const body = (chapter.paragraphs ?? []).filter((p) => p.trim().length > 0).join('\n');
  return body ? `${heading}\n${body}` : '';
}

function compactChapterText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  if (maxChars < 400) return `${text.slice(0, maxChars).trimEnd()}…`;
  const head = Math.floor(maxChars * 0.4);
  const mid = Math.floor(maxChars * 0.3);
  const tail = maxChars - head - mid - 48;
  const midStart = Math.max(head, Math.floor((text.length - mid) / 2));
  return [
    text.slice(0, head).trimEnd(),
    text.slice(midStart, midStart + mid).trim(),
    text.slice(text.length - tail).trimStart(),
  ].join('\n[...]\n');
}

function compactTextBlock(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const headSize = Math.floor(maxChars * 0.45);
  const tailSize = maxChars - headSize - 40;
  return `${text.slice(0, headSize).trimEnd()}\n\n[...middle section condensed...]\n\n${text
    .slice(text.length - tailSize)
    .trimStart()}`;
}

export function buildCompanionContext(
  book: Audiobook,
  chapters: Chapter[],
  mode: CompanionMode,
  chapterIndex: number,
  sentenceIndex?: number
): {
  contextText: string;
  hasTranscript: boolean;
  chapterLabel: string;
  coverageLabel: string;
} {
  const effectiveChapters = chapters.length > 0 ? chapters : book.chapters ?? [];
  const safeIdx = Math.max(
    0,
    Math.min(chapterIndex, Math.max(0, effectiveChapters.length - 1))
  );
  const currentChapter = effectiveChapters[safeIdx];
  const chapterLabel = currentChapter
    ? currentChapter.title?.trim()
      ? `Ch. ${currentChapter.number} — ${currentChapter.title.trim()}`
      : `Chapter ${currentChapter.number}`
    : '';

  const nonEmptyChapters = effectiveChapters.filter((ch) =>
    (ch.paragraphs ?? []).some((p) => p.trim().length > 0)
  );
  const hasTranscript = nonEmptyChapters.length > 0;
  const totalChapters = nonEmptyChapters.length;

  const metaHeader = [
    `Title: ${book.title}`,
    `Author: ${book.author}`,
    book.genre ? `Collection: ${book.genre}` : '',
    book.description ? `Description: ${book.description.trim()}` : '',
    totalChapters > 0 ? `Total text chapters: ${totalChapters}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  if (!hasTranscript) {
    return {
      contextText: metaHeader,
      hasTranscript: false,
      chapterLabel,
      coverageLabel: 'Title & description only',
    };
  }

  if (mode === 'before_reading') {
    const parts: string[] = [];
    let totalLen = 0;
    const maxChToScan = Math.min(nonEmptyChapters.length, 8);
    for (let i = 0; i < maxChToScan; i += 1) {
      const txt = joinChapterText(nonEmptyChapters[i]);
      if (!txt) continue;
      if (totalLen + txt.length > BEFORE_READING_CHARS && parts.length > 0) {
        const remaining = BEFORE_READING_CHARS - totalLen;
        if (remaining > 600) {
          parts.push(txt.slice(0, remaining).trimEnd() + '…');
        }
        break;
      }
      parts.push(txt.slice(0, BEFORE_READING_CHARS));
      totalLen += txt.length;
    }

    const combined = `${metaHeader}\n\nOpening chapters:\n${parts.join('\n\n')}`;
    return {
      contextText: combined.slice(0, BEFORE_READING_CHARS + metaHeader.length + 128),
      hasTranscript: true,
      chapterLabel: 'Before reading',
      coverageLabel: `First ${parts.length} of ${totalChapters} ${
        totalChapters === 1 ? 'chapter' : 'chapters'
      } · spoiler-free`,
    };
  }

  if (mode === 'up_to_spot') {
    const parts: string[] = [];
    for (let i = 0; i <= safeIdx; i += 1) {
      const ch = effectiveChapters[i];
      if (!ch) continue;
      if (i < safeIdx) {
        const txt = joinChapterText(ch);
        if (txt) parts.push(txt);
      } else {
        const paras = (ch.paragraphs ?? []).filter((p) => p.trim().length > 0);
        if (paras.length === 0) continue;
        let keepCount = paras.length;
        if (typeof sentenceIndex === 'number' && sentenceIndex >= 0) {
          let runningSentences = 0;
          for (let p = 0; p < paras.length; p += 1) {
            const approxSentences = Math.max(
              1,
              (paras[p].match(/[.!?]+(?:\s|$)/g) ?? []).length
            );
            runningSentences += approxSentences;
            if (runningSentences >= sentenceIndex + 2) {
              keepCount = p + 1;
              break;
            }
          }
        }
        const heading = ch.title?.trim()
          ? `Chapter ${ch.number}: ${ch.title.trim()} (current spot)`
          : `Chapter ${ch.number} (current spot)`;
        parts.push(`${heading}\n${paras.slice(0, Math.max(1, keepCount)).join('\n')}`);
      }
    }

    const joined = parts.join('\n\n');
    const budget = MAX_CONTEXT_CHARS - metaHeader.length - 64;
    const fitted = compactTextBlock(joined, Math.max(2000, budget));
    const chNum = currentChapter?.number ?? safeIdx + 1;
    return {
      contextText: `${metaHeader}\n\n${fitted}`,
      hasTranscript: true,
      chapterLabel,
      coverageLabel: `Up to Ch. ${chNum} of ${totalChapters} · spoiler-safe`,
    };
  }

  // Full book mode: send the entire story verbatim when under budget;
  // for extra-long books, sample head/middle/tail of every chapter so no plot arc is lost.
  const chapterTexts = nonEmptyChapters.map(joinChapterText).filter(Boolean);
  const fullJoined = chapterTexts.join('\n\n');
  const budget = MAX_CONTEXT_CHARS - metaHeader.length - 64;

  if (fullJoined.length <= budget) {
    return {
      contextText: `${metaHeader}\n\n${fullJoined}`,
      hasTranscript: true,
      chapterLabel: 'Full book',
      coverageLabel: `Full story · all ${totalChapters} ${
        totalChapters === 1 ? 'chapter' : 'chapters'
      }`,
    };
  }

  // Distribute remaining budget proportionally across chapters, with a fair floor per chapter
  const separatorOverhead = chapterTexts.length * 2;
  const usableBudget = Math.max(4000, budget - separatorOverhead);
  const avgLength = fullJoined.length;
  const sampled = chapterTexts
    .map((txt) => {
      const share = Math.max(
        500,
        Math.floor((txt.length / Math.max(1, avgLength)) * usableBudget)
      );
      return compactChapterText(txt, share);
    })
    .join('\n\n');

  return {
    contextText: `${metaHeader}\n\n${sampled.slice(0, budget)}`,
    hasTranscript: true,
    chapterLabel: 'Full book',
    coverageLabel: `Full story · all ${totalChapters} chapters (condensed for length)`,
  };
}

export function loadCompanionHistory(bookId: string): BookCompanionMessage[] {
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${bookId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is BookCompanionMessage =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof item.id === 'string' &&
        (item.role === 'user' || item.role === 'assistant') &&
        typeof item.text === 'string' &&
        typeof item.createdAt === 'number'
    );
  } catch {
    return [];
  }
}

export function saveCompanionHistory(
  bookId: string,
  messages: BookCompanionMessage[]
): void {
  try {
    const trimmed = messages.slice(-40);
    window.localStorage.setItem(`${STORAGE_PREFIX}${bookId}`, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function clearCompanionHistory(bookId: string): void {
  try {
    window.localStorage.removeItem(`${STORAGE_PREFIX}${bookId}`);
  } catch {
    // Ignore
  }
}
