import { useEffect, useRef, useState } from 'react';
import { BookOpen, FileText, Headphones, Link2 } from 'lucide-react';
import type { Audiobook } from '../types/audiobook';
import {
  buildCoverCssBackground,
  buildCoverProxyUrl,
  resolveBookCoverColors,
} from '../utils/coverArt';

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
  naturalMaxHeightClass: _naturalMaxHeightClass = 'max-h-[235px] sm:max-h-[285px]',
  disableZoom: _disableZoom = false,
  showTitleOnFallback = true,
}: CoverArtProps) {
  const coverColors = resolveBookCoverColors(book);
  const rawOriginal = book.coverUrl?.trim() || '';
  const isRemoteHttp = /^https?:\/\//i.test(rawOriginal);

  // stage: 'direct' -> try original URL directly; 'proxy' -> retry via /api/cover-proxy; 'color' -> solid color or gradient cover
  const [stage, setStage] = useState<'direct' | 'proxy' | 'color'>(
    rawOriginal ? 'direct' : 'color'
  );
  const [naturalDims, setNaturalDims] = useState<{ w: number; h: number } | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    setStage(rawOriginal ? 'direct' : 'color');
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

  const showOriginal = Boolean(originalSrc) && stage !== 'color';
  const isAudioBook = book.sourceType === 'audio' || book.importFormat === 'audio';
  const isContain = objectFit === 'contain';

  const naturalRatio =
    naturalDims && naturalDims.w > 0 && naturalDims.h > 0
      ? naturalDims.w / naturalDims.h
      : null;

  const hasDefinitiveBookSize =
    naturalRatio !== null &&
    (isAudioBook
      ? naturalRatio >= 0.9 && naturalRatio <= 1.1
      : naturalRatio >= 0.58 && naturalRatio <= 0.82);

  const useNaturalImg = naturalSize && showOriginal && hasDefinitiveBookSize;
  const useNormalBookSize = !useNaturalImg;
  const effectiveAspectClass = useNaturalImg ? '' : aspectClass || 'aspect-[2/3]';
  const hasLockedDims = Boolean(
    useNaturalImg && naturalDims && naturalDims.w > 0 && naturalDims.h > 0
  );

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
          width: `calc(var(--folio-natural-book-h, 292px) * ${(
            naturalDims.w / naturalDims.h
          ).toFixed(4)})`,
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
              background: buildCoverCssBackground(coverColors.from, coverColors.to),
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
              setStage('color');
            }
          }}
          className={`${mediaSizeClass} ${imgClassName}`}
        />
      ) : (
        <>
          {/* Subtle physical book spine crease & matte border */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 w-3 bg-gradient-to-r from-black/26 via-black/6 to-transparent"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 border border-black/15"
          />

          {showTitleOnFallback ? (
            <div
              className="relative z-10 flex h-full w-full flex-col justify-between p-4"
              style={{ color: coverColors.textColor }}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className="text-[10px] font-bold tracking-widest uppercase"
                  style={{ color: coverColors.accent }}
                >
                  {formatLabel}
                </span>
                <Icon
                  className="h-4 w-4 shrink-0"
                  style={{ color: coverColors.accent }}
                  aria-hidden="true"
                />
              </div>

              <div>
                <p className="font-display text-lg font-bold leading-snug line-clamp-3">
                  {book.title}
                </p>
                <p
                  className="mt-1.5 text-xs font-semibold truncate"
                  style={{ color: coverColors.accent }}
                >
                  {book.author}
                </p>
              </div>
            </div>
          ) : (
            <div
              className="relative z-10 flex h-full w-full flex-col justify-between p-3 sm:p-4"
              style={{ color: coverColors.textColor }}
            >
              <div
                className="flex items-center justify-between"
                style={{ color: coverColors.accent }}
              >
                <Icon className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" aria-hidden="true" strokeWidth={2.2} />
                <span className="text-[9px] sm:text-[10px] font-semibold tracking-[0.14em] uppercase">
                  {formatLabel}
                </span>
              </div>
              <div className="min-w-0">
                <p className="font-display text-xs sm:text-sm font-semibold leading-snug line-clamp-2">
                  {book.title}
                </p>
                <p
                  className="mt-0.5 text-[10px] sm:text-[11px] font-medium truncate"
                  style={{ color: coverColors.accent }}
                >
                  {book.author}
                </p>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
