import React, { useEffect, useRef, useState } from 'react';
import { Bookmark, Check, ClipboardPaste, Copy, FileText, Link2, Upload, X } from 'lucide-react';
import {
  FOLIO_BOOKMARKLET_CODE,
  normalizeUserUrl,
  parseDocumentFromUrl,
  parseEpubBuffer,
  parsePdfBuffer,
  parseSmartPageInput,
} from '../services/documentParser';
import { saveAudioBlob, saveBookChapters } from '../services/storage';
import type { Audiobook, Chapter, Genre } from '../types/audiobook';
import { extractAudioCoverDataUrl } from '../utils/audioCover';
import {
  buildCoverCssBackground,
  COVER_GRADIENT_PRESETS,
  COVER_SOLID_PRESETS,
  getCoverPresetById,
  getReadableTextColors,
  pickDefaultCoverPresetForSeed,
} from '../utils/coverArt';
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
  onImported: (book: Audiobook, startPlaying: boolean, fullChapters?: Chapter[]) => void;
}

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
  const [showBypassDrawer, setShowBypassDrawer] = useState(false);
  const [bypassContent, setBypassContent] = useState('');
  const [copiedBookmarklet, setCopiedBookmarklet] = useState(false);

  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [genre, setGenre] = useState<Exclude<Genre, 'All'>>('Books');
  const [useCustomSiteCover, setUseCustomSiteCover] = useState(false);
  const [coverMode, setCoverMode] = useState<'solid' | 'gradient'>('solid');
  const [selectedCoverId, setSelectedCoverId] = useState<string>(COVER_SOLID_PRESETS[0].id);
  const [customSolidColor, setCustomSolidColor] = useState<string>('#2c5e4f');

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
    setShowBypassDrawer(false);
    setBypassContent('');
    setCopiedBookmarklet(false);
    setTitle('');
    setAuthor('');
    setGenre('Books');
    setUseCustomSiteCover(false);
    setCoverMode('solid');
    setSelectedCoverId(COVER_SOLID_PRESETS[0].id);
    setCustomSolidColor('#2c5e4f');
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
    const id = `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const defaultPreset = pickDefaultCoverPresetForSeed(`${id}:${title || selectedFile?.name || ''}`);
    const isCustomSolid = useCustomSiteCover && selectedCoverId === 'solid-custom';
    const chosenPreset = !useCustomSiteCover
      ? defaultPreset
      : isCustomSolid
      ? null
      : getCoverPresetById(selectedCoverId) ?? defaultPreset;
    const chosenCoverId = !useCustomSiteCover
      ? ''
      : isCustomSolid
      ? 'solid-custom'
      : chosenPreset!.id;
    const chosenGradient: [string, string] = isCustomSolid
      ? [customSolidColor, customSolidColor]
      : chosenPreset!.gradient;
    const chosenAccent = isCustomSolid
      ? getReadableTextColors(customSolidColor, customSolidColor).accentColor
      : chosenPreset!.accent;
    // Always preserve an uploaded book's real cover image; only fall back to neutral/selected color if no image exists
    const resolveCoverUrl = (detected?: string) => detected?.trim() || undefined;

    setIsSaving(true);
    setError(null);
    setStatusLabel(null);

    try {
      if (tab === 'file') {
        if (!selectedFile || !detectedKind) {
          throw new Error('Select an EPUB, PDF, text, or audio file first.');
        }

        if (detectedKind === 'audio') {
          setStatusLabel('Checking embedded cover art...');
          const audioCoverUrl = await extractAudioCoverDataUrl(selectedFile);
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
            coverUrl: resolveCoverUrl(audioCoverUrl),
            abstractCoverId: chosenCoverId,
            coverGradient: chosenGradient,
            coverAccent: chosenAccent,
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
          parsed = await parseSmartPageInput(
            text,
            '',
            title.trim(),
            author.trim(),
            id,
            setStatusLabel
          );
          if (!title.trim() && parsed.title === 'Untitled Reading') {
            parsed.title = extractTitleFromFilename(selectedFile.name) || parsed.title;
          }
          if (!author.trim() && parsed.author === 'Personal Text') {
            parsed.author = 'Text File';
          }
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
          coverUrl: resolveCoverUrl(parsed.coverUrl),
          abstractCoverId: chosenCoverId,
          coverGradient: chosenGradient,
          coverAccent: chosenAccent,
          sourceType: 'tts',
          importFormat: detectedKind,
          chaptersInIndexedDB: true,
          totalDurationSeconds: parsed.totalDurationSeconds,
          fileName: selectedFile.name,
          fileSizeBytes: selectedFile.size,
          addedAt: Date.now(),
          chapters: parsed.chapters.map((ch) => ({ ...ch, paragraphs: [] })),
        };
        onImported(book, startPlaying, parsed.chapters);
        resetForm();
        onClose();
        return;
      }

      if (tab === 'text') {
        if (!pastedText.trim()) {
          throw new Error('Paste or type some text to read aloud.');
        }
        setStatusLabel('Preparing chapters...');
        const parsed = await parseSmartPageInput(
          pastedText,
          '',
          title.trim(),
          author.trim(),
          id,
          setStatusLabel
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
          coverUrl: resolveCoverUrl(parsed.coverUrl),
          abstractCoverId: chosenCoverId,
          coverGradient: chosenGradient,
          coverAccent: chosenAccent,
          sourceType: 'tts',
          importFormat: 'text',
          sourceUrl: parsed.sourceUrl,
          chaptersInIndexedDB: true,
          totalDurationSeconds: parsed.totalDurationSeconds,
          addedAt: Date.now(),
          chapters: parsed.chapters.map((ch) => ({ ...ch, paragraphs: [] })),
        };
        onImported(book, startPlaying, parsed.chapters);
        resetForm();
        onClose();
        return;
      }

      if (bypassContent.trim()) {
        const baseHint = normalizeUserUrl(linkUrl);
        const parsed = await parseSmartPageInput(
          bypassContent,
          baseHint,
          title,
          author,
          id,
          setStatusLabel
        );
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
          coverUrl: resolveCoverUrl(parsed.coverUrl),
          abstractCoverId: chosenCoverId,
          coverGradient: chosenGradient,
          coverAccent: chosenAccent,
          sourceType: 'tts',
          importFormat: 'link',
          sourceUrl: parsed.sourceUrl || baseHint || undefined,
          chaptersInIndexedDB: true,
          totalDurationSeconds: parsed.totalDurationSeconds,
          addedAt: Date.now(),
          chapters: parsed.chapters.map((ch) => ({ ...ch, paragraphs: [] })),
        };
        onImported(book, startPlaying, parsed.chapters);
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
        setStatusLabel('Checking embedded cover art...');
        const audioCoverUrl = await extractAudioCoverDataUrl(result.blob);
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
          coverUrl: resolveCoverUrl(audioCoverUrl),
          abstractCoverId: chosenCoverId,
          coverGradient: chosenGradient,
          coverAccent: chosenAccent,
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
        coverUrl: resolveCoverUrl(parsed.coverUrl),
        abstractCoverId: chosenCoverId,
        coverGradient: chosenGradient,
        coverAccent: chosenAccent,
        sourceType: 'tts',
        importFormat: result.sourceFormat,
        sourceUrl: parsed.sourceUrl,
        chaptersInIndexedDB: true,
        totalDurationSeconds: parsed.totalDurationSeconds,
        addedAt: Date.now(),
        chapters: parsed.chapters.map((ch) => ({ ...ch, paragraphs: [] })),
      };
      onImported(book, startPlaying, parsed.chapters);
      resetForm();
      onClose();
    } catch (err) {
      if (err && typeof err === 'object' && 'blockedBySite' in err && (err as { blockedBySite?: boolean }).blockedBySite) {
        setShowBypassDrawer(true);
      }
      setError(
        err instanceof Error
          ? err.message
          : 'Could not import this item. Check the file or link and try again.'
      );
      setStatusLabel(null);
      setIsSaving(false);
    }
  };

  const handleCopyBookmarklet = async () => {
    try {
      await navigator.clipboard.writeText(FOLIO_BOOKMARKLET_CODE);
      setCopiedBookmarklet(true);
      window.setTimeout(() => setCopiedBookmarklet(false), 2500);
    } catch {
      setError('Could not copy automatically. Drag the "Send to Folio" pill straight to your bookmarks bar.');
    }
  };

  const handlePasteBypassClipboard = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip.trim()) {
        setError('Your clipboard is empty. Copy text, page HTML, or run the bookmarklet first.');
        return;
      }
      setError(null);
      setBypassContent(clip);
    } catch {
      setError('Clipboard read was blocked by your browser — paste manually into the box below.');
    }
  };

  const wordEstimate =
    tab === 'text' ? pastedText.trim().split(/\s+/).filter(Boolean).length : 0;
  const estDurationSec = wordEstimate > 0 ? Math.round((wordEstimate / 152) * 60) : 0;

  const canSubmit =
    !isSaving &&
    ((tab === 'file' && Boolean(selectedFile)) ||
      (tab === 'text' && pastedText.trim().length > 0) ||
      (tab === 'link' && (linkUrl.trim().length > 0 || bypassContent.trim().length > 0)));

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
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#141715]/55 backdrop-blur-[2px] p-4"
      onClick={handleClose}
    >
      <div
        className="folio-card w-full max-w-xl max-h-[92vh] overflow-y-auto rounded-2xl bg-[#fcfbf8] p-5 sm:p-7 dark:bg-[#1c201d]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[#cfc9bb] pb-4 dark:border-[#2c322e]">
          <div>
            <h2
              id="import-modal-title"
              className="font-display text-2xl sm:text-3xl font-semibold text-[#121614] dark:text-[#eae7e0]"
            >
              Import to Folio
            </h2>
            <p className="mt-1 text-sm font-medium text-[#49524b] dark:text-[#a4aba5]">
              EPUB, PDF, text, audio files, pasted text, or web links.
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={isSaving}
            aria-label="Close import dialog"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#b0a99b] bg-[#f1ede4] text-[#121614] hover:bg-[#e6e0d3] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#eae7e0] dark:hover:bg-[#2e3530] cursor-pointer transition-colors"
          >
            <X className="h-5 w-5" strokeWidth={2.4} />
          </button>
        </div>

        {/* Mode Tabs */}
        <div
          role="tablist"
          aria-label="Import source"
          className="mt-5 grid grid-cols-3 gap-2.5"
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
                className={`inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs sm:text-sm font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                  active
                    ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                    : 'border-[#b0a99b] bg-[#f1ede4] text-[#121614] hover:bg-[#e6e0d3] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0] dark:hover:bg-[#222723]'
                }`}
              >
                <Icon className="h-5 w-5" strokeWidth={2.35} />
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
              className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed px-4 py-8 text-center transition-colors ${
                isDragging
                  ? 'border-[#1a3b2b] bg-[#dce8df] dark:border-[#b8cfc0] dark:bg-[#1f2b24]'
                  : 'border-[#9d9586] bg-[#f1ede4] hover:bg-[#e8e2d5] dark:border-[#3c453f] dark:bg-[#141715] dark:hover:bg-[#222723]'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".epub,.pdf,.txt,.md,audio/*,.m4b,.m4a,.mp3,.wav,.ogg,.flac,.aac"
                className="hidden"
                onChange={(e) => handleFilePicked(e.target.files?.[0])}
              />
              <Upload className="h-8 w-8 text-[#1a3b2b] dark:text-[#b8cfc0]" strokeWidth={2.2} />
              {selectedFile ? (
                <div className="mt-2.5">
                  <p className="text-sm sm:text-base font-semibold text-[#121614] dark:text-[#eae7e0] break-all">
                    {selectedFile.name}
                  </p>
                  <p className="mt-1 text-xs sm:text-sm font-medium text-[#49524b] dark:text-[#a4aba5] tabular-nums">
                    {formatLabel} · {formatFileSize(selectedFile.size)}
                    {detectedDuration > 0 && ` · ${formatDuration(detectedDuration)}`}
                  </p>
                </div>
              ) : (
                <div className="mt-2.5">
                  <p className="text-sm sm:text-base font-semibold text-[#121614] dark:text-[#eae7e0]">
                    Tap to pick EPUB, PDF, TXT, or audio
                  </p>
                  <p className="mt-1 text-xs sm:text-sm font-medium text-[#49524b] dark:text-[#8d968f]">
                    Stored privately in your browser — handles 15+ hour books
                  </p>
                </div>
              )}
            </div>
          )}

          {tab === 'text' && (
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs sm:text-sm font-semibold text-[#121614] dark:text-[#eae7e0]">
                  Paste Text
                </span>
                {wordEstimate > 0 && (
                  <span className="text-xs sm:text-sm font-semibold text-[#163626] dark:text-[#b8cfc0] tabular-nums">
                    {wordEstimate.toLocaleString()} words · ~{formatTotalLabel(estDurationSec)}
                  </span>
                )}
              </div>
              <textarea
                rows={6}
                value={pastedText}
                onChange={(e) => setPastedText(e.target.value)}
                placeholder="Paste any article, chapter, study guide, or full book..."
                className="mt-1.5 w-full resize-y rounded-xl border border-[#b0a99b] bg-[#f1ede4] px-3.5 py-2.5 text-sm sm:text-base leading-relaxed text-[#121614] placeholder:text-[#636b64] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0] dark:placeholder:text-[#8d968f]"
              />
            </div>
          )}

          {tab === 'link' && (
            <div className="space-y-3">
              <label className="block">
                <span className="text-xs sm:text-sm font-semibold text-[#121614] dark:text-[#eae7e0]">
                  Any Web Article, Docs, JS Site, PDF, EPUB, RSS, or Audio Link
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
                  className="mt-1.5 w-full rounded-xl border border-[#b0a99b] bg-[#f1ede4] px-3.5 py-2.5 text-sm sm:text-base font-medium text-[#121614] placeholder:text-[#636b64] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0] dark:placeholder:text-[#8d968f]"
                />
              </label>
              <p className="text-xs sm:text-sm font-medium text-[#49524b] dark:text-[#8d968f]">
                Automatically cascades across native Reader Mode, headless JavaScript rendering, platform feeds (Wikipedia, Reddit, Google Docs/Drive, GitHub, arXiv, RSS), and web archives.
              </p>

              <div className="rounded-xl border border-[#cfc9bb] bg-[#f3efe6] dark:border-[#2c322e] dark:bg-[#141715]/75">
                <button
                  type="button"
                  onClick={() => setShowBypassDrawer((v) => !v)}
                  className="flex w-full items-center justify-between px-4 py-3 text-left text-xs sm:text-sm font-semibold text-[#1a3b2b] hover:text-[#122a1e] dark:text-[#b8cfc0] dark:hover:text-white cursor-pointer"
                >
                  <span>Paywalled, blocked, or login-only page? Read from your open tab</span>
                  <span className="shrink-0 ml-2">{showBypassDrawer ? 'Hide' : 'Show workaround'}</span>
                </button>

                {showBypassDrawer && (
                  <div className="border-t border-[#cfc9bb] px-4 py-3.5 space-y-3 dark:border-[#2c322e]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-medium text-[#49524b] dark:text-[#a4aba5]">
                        Drag this button to your bookmarks bar, then click it on any logged-in page:
                      </div>
                      <div className="flex items-center gap-2">
                        <a
                          href={FOLIO_BOOKMARKLET_CODE}
                          onClick={(e) => {
                            e.preventDefault();
                            handleCopyBookmarklet();
                          }}
                          title="Drag to your bookmarks bar, or click to copy bookmarklet code"
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#8fae9a] bg-[#dce8df] px-3 py-1.5 text-xs font-semibold text-[#163626] hover:bg-[#cfe0d4] dark:border-[#b8cfc0]/30 dark:bg-[#233229] dark:text-[#b8cfc0] cursor-grab active:cursor-grabbing"
                        >
                          <Bookmark className="h-4 w-4" strokeWidth={2.35} />
                          Send to Folio
                        </a>
                        <button
                          type="button"
                          onClick={handleCopyBookmarklet}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#b0a99b] bg-[#fcfbf8] px-3 py-1.5 text-xs font-semibold text-[#121614] hover:bg-[#e6e0d3] dark:border-[#353c37] dark:bg-[#242926] dark:text-[#eae7e0] cursor-pointer"
                        >
                          {copiedBookmarklet ? (
                            <>
                              <Check className="h-4 w-4 text-[#1a3b2b] dark:text-[#b8cfc0]" strokeWidth={2.45} />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="h-4 w-4" strokeWidth={2.35} />
                              Copy Code
                            </>
                          )}
                        </button>
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <span className="text-xs font-semibold text-[#121614] dark:text-[#eae7e0]">
                          Or paste Bookmarklet Clip, View-Source HTML, or copied page text:
                        </span>
                        <button
                          type="button"
                          onClick={handlePasteBypassClipboard}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1a3b2b] hover:underline dark:text-[#b8cfc0] cursor-pointer"
                        >
                          <ClipboardPaste className="h-4 w-4" strokeWidth={2.35} />
                          Paste Clipboard
                        </button>
                      </div>
                      <textarea
                        rows={3}
                        value={bypassContent}
                        onChange={(e) => setBypassContent(e.target.value)}
                        placeholder="Paste FOLIO_CLIP:..., Ctrl+U HTML source, or copied page text..."
                        className="w-full resize-y rounded-xl border border-[#b0a99b] bg-[#fcfbf8] px-3.5 py-2.5 text-xs sm:text-sm leading-relaxed text-[#121614] placeholder:text-[#636b64] dark:border-[#353c37] dark:bg-[#1c201d] dark:text-[#eae7e0] dark:placeholder:text-[#8d968f]"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="text-xs sm:text-sm font-semibold text-[#121614] dark:text-[#eae7e0]">
                Title (optional)
              </span>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Auto-detected"
                className="mt-1.5 w-full rounded-xl border border-[#b0a99b] bg-[#f1ede4] px-3.5 py-2.5 text-sm font-medium text-[#121614] placeholder:text-[#636b64] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0] dark:placeholder:text-[#8d968f]"
              />
            </label>
            <label className="block">
              <span className="text-xs sm:text-sm font-semibold text-[#121614] dark:text-[#eae7e0]">
                Author (optional)
              </span>
              <input
                type="text"
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
                placeholder="Auto-detected"
                className="mt-1.5 w-full rounded-xl border border-[#b0a99b] bg-[#f1ede4] px-3.5 py-2.5 text-sm font-medium text-[#121614] placeholder:text-[#636b64] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0] dark:placeholder:text-[#8d968f]"
              />
            </label>
          </div>

          <div className="space-y-4">
            <label className="block">
              <span className="text-xs sm:text-sm font-semibold text-[#121614] dark:text-[#eae7e0]">
                Category
              </span>
              <select
                value={genre}
                onChange={(e) => setGenre(e.target.value as Exclude<Genre, 'All'>)}
                className="mt-1.5 w-full rounded-xl border border-[#b0a99b] bg-[#f1ede4] px-3.5 py-2.5 text-sm font-semibold text-[#121614] dark:border-[#353c37] dark:bg-[#141715] dark:text-[#eae7e0] cursor-pointer"
              >
                {GENRE_OPTIONS.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </label>

            {/* Optional fallback color or gradient picker (only when the user chooses to customize) */}
            <div className="rounded-xl border border-[#cfc9bb] bg-[#f5f1e8] p-3.5 dark:border-[#2c322e] dark:bg-[#141715]/80">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <span className="text-xs sm:text-sm font-semibold text-[#121614] dark:text-[#eae7e0]">
                    Fallback Cover Color (Optional)
                  </span>
                  <p className="text-[11px] font-medium text-[#49524b] dark:text-[#98a19a]">
                    Original cover graphics are kept automatically when found.
                  </p>
                </div>

                <button
                  type="button"
                  aria-expanded={useCustomSiteCover}
                  onClick={() => setUseCustomSiteCover((prev) => !prev)}
                  className={`shrink-0 rounded-lg border px-3 py-1.5 text-xs font-semibold cursor-pointer transition-colors ${
                    useCustomSiteCover
                      ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                      : 'border-[#b8b1a3] bg-[#ebe6db] text-[#121614] hover:bg-[#e1dbce] dark:border-[#353c37] dark:bg-[#1e2320] dark:text-[#eae7e0] dark:hover:bg-[#262d29]'
                  }`}
                >
                  {useCustomSiteCover ? 'Hide Options' : 'Choose'}
                </button>
              </div>

              {useCustomSiteCover && (
                <div className="mt-3 border-t border-[#d8d2c5] pt-3 dark:border-[#2c322e]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-[#49524b] dark:text-[#98a19a]">
                      Only shown if this upload has no cover image:
                    </span>
                    <div
                      role="tablist"
                      aria-label="Cover fill type"
                      className="inline-flex rounded-lg border border-[#b8b1a3] bg-[#ebe6db] p-0.5 dark:border-[#353c37] dark:bg-[#1e2320]"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={coverMode === 'solid'}
                        onClick={() => {
                          setCoverMode('solid');
                          if (
                            selectedCoverId !== 'solid-custom' &&
                            !COVER_SOLID_PRESETS.some((p) => p.id === selectedCoverId)
                          ) {
                            setSelectedCoverId(COVER_SOLID_PRESETS[0].id);
                          }
                        }}
                        className={`rounded-md px-2.5 py-1 text-xs font-semibold cursor-pointer transition-colors ${
                          coverMode === 'solid'
                            ? 'bg-[#1a3b2b] text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                            : 'text-[#49524b] hover:text-[#121614] dark:text-[#a4aba5] dark:hover:text-white'
                        }`}
                      >
                        Colors
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={coverMode === 'gradient'}
                        onClick={() => {
                          setCoverMode('gradient');
                          if (!COVER_GRADIENT_PRESETS.some((p) => p.id === selectedCoverId)) {
                            setSelectedCoverId(COVER_GRADIENT_PRESETS[0].id);
                          }
                        }}
                        className={`rounded-md px-2.5 py-1 text-xs font-semibold cursor-pointer transition-colors ${
                          coverMode === 'gradient'
                            ? 'bg-[#1a3b2b] text-[#fcfbf8] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                            : 'text-[#49524b] hover:text-[#121614] dark:text-[#a4aba5] dark:hover:text-white'
                        }`}
                      >
                        Gradients
                      </button>
                    </div>
                  </div>

                  <div className="mt-3 flex items-center gap-3">
                    {/* Tiny live book-cover preview */}
                    <div
                      aria-hidden="true"
                      className="relative h-14 w-10 shrink-0 overflow-hidden rounded-md border border-black/15 shadow-sm"
                      style={{
                        background:
                          selectedCoverId === 'solid-custom'
                            ? customSolidColor
                            : (() => {
                                const p = getCoverPresetById(selectedCoverId) ?? COVER_SOLID_PRESETS[0];
                                return buildCoverCssBackground(p.gradient[0], p.gradient[1]);
                              })(),
                      }}
                    >
                      <span className="pointer-events-none absolute inset-y-0 left-0 w-1.5 bg-gradient-to-r from-black/28 to-transparent" />
                    </div>

                    {/* Swatch options */}
                    <div className="flex flex-wrap items-center gap-2">
                      {(coverMode === 'solid' ? COVER_SOLID_PRESETS : COVER_GRADIENT_PRESETS).map(
                        (preset) => {
                          const selected = selectedCoverId === preset.id;
                          return (
                            <button
                              key={preset.id}
                              type="button"
                              title={preset.label}
                              aria-label={`Use ${preset.label} cover ${preset.kind}`}
                              aria-pressed={selected}
                              onClick={() => setSelectedCoverId(preset.id)}
                              className={`relative flex h-9 w-9 items-center justify-center rounded-lg border border-black/15 cursor-pointer transition-transform ${
                                selected
                                  ? 'scale-105 ring-2 ring-[#1a3b2b] ring-offset-2 ring-offset-[#f5f1e8] dark:ring-[#b8cfc0] dark:ring-offset-[#141715]'
                                  : 'hover:scale-105 opacity-90 hover:opacity-100'
                              }`}
                              style={{
                                background: buildCoverCssBackground(
                                  preset.gradient[0],
                                  preset.gradient[1]
                                ),
                              }}
                            >
                              {selected && (
                                <Check
                                  className="h-4 w-4 drop-shadow-sm"
                                  style={{ color: preset.textColor }}
                                  strokeWidth={2.8}
                                />
                              )}
                            </button>
                          );
                        }
                      )}

                      {coverMode === 'solid' && (
                        <label
                          title="Pick custom color"
                          className={`relative flex h-9 w-9 items-center justify-center overflow-hidden rounded-lg border border-dashed border-[#8c8577] cursor-pointer transition-transform dark:border-[#4c554f] ${
                            selectedCoverId === 'solid-custom'
                              ? 'scale-105 border-solid ring-2 ring-[#1a3b2b] ring-offset-2 ring-offset-[#f5f1e8] dark:ring-[#b8cfc0] dark:ring-offset-[#141715]'
                              : 'hover:scale-105'
                          }`}
                          style={{
                            backgroundColor:
                              selectedCoverId === 'solid-custom' ? customSolidColor : undefined,
                          }}
                        >
                          <input
                            type="color"
                            aria-label="Pick custom solid cover color"
                            value={customSolidColor}
                            onChange={(e) => {
                              setCustomSolidColor(e.target.value);
                              setSelectedCoverId('solid-custom');
                            }}
                            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                          />
                          {selectedCoverId === 'solid-custom' ? (
                            <Check
                              className="h-4 w-4 pointer-events-none"
                              style={{
                                color: getReadableTextColors(customSolidColor, customSolidColor)
                                  .textColor,
                              }}
                              strokeWidth={2.8}
                            />
                          ) : (
                            <span className="text-xs font-bold text-[#49524b] dark:text-[#a4aba5] pointer-events-none">
                              +
                            </span>
                          )}
                        </label>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {statusLabel && (
            <p className="text-xs sm:text-sm font-semibold text-[#1a3b2b] dark:text-[#b8cfc0]">
              {statusLabel}
            </p>
          )}

          {error && (
            <p
              role="alert"
              className="rounded-xl border border-[#c98e8e] bg-[#f9eded] px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-[#8c2727] dark:border-[#523232] dark:bg-[#2e1e1e] dark:text-[#e4aaaa]"
            >
              {error}
            </p>
          )}
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-end gap-2.5 border-t border-[#cfc9bb] pt-4 dark:border-[#2c322e]">
          <button
            type="button"
            onClick={handleClose}
            disabled={isSaving}
            className="min-h-[46px] rounded-xl px-4 py-2 text-sm font-semibold text-[#49524b] hover:bg-[#eae5da] dark:text-[#a4aba5] dark:hover:bg-[#242926] cursor-pointer transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!canSubmit}
            onClick={() => handleSave(false)}
            className="folio-btn min-h-[46px] rounded-xl bg-[#f1ede4] px-4 py-2 text-sm font-semibold text-[#121614] hover:bg-[#e6e0d3] disabled:opacity-50 dark:bg-[#242926] dark:text-[#eae7e0] dark:hover:bg-[#2e3530] cursor-pointer"
          >
            Save Only
          </button>
          <button
            type="button"
            disabled={!canSubmit}
            onClick={() => handleSave(true)}
            className="folio-btn min-h-[46px] rounded-xl border-transparent bg-[#1a3b2b] px-5 py-2 text-sm font-semibold text-[#fcfbf8] hover:bg-[#122a1e] disabled:opacity-50 dark:bg-[#b8cfc0] dark:text-[#141f19] dark:hover:bg-[#a6c2af] cursor-pointer"
          >
            {isSaving ? 'Importing...' : 'Save & Listen'}
          </button>
        </div>
      </div>
    </div>
  );
}
