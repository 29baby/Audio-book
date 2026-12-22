import React, { useEffect, useRef, useState } from 'react';
import { FileText, Link2, Upload, X } from 'lucide-react';
import {
  normalizeUserUrl,
  parseDocumentFromUrl,
  parseEpubBuffer,
  parsePdfBuffer,
  parsePlainText,
} from '../services/documentParser';
import { saveAudioBlob, saveBookChapters } from '../services/storage';
import type { Audiobook, Genre } from '../types/audiobook';
import {
  extractTitleFromFilename,
  formatDuration,
  formatFileSize,
  formatTotalLabel,
} from '../utils/textAndTime';

export type ImportTab = 'file' | 'text' | 'link';

interface ImportModalProps {
  isOpen: boolean;
  initialTab?: ImportTab;
  onClose: () => void;
  onImported: (book: Audiobook, startPlaying: boolean) => void;
}

const COVER_PALETTES: { label: string; gradient: [string, string]; accent: string }[] = [
  { label: 'Royal Cobalt', gradient: ['#1d4ed8', '#1e3a8a'], accent: '#fef08a' },
  { label: 'Ink Charcoal', gradient: ['#141518', '#33363f'], accent: '#fbbf24' },
  { label: 'Deep Forest', gradient: ['#065f46', '#047857'], accent: '#d1fae5' },
  { label: 'Warm Berry', gradient: ['#9d174d', '#701a75'], accent: '#fce7f3' },
];

const GENRE_OPTIONS: Exclude<Genre, 'All'>[] = [
  'Books',
  'Articles',
  'Study & Notes',
  'Audio Files',
];

function probeAudioDuration(file: Blob): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const el = new Audio();
    el.preload = 'metadata';
    const cleanup = () => {
      URL.revokeObjectURL(url);
      el.removeAttribute('src');
    };
    el.onloadedmetadata = () => {
      const dur = Number.isFinite(el.duration) ? el.duration : 0;
      cleanup();
      resolve(dur);
    };
    el.onerror = () => {
      cleanup();
      resolve(0);
    };
    el.src = url;
  });
}

function detectFileKind(file: File): 'audio' | 'epub' | 'pdf' | 'text' | null {
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  if (name.endsWith('.epub') || type === 'application/epub+zip') return 'epub';
  if (name.endsWith('.pdf') || type === 'application/pdf') return 'pdf';
  if (name.endsWith('.txt') || name.endsWith('.md') || type.startsWith('text/')) {
    return 'text';
  }
  if (
    type.startsWith('audio/') ||
    /\.(mp3|m4b|m4a|wav|ogg|flac|aac|opus)$/i.test(name)
  ) {
    return 'audio';
  }
  return null;
}

