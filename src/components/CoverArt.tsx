import { useEffect, useState } from 'react';
import { BookOpen, FileText, Headphones, Link2 } from 'lucide-react';
import type { Audiobook } from '../types/audiobook';
import { buildCoverProxyUrl, pickAbstractCoverForBook } from '../utils/coverArt';

interface CoverArtProps {
  book: Audiobook;
  className?: string;
  aspectClass?: string;
  imgClassName?: string;
  objectFit?: 'cover' | 'contain';
  naturalSize?: boolean;
  naturalMaxHeightClass?: string;
  disableZoom?: boolean;
  showTitleOnFallback?: boolean;
}

export function CoverArt({
  book,
  className = '',
  aspectClass = 'aspect-[3/4]',
  imgClassName = 'object-center',
  objectFit = 'cover',
  naturalSize = false,
  naturalMaxHeightClass = 'max-h-[235px] sm:max-h-[285px]',
  disableZoom = false,
  showTitleOnFallback = true,
}: CoverArtProps) {
  const abstractCover = pickAbstractCoverForBook(book);
  const rawOriginal = book.coverUrl?.trim() || '';
  const isRemoteHttp = /^https?:\/\//i.test(rawOriginal);

  // stage: 'direct' -> try original URL directly; 'proxy' -> retry via /api/cover-proxy; 'abstract' -> classy pink/dark-green art
  const [stage, setStage] = useState<'direct' | 'proxy' | 'abstract'>(
    rawOriginal ? 'direct' : 'abstract'
  );
  const [abstractImgFailed, setAbstractImgFailed] = useState(false);

  useEffect(() => {
    setStage(rawOriginal ? 'direct' : 'abstract');
    setAbstractImgFailed(false);
  }, [book.id, rawOriginal]);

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

  const originalSrc =
    stage === 'direct'
      ? rawOriginal
      : stage === 'proxy' && isRemoteHttp
      ? buildCoverProxyUrl(rawOriginal)
      : '';

  const showOriginal = Boolean(originalSrc) && stage !== 'abstract';
  const useNaturalImg = naturalSize && showOriginal;
  const isContain = objectFit === 'contain';
  const appliedZoomClass = disableZoom ? '' : abstractCover.zoomClass;
  const effectiveAspectClass = useNaturalImg ? '' : aspectClass || 'aspect-[2/3]';
  const mediaSizeClass = useNaturalImg
    ? `block h-auto w-auto max-w-full ${naturalMaxHeightClass} object-contain`
    : isContain
    ? 'max-h-full max-w-full w-auto h-auto object-contain'
    : 'h-full w-full object-cover';

  return (
    <div
      className={`relative overflow-hidden ${effectiveAspectClass} ${className} ${
        naturalSize && !showOriginal ? 'w-[148px] sm:w-[176px]' : ''
      }`}
      style={
        (isContain && (showOriginal || !abstractImgFailed)) || useNaturalImg
          ? undefined
          : {
              background: `linear-gradient(155deg, ${abstractCover.gradient[0]} 0%, ${abstractCover.gradient[1]} 100%)`,
            }
      }
    >
      {showOriginal ? (
        <img
          src={originalSrc}
          alt={`Cover art for ${book.title}`}
          referrerPolicy="no-referrer"
          onError={() => {
            if (stage === 'direct' && isRemoteHttp) {
              setStage('proxy');
            } else {
              setStage('abstract');
            }
          }}
          className={`${mediaSizeClass} ${imgClassName}`}
        />
      ) : (
        <>
          {!abstractImgFailed && (
            <img
              src={abstractCover.src}
              alt={`${book.title} abstract cover`}
              referrerPolicy="no-referrer"
              onError={() => setAbstractImgFailed(true)}
              className={`${mediaSizeClass} ${imgClassName} ${appliedZoomClass}`}
            />
          )}

          {showTitleOnFallback && (
            <>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0b2319]/90 via-[#0b2319]/35 to-[#0b2319]/25"
              />
              <div className="relative z-10 flex h-full w-full flex-col justify-between p-4 text-white">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold tracking-widest text-[#fce7f3] uppercase">
                    {formatLabel}
                  </span>
                  <Icon className="h-4 w-4 shrink-0 text-[#fce7f3]" aria-hidden="true" />
                </div>

                <div>
                  <p className="font-display text-lg font-bold leading-snug text-white line-clamp-3">
                    {book.title}
                  </p>
                  <p
                    className="mt-1.5 text-xs font-semibold truncate"
                    style={{ color: abstractCover.accent }}
                  >
                    {book.author}
                  </p>
                </div>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
