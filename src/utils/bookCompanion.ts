import type { Audiobook, BookDigest, Chapter } from '../types/audiobook';
import { buildChapterSentences } from './textAndTime';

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

export const DIGEST_VERSION = 2;

const STORAGE_PREFIX = 'folio.companion.v1.';
const SAVED_PREFIX = 'folio.companion.saved.v1.';
const MAX_SAVED_EXCHANGES = 100;
const LEARN_MAX_CHARS = 240_000;
const UP_TO_SPOT_CURRENT_CHAPTER_CHARS = 22_000;
const UP_TO_SPOT_PRIOR_CHAPTERS_CHARS = 26_000;
const FALLBACK_FULL_BOOK_CHARS = 28_000;
const BEFORE_READING_OPENING_CHARS = 2_400;

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'had', 'her',
  'was', 'one', 'our', 'out', 'day', 'get', 'has', 'him', 'his', 'how', 'its',
  'may', 'new', 'now', 'old', 'see', 'two', 'who', 'did', 'let', 'put', 'say',
  'she', 'too', 'use', 'what', 'when', 'where', 'which', 'while', 'with', 'that',
  'this', 'from', 'have', 'been', 'will', 'would', 'could', 'should', 'about',
  'there', 'their', 'they', 'them', 'then', 'than', 'into', 'some', 'more',
  'book', 'story', 'chapter', 'character', 'characters', 'tell', 'explain',
  'happen', 'happened', 'happens', 'does', 'mean', 'main', 'just', 'like',
  'over', 'after', 'before', 'between', 'during', 'again', 'very',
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

function keepEndAnchoredText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  if (maxChars <= 600) return text.slice(text.length - maxChars).trimStart();
  const headBudget = Math.min(3500, Math.floor(maxChars * 0.2));
  const tailBudget = maxChars - headBudget - 40;
  return `${text.slice(0, headBudget).trimEnd()}\n[...earlier part of chapter condensed...]\n${text
    .slice(text.length - tailBudget)
    .trimStart()}`;
}

function formatReadTimestamp(seconds?: number): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) {
    return '';
  }
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

/**
 * Slices a single chapter strictly up through `sentenceIndex` using the exact
 * sentence segmentation used by the voice narrator (`buildChapterSentences`).
 * Never includes a single word from sentences after `sentenceIndex`.
 */
