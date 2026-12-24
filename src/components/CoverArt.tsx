import { useEffect, useRef, useState } from 'react';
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
  disableZoom: _disableZoom = false,
  showTitleOnFallback = true,
}: CoverArtProps) {
  const abstractCover = pickAbstractCoverForBook(book);
  const rawOriginal = book.coverUrl?.trim() || '';
  const isRemoteHttp = /^https?:\/\//i.test(rawOriginal);

  // stage: 'direct' -> try original URL directly; 'proxy' -> retry via /api/cover-proxy; 'abstract' -> uniform classic cloth binding
  const [stage, setStage] = useState<'direct' | 'proxy' | 'abstract'>(
    rawOriginal ? 'direct' : 'abstract'
  );
  const [naturalDims, setNaturalDims] = useState<{ w: number; h: number } | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    setStage(rawOriginal ? 'direct' : 'abstract');
    setNaturalDims(null);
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
  const isAudioBook = book.sourceType === 'audio' || book.importFormat === 'audio';
  const isContain = objectFit === 'contain';

  // A definitive book size is:
  // 1. Standard standing portrait book cover (width/height between 0.58 and 0.82, e.g. 2:3 = 0.667, 3:4 = 0.75, 5:8 = 0.625)
  // 2. Square audio album sleeve for audio recordings (width/height between 0.90 and 1.10)
  // Any other photo from content (e.g. 16:9 banners, 3:2 landscape, wide photos) does NOT have a definitive book size.
  const naturalRatio = naturalDims && naturalDims.w > 0 && naturalDims.h > 0
    ? naturalDims.w / naturalDims.h
    : null;

  const hasDefinitiveBookSize = naturalRatio !== null && (
    isAudioBook
      ? naturalRatio >= 0.90 && naturalRatio <= 1.10
      : naturalRatio >= 0.58 && naturalRatio <= 0.82
  );

  const useNaturalImg = naturalSize && showOriginal && hasDefinitiveBookSize;
  const useNormalBookSize = !useNaturalImg;
  const effectiveAspectClass = useNaturalImg ? '' : aspectClass || 'aspect-[2/3]';
  const hasLockedDims = Boolean(useNaturalImg && naturalDims && naturalDims.w > 0 && naturalDims.h > 0);

  const mediaSizeClass = hasLockedDims
    ? 'block h-full w-full object-contain'
    : isContain && showOriginal
    ? 'max-h-full max-w-full w-auto h-auto object-contain'
    : 'h-full w-full object-cover';

  useEffect(() => {
    if (!naturalSize || !showOriginal) return;
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
      setNaturalDims((prev) =>
        prev && prev.w === img.naturalWidth && prev.h === img.naturalHeight
          ? prev
          : { w: img.naturalWidth, h: img.naturalHeight }
      );
    }
  }, [naturalSize, originalSrc, showOriginal]);

  const naturalContainerStyle =
    hasLockedDims && naturalDims
      ? {
          aspectRatio: `${naturalDims.w} / ${naturalDims.h}`,
          width: `calc(var(--folio-natural-book-h, 292px) * ${(naturalDims.w / naturalDims.h).toFixed(4)})`,
          maxWidth: '100%',
          maxHeight: 'var(--folio-natural-book-h, 292px)',
        }
      : undefined;

  return (
    <div
      className={`relative overflow-hidden ${effectiveAspectClass} ${className} ${
        useNormalBookSize && naturalSize ? 'w-[122px] sm:w-[152px] lg:w-[178px] max-w-full' : ''
      }`}
      style={
        naturalContainerStyle
          ? naturalContainerStyle
          : (isContain && showOriginal) || useNaturalImg
          ? undefined
          : {
              background: `linear-gradient(155deg, ${abstractCover.gradient[0]} 0%, ${abstractCover.gradient[1]} 100%)`,
            }
      }
    >
      {showOriginal ? (
        <img
          ref={imgRef}
          src={originalSrc}
          alt={`Cover art for ${book.title}`}
          referrerPolicy="no-referrer"
          onLoad={(e) => {
            const img = e.currentTarget;
            if (img.naturalWidth > 0 && img.naturalHeight > 0) {
              setNaturalDims({ w: img.naturalWidth, h: img.naturalHeight });
            }
          }}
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
          {/* Visible Fallback Cover Style artwork */}
          <img
            src={abstractCover.src}
            alt={`${book.title} cover`}
            className="absolute inset-0 h-full w-full object-cover select-none pointer-events-none"
          />
          {/* Realistic physical hardcover spine shadow & inset border */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 w-3 bg-gradient-to-r from-black/32 via-white/6 to-transparent"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 border border-black/15 dark:border-white/10"
          />

          {showTitleOnFallback ? (
            <>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/85 via-black/30 to-black/15"
              />
              <div className="relative z-10 flex h-full w-full flex-col justify-between p-4 text-white">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold tracking-widest text-[#fce7f3] uppercase drop-shadow-sm">
                    {formatLabel}
                  </span>
                  <Icon className="h-4 w-4 shrink-0 text-[#fce7f3] drop-shadow-sm" aria-hidden="true" />
                </div>

                <div>
                  <p className="font-display text-lg font-bold leading-snug text-white line-clamp-3 drop-shadow-md">
                    {book.title}
                  </p>
                  <p
                    className="mt-1.5 text-xs font-semibold truncate drop-shadow-sm"
                    style={{ color: abstractCover.accent }}
                  >
                    {book.author}
                  </p>
                </div>
              </div>
            </>
          ) : (
            <>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-black/30 opacity-90 transition-opacity group-hover:opacity-100"
              />
              <div className="relative z-10 flex h-full w-full flex-col justify-between p-3 sm:p-4 text-white">
                <div className="flex items-center justify-between text-white/90">
                  <Icon className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0 drop-shadow-sm" aria-hidden="true" strokeWidth={2.2} />
                  <span className="text-[9px] sm:text-[10px] font-semibold tracking-[0.14em] uppercase drop-shadow-sm">
                    {formatLabel}
                  </span>
                </div>
                <div className="min-w-0">
                  <p className="font-display text-xs sm:text-sm font-semibold leading-snug text-white line-clamp-2 drop-shadow-md">
                    {book.title}
                  </p>
                  <p
                    className="mt-0.5 text-[10px] sm:text-[11px] font-medium truncate drop-shadow-sm"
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
