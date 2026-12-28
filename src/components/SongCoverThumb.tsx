import { useState } from 'react';
import { Music } from 'lucide-react';
import type { MusicTrack } from '../data/musicCatalog';
import { getCachedTrackCoverUrl } from '../services/musicCoverStore';

interface SongCoverThumbProps {
  track: Pick<MusicTrack, 'id' | 'title' | 'artist' | 'genre' | 'artworkUrl'>;
  className?: string;
  /** Optional explicit cover URL override (e.g. reactive IDB blob URL from parent) */
  resolvedCoverUrl?: string | null;
}

/**
 * Displays a song's real cover photo when available/cached (with smart crop for
 * letterboxed YouTube thumbnails), or a clean neutral music-note tile when the
 * track has no cover image.
 */
export function SongCoverThumb({
  track,
  className = 'h-10 w-10 rounded-lg',
  resolvedCoverUrl,
}: SongCoverThumbProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const cachedOrDirect =
    resolvedCoverUrl ?? getCachedTrackCoverUrl(track.id) ?? track.artworkUrl ?? null;
  const activeUrl = cachedOrDirect && cachedOrDirect !== failedUrl ? cachedOrDirect : null;
  const isYtLetterbox =
    Boolean(activeUrl) &&
    activeUrl!.includes('img.youtube.com/') &&
    activeUrl!.includes('hqdefault.jpg');

  return (
    <span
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
