import type { Audiobook, BookDigest, Chapter } from '../types/audiobook';

export type CompanionMode = 'before_reading' | 'up_to_spot' | 'full_book';

export interface BookCompanionMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  mode: CompanionMode;
  chapterLabel?: string;
  createdAt: number;
}

export interface SavedCompanionExchange {
  id: string;
  question: string;
  answer: string;
  mode: CompanionMode;
  chapterLabel?: string;
  createdAt: number;
}

export const DIGEST_VERSION = 1;

const STORAGE_PREFIX = 'folio.companion.v1.';
const SAVED_PREFIX = 'folio.companion.saved.v1.';
const MAX_SAVED_EXCHANGES = 100;
const LEARN_MAX_CHARS = 240_000;
const FALLBACK_CONTEXT_CHARS = 28_000;
const BEFORE_READING_FALLBACK_CHARS = 18_000;

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'had', 'her',
  'was', 'one', 'our', 'out', 'day', 'get', 'has', 'him', 'his', 'how', 'its',
  'may', 'new', 'now', 'old', 'see', 'two', 'who', 'did', 'let', 'put', 'say',
  'she', 'too', 'use', 'what', 'when', 'where', 'which', 'while', 'with', 'that',
  'this', 'from', 'have', 'been', 'will', 'would', 'could', 'should', 'about',
  'there', 'their', 'they', 'them', 'then', 'than', 'into', 'some', 'more',
  'book', 'story', 'chapter', 'character', 'characters', 'tell', 'explain',
  'happen', 'happened', 'happens', 'does', 'mean', 'main', 'does', 'just',
  'like', 'over', 'after', 'before', 'between', 'during', 'again', 'very',
]);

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
  return `${text.slice(0, headSize).trimEnd()}\n\n[...middle condensed...]\n\n${text
    .slice(text.length - tailSize)
    .trimStart()}`;
}

/**
 * Prepares a balanced full-book text sample for one-time background learning.
 */
