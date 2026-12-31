import { useEffect, useRef, useState } from 'react';
import { Music } from 'lucide-react';
import type { MusicTrack } from '../data/musicCatalog';
import {
  ensureTrackCover,
  getCachedTrackCoverUrl,
  subscribeTrackCovers,
} from '../services/musicCoverStore';

interface SongCoverThumbProps {
  track: Pick<MusicTrack, 'id' | 'title' | 'artist' | 'genre' | 'artworkUrl'>;
  className?: string;
  /** Optional explicit cover URL override (e.g. reactive IDB blob URL from parent) */
  resolvedCoverUrl?: string | null;
}

/**
 * Displays a song's real cover photo when available/cached (with smart crop for
 * letterboxed YouTube thumbnails), lazily fetching missing artwork as thumbnails
 * enter the viewport, or a clean neutral music-note tile when unavailable.
 */
export function SongCoverThumb({
  track,
  className = 'h-10 w-10 rounded-lg',
  resolvedCoverUrl,
}: SongCoverThumbProps) {
  const containerRef = useRef<HTMLSpanElement | null>(null);
  const [, setCoverVersion] = useState(0);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  useEffect(() => {
    return subscribeTrackCovers(() => {
      setCoverVersion((v) => v + 1);
    });
  }, []);

  const cachedOrDirect =
    resolvedCoverUrl ?? getCachedTrackCoverUrl(track.id) ?? track.artworkUrl ?? null;

  useEffect(() => {
    if (failedUrl && cachedOrDirect && cachedOrDirect.startsWith('blob:')) {
      setFailedUrl(null);
    }
  }, [cachedOrDirect, failedUrl]);

  useEffect(() => {
    if (!failedUrl || typeof window === 'undefined') return;
    const handleOnline = () => setFailedUrl(null);
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [failedUrl]);

  useEffect(() => {
    if (cachedOrDirect) return;
    const node = containerRef.current;
    if (!node) return;

    let cancelled = false;
    const triggerFetch = () => {
      if (!cancelled) {
        void ensureTrackCover(track.id);
      }
    };

    if (typeof IntersectionObserver === 'undefined') {
      triggerFetch();
      return () => {
        cancelled = true;
      };
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          triggerFetch();
        }
      },
      { rootMargin: '200px' }
    );
    observer.observe(node);

    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [track.id, cachedOrDirect]);

  const activeUrl = cachedOrDirect && cachedOrDirect !== failedUrl ? cachedOrDirect : null;
  const isYtLetterbox =
    Boolean(activeUrl) &&
    activeUrl!.includes('img.youtube.com/') &&
    activeUrl!.includes('hqdefault.jpg');

  return (
    <span
      ref={containerRef}
      className={`relative flex shrink-0 items-center justify-center overflow-hidden select-none bg-[#ebe6da] text-[#5e6760] dark:bg-[#222925] dark:text-[#96a099] ${className}`}
      aria-hidden="true"
    >
      <Music className="h-[42%] w-[42%]" strokeWidth={2} />

      {activeUrl && (
        <img
          src={activeUrl}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailedUrl(activeUrl)}
          className={`absolute inset-0 h-full w-full object-cover object-center ${
            isYtLetterbox ? 'scale-[1.35]' : ''
          }`}
        />
      )}
    </span>
  );
}
