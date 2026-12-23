import { useEffect, useMemo, useState } from 'react';
import {
  Loader2,
  Music,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { MUSIC_CATALOG, MUSIC_GENRES } from '../data/musicCatalog';
import { musicEngine, type MusicPlayerState } from '../services/musicEngine';

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function MusicLibrarySection() {
  const [state, setState] = useState<MusicPlayerState>(() => musicEngine.getState());
  const [query, setQuery] = useState('');

  useEffect(() => {
    return musicEngine.subscribe(setState);
  }, []);

  const visibleTracks = useMemo(() => {
    const q = query.trim().toLowerCase();
    return MUSIC_CATALOG.filter((track) => {
      if (state.genreFilter !== 'All' && track.genre !== state.genreFilter) {
        return false;
      }
      if (!q) return true;
      return (
        track.title.toLowerCase().includes(q) ||
        track.artist.toLowerCase().includes(q) ||
        track.genre.toLowerCase().includes(q)
      );
    });
  }, [query, state.genreFilter]);

  const genreCounts = useMemo(() => {
    const counts: Record<string, number> = { All: MUSIC_CATALOG.length };
    for (const track of MUSIC_CATALOG) {
      counts[track.genre] = (counts[track.genre] ?? 0) + 1;
    }
    return counts;
  }, []);

  const progressPct =
    state.duration > 0
      ? Math.min(100, Math.max(0, (state.currentTime / state.duration) * 100))
      : 0;

  return (
    <section
      aria-label="Music library player"
      className="folio-card rounded-xl bg-[#fcfbf8] p-5 sm:p-6 dark:bg-[#1c201d] space-y-5"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#cfc9bb] pb-3.5 dark:border-[#2c322e]">
        <div className="flex items-center gap-2.5 min-w-0">
          <Music className="h-5 w-5 shrink-0 text-[#1a3b2b] dark:text-[#b8cfc0]" />
          <div className="min-w-0">
            <h2 className="font-display text-xl font-semibold text-[#121614] dark:text-[#eae7e0]">
              Music Library &amp; Mix Player
            </h2>
            <p className="text-xs font-medium text-[#49524b] dark:text-[#9ca59e]">
              {MUSIC_CATALOG.length} free songs across {MUSIC_GENRES.length - 1} genres · plays independently outside the tab
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => musicEngine.playShuffleMix(state.genreFilter)}
          className="folio-btn inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border-transparent bg-[#1a3b2b] px-4 py-1.5 text-xs font-semibold text-[#fcfbf8] hover:bg-[#122a1e] dark:border-transparent dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer whitespace-nowrap"
        >
          <Shuffle className="h-3.5 w-3.5" />
          Shuffle {state.genreFilter === 'All' ? 'All Mix' : state.genreFilter}
        </button>
      </div>

      {/* Now Playing Transport Bar */}
      <div className="rounded-xl border border-[#cfc9bb] bg-[#f4f0e7] p-4 sm:p-5 dark:border-[#2c322e] dark:bg-[#151a17] space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold text-[#5d2833] dark:text-[#d4aeb4]">
              {state.currentTrack
                ? `${state.currentTrack.genre}${
                    state.shuffle
                      ? ` · Mixed ${state.queuePosition}/${state.queueLength}`
                      : state.queueLength > 0
                      ? ` · ${state.queuePosition}/${state.queueLength}`
                      : ''
                  }`
                : 'Ready to play'}
            </p>
            <h3 className="mt-0.5 font-display text-lg sm:text-xl font-semibold text-[#121614] dark:text-[#f2efe9] truncate">
              {state.currentTrack ? state.currentTrack.title : 'Pick a song or tap Shuffle Mix'}
            </h3>
            <p className="text-xs font-medium text-[#49524b] dark:text-[#a4aba5] truncate">
              {state.currentTrack
                ? state.currentTrack.artist
                : 'Auto-advances cleanly to the next track even when you leave this tab.'}
            </p>
          </div>

          {/* Transport Buttons */}
          <div className="flex items-center justify-start sm:justify-end gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => musicEngine.toggleShuffle()}
              aria-label={state.shuffle ? 'Turn shuffle off' : 'Turn shuffle on'}
              aria-pressed={state.shuffle}
              title="Shuffle mix"
              className={`flex h-9 w-9 items-center justify-center rounded-lg border cursor-pointer transition-colors ${
                state.shuffle
                  ? 'border-[#1a3b2b] bg-[#dce8df] text-[#163626] dark:border-[#b8cfc0] dark:bg-[#223429] dark:text-[#b8cfc0]'
                  : 'border-[#c4bdb0] bg-[#fcfbf8] text-[#49524b] hover:text-[#121614] dark:border-[#353c37] dark:bg-[#1e2420] dark:text-[#a4aba5]'
              }`}
            >
              <Shuffle className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => musicEngine.previous()}
              aria-label="Previous song"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#c4bdb0] bg-[#fcfbf8] text-[#121614] hover:bg-[#ebe6db] dark:border-[#353c37] dark:bg-[#1e2420] dark:text-[#eae7e0] dark:hover:bg-[#28302b] cursor-pointer"
            >
              <SkipBack className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => musicEngine.togglePlayPause()}
              aria-label={state.isPlaying ? 'Pause music' : 'Play music'}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-[#1a3b2b] text-[#fcfbf8] hover:bg-[#122a1e] dark:bg-[#b8cfc0] dark:text-[#141f19] cursor-pointer shadow-sm"
            >
              {state.isLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : state.isPlaying ? (
                <Pause className="h-4 w-4 fill-current" />
              ) : (
                <Play className="h-4 w-4 fill-current translate-x-[1px]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => musicEngine.next()}
              aria-label="Next song"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#c4bdb0] bg-[#fcfbf8] text-[#121614] hover:bg-[#ebe6db] dark:border-[#353c37] dark:bg-[#1e2420] dark:text-[#eae7e0] dark:hover:bg-[#28302b] cursor-pointer"
            >
              <SkipForward className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => musicEngine.cycleRepeat()}
              aria-label={`Repeat mode: ${state.repeat}`}
              title={`Repeat: ${state.repeat === 'all' ? 'All' : state.repeat === 'one' ? 'One' : 'Off'}`}
              className={`flex h-9 w-9 items-center justify-center rounded-lg border cursor-pointer transition-colors ${
                state.repeat !== 'off'
                  ? 'border-[#1a3b2b] bg-[#dce8df] text-[#163626] dark:border-[#b8cfc0] dark:bg-[#223429] dark:text-[#b8cfc0]'
                  : 'border-[#c4bdb0] bg-[#fcfbf8] text-[#49524b] hover:text-[#121614] dark:border-[#353c37] dark:bg-[#1e2420] dark:text-[#a4aba5]'
              }`}
            >
              {state.repeat === 'one' ? (
                <Repeat1 className="h-4 w-4" />
              ) : (
                <Repeat className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>

        {/* Seek Progress Bar */}
        <div className="space-y-1.5">
          <div className="relative flex items-center">
            <input
              type="range"
              aria-label="Seek music position"
              min={0}
              max={state.duration > 0 ? state.duration : 100}
              step={0.5}
              value={state.duration > 0 ? Math.min(state.currentTime, state.duration) : 0}
              disabled={!state.currentTrack || state.duration <= 0}
              onChange={(e) => musicEngine.seek(Number(e.target.value))}
              className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-[#d6d0c3] accent-[#1a3b2b] disabled:opacity-50 dark:bg-[#2a312c] dark:accent-[#b8cfc0]"
            />
          </div>
          <div className="flex items-center justify-between text-[11px] font-medium text-[#5a635c] dark:text-[#98a19a] tabular-nums">
            <span>{formatClock(state.currentTime)}</span>
            <span>
              {state.repeat === 'one'
                ? 'Repeat one'
                : state.repeat === 'all'
                ? 'Auto-next queue'
                : 'Stops after track'}
              {' · '}
              {Math.round(progressPct)}%
            </span>
            <span>{formatClock(state.duration)}</span>
          </div>
        </div>

        {/* Independent Music Volume (0% - 100%) */}
        <div className="flex items-center gap-3 pt-1 border-t border-[#ddd7c9] dark:border-[#262d28]">
          <button
            type="button"
            onClick={() => musicEngine.setVolume(state.volume > 0 ? 0 : 0.35)}
            aria-label={state.volume > 0 ? 'Mute music' : 'Unmute music'}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#c4bdb0] bg-[#fcfbf8] text-[#121614] hover:bg-[#ebe6db] dark:border-[#353c37] dark:bg-[#1e2420] dark:text-[#eae7e0] cursor-pointer"
          >
            {state.volume === 0 ? (
              <VolumeX className="h-3.5 w-3.5" />
            ) : (
              <Volume2 className="h-3.5 w-3.5" />
            )}
          </button>
          <span className="text-[11px] font-semibold text-[#353d37] dark:text-[#cfd4cf] whitespace-nowrap">
            Music Level
          </span>
          <input
            type="range"
            aria-label="Music volume"
            min={0}
            max={1}
            step={0.01}
            value={state.volume}
            onChange={(e) => musicEngine.setVolume(Number(e.target.value))}
            className="h-1.5 flex-1 cursor-pointer appearance-none rounded-full bg-[#d6d0c3] accent-[#1a3b2b] dark:bg-[#2a312c] dark:accent-[#b8cfc0]"
          />
          <span className="min-w-[66px] text-right text-[11px] font-semibold text-[#353d37] dark:text-[#cfd4cf] tabular-nums whitespace-nowrap">
            {state.volume === 0 ? '0% (Muted)' : `${Math.round(state.volume * 100)}%`}
          </span>
        </div>

        {state.error && (
          <p
            role="alert"
            className="rounded-lg border border-[#d6b3b3] bg-[#f9eded] px-3 py-2 text-xs font-medium text-[#7c2828] dark:border-[#5b3434] dark:bg-[#2c1c1c] dark:text-[#efb8b8]"
          >
            {state.error}
          </p>
        )}
      </div>

      {/* Genre Strip & Search */}
      <div className="space-y-3">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {MUSIC_GENRES.map((genre) => {
            const active = state.genreFilter === genre;
            return (
              <button
                key={genre}
                type="button"
                onClick={() => musicEngine.setGenreFilter(genre)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors tabular-nums ${
                  active
                    ? 'border-[#1a3b2b] bg-[#1a3b2b] text-[#fcfbf8] dark:border-[#b8cfc0] dark:bg-[#b8cfc0] dark:text-[#141f19]'
                    : 'border-[#c4bdb0] bg-[#f4f0e7] text-[#353d37] hover:bg-[#e9e3d6] dark:border-[#353c37] dark:bg-[#151a17] dark:text-[#b2b9b3] dark:hover:bg-[#222824]'
                }`}
              >
                {genre} ({genreCounts[genre] ?? 0})
              </button>
            );
          })}
        </div>

        <div className="relative max-w-md">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#636c65] dark:text-[#8e9790]"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search songs, artists, or genres..."
            aria-label="Search music library"
            className="w-full rounded-lg border border-[#c4bdb0] bg-[#f4f0e7] py-1.5 pr-3 pl-8 text-xs sm:text-sm text-[#121614] placeholder:text-[#6e7670] focus:border-[#1a3b2b] focus:outline-none dark:border-[#353c37] dark:bg-[#151a17] dark:text-[#eae7e0] dark:placeholder:text-[#7e8780]"
          />
        </div>
      </div>

      {/* Scrollable Tracklist */}
      <div className="max-h-[320px] overflow-y-auto divide-y divide-[#e4dfd3] rounded-xl border border-[#cfc9bb] bg-[#f8f5ef] dark:divide-[#262c28] dark:border-[#2c322e] dark:bg-[#161b18]">
        {visibleTracks.length === 0 ? (
          <p className="py-10 text-center text-xs font-medium text-[#5a635c] dark:text-[#98a19a]">
            No songs match your search.
          </p>
        ) : (
          visibleTracks.map((track, idx) => {
            const isCurrent = state.currentTrack?.id === track.id;
            const isThisPlaying = isCurrent && state.isPlaying;
            return (
              <button
                key={track.id}
                type="button"
                onClick={() => {
                  if (isCurrent) {
                    musicEngine.togglePlayPause();
                  } else {
                    musicEngine.playTrack(track);
                  }
                }}
                className={`flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left cursor-pointer transition-colors ${
                  isCurrent
                    ? 'bg-[#e6efe9] dark:bg-[#202d25]'
                    : 'hover:bg-[#efebe1] dark:hover:bg-[#1f2521]'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[#ebe6da] text-[#1a3b2b] dark:bg-[#232b26] dark:text-[#b8cfc0] text-[11px] font-semibold tabular-nums">
                    {isCurrent && state.isLoading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : isThisPlaying ? (
                      <Pause className="h-3.5 w-3.5 fill-current" />
                    ) : isCurrent ? (
                      <Play className="h-3.5 w-3.5 fill-current translate-x-[0.5px]" />
                    ) : (
                      idx + 1
                    )}
                  </span>
                  <div className="min-w-0">
                    <p
                      className={`truncate text-xs sm:text-sm ${
                        isCurrent
                          ? 'font-bold text-[#163626] dark:text-[#c7dfd0]'
                          : 'font-semibold text-[#121614] dark:text-[#eae7e0]'
                      }`}
                    >
                      {track.title}
                    </p>
                    <p className="truncate text-[11px] font-medium text-[#5a635c] dark:text-[#98a19a]">
                      {track.artist}
                    </p>
                  </div>
                </div>
                <span className="shrink-0 text-[11px] font-medium text-[#5d2833] dark:text-[#d4aeb4]">
                  {track.genre}
                </span>
              </button>
            );
          })
        )}
      </div>

      <p className="text-[10px] leading-relaxed text-[#626b64] dark:text-[#8e9790]">
        Runs independently from Landscape Soundscapes and your audiobook — layer rain or fireplace right over your music. Free songs licensed via Mixkit.
      </p>
    </section>
  );
}