export function buildLearnSourceText(
  book: Audiobook,
  chapters: Chapter[]
): {
  sourceText: string;
  hasTranscript: boolean;
  chapterCount: number;
  coverageNote: string;
} {
  const effectiveChapters = chapters.length > 0 ? chapters : book.chapters ?? [];
  const nonEmpty = effectiveChapters.filter((ch) =>
    (ch.paragraphs ?? []).some((p) => p.trim().length > 0)
  );

  const metaHeader = [
    `Title: ${book.title}`,
    `Author: ${book.author}`,
    book.genre ? `Collection: ${book.genre}` : '',
    book.description ? `Description: ${book.description.trim()}` : '',
    nonEmpty.length > 0 ? `Total chapters: ${nonEmpty.length}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  if (nonEmpty.length === 0) {
    return {
      sourceText: metaHeader,
      hasTranscript: false,
      chapterCount: 0,
      coverageNote: 'Learned from title & description',
    };
  }

  const chapterTexts = nonEmpty.map(joinChapterText).filter(Boolean);
  const fullJoined = chapterTexts.join('\n\n');
  const budget = LEARN_MAX_CHARS - metaHeader.length - 64;

  if (fullJoined.length <= budget) {
    return {
      sourceText: `${metaHeader}\n\n${fullJoined}`,
      hasTranscript: true,
      chapterCount: nonEmpty.length,
      coverageNote: `Learned all ${nonEmpty.length} ${
        nonEmpty.length === 1 ? 'chapter' : 'chapters'
      }`,
    };
  }

  const sepOverhead = chapterTexts.length * 2;
  const usable = Math.max(4000, budget - sepOverhead);
  const totalLen = Math.max(1, fullJoined.length);
  const sampled = chapterTexts
    .map((txt) => {
      const share = Math.max(450, Math.floor((txt.length / totalLen) * usable));
      return compactChapterText(txt, share);
    })
    .join('\n\n');

  return {
    sourceText: `${metaHeader}\n\n${sampled.slice(0, budget)}`,
    hasTranscript: true,
    chapterCount: nonEmpty.length,
    coverageNote: `Learned all ${nonEmpty.length} chapters`,
  };
}

/**
 * Formats a pre-learned BookDigest into a tiny, spoiler-aware knowledge sheet
 * so Gemini can answer impromptu questions in ~1 second.
 */
export function formatDigestForMode(
  digest: BookDigest,
  mode: CompanionMode,
  currentChapterNumber: number
): string {
  const lines: string[] = [
    `Title: ${digest.bookTitle}`,
    `Author: ${digest.bookAuthor}`,
  ];

  if (mode === 'before_reading') {
    if (digest.setting) lines.push(`Setting & tone: ${digest.setting}`);
    if (digest.spoilerFreeTeaser) {
      lines.push(`Spoiler-free intro: ${digest.spoilerFreeTeaser}`);
    } else if (digest.overview) {
      lines.push(`Overview: ${digest.overview}`);
    }
    if (digest.themes.length > 0) {
      lines.push(`Themes: ${digest.themes.join(', ')}`);
    }
    const earlyChars = digest.characters
      .filter((c) => !c.firstChapter || c.firstChapter <= 2)
      .slice(0, 8);
    if (earlyChars.length > 0) {
      lines.push(
        `Early characters (no spoilers):\n${earlyChars
          .map((c) => `- ${c.name} (${c.role}): ${c.summary.slice(0, 140)}`)
          .join('\n')}`
      );
    }
    if (digest.keyTerms.length > 0) {
      lines.push(
        `Background terms:\n${digest.keyTerms
          .slice(0, 6)
          .map((k) => `- ${k.term}: ${k.meaning}`)
          .join('\n')}`
      );
    }
    return lines.join('\n\n');
  }

  if (mode === 'up_to_spot') {
    const safeCh = Math.max(1, currentChapterNumber || 1);
    if (digest.setting) lines.push(`Setting & tone: ${digest.setting}`);
    const visibleChapters = digest.chapterSummaries.filter(
      (ch) => ch.number <= safeCh
    );
    const visibleChars = digest.characters.filter(
      (c) => !c.firstChapter || c.firstChapter <= safeCh
    );

    if (visibleChars.length > 0) {
      lines.push(
        `Characters introduced through Ch. ${safeCh}:\n${visibleChars
          .map(
            (c) =>
              `- ${c.name} (${c.role}${
                c.firstChapter ? `, intro Ch. ${c.firstChapter}` : ''
              }): ${c.summary}${c.relationships ? ` Links: ${c.relationships}` : ''}`
          )
          .join('\n')}`
      );
    }

    if (visibleChapters.length > 0) {
      lines.push(
        `Chapter recaps through Ch. ${safeCh}:\n${visibleChapters
          .map((ch) => {
            const ev = ch.keyEvents.length > 0 ? ` Events: ${ch.keyEvents.join('; ')}.` : '';
            return `- Ch. ${ch.number}${ch.title ? ` (${ch.title})` : ''}: ${ch.summary}${ev}`;
          })
          .join('\n')}`
      );
    } else if (digest.spoilerFreeTeaser) {
      lines.push(`Opening note: ${digest.spoilerFreeTeaser}`);
    }

    if (digest.themes.length > 0) {
      lines.push(`Themes: ${digest.themes.join(', ')}`);
    }
    return lines.join('\n\n');
  }

  // Full Book mode
  if (digest.overview) lines.push(`Overview: ${digest.overview}`);
  if (digest.setting) lines.push(`Setting & tone: ${digest.setting}`);
  if (digest.mainPlotArc) lines.push(`Full plot arc: ${digest.mainPlotArc}`);
  if (digest.themes.length > 0) lines.push(`Themes: ${digest.themes.join(', ')}`);

  if (digest.characters.length > 0) {
    lines.push(
      `Characters:\n${digest.characters
        .map(
          (c) =>
            `- ${c.name} (${c.role}${
              c.firstChapter ? `, Ch. ${c.firstChapter}` : ''
            }): ${c.summary}${c.relationships ? ` Relationships: ${c.relationships}` : ''}`
        )
        .join('\n')}`
    );
  }

  if (digest.chapterSummaries.length > 0) {
    lines.push(
      `Chapter guide:\n${digest.chapterSummaries
        .map((ch) => {
          const ev = ch.keyEvents.length > 0 ? ` Key events: ${ch.keyEvents.join('; ')}.` : '';
          const cast = ch.characters.length > 0 ? ` Cast: ${ch.characters.join(', ')}.` : '';
          return `- Ch. ${ch.number}${ch.title ? ` (${ch.title})` : ''}: ${ch.summary}${ev}${cast}`;
        })
        .join('\n')}`
    );
  }

  if (digest.keyTerms.length > 0) {
    lines.push(
      `Key places & terms:\n${digest.keyTerms
        .map((k) => `- ${k.term}: ${k.meaning}`)
        .join('\n')}`
    );
  }

  return lines.join('\n\n');
}

/**
 * Super-fast local keyword paragraph search (<2ms) to attach up to 2–3 targeted
 * passages for quote/detail questions without shipping the whole book over HTTP.
 */
export function findTargetedExcerpts(
  question: string,
  chapters: Chapter[],
  mode: CompanionMode,
  chapterIndex: number,
  maxChars = 2200
): string {
  const tokens = Array.from(
    new Set(
      question
        .toLowerCase()
        .replace(/[^a-z0-9\s'-]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !STOP_WORDS.has(w))
    )
  ).slice(0, 10);

  if (tokens.length === 0 || chapters.length === 0) return '';

  const maxIdx =
    mode === 'before_reading'
      ? Math.min(chapters.length - 1, 1)
      : mode === 'up_to_spot'
      ? Math.max(0, Math.min(chapterIndex, chapters.length - 1))
      : chapters.length - 1;

  const hits: Array<{ score: number; text: string }> = [];

  for (let i = 0; i <= maxIdx; i += 1) {
    const ch = chapters[i];
    if (!ch?.paragraphs?.length) continue;
    for (const para of ch.paragraphs) {
      const clean = para.trim();
      if (clean.length < 40) continue;
      const lower = clean.toLowerCase();
      let score = 0;
      for (const tok of tokens) {
        if (lower.includes(tok)) {
          score += tok.length >= 6 ? 2 : 1;
        }
      }
      if (score >= 2) {
        hits.push({
          score,
          text: `[Ch. ${ch.number}] ${clean.slice(0, 700)}`,
        });
      }
    }
  }

  if (hits.length === 0) return '';
  hits.sort((a, b) => b.score - a.score);

  const picked: string[] = [];
  let len = 0;
  for (const h of hits.slice(0, 4)) {
    if (len + h.text.length > maxChars && picked.length > 0) break;
    picked.push(h.text);
    len += h.text.length + 2;
  }
  return picked.join('\n\n');
}

/**
 * Compact fallback context used only during the brief window before a book's
 * pre-learned digest finishes saving (keeps answers fast even on cold start).
 */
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
    const maxChToScan = Math.min(nonEmptyChapters.length, 4);
    for (let i = 0; i < maxChToScan; i += 1) {
      const txt = joinChapterText(nonEmptyChapters[i]);
      if (!txt) continue;
      if (totalLen + txt.length > BEFORE_READING_FALLBACK_CHARS && parts.length > 0) {
        const remaining = BEFORE_READING_FALLBACK_CHARS - totalLen;
        if (remaining > 500) parts.push(txt.slice(0, remaining).trimEnd() + '…');
        break;
      }
      parts.push(txt.slice(0, BEFORE_READING_FALLBACK_CHARS));
      totalLen += txt.length;
    }

    const combined = `${metaHeader}\n\nOpening chapters:\n${parts.join('\n\n')}`;
    return {
      contextText: combined.slice(0, BEFORE_READING_FALLBACK_CHARS + metaHeader.length + 128),
      hasTranscript: true,
      chapterLabel: 'Before reading',
      coverageLabel: `Spoiler-free intro`,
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

    const fitted = compactTextBlock(parts.join('\n\n'), FALLBACK_CONTEXT_CHARS);
    const chNum = currentChapter?.number ?? safeIdx + 1;
    return {
      contextText: `${metaHeader}\n\n${fitted}`,
      hasTranscript: true,
      chapterLabel,
      coverageLabel: `Up to Ch. ${chNum} of ${totalChapters} · spoiler-safe`,
    };
  }

  const chapterTexts = nonEmptyChapters.map(joinChapterText).filter(Boolean);
  const fullJoined = chapterTexts.join('\n\n');
  if (fullJoined.length <= FALLBACK_CONTEXT_CHARS) {
    return {
      contextText: `${metaHeader}\n\n${fullJoined}`,
      hasTranscript: true,
      chapterLabel: 'Full book',
      coverageLabel: `Full story · all ${totalChapters} chapters`,
    };
  }

  const totalLen = Math.max(1, fullJoined.length);
  const sampled = chapterTexts
    .map((txt) => {
      const share = Math.max(
        400,
        Math.floor((txt.length / totalLen) * FALLBACK_CONTEXT_CHARS)
      );
      return compactChapterText(txt, share);
    })
    .join('\n\n');

  return {
    contextText: `${metaHeader}\n\n${sampled.slice(0, FALLBACK_CONTEXT_CHARS)}`,
    hasTranscript: true,
    chapterLabel: 'Full book',
    coverageLabel: `Full story · all ${totalChapters} chapters`,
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

function isValidMode(value: unknown): value is CompanionMode {
  return value === 'before_reading' || value === 'up_to_spot' || value === 'full_book';
}

function extractSavedExchanges(
  messages: BookCompanionMessage[]
): SavedCompanionExchange[] {
  const pairs: SavedCompanionExchange[] = [];
  for (let i = 0; i < messages.length; i += 1) {
    const msg = messages[i];
    if (msg.role !== 'user') continue;
    const next = messages[i + 1];
    if (!next || next.role !== 'assistant' || !next.text.trim()) continue;
    pairs.push({
      id: next.id || msg.id,
      question: msg.text.trim(),
      answer: next.text.trim(),
      mode: isValidMode(next.mode) ? next.mode : isValidMode(msg.mode) ? msg.mode : 'full_book',
      chapterLabel: next.chapterLabel || msg.chapterLabel,
      createdAt: next.createdAt || msg.createdAt || Date.now(),
    });
    i += 1;
  }
  return pairs.reverse().slice(0, MAX_SAVED_EXCHANGES);
}

export function loadSavedExchanges(bookId: string): SavedCompanionExchange[] {
  try {
    const raw = window.localStorage.getItem(`${SAVED_PREFIX}${bookId}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter(
          (item): item is SavedCompanionExchange =>
            Boolean(item) &&
            typeof item === 'object' &&
            typeof item.id === 'string' &&
            typeof item.question === 'string' &&
            typeof item.answer === 'string' &&
            typeof item.createdAt === 'number'
        );
      }
    }

    // One-time migration from legacy flat conversation history
    const legacy = loadCompanionHistory(bookId);
    if (legacy.length > 0) {
      const migrated = extractSavedExchanges(legacy);
      if (migrated.length > 0) {
        saveSavedExchanges(bookId, migrated);
        return migrated;
      }
    }
    return [];
  } catch {
    return [];
  }
}

export function saveSavedExchanges(
  bookId: string,
  exchanges: SavedCompanionExchange[]
): void {
  try {
    const trimmed = exchanges.slice(0, MAX_SAVED_EXCHANGES);
    window.localStorage.setItem(`${SAVED_PREFIX}${bookId}`, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function upsertSavedExchange(
  bookId: string,
  exchange: SavedCompanionExchange
): SavedCompanionExchange[] {
  const existing = loadSavedExchanges(bookId);
  const next = [
    exchange,
    ...existing.filter((item) => item.id !== exchange.id),
  ].slice(0, MAX_SAVED_EXCHANGES);
  saveSavedExchanges(bookId, next);
  return next;
}

export function deleteSavedExchange(
  bookId: string,
  exchangeId: string
): SavedCompanionExchange[] {
  const next = loadSavedExchanges(bookId).filter((item) => item.id !== exchangeId);
  saveSavedExchanges(bookId, next);
  return next;
}

export function clearSavedExchanges(bookId: string): void {
  try {
    window.localStorage.removeItem(`${SAVED_PREFIX}${bookId}`);
    window.localStorage.removeItem(`${STORAGE_PREFIX}${bookId}`);
  } catch {
    // Ignore
  }
}