export function ImportModal({
  isOpen,
  initialTab = 'file',
  onClose,
  onImported,
}: ImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [tab, setTab] = useState<ImportTab>(initialTab);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [detectedKind, setDetectedKind] = useState<'audio' | 'epub' | 'pdf' | 'text' | null>(null);
  const [detectedDuration, setDetectedDuration] = useState(0);

  const [pastedText, setPastedText] = useState('');
  const [linkUrl, setLinkUrl] = useState('');

  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [genre, setGenre] = useState<Exclude<Genre, 'All'>>('Books');
  const [paletteIdx, setPaletteIdx] = useState(0);

  const [isDragging, setIsDragging] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [statusLabel, setStatusLabel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setTab(initialTab);
      if (initialTab === 'link') setGenre('Articles');
      else if (initialTab === 'text') setGenre('Study & Notes');
      else setGenre('Books');
    }
  }, [initialTab, isOpen]);

  if (!isOpen) return null;

  const resetForm = () => {
    setSelectedFile(null);
    setDetectedKind(null);
    setDetectedDuration(0);
    setPastedText('');
    setLinkUrl('');
    setTitle('');
    setAuthor('');
    setGenre('Books');
    setPaletteIdx(0);
    setStatusLabel(null);
    setError(null);
    setIsSaving(false);
  };

  const handleClose = () => {
    if (isSaving) return;
    resetForm();
    onClose();
  };

  const handleFilePicked = async (file: File | undefined) => {
    if (!file) return;
    const kind = detectFileKind(file);
    if (!kind) {
      setError(
        'Please pick an EPUB, PDF, TXT, Markdown, or audio file (MP3, M4B, M4A, WAV, OGG, FLAC).'
      );
      return;
    }
    setError(null);
    setSelectedFile(file);
    setDetectedKind(kind);
    if (kind === 'audio') setGenre('Audio Files');
    else setGenre('Books');
    if (!title.trim()) {
      setTitle(extractTitleFromFilename(file.name));
    }
    if (kind === 'audio') {
      const dur = await probeAudioDuration(file);
      setDetectedDuration(dur);
    } else {
      setDetectedDuration(0);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    handleFilePicked(e.dataTransfer.files?.[0]);
  };

  const handleSave = async (startPlaying: boolean) => {
    const palette = COVER_PALETTES[paletteIdx];
    const id = `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    setIsSaving(true);
    setError(null);
    setStatusLabel(null);

    try {
      if (tab === 'file') {
        if (!selectedFile || !detectedKind) {
          throw new Error('Select an EPUB, PDF, text, or audio file first.');
        }

        if (detectedKind === 'audio') {
          setStatusLabel('Saving audio locally...');
          await saveAudioBlob(id, selectedFile);
          const cleanTitle = title.trim() || extractTitleFromFilename(selectedFile.name);
          const book: Audiobook = {
            id,
            title: cleanTitle,
            author: author.trim() || 'Audio Recording',
            year: String(new Date().getFullYear()),
            genre,
            narratorLabel: 'Local Audio',
            description: `Imported locally from ${selectedFile.name}.`,
            coverGradient: palette.gradient,
            coverAccent: palette.accent,
            sourceType: 'audio',
            importFormat: 'audio',
            totalDurationSeconds: detectedDuration,
            fileName: selectedFile.name,
            fileSizeBytes: selectedFile.size,
            mimeType: selectedFile.type || 'audio/mpeg',
            addedAt: Date.now(),
            chapters: [
              {
                id: `${id}-ch-1`,
                number: 1,
                title: cleanTitle,
                durationSeconds: detectedDuration,
                paragraphs: [],
              },
            ],
          };
          onImported(book, startPlaying);
          resetForm();
          onClose();
          return;
        }

        let parsed;
        if (detectedKind === 'epub') {
          const buf = await selectedFile.arrayBuffer();
          parsed = await parseEpubBuffer(buf, selectedFile.name, id, setStatusLabel);
        } else if (detectedKind === 'pdf') {
          const buf = await selectedFile.arrayBuffer();
          parsed = await parsePdfBuffer(buf, selectedFile.name, id, setStatusLabel);
        } else {
          setStatusLabel('Reading text file...');
          const text = await selectedFile.text();
          parsed = parsePlainText(
            text,
            title.trim() || extractTitleFromFilename(selectedFile.name),
            author.trim() || 'Text File',
            id,
            `Imported from ${selectedFile.name}`
          );
        }

        setStatusLabel('Saving chapters locally...');
        await saveBookChapters(id, parsed.chapters);

        const book: Audiobook = {
          id,
          title: title.trim() || parsed.title,
          author: author.trim() || parsed.author,
          year: String(new Date().getFullYear()),
          genre,
          narratorLabel: 'Voice Studio',
          description: parsed.description,
          coverGradient: palette.gradient,
          coverAccent: palette.accent,
          sourceType: 'tts',
          importFormat: detectedKind,
          chaptersInIndexedDB: true,
          totalDurationSeconds: parsed.totalDurationSeconds,
          fileName: selectedFile.name,
          fileSizeBytes: selectedFile.size,
          addedAt: Date.now(),
          chapters: parsed.chapters.map((ch) => ({ ...ch, paragraphs: [] })),
        };
        onImported(book, startPlaying);
        resetForm();
        onClose();
        return;
      }

      if (tab === 'text') {
        if (!pastedText.trim()) {
          throw new Error('Paste or type some text to read aloud.');
        }
        setStatusLabel('Preparing chapters...');
        const parsed = parsePlainText(
          pastedText,
          title.trim() || 'Pasted Reading',
          author.trim() || 'Personal Text',
          id,
          'Added from pasted text'
        );
        await saveBookChapters(id, parsed.chapters);

        const book: Audiobook = {
          id,
          title: title.trim() || parsed.title,
          author: author.trim() || parsed.author,
          year: String(new Date().getFullYear()),
          genre,
          narratorLabel: 'Voice Studio',
          description: parsed.description,
          coverGradient: palette.gradient,
          coverAccent: palette.accent,
          sourceType: 'tts',
          importFormat: 'text',
          chaptersInIndexedDB: true,
          totalDurationSeconds: parsed.totalDurationSeconds,
          addedAt: Date.now(),
          chapters: parsed.chapters.map((ch) => ({ ...ch, paragraphs: [] })),
        };
        onImported(book, startPlaying);
        resetForm();
        onClose();
        return;
      }

      const normalizedUrl = normalizeUserUrl(linkUrl);
      if (!normalizedUrl) {
        throw new Error('Enter a web link starting with https://.');
      }
      const result = await parseDocumentFromUrl(normalizedUrl, id, setStatusLabel);

      if (result.kind === 'audio') {
        setStatusLabel('Saving audio locally...');
        await saveAudioBlob(id, result.blob);
        const dur = await probeAudioDuration(result.blob);
        const cleanTitle = title.trim() || result.title;
        const book: Audiobook = {
          id,
          title: cleanTitle,
          author: author.trim() || result.author,
          year: String(new Date().getFullYear()),
          genre: genre === 'Articles' ? 'Audio Files' : genre,
          narratorLabel: 'Web Audio',
          description: `Imported from HTTPS link (${result.fileName}).`,
          coverGradient: palette.gradient,
          coverAccent: palette.accent,
          sourceType: 'audio',
          importFormat: 'audio',
          sourceUrl: result.sourceUrl,
          totalDurationSeconds: dur,
          fileName: result.fileName,
          fileSizeBytes: result.blob.size,
          mimeType: result.mimeType,
          addedAt: Date.now(),
          chapters: [
            {
              id: `${id}-ch-1`,
              number: 1,
              title: cleanTitle,
              durationSeconds: dur,
              paragraphs: [],
            },
          ],
        };
        onImported(book, startPlaying);
        resetForm();
        onClose();
        return;
      }

      const parsed = result.doc;
      setStatusLabel('Saving chapters locally...');
      await saveBookChapters(id, parsed.chapters);

      const book: Audiobook = {
        id,
        title: title.trim() || parsed.title,
        author: author.trim() || parsed.author,
        year: String(new Date().getFullYear()),
        genre: result.sourceFormat === 'link' ? genre : genre === 'Articles' ? 'Books' : genre,
        narratorLabel: 'Voice Studio',
        description: parsed.description,
        coverGradient: palette.gradient,
        coverAccent: palette.accent,
        sourceType: 'tts',
        importFormat: result.sourceFormat,
        sourceUrl: parsed.sourceUrl,
        chaptersInIndexedDB: true,
        totalDurationSeconds: parsed.totalDurationSeconds,
        addedAt: Date.now(),
        chapters: parsed.chapters.map((ch) => ({ ...ch, paragraphs: [] })),
      };
      onImported(book, startPlaying);
      resetForm();
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not import this item. Check the file or link and try again.'
      );
      setStatusLabel(null);
      setIsSaving(false);
    }
  };

  const wordEstimate =
    tab === 'text' ? pastedText.trim().split(/\s+/).filter(Boolean).length : 0;
  const estDurationSec = wordEstimate > 0 ? Math.round((wordEstimate / 152) * 60) : 0;

  const canSubmit =
    !isSaving &&
    ((tab === 'file' && Boolean(selectedFile)) ||
      (tab === 'text' && pastedText.trim().length > 0) ||
      (tab === 'link' && linkUrl.trim().length > 0));

  const formatLabel =
    detectedKind === 'epub'
      ? 'EPUB'
      : detectedKind === 'pdf'
      ? 'PDF'
      : detectedKind === 'text'
      ? 'Text'
      : detectedKind === 'audio'
      ? 'Audio'
      : '';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={handleClose}
    >
      <div
        className="folio-card w-full max-w-xl max-h-[92vh] overflow-y-auto rounded-2xl bg-white p-5 sm:p-7 dark:bg-[#171b22]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b-2 border-[#141518] pb-4 dark:border-[#e7e5df]">
          <div>
            <h2
              id="import-modal-title"
              className="font-display text-2xl font-bold text-[#141518] dark:text-white"
            >
              Import to Folio
            </h2>
            <p className="mt-1 text-xs sm:text-sm font-medium text-stone-600 dark:text-stone-300">
              EPUB, PDF, text, audio files, pasted text, or web links.
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={isSaving}
            aria-label="Close import dialog"
            className="flex h-10 w-10 items-center justify-center rounded-lg border-2 border-[#141518] bg-white text-[#141518] hover:bg-stone-100 dark:border-[#e7e5df] dark:bg-[#232934] dark:text-white cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div
          role="tablist"
          aria-label="Import source"
          className="mt-5 grid grid-cols-3 gap-2"
        >
          {(
            [
              { id: 'file', label: 'File', icon: Upload },
              { id: 'text', label: 'Text', icon: FileText },
              { id: 'link', label: 'Link', icon: Link2 },
            ] as const
          ).map(({ id, label, icon: Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => {
                  setTab(id);
                  setError(null);
                }}
                className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border-2 border-[#141518] px-3 py-2 text-xs font-bold cursor-pointer dark:border-[#e7e5df] ${
                  active
                    ? 'bg-[#141518] text-white dark:bg-[#fbbf24] dark:text-[#141518]'
                    : 'bg-[#faf9f5] text-[#141518] hover:bg-stone-200 dark:bg-[#0f1116] dark:text-stone-200'
                }`}
              >
                <Icon className="h-4 w-4" />
                {label}
              </button>
            );
          })}
        </div>

        <div className="mt-5 space-y-4">
          {tab === 'file' && (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors ${
                isDragging
                  ? 'border-[#1d4ed8] bg-[#dbeafe]/60 dark:border-[#60a5fa] dark:bg-[#1e2d4a]'
                  : 'border-[#141518] bg-[#faf9f5] hover:bg-[#fef3c7]/50 dark:border-[#e7e5df] dark:bg-[#0f1116]'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".epub,.pdf,.txt,.md,audio/*,.m4b,.m4a,.mp3,.wav,.ogg,.flac,.aac"
                className="hidden"
                onChange={(e) => handleFilePicked(e.target.files?.[0])}
              />
              <Upload className="h-7 w-7 text-[#1d4ed8] dark:text-[#fbbf24]" />
              {selectedFile ? (
                <div className="mt-2.5">
                  <p className="text-sm font-bold text-[#141518] dark:text-white break-all">
                    {selectedFile.name}
                  </p>
                  <p className="mt-1 text-xs font-semibold text-stone-600 dark:text-stone-300 tabular-nums">
                    {formatLabel} · {formatFileSize(selectedFile.size)}
                    {detectedDuration > 0 && ` · ${formatDuration(detectedDuration)}`}
                  </p>
                </div>
              ) : (
                <div className="mt-2.5">
                  <p className="text-sm font-bold text-[#141518] dark:text-white">
                    Tap to pick EPUB, PDF, TXT, or audio
                  </p>
                  <p className="mt-1 text-xs font-medium text-stone-600 dark:text-stone-400">
                    Stored privately in your browser — handles 15+ hour books
                  </p>
                </div>
              )}
            </div>
          )}

          {tab === 'text' && (
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#141518] dark:text-white">
                  Paste Text
                </span>
                {wordEstimate > 0 && (
                  <span className="text-xs font-bold text-[#1d4ed8] dark:text-[#fbbf24] tabular-nums">
                    {wordEstimate.toLocaleString()} words · ~{formatTotalLabel(estDurationSec)}
                  </span>
                )}
              </div>
              <textarea
                rows={6}
                value={pastedText}
                onChange={(e) => setPastedText(e.target.value)}
                placeholder="Paste any article, chapter, study guide, or full book..."
                className="mt-1.5 w-full resize-y rounded-lg border-2 border-[#141518] bg-[#faf9f5] px-3.5 py-2.5 text-sm leading-relaxed text-[#141518] placeholder:text-stone-500 dark:border-[#e7e5df] dark:bg-[#0f1116] dark:text-white"
              />
            </div>
          )}

          {tab === 'link' && (
            <div>
              <label className="block">
                <span className="text-xs font-bold text-[#141518] dark:text-white">
                  HTTPS Web Page, PDF, EPUB, Text, or Audio Link
                </span>
                <input
                  type="url"
                  inputMode="url"
                  autoCapitalize="none"
                  autoCorrect="off"
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && canSubmit) {
                      e.preventDefault();
                      handleSave(true);
                    }
                  }}
                  placeholder="https://example.com/article-or-book.pdf"
                  className="mt-1.5 w-full rounded-lg border-2 border-[#141518] bg-[#faf9f5] px-3.5 py-2.5 text-sm font-medium text-[#141518] placeholder:text-stone-500 dark:border-[#e7e5df] dark:bg-[#0f1116] dark:text-white"
                />
              </label>
              <p className="mt-2 text-xs font-medium text-stone-600 dark:text-stone-400">
                Uses Reader Mode to extract articles, blogs, RSS feeds, PDFs, EPUBs, and audio links (MP3/M4B/M4A/WAV/OGG). Automatically converts Google Drive, Dropbox, GitHub, and arXiv links.
              </p>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="text-xs font-bold text-[#141518] dark:text-white">
                Title (optional)
              </span>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Auto-detected"
                className="mt-1 w-full rounded-lg border-2 border-[#141518] bg-[#faf9f5] px-3 py-2 text-sm font-medium text-[#141518] dark:border-[#e7e5df] dark:bg-[#0f1116] dark:text-white"
              />
            </label>
            <label className="block">
              <span className="text-xs font-bold text-[#141518] dark:text-white">
                Author (optional)
              </span>
              <input
                type="text"
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
                placeholder="Auto-detected"
                className="mt-1 w-full rounded-lg border-2 border-[#141518] bg-[#faf9f5] px-3 py-2 text-sm font-medium text-[#141518] dark:border-[#e7e5df] dark:bg-[#0f1116] dark:text-white"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="text-xs font-bold text-[#141518] dark:text-white">
                Category
              </span>
              <select
                value={genre}
                onChange={(e) => setGenre(e.target.value as Exclude<Genre, 'All'>)}
                className="mt-1 w-full rounded-lg border-2 border-[#141518] bg-[#faf9f5] px-3 py-2 text-sm font-bold text-[#141518] dark:border-[#e7e5df] dark:bg-[#0f1116] dark:text-white cursor-pointer"
              >
                {GENRE_OPTIONS.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </label>

            <div>
              <span className="text-xs font-bold text-[#141518] dark:text-white">
                Cover Color
              </span>
              <div className="mt-1.5 flex h-[38px] items-center gap-3">
                {COVER_PALETTES.map((p, idx) => (
                  <button
                    key={p.label}
                    type="button"
                    aria-label={p.label}
                    onClick={() => setPaletteIdx(idx)}
                    className={`h-8 w-8 rounded-full border-2 border-[#141518] cursor-pointer transition-transform dark:border-[#e7e5df] ${
                      paletteIdx === idx
                        ? 'scale-110 ring-2 ring-[#f59e0b] ring-offset-2'
                        : 'opacity-80 hover:opacity-100'
                    }`}
                    style={{
                      background: `linear-gradient(135deg, ${p.gradient[0]}, ${p.gradient[1]})`,
                    }}
                  />
                ))}
              </div>
            </div>
          </div>

          {statusLabel && (
            <p className="text-xs font-bold text-[#1d4ed8] dark:text-[#fbbf24]">
              {statusLabel}
            </p>
          )}

          {error && (
            <p
              role="alert"
              className="rounded-lg border-2 border-red-700 bg-red-50 px-3 py-2 text-xs font-bold text-red-800 dark:bg-red-950/50 dark:text-red-200"
            >
              {error}
            </p>
          )}
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-end gap-2.5 border-t-2 border-[#141518] pt-4 dark:border-[#e7e5df]">
          <button
            type="button"
            onClick={handleClose}
            disabled={isSaving}
            className="min-h-[44px] rounded-lg px-4 py-2 text-xs font-bold text-stone-600 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-stone-800 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!canSubmit}
            onClick={() => handleSave(false)}
            className="folio-btn min-h-[44px] rounded-lg bg-white px-4 py-2 text-xs font-bold text-[#141518] disabled:opacity-50 dark:bg-[#232934] dark:text-white cursor-pointer"
          >
            Save Only
          </button>
          <button
            type="button"
            disabled={!canSubmit}
            onClick={() => handleSave(true)}
            className="folio-btn min-h-[44px] rounded-lg bg-[#1d4ed8] px-5 py-2 text-xs font-bold text-white disabled:opacity-50 dark:bg-[#fbbf24] dark:text-[#141518] cursor-pointer"
          >
            {isSaving ? 'Importing...' : 'Save & Listen'}
          </button>
        </div>
      </div>
    </div>
  );
}
