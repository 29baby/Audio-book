import { BookOpen, FileText, Headphones, Link2 } from 'lucide-react';
import type { Audiobook } from '../types/audiobook';

interface CoverArtProps {
  book: Audiobook;
  className?: string;
  aspectClass?: string;
  showTitleOnFallback?: boolean;
}

export function CoverArt({
  book,
  className = '',
  aspectClass = 'aspect-[3/4]',
  showTitleOnFallback = true,
}: CoverArtProps) {
  const Icon =
    book.importFormat === 'audio'
      ? Headphones
      : book.importFormat === 'link'
      ? Link2
      : book.importFormat === 'text'
      ? FileText
      : BookOpen;

  const formatLabel =
    book.importFormat === 'epub'
      ? 'EPUB'
      : book.importFormat === 'pdf'
      ? 'PDF'
      : book.importFormat === 'text'
      ? 'TEXT'
      : book.importFormat === 'link'
      ? 'LINK'
      : 'AUDIO';

  return (
    <div
      className={`relative overflow-hidden ${aspectClass} ${className}`}
      style={{
        background: `linear-gradient(155deg, ${book.coverGradient[0]} 0%, ${book.coverGradient[1]} 100%)`,
      }}
    >
      <div className="flex h-full w-full flex-col justify-between p-4 text-white">
        <div className="flex items-center justify-between gap-2">
          {showTitleOnFallback ? (
            <span className="rounded border border-white/50 bg-black/20 px-1.5 py-0.5 text-[10px] font-bold tracking-wider">
              {formatLabel}
            </span>
          ) : (
            <span />
          )}
          <Icon className="h-4 w-4 shrink-0 opacity-90" aria-hidden="true" />
        </div>

        {showTitleOnFallback && (
          <div>
            <p className="font-display text-lg font-bold leading-snug text-white line-clamp-3">
              {book.title}
            </p>
            <p
              className="mt-1.5 text-xs font-semibold truncate opacity-95"
              style={{ color: book.coverAccent }}
            >
              {book.author}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