export function sliceChapterUpToSentence(
  chapter: Chapter | undefined,
  sentenceIndex?: number
): {
  paragraphs: string[];
  bodyText: string;
  lastSentenceText: string;
  sentenceNumber: number;
  totalSentences: number;
} {
  if (!chapter) {
    return {
      paragraphs: [],
      bodyText: '',
      lastSentenceText: '',
      sentenceNumber: 0,
      totalSentences: 0,
    };
  }

  const spans = buildChapterSentences(chapter);
  if (spans.length === 0) {
    return {
      paragraphs: [],
      bodyText: '',
      lastSentenceText: '',
      sentenceNumber: 0,
      totalSentences: 0,
    };
  }

  const clampedIdx =
    typeof sentenceIndex === 'number' && Number.isFinite(sentenceIndex) && sentenceIndex >= 0
      ? Math.min(Math.floor(sentenceIndex), spans.length - 1)
      : 0;

  const kept = spans.slice(0, clampedIdx + 1);
  const byParagraph = new Map<number, string[]>();
  for (const span of kept) {
    const bucket = byParagraph.get(span.paragraphIndex);
    if (bucket) {
      bucket.push(span.text);
    } else {
      byParagraph.set(span.paragraphIndex, [span.text]);
    }
  }

  const paragraphs = Array.from(byParagraph.values())
    .map((parts) => parts.join(' ').trim())
    .filter(Boolean);

  return {
    paragraphs,
    bodyText: paragraphs.join('\n'),
    lastSentenceText: spans[clampedIdx]?.text?.trim() ?? '',
    sentenceNumber: clampedIdx + 1,
    totalSentences: spans.length,
  };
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
 * Formats a pre-learned BookDigest for Full Book or Before Reading overview.
 * Note: Up to My Spot builds strictly from exact read text + earlier completed
 * chapters in `buildCompanionContext` to guarantee zero spoilers.
 */
export function formatDigestForMode(
  digest: BookDigest,
  mode: CompanionMode,
  _currentChapterNumber: number
): string {
  const lines: string[] = [
    `Title: ${digest.bookTitle}`,
    `Author: ${digest.bookAuthor}`,
  ];

  if (mode === 'before_reading') {
    if (digest.setting) lines.push(`Setting & tone: ${digest.setting}`);
    if (digest.spoilerFreeTeaser) {
      lines.push(`Spoiler-free premise: ${digest.spoilerFreeTeaser}`);
    }
    if (digest.themes.length > 0) {
      lines.push(`Core themes to watch for: ${digest.themes.join(', ')}`);
    }
    const earlyChars = digest.characters
      .filter((c) => typeof c.firstChapter === 'number' && c.firstChapter <= 1)
      .slice(0, 6);
    if (earlyChars.length > 0) {
      lines.push(
        `Starting cast (opening chapter only, share zero later twists):\n${earlyChars
          .map((c) => `- ${c.name} (${c.role})`)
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
 * Super-fast local keyword paragraph search (<2ms) strictly respecting reading boundaries:
 * - `before_reading`: returns '' so later plot scenes are never pulled.
 * - `up_to_spot`: searches ONLY completed earlier chapters plus the exact read sentences
 *   of the current chapter (never unread sentences in the current chapter).
 * - `full_book`: searches all chapters.
 */
export function findTargetedExcerpts(
  question: string,
  chapters: Chapter[],
  mode: CompanionMode,
  chapterIndex: number,
  sentenceIndex?: number,
  maxChars = 2200
): string {
  if (mode === 'before_reading' || chapters.length === 0) return '';

  const tokens = Array.from(
    new Set(
      question
        .toLowerCase()
        .replace(/[^a-z0-9\s'-]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !STOP_WORDS.has(w))
    )
  ).slice(0, 10);

  if (tokens.length === 0) return '';

  const safeIdx = Math.max(0, Math.min(chapterIndex, chapters.length - 1));
  const maxIdx = mode === 'up_to_spot' ? safeIdx : chapters.length - 1;

  const hits: Array<{ score: number; text: string }> = [];

  for (let i = 0; i <= maxIdx; i += 1) {
    const ch = chapters[i];
    if (!ch?.paragraphs?.length) continue;

    const searchParagraphs =
      mode === 'up_to_spot' && i === safeIdx
        ? sliceChapterUpToSentence(ch, sentenceIndex).paragraphs
        : ch.paragraphs;

    for (const para of searchParagraphs) {
      const clean = para.trim();
      if (clean.length < 30) continue;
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
 * Builds the exact mode-specific, spoiler-safe companion context for Gemini.
 * In `up_to_spot` mode, every sentence after `sentenceIndex` in the current chapter
 * and every future chapter are strictly excluded so spoilers are impossible.
 */
export function buildCompanionContext(
  book: Audiobook,
  chapters: Chapter[],
  mode: CompanionMode,
  chapterIndex: number,
  sentenceIndex?: number,
  digest?: BookDigest | null,
  currentTimeSeconds?: number
): {
  contextText: string;
  hasTranscript: boolean;
  chapterLabel: string;
  coverageLabel: string;
  lastSentenceText: string;
  spotPositionLabel: string;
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
  const totalChapters = Math.max(nonEmptyChapters.length, effectiveChapters.length);
  const currentChapterNumber = currentChapter?.number ?? safeIdx + 1;

  const metaHeader = [
    `Title: ${book.title}`,
    `Author: ${book.author}`,
    book.genre ? `Collection: ${book.genre}` : '',
    totalChapters > 0 ? `Total chapters in book: ${totalChapters}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  if (mode === 'before_reading') {
    if (digest) {
      const openingLines: string[] = [formatDigestForMode(digest, 'before_reading', 1)];
      if (hasTranscript && nonEmptyChapters[0]) {
        const opening = joinChapterText(nonEmptyChapters[0]).slice(0, 1800).trim();
        if (opening) {
          openingLines.push(`Opening excerpt (start of Chapter 1):\n${opening}`);
        }
      }
      return {
        contextText: openingLines.join('\n\n'),
        hasTranscript: hasTranscript || digest.chapterCount > 0,
        chapterLabel: 'Before reading',
        coverageLabel: 'Spoiler-free intro',
        lastSentenceText: '',
        spotPositionLabel: 'Before Chapter 1',
      };
    }

    if (!hasTranscript) {
      const desc = book.description ? `\nDescription: ${book.description.trim()}` : '';
      return {
        contextText: `${metaHeader}${desc}`,
        hasTranscript: false,
        chapterLabel: 'Before reading',
        coverageLabel: 'Spoiler-free intro',
        lastSentenceText: '',
        spotPositionLabel: 'Before Chapter 1',
      };
    }

    const ch1Text = joinChapterText(nonEmptyChapters[0]).slice(0, BEFORE_READING_OPENING_CHARS).trim();
    const desc = book.description ? `\nDescription: ${book.description.trim()}` : '';
    return {
      contextText: `${metaHeader}${desc}\n\nOpening sample (Chapter 1 start only):\n${ch1Text}`,
      hasTranscript: true,
      chapterLabel: 'Before reading',
      coverageLabel: 'Spoiler-free intro',
      lastSentenceText: '',
      spotPositionLabel: 'Before Chapter 1',
    };
  }

  if (mode === 'up_to_spot') {
    if (!hasTranscript) {
      const timeStr = formatReadTimestamp(currentTimeSeconds);
      const spotPos = [
        chapterLabel || `Chapter ${currentChapterNumber}`,
        timeStr ? `at ${timeStr}` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      const chListSoFar = effectiveChapters
        .slice(0, safeIdx + 1)
        .map((ch) =>
          ch.title?.trim() ? `- Ch. ${ch.number}: ${ch.title.trim()}` : `- Chapter ${ch.number}`
        )
        .join('\n');
      return {
        contextText: [
          metaHeader,
          book.description ? `Description: ${book.description.trim()}` : '',
          `Reader spot: ${spotPos || 'Opening'}`,
          chListSoFar ? `Chapters reached so far (nothing past this):\n${chListSoFar}` : '',
        ]
          .filter(Boolean)
          .join('\n\n'),
        hasTranscript: false,
        chapterLabel: chapterLabel || 'Up to my spot',
        coverageLabel: `Up to ${spotPos || `Ch. ${currentChapterNumber}`} · spoiler-safe`,
        lastSentenceText: '',
        spotPositionLabel: spotPos || `Chapter ${currentChapterNumber}`,
      };
    }

    const currentSlice = sliceChapterUpToSentence(currentChapter, sentenceIndex);
    const spotPositionLabel =
      currentSlice.totalSentences > 0
        ? `Ch. ${currentChapterNumber} · Sentence ${currentSlice.sentenceNumber} of ${currentSlice.totalSentences}`
        : `Ch. ${currentChapterNumber}`;

    const sections: string[] = [
      metaHeader,
      `CURRENT VOICE SPOT (HARD BOUNDARY): ${spotPositionLabel}`,
    ];

    if (currentSlice.lastSentenceText) {
      sections.push(
        `LAST SENTENCE READ BY VOICE (STOP KNOWLEDGE HERE): "${currentSlice.lastSentenceText}"`
      );
    }

    if (digest?.setting) {
      sections.push(`Setting & atmosphere: ${digest.setting}`);
    }

    // Only include pre-learned chapter summaries for strictly COMPLETED earlier chapters
    // when chapter count maps 1:1 (never current chapter, never grouped multi-chapters).
    if (
      digest &&
      safeIdx > 0 &&
      digest.chapterCount > 0 &&
      digest.chapterSummaries.length === digest.chapterCount
    ) {
      const earlierSummaries = digest.chapterSummaries
        .slice(0, safeIdx)
        .filter((ch) => ch.number < currentChapterNumber);
      if (earlierSummaries.length > 0) {
        sections.push(
          `Completed earlier chapters recap (Ch. 1 to Ch. ${safeIdx}):\n${earlierSummaries
            .map((ch) => {
              const ev =
                ch.keyEvents.length > 0 ? ` Events: ${ch.keyEvents.join('; ')}.` : '';
              return `- Ch. ${ch.number}${ch.title ? ` (${ch.title})` : ''}: ${ch.summary}${ev}`;
            })
            .join('\n')}`
        );
      }
    }

    // Include verbatim / condensed text of strictly COMPLETED earlier chapters (0 .. safeIdx - 1)
    if (safeIdx > 0) {
      const priorChapters: string[] = [];
      for (let i = 0; i < safeIdx; i += 1) {
        const txt = joinChapterText(effectiveChapters[i]);
        if (txt) priorChapters.push(txt);
      }

      if (priorChapters.length > 0) {
        const totalPriorLen = priorChapters.reduce((sum, t) => sum + t.length, 0);
        if (totalPriorLen <= UP_TO_SPOT_PRIOR_CHAPTERS_CHARS) {
          sections.push(
            `Earlier chapters fully read by reader:\n\n${priorChapters.join('\n\n')}`
          );
        } else {
          // Give fuller verbatim detail to the most recent completed chapters, condensing older ones proportionally
          const recentIdx = priorChapters.length - 1;
          const recentTxt = keepEndAnchoredText(
            priorChapters[recentIdx],
            Math.min(10_000, priorChapters[recentIdx].length)
          );
          const olderBudget = Math.max(4_000, UP_TO_SPOT_PRIOR_CHAPTERS_CHARS - recentTxt.length - 200);
          const olderChapters = priorChapters.slice(0, recentIdx);
          const olderLen = Math.max(1, olderChapters.reduce((sum, t) => sum + t.length, 0));
          const olderParts = olderChapters.map((txt) => {
            const share = Math.max(420, Math.floor((txt.length / olderLen) * olderBudget));
            return compactChapterText(txt, share);
          });
          sections.push(
            `Earlier chapters read by reader (condensed older chapters + recent):\n\n${[
              ...olderParts,
              recentTxt,
            ]
              .join('\n\n')
              .slice(0, UP_TO_SPOT_PRIOR_CHAPTERS_CHARS)}`
          );
        }
      }
    }

    // Current chapter strictly up to the last sentence the voice read
    if (currentSlice.bodyText) {
      const curHeading = currentChapter?.title?.trim()
        ? `Chapter ${currentChapterNumber}: ${currentChapter.title.trim()} (read up to voice spot only — later sentences omitted)`
        : `Chapter ${currentChapterNumber} (read up to voice spot only — later sentences omitted)`;
      const fittedCurrent = keepEndAnchoredText(
        currentSlice.bodyText,
        UP_TO_SPOT_CURRENT_CHAPTER_CHARS
      );
      sections.push(`${curHeading}\n${fittedCurrent}`);
    }

    const totalNonEmpty = Math.max(1, nonEmptyChapters.length);
    return {
      contextText: sections.join('\n\n'),
      hasTranscript: true,
      chapterLabel: chapterLabel || `Chapter ${currentChapterNumber}`,
      coverageLabel:
        currentSlice.totalSentences > 0
          ? `Ch. ${currentChapterNumber} of ${totalNonEmpty} · sentence ${currentSlice.sentenceNumber}/${currentSlice.totalSentences}`
          : `Up to Ch. ${currentChapterNumber} of ${totalNonEmpty}`,
      lastSentenceText: currentSlice.lastSentenceText,
      spotPositionLabel,
    };
  }

  // Full Book mode
  if (digest) {
    return {
      contextText: formatDigestForMode(digest, 'full_book', currentChapterNumber),
      hasTranscript: hasTranscript || digest.chapterCount > 0,
      chapterLabel: 'Full book',
      coverageLabel: `Full story · all ${Math.max(nonEmptyChapters.length, digest.chapterCount || 1)} chapters`,
      lastSentenceText: '',
      spotPositionLabel: 'Full book',
    };
  }

  if (!hasTranscript) {
    const desc = book.description ? `\nDescription: ${book.description.trim()}` : '';
    return {
      contextText: `${metaHeader}${desc}`,
      hasTranscript: false,
      chapterLabel: 'Full book',
      coverageLabel: 'Title & description only',
      lastSentenceText: '',
      spotPositionLabel: 'Full book',
    };
  }

  const chapterTexts = nonEmptyChapters.map(joinChapterText).filter(Boolean);
  const fullJoined = chapterTexts.join('\n\n');
  if (fullJoined.length <= FALLBACK_FULL_BOOK_CHARS) {
    return {
      contextText: `${metaHeader}\n\n${fullJoined}`,
      hasTranscript: true,
      chapterLabel: 'Full book',
      coverageLabel: `Full story · all ${nonEmptyChapters.length} chapters`,
      lastSentenceText: '',
      spotPositionLabel: 'Full book',
    };
  }

  const totalLen = Math.max(1, fullJoined.length);
  const sampled = chapterTexts
    .map((txt) => {
      const share = Math.max(
        400,
        Math.floor((txt.length / totalLen) * FALLBACK_FULL_BOOK_CHARS)
      );
      return compactChapterText(txt, share);
    })
    .join('\n\n');

  return {
    contextText: `${metaHeader}\n\n${sampled.slice(0, FALLBACK_FULL_BOOK_CHARS)}`,
    hasTranscript: true,
    chapterLabel: 'Full book',
    coverageLabel: `Full story · all ${nonEmptyChapters.length} chapters`,
    lastSentenceText: '',
    spotPositionLabel: 'Full book',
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
      mode: isValidMode(next.mode) ? next.mode : isValidMode(msg.mode) ? msg.mode : 'up_to_spot',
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
